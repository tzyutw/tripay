-- 060　代購：一筆消費裡幫人買的那幾件、沒同行的人欠的錢、付清後才補只轉差額（2026-12-25）
--
-- 狀態：2026-12-30 已套用正式資料庫（15:32 備份後套用），接在 053 之後。
-- 順序：這支 → 重新部署 calculate-settlement → 新版前端。舊版前端照常能用，不會動到代購件。
-- 規格：/mnt/project-files/purchasing-agent/規格_代購.md、PRD 第 11 節。
--
-- 原則
--   * 代購的錢只存在行程那一筆；「還沒結的帳」是即時算出來的，不另記一筆。
--   * 沒同行的人叫什麼，**另開一張表**（expense_proxy_names）。旅伴連整列都讀不到，只看得到 outside＝幫別人買的。
--   * 收過的錢（proxy_payments）獨立記：之後改金額、拿掉這個人、換付款人、刪掉那一筆，多收的列成要退。
--   * 付清後才補代購：新的結算只算差額（settlements.carries），已經付過的不再要一次。沒有代購的行程不受影響。

begin;

-- ── 1. 資料表 ────────────────────────────────────────────────────────────────
create table public.expense_proxy_items (                                            -- 成員的外鍵等整次做完才查：刪整趟行程時，成員會比這張表先刪
  id               uuid primary key,                                              -- 手機產生
  expense_id       uuid not null references public.expenses(id) on delete cascade,
  buyer_member_id  uuid references public.trip_members(id) deferrable initially deferred,                       -- 誰幫的。空的＝付款人，換付款人就跟著換
  for_member_id    uuid references public.trip_members(id) deferrable initially deferred,                       -- 幫同行的誰
  outside          boolean not null default false,                                -- 幫沒同行的人（是誰在另一張表）。兩個都沒有＝還沒填
  amount_foreign   numeric check (amount_foreign > 0),                            -- 兩個金額最多填一個；都空＝整筆（或平分剩下的），別人幫的則是還不知道
  amount_twd       numeric check (amount_twd > 0),                                -- 這趟沒有外幣時用
  cash             boolean not null default false,                                -- 當場收了現金
  sort_order       int not null default 0,
  created_at       timestamptz not null default now(),
  check (not (outside and for_member_id is not null)),
  check (amount_foreign is null or amount_twd is null)
);
create index expense_proxy_items_expense on public.expense_proxy_items (expense_id);
create index expense_proxy_items_buyer   on public.expense_proxy_items (buyer_member_id);
create index expense_proxy_items_for     on public.expense_proxy_items (for_member_id);

create table public.expense_proxy_names (
  item_id         uuid primary key references public.expense_proxy_items(id) on delete cascade,
  person_id       uuid not null,                                                  -- 打名字的人的通訊錄。不設外鍵：通訊錄刪掉這個人，錢還是要對得起來
  name            text not null,
  emoji           text not null default '',
  typed_by        uuid references public.profiles(id) on delete set null,
  buyer_member_id uuid references public.trip_members(id) on delete set null,     -- 打名字的當下是誰幫的。之後別人把「誰幫的」改成自己，也看不到名字
  buyer_user_id   uuid references public.profiles(id) on delete set null          -- 那一位當下的帳號。之後同一位成員換別的帳號認領，也看不到
);
create index expense_proxy_names_buyer on public.expense_proxy_names (buyer_member_id);

-- 跟沒同行的人結清一次。日常也有這個人時，跟日常那一次綁在一起（那邊改回還沒，這裡跟著消失）
create table public.proxy_settlements (
  id           uuid primary key,
  user_id      uuid not null references public.profiles(id) on delete cascade,    -- 收錢的人
  person_id    uuid not null,
  person_name  text not null,
  person_emoji text not null default '',
  amount       integer not null,                                                  -- 正＝對方給我，負＝我給對方，0＝抵掉或不用補
  settled_on   date not null,
  household_settlement_id uuid references public.household_settlements(id) on delete cascade,
  created_at   timestamptz not null default now()
);
create index proxy_settlements_user on public.proxy_settlements (user_id);
create index proxy_settlements_home on public.proxy_settlements (household_settlement_id);

create table public.proxy_payments (
  settlement_id uuid not null references public.proxy_settlements(id) on delete cascade,
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete cascade,
  person_id     uuid not null,
  expense_id    uuid references public.expenses(id) on delete set null,           -- 不跟著代購件刪。整趟刪掉才會空
  title         text not null,
  expense_date  date not null,
  got           integer not null default 0,                                       -- 收了多少（負的＝退了多少）
  off           integer not null default 0 check (off >= 0),                      -- 少收的說好不用補
  off_back      integer not null default 0 check (off_back >= 0),                 -- 少退的說好不用補
  unique (settlement_id, expense_id)
);
create index proxy_payments_who     on public.proxy_payments (user_id, person_id);
create index proxy_payments_expense on public.proxy_payments (expense_id);

-- 這次結算只算差額：前面幾次標過付清的已經扣掉
alter table public.settlements add column carries boolean not null default false;

-- ── 2. 誰看得到 ──────────────────────────────────────────────────────────────
/* 這一位成員是哪個帳號。**已經連了帳號就只認那個帳號**：開行程的人把「我是誰」改成旅伴，也不會變成他 */
create function public.member_account(p_member uuid)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(m.user_id, case when m.id = t.owner_member_id then t.owner_id end)
    from trip_members m join trips t on t.id = m.trip_id where m.id = p_member;
$$;
/* 名字：打的人、幫他買的人看得到。欄位由政策傳進來，不回頭查 expense_proxy_names 自己。
   打的時候幫忙買的那位還沒有帳號：之後加入的那個帳號看得到；開行程的人改「我是誰」不算 */
create function public.can_see_proxy_name(p_item uuid, p_typed_by uuid, p_buyer uuid, p_buyer_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select (select auth.uid()) is not null and (p_typed_by = (select auth.uid()) or exists (
    select 1 from expense_proxy_items i join expenses e on e.id = i.expense_id join trip_members m on m.id = p_buyer
     where i.id = p_item and coalesce(i.buyer_member_id, e.payer_member_id) = p_buyer and member_account(p_buyer) = (select auth.uid())
       and coalesce(p_buyer_user, m.user_id) = (select auth.uid())));
$$;
revoke execute on function public.member_account(uuid), public.can_see_proxy_name(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant  execute on function public.can_see_proxy_name(uuid, uuid, uuid, uuid) to authenticated;

alter table public.expense_proxy_items enable row level security;
alter table public.expense_proxy_names enable row level security;
alter table public.proxy_settlements   enable row level security;
alter table public.proxy_payments      enable row level security;
revoke all on public.expense_proxy_items, public.expense_proxy_names, public.proxy_settlements, public.proxy_payments from public, anon, authenticated;
grant select on public.expense_proxy_items, public.expense_proxy_names, public.proxy_settlements, public.proxy_payments to authenticated;

create policy "expense_proxy_items: trip read" on public.expense_proxy_items for select to authenticated
  using (public.can_see_expense(expense_id));
create policy "expense_proxy_names: typer or buyer read" on public.expense_proxy_names for select to authenticated
  using (public.can_see_proxy_name(item_id, typed_by, buyer_member_id, buyer_user_id));
-- 跟日常綁在一起的那一次，轉帳的另一位也看得到裡面有哪幾筆（套用 household_settlements 自己的政策）
create policy "proxy_settlements: involved read" on public.proxy_settlements for select to authenticated
  using (user_id = (select auth.uid()) or exists (select 1 from public.household_settlements s where s.id = household_settlement_id));
create policy "proxy_payments: involved read" on public.proxy_payments for select to authenticated
  using (exists (select 1 from public.proxy_settlements s where s.id = settlement_id));

/* 代購件改了什麼也留在操作紀錄（只有後台讀得到）。**名字不留** */
create function public.audit_proxy_item()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_exp uuid := case when tg_op = 'DELETE' then old.expense_id else new.expense_id end;
begin
  begin
    insert into audit_log (actor, table_name, op, row_id, trip_id, expense_id, old_row, new_row)
    values ((select auth.uid()), tg_table_name, tg_op, case when tg_op = 'DELETE' then old.id else new.id end,
            (select e.trip_id from expenses e where e.id = v_exp), v_exp,
            case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);
  exception when others then raise warning 'audit_proxy_item skipped: %', sqlerrm; end;
  return null;
end $$;
revoke execute on function public.audit_proxy_item() from public, anon, authenticated;
create trigger zz_audit_expense_proxy_items after insert or update or delete on public.expense_proxy_items
  for each row execute function public.audit_proxy_item();

-- ── 3. 每一件多少台幣 ────────────────────────────────────────────────────────
/* 跟前端 src/lib/proxy.ts、結算 settlement-engine.ts 是同一套，三邊用同一組假資料對過。
   台幣＝整筆台幣 × 這件占的比例，四捨五入，零頭歸付款人（在剩下的那一份裡）。
   沒填金額：付款人自己幫的平分剩下的；別人幫的＝還不知道（unknown），先不算。twd 空的＝還算不出來 */
create function public.proxy_shares(p_expense uuid)
returns table (item_id uuid, buyer uuid, unknown boolean, twd integer, frn numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  with e as (select payer_member_id as payer, foreign_amount as f, case when twd_pending then null else twd_amount end as t from expenses where id = p_expense),
  i as (select x.*, coalesce(x.buyer_member_id, e.payer) as who, coalesce(x.amount_foreign, x.amount_twd) as a,
               x.amount_foreign is null and x.amount_twd is null and coalesce(x.buyer_member_id, e.payer) <> e.payer as unk
          from expense_proxy_items x, e where x.expense_id = p_expense),
  s as (select coalesce(sum(a), 0) as filled, count(*) filter (where a is null and not unk) as blank,
               bool_or(amount_foreign is not null) as isf, bool_or(amount_twd is not null) as ist from i),
  b as (select case when s.isf then e.f when s.ist then e.t else 1 end as base from s, e)
  select i.id, i.who, i.unk,
         case when i.unk or e.t is null or coalesce(b.base, 0) = 0 then null
              when i.a is not null then round(e.t * i.a / b.base)
              else round(e.t * greatest(0, b.base - s.filled) / (s.blank * b.base)) end::int,
         case when i.unk or e.f is null or coalesce(b.base, 0) = 0 then null
              when i.a is not null then e.f * i.a / b.base
              else e.f * greatest(0, b.base - s.filled) / (s.blank * b.base) end
    from i, s, b, e;
$$;

/* 前端讀到的形狀：代購件＋我看得到的名字 */
create function public.expense_proxy_json(p_expense uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(i) || jsonb_build_object('expense_proxy_names',
           (select jsonb_build_object('person_id', n.person_id, 'name', n.name, 'emoji', n.emoji, 'typed_by', n.typed_by) from expense_proxy_names n
             where n.item_id = i.id and can_see_proxy_name(i.id, n.typed_by, n.buyer_member_id, n.buyer_user_id)))
         order by i.sort_order, i.id), '[]'::jsonb)
    from expense_proxy_items i where i.expense_id = p_expense;
$$;

-- ── 4. 存一筆：消費、分帳、代購件一次寫完 ────────────────────────────────────
/* p_proxies：[{id, buyer_member_id, for_member_id, outside, person_id, amount_foreign, amount_twd, cash}]
   person_id 只有看得到名字的人會送。outside 是 true 卻沒送＝我看不到是誰，名字原樣留著 */
create function public.proxy_items_same(p_expense uuid, p_proxies jsonb)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  with n as (select x.*, (o.ord - 1)::int as pos, o.v->>'person_id' as person
               from jsonb_array_elements(p_proxies) with ordinality o(v, ord) cross join lateral jsonb_populate_record(null::expense_proxy_items, o.v) x),
  a as (select id, buyer_member_id, for_member_id, coalesce(outside, false) as outside, amount_foreign, amount_twd, coalesce(cash, false) as cash, pos from n),
  b as (select id, buyer_member_id, for_member_id, outside, amount_foreign, amount_twd, cash, sort_order from expense_proxy_items where expense_id = p_expense)
  select not exists ((select * from a except all select * from b) union all (select * from b except all select * from a))
     and not exists (select 1 from n left join expense_proxy_names x on x.item_id = n.id where n.person is not null
                       -- 看不到名字的人送了誰都當成有改，不然可以一個一個猜，猜中的才存得進去
                       and (x.person_id is distinct from n.person::uuid or not can_see_proxy_name(x.item_id, x.typed_by, x.buyer_member_id, x.buyer_user_id)));
$$;

create function public.write_proxy_items(p_expense uuid, p_proxies jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb; k int; i expense_proxy_items; n expense_proxy_names; v_uid uuid := (select auth.uid()); v_person uuid; v_buyer uuid; v_acct uuid; v_sees boolean; p people;
begin
  if jsonb_typeof(p_proxies) is distinct from 'array' or jsonb_array_length(p_proxies) > 50 then raise exception 'bad_proxies' using errcode = '22023'; end if;
  if (select count(*) <> count(distinct (x->>'id')::uuid) from jsonb_array_elements(p_proxies) x)
     or exists (select 1 from expense_proxy_items o join jsonb_array_elements(p_proxies) x on o.id = (x->>'id')::uuid where o.expense_id <> p_expense) then
    raise exception 'bad_proxies' using errcode = '22023'; end if;
  delete from expense_proxy_items o where o.expense_id = p_expense
     and not exists (select 1 from jsonb_array_elements(p_proxies) x where (x->>'id')::uuid = o.id);
  for v, k in select x.v, (x.ord - 1)::int from jsonb_array_elements(p_proxies) with ordinality x(v, ord) loop
    /* 誰看得到名字，要在動這一件之前判斷 */
    n := null; select * into n from expense_proxy_names where item_id = (v->>'id')::uuid;
    v_sees := n.item_id is not null and can_see_proxy_name(n.item_id, n.typed_by, n.buyer_member_id, n.buyer_user_id);
    i := jsonb_populate_record(null::expense_proxy_items, v); v_person := (v->>'person_id')::uuid;
    i.outside := coalesce(i.outside, false);
    if (v_person is not null and not i.outside) or (i.outside and i.for_member_id is not null) then raise exception 'bad_proxies' using errcode = '22023'; end if;
    insert into expense_proxy_items as o (id, expense_id, buyer_member_id, for_member_id, outside, amount_foreign, amount_twd, cash, sort_order)
      values (i.id, p_expense, i.buyer_member_id, i.for_member_id, i.outside, i.amount_foreign, i.amount_twd, coalesce(i.cash, false), k)
      on conflict (id) do update set buyer_member_id = excluded.buyer_member_id, for_member_id = excluded.for_member_id, outside = excluded.outside,
        amount_foreign = excluded.amount_foreign, amount_twd = excluded.amount_twd, cash = excluded.cash, sort_order = excluded.sort_order
      where (o.buyer_member_id, o.for_member_id, o.outside, o.amount_foreign, o.amount_twd, o.cash, o.sort_order)
        is distinct from (excluded.buyer_member_id, excluded.for_member_id, excluded.outside, excluded.amount_foreign, excluded.amount_twd, excluded.cash, excluded.sort_order);
    if not i.outside then delete from expense_proxy_names where item_id = i.id; continue; end if;
    if v_person is null then
      if n.item_id is null then raise exception 'proxy_name' using errcode = '22023'; end if;
      continue;                                                     -- 看不到名字的人改了別的欄位：名字、誰看得到都不動
    end if;
    select coalesce(i.buyer_member_id, e.payer_member_id) into v_buyer from expenses e where e.id = p_expense;
    v_acct := member_account(v_buyer);
    if n.person_id = v_person and v_sees then
      update expense_proxy_names set buyer_member_id = v_buyer, buyer_user_id = v_acct where item_id = i.id and buyer_member_id is distinct from v_buyer;
      continue;
    end if;
    select * into p from people where id = v_person and owner_id = v_uid;          -- 只能挑自己通訊錄的人
    if not found then raise exception 'proxy_person' using errcode = '22023'; end if;
    insert into expense_proxy_names (item_id, person_id, name, emoji, typed_by, buyer_member_id, buyer_user_id) values (i.id, p.id, p.name, p.emoji, v_uid, v_buyer, v_acct)
      on conflict (item_id) do update set person_id = excluded.person_id, name = excluded.name, emoji = excluded.emoji, typed_by = excluded.typed_by, buyer_member_id = excluded.buyer_member_id, buyer_user_id = excluded.buyer_user_id;
  end loop;
end $$;

/* 存完之後整筆再查一次。舊版 App 只改總額或分法時也會走到：代購件還在，對不起來就整次不存 */
create function public.check_proxy_items(p_expense uuid)
returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
declare e expenses; f numeric; t numeric; nf int; nt int;
begin
  select sum(amount_foreign), sum(amount_twd), count(amount_foreign), count(amount_twd) into f, t, nf, nt from expense_proxy_items where expense_id = p_expense having count(*) > 0;
  if not found then return; end if;
  select * into e from expenses where id = p_expense;
  if not exists (select 1 from trips where id = e.trip_id and kind = 'trip') or e.is_sponsor or e.settled_on_spot or e.payer_member_id is null
     or e.expense_type <> 'shared' then
    raise exception 'proxy_conflict' using errcode = '22023'; end if;
  if exists (select 1 from expense_proxy_items i cross join lateral (values (i.buyer_member_id), (i.for_member_id)) x(id)
              where i.expense_id = p_expense and x.id is not null and not exists (select 1 from trip_members m where m.id = x.id and m.trip_id = e.trip_id)) then
    raise exception 'member_not_in_trip' using errcode = '22023'; end if;
  if nf > 0 and nt > 0 then raise exception 'bad_proxies' using errcode = '22023'; end if;
  if (nf > 0 and coalesce(e.foreign_amount, 0) <= 0) or (nt > 0 and coalesce(e.twd_amount, 0) <= 0) then raise exception 'proxy_no_total' using errcode = '22023'; end if;
  if f > e.foreign_amount or t > e.twd_amount then raise exception 'proxy_over' using errcode = '22023'; end if;
end $$;
revoke execute on function public.audit_proxy_item(), public.proxy_shares(uuid), public.expense_proxy_json(uuid), public.proxy_items_same(uuid, jsonb),
  public.write_proxy_items(uuid, jsonb), public.check_proxy_items(uuid) from public, anon, authenticated;

-- 041 的兩支。expense_gate 多回代購件；save_expense 多一個 p_proxies，標 060 的地方才是新的
create or replace function public.expense_gate(p_id uuid, p_create boolean, p_writer uuid, p_seq bigint, p_version integer)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := (select auth.uid()); e public.expenses; s public.expense_saves;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_id is null or p_writer is null or p_seq is null then raise exception 'bad_request' using errcode = '22004'; end if;
  perform pg_advisory_xact_lock(hashtextextended('expense:' || p_id, 0));       -- 還沒有那一列時，FOR UPDATE 鎖不到東西
  select * into e from public.expenses where id = p_id for update;
  if not found then
    if p_create then return null; end if;
    raise exception 'expense_not_found' using errcode = 'P0002';
  end if;
  if not public.can_see_trip(e.trip_id) or (p_create and e.created_by <> v_uid) then
    raise exception 'expense_not_found' using errcode = 'P0002';
  end if;
  if e.deleted_at < public.trip_shared_since(e.trip_id) then raise exception 'expense_not_found' using errcode = 'P0002'; end if;
  select * into s from public.expense_saves where expense_id = p_id and writer = p_writer;
  if found and p_seq < s.seq then return jsonb_build_object('status', 'stale', 'version', e.version, 'seq', s.seq); end if;
  if found and p_seq = s.seq then return jsonb_build_object('status', 'saved', 'version', e.version); end if;
  /* 排在「同一次存檔」後面：存成功但沒等到回應、這時行程被結算了，再送一次要說存好了 */
  perform 1 from public.trips where id = e.trip_id for share;      -- 正在按結算的話等它做完，才不會結算後又混進一筆
  if not public.can_book_trip(e.trip_id) then raise exception 'trip_locked' using errcode = '42501'; end if;
  if p_version is not null and p_version <> e.version and s.version is distinct from e.version then
    return jsonb_build_object('status', case when e.deleted_at is null then 'conflict' else 'deleted' end, 'version', e.version,
      'current', to_jsonb(e) || jsonb_build_object('expense_splits', coalesce(
        (select jsonb_agg(to_jsonb(x) order by x.member_id) from public.expense_splits x where x.expense_id = p_id), '[]'::jsonb),
        'expense_proxy_items', public.expense_proxy_json(p_id)));
  end if;
  return null;
end $$;

drop function public.save_expense(uuid, jsonb, jsonb, boolean, uuid, bigint, integer);
create or replace function public.save_expense(
  p_id uuid, p_row jsonb, p_splits jsonb, p_create boolean, p_writer uuid, p_seq bigint, p_version integer default null,
  p_proxies jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_gate jsonb; v_px boolean; e public.expenses; r public.expenses; v_found boolean; v_same boolean; v_bad text;
  c_cols constant text[] := array['trip_id', 'payer_member_id', 'title', 'category_emoji', 'category_emoji_manual', 'expense_date',
    'foreign_amount', 'twd_amount', 'foreign_pending', 'twd_pending', 'twd_from_rate', 'exchange_rate', 'payment_method', 'payment_label',
    'expense_type', 'individual_member_id', 'split_fill_currency', 'settled_on_spot', 'is_sponsor', 'note', 'card_id'];
begin
  v_gate := public.expense_gate(p_id, p_create, p_writer, p_seq, p_version);
  if v_gate is not null then return v_gate; end if;
  select * into e from public.expenses where id = p_id;
  v_found := found;
  if v_found and e.deleted_at is not null and not p_create then
    return jsonb_build_object('status', 'deleted', 'version', e.version);
  end if;

  /* 前端多送了這裡不認得的欄位：寧可整次失敗，也不要默默少存一欄 */
  select k into v_bad from jsonb_object_keys(p_row) k where k <> all (c_cols) limit 1;
  if v_bad is not null then raise exception 'unknown_field %', v_bad using errcode = '22023'; end if;
  r := jsonb_populate_record(e, p_row);

  if not public.can_see_trip(r.trip_id) then raise exception 'expense_not_found' using errcode = 'P0002'; end if;
  perform 1 from public.trips where id = r.trip_id for share;
  if not public.can_book_trip(r.trip_id) then raise exception 'trip_locked' using errcode = '42501'; end if;
  if v_found and r.trip_id <> e.trip_id and exists (       -- 只有帳單會換月份；旅遊的帳不能搬到別趟
       select 1 from public.trips t where t.id in (r.trip_id, e.trip_id) and t.kind <> 'statement') then
    raise exception 'wrong_trip' using errcode = '22023';
  end if;
  if r.card_id is not null and not exists (
       select 1 from public.cards c join public.trips t on t.owner_id = c.owner_id where c.id = r.card_id and t.id = r.trip_id) then
    raise exception 'wrong_card' using errcode = '22023';
  end if;

  /* 卡片是開行程的人的，旅伴不能把帳掛上去；原本就掛著的可以留 */
  if r.card_id is not null and r.card_id is distinct from e.card_id and not public.can_access_trip(r.trip_id) then
    raise exception 'wrong_card' using errcode = '22023';
  end if;

  if jsonb_typeof(p_splits) is distinct from 'array' then raise exception 'bad_request' using errcode = '22004'; end if;
  /* 沒有人分的帳：錢算進付款人付出、卻沒有人要還 */
  if r.expense_type <> 'personal' and not exists (
       select 1 from jsonb_array_elements(p_splits) s where (s->>'is_participating')::boolean) then
    raise exception 'no_splits' using errcode = '22023';
  end if;
  if (select count(*) <> count(distinct (s->>'member_id')::uuid) from jsonb_array_elements(p_splits) s) then
    raise exception 'bad_splits' using errcode = '22023';
  end if;
  if exists (select 1 from (select r.payer_member_id as id union all select r.individual_member_id
                            union all select (s->>'member_id')::uuid from jsonb_array_elements(p_splits) s) x
              where x.id is not null
                and not exists (select 1 from public.trip_members m where m.id = x.id and m.trip_id = r.trip_id)) then
    raise exception 'member_not_in_trip' using errcode = '22023';
  end if;

  /* 分帳一樣就不動它：原樣再存一次，版本不變、操作紀錄也不會多一批 */
  select v_found and not exists (
      (select member_id, is_participating, split_amount, split_amount_foreign, split_pending from public.expense_splits where expense_id = p_id
       except all select member_id, is_participating, split_amount, split_amount_foreign, split_pending from jsonb_populate_recordset(null::public.expense_splits, p_splits))
      union all
      (select member_id, is_participating, split_amount, split_amount_foreign, split_pending from jsonb_populate_recordset(null::public.expense_splits, p_splits)
       except all select member_id, is_participating, split_amount, split_amount_foreign, split_pending from public.expense_splits where expense_id = p_id))
    into v_same;

  /* 060：有沒有動到代購件。沒送（舊版 App）就一件都不動 */
  v_px := p_proxies is not null and not public.proxy_items_same(p_id, p_proxies);

  if v_found then
    perform set_config('tripay.touch', case when v_same and not v_px then '' else p_id::text end, true);
    update public.expenses set
      trip_id = r.trip_id, payer_member_id = r.payer_member_id, title = r.title, category_emoji = r.category_emoji,
      category_emoji_manual = r.category_emoji_manual, expense_date = r.expense_date, foreign_amount = r.foreign_amount,
      twd_amount = r.twd_amount, foreign_pending = r.foreign_pending, twd_pending = r.twd_pending, twd_from_rate = r.twd_from_rate,
      exchange_rate = r.exchange_rate, payment_method = r.payment_method, payment_label = r.payment_label, expense_type = r.expense_type,
      individual_member_id = r.individual_member_id, split_fill_currency = r.split_fill_currency, settled_on_spot = r.settled_on_spot,
      is_sponsor = r.is_sponsor, note = r.note, card_id = r.card_id, deleted_at = null
     where id = p_id;
  else
    insert into public.expenses (id, created_by, trip_id, payer_member_id, title, category_emoji, category_emoji_manual, expense_date,
      foreign_amount, twd_amount, foreign_pending, twd_pending, twd_from_rate, exchange_rate, payment_method, payment_label,
      expense_type, individual_member_id, split_fill_currency, settled_on_spot, is_sponsor, note, card_id)
    values (p_id, (select auth.uid()), r.trip_id, r.payer_member_id, r.title, r.category_emoji, r.category_emoji_manual, r.expense_date,
      r.foreign_amount, r.twd_amount, r.foreign_pending, r.twd_pending, r.twd_from_rate, r.exchange_rate, r.payment_method, r.payment_label,
      r.expense_type, r.individual_member_id, r.split_fill_currency, r.settled_on_spot, r.is_sponsor, r.note, r.card_id);
  end if;
  if not v_same then
    delete from public.expense_splits where expense_id = p_id;
    insert into public.expense_splits (id, expense_id, member_id, is_participating, split_amount, split_amount_foreign, split_pending)
    select coalesce(s.id, gen_random_uuid()), p_id, s.member_id, s.is_participating, s.split_amount, s.split_amount_foreign, s.split_pending
      from jsonb_populate_recordset(null::public.expense_splits, p_splits) s;
  end if;
  if v_px then perform public.write_proxy_items(p_id, p_proxies); end if;
  perform public.check_proxy_items(p_id);          -- 舊版 App 改了總額、分法也要查：代購件還在
  return public.expense_done(p_id, p_writer, p_seq);
end $$;
revoke execute on function public.save_expense(uuid, jsonb, jsonb, boolean, uuid, bigint, integer, jsonb) from public, anon;
grant  execute on function public.save_expense(uuid, jsonb, jsonb, boolean, uuid, bigint, integer, jsonb) to authenticated;

-- ── 5. 還沒結的帳 ────────────────────────────────────────────────────────────
/* 我幫沒同行的人買的，每人每筆還差多少。left 正＝要給我，負＝收過的要退，空的＝台幣或金額還沒填
   member_id＝日常裡的同一位（通訊錄同一個人，或同一個帳號）；只有名字一樣不算 */
create function public.proxy_dues()
returns table (person_id uuid, name text, emoji text, member_id uuid, expense_id uuid, trip_id uuid, trip text, title text, on_date date,
               currency text, frn numeric, share int, got int, owed int, gone boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  with me as (select (select auth.uid()) as uid), mine as (
    select n.person_id, i.expense_id, sum(s.twd)::int as share, sum(s.frn) as frn, max(n.name) as name, max(n.emoji) as emoji
      from me join trip_members m on true join trips t on t.id = m.trip_id and t.kind = 'trip' and me.uid = coalesce(m.user_id, case when m.id = t.owner_member_id then t.owner_id end)
      join expenses e on e.trip_id = t.id and e.deleted_at is null
      join expense_proxy_items i on i.expense_id = e.id and i.outside and not i.cash and coalesce(i.buyer_member_id, e.payer_member_id) = m.id
      join expense_proxy_names n on n.item_id = i.id and (n.typed_by = me.uid or (n.buyer_member_id = m.id and coalesce(n.buyer_user_id, m.user_id) = me.uid))
      join lateral proxy_shares(e.id) s on s.item_id = i.id
     group by n.person_id, i.expense_id
  ), paid as (
    select p.person_id, p.expense_id, sum(p.got)::int as got, sum(p.off)::int as off, sum(p.off_back)::int as off_back, max(s.person_name) as name, max(s.person_emoji) as emoji
      from proxy_payments p join proxy_settlements s on s.id = p.settlement_id where p.user_id = (select uid from me) and p.expense_id is not null
     group by p.person_id, p.expense_id
  ), j as (
    select coalesce(a.person_id, b.person_id) as person_id, coalesce(a.expense_id, b.expense_id) as expense_id, a.frn, a.person_id is null as gone,
           case when a.person_id is null then 0 else a.share end as share, coalesce(b.got, 0) as got, coalesce(b.off, 0) as off, coalesce(b.off_back, 0) as off_back,
           coalesce(a.name, b.name) as name, coalesce(a.emoji, b.emoji) as emoji
      from mine a full join paid b on b.person_id = a.person_id and b.expense_id = a.expense_id
  )
  select j.person_id, coalesce(p.name, j.name), coalesce(p.emoji, j.emoji),
         (select h.id from household_members h where h.household_id = my_household_id() and h.id <> my_household_member_id()
             and (h.person_id = j.person_id or p.account_id in (h.user_id, h.known_user_id)) order by (h.user_id is null), h.sort_order, h.id limit 1),
         j.expense_id, e.trip_id, t.name, e.title, e.expense_date, t.currency::text, j.frn, j.share, j.got,
         case when j.share is null then null when j.share > j.got then greatest(0, j.share - j.got - j.off) else least(0, j.share - j.got + j.off_back) end, j.gone
    from j join expenses e on e.id = j.expense_id join trips t on t.id = e.trip_id
    left join people p on p.id = j.person_id and p.owner_id = (select uid from me);
$$;

/* 畫面用：只給還沒結的 */
create function public.my_proxy_dues()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('person_id', d.person_id, 'name', d.name, 'emoji', d.emoji, 'member_id', d.member_id, 'expense_id', d.expense_id,
           'trip_id', d.trip_id, 'trip', d.trip, 'title', d.title, 'date', d.on_date, 'currency', d.currency, 'foreign', round(d.frn, 2),
           'got', d.got, 'left', d.owed, 'gone', d.gone) order by d.on_date, d.expense_id), '[]'::jsonb)
    from proxy_dues() d where d.owed is distinct from 0;
$$;

/* 記下這次收了哪幾筆。p_items：[{expense_id, left, repaid, waived}]，都是我的角度：正＝對方給我
   left 是畫面上看到的，跟現在算的不一樣就擋下。只給另外兩支函式用 */
create function public.take_proxies(p_member uuid, p_person uuid, p_on date, p_items jsonb, p_home uuid, p_new_id uuid)
returns table (total bigint, gain bigint) language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := (select auth.uid()); r record; d record; v_id uuid; v_ps jsonb := '{}'; v_now jsonb;
begin
  total := 0; gain := 0;
  if jsonb_array_length(p_items) = 0 then return next; return; end if;
  perform pg_advisory_xact_lock(hashtextextended('proxy:' || v_uid, 0));
  if (select count(*) <> count(distinct (x->>'expense_id') || coalesce(p_person::text, x->>'person_id', '')) from jsonb_array_elements(p_items) x) then raise exception 'bad items' using errcode = 'HH003'; end if;
  perform 1 from expenses where id in (select (x->>'expense_id')::uuid from jsonb_array_elements(p_items) x) order by id for share;      -- 有人正在改金額：等他改完再比
  select jsonb_agg(to_jsonb(q)) into v_now from proxy_dues() q;
  for r in select (x->>'expense_id')::uuid expense_id, coalesce(p_person, (x->>'person_id')::uuid) person_id, (x->>'left')::int l, (x->>'repaid')::int repaid, coalesce((x->>'waived')::int, 0) waived
             from jsonb_array_elements(p_items) x order by 2, 1 loop
    select * into d from jsonb_to_recordset(coalesce(v_now, '[]')) q(person_id uuid, name text, emoji text, member_id uuid, expense_id uuid, title text, on_date date, owed int) where q.expense_id = r.expense_id and q.person_id = r.person_id
       and (p_member is null or q.member_id = p_member);
    if not found or d.owed is null or d.owed = 0 or d.owed is distinct from r.l then raise exception 'changed' using errcode = 'HH001'; end if;
    -- 說了不用補（或不用找）就要剛好補平；方向也不能反過來
    if r.repaid is null or r.repaid * sign(d.owed) < 0 or (r.waived <> 0 and r.repaid + r.waived <> d.owed) then raise exception 'bad items' using errcode = 'HH003'; end if;
    continue when r.repaid = 0 and r.waived = 0;
    /* 日常的同一位可能對到通訊錄兩個人：各記一張 */
    v_id := (v_ps->>r.person_id::text)::uuid;
    if v_id is null then
      v_id := case when v_ps = '{}' and p_new_id is not null then p_new_id else gen_random_uuid() end;
      insert into proxy_settlements (id, user_id, person_id, person_name, person_emoji, amount, settled_on, household_settlement_id)
        values (v_id, v_uid, r.person_id, d.name, d.emoji, 0, p_on, p_home);
      v_ps := v_ps || jsonb_build_object(r.person_id, v_id);
    end if;
    insert into proxy_payments (settlement_id, user_id, person_id, expense_id, title, expense_date, got, off, off_back)
      values (v_id, v_uid, r.person_id, r.expense_id, d.title, d.on_date, r.repaid, greatest(0, r.waived), greatest(0, -r.waived));
    update proxy_settlements set amount = amount + r.repaid where id = v_id;
    total := total + r.repaid; gain := gain - r.waived;
  end loop;
  return next;
end $$;

/* 沒有日常帳本、或這個人不在日常裡：單獨結代購。p_amount 正＝對方給我。
   這裡不擋「少退的不用補」：對方沒有帳號，只有我能照他說的記 */
create function public.settle_proxy(p_person uuid, p_amount int, p_on date, p_items jsonb, p_new_id uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare r record;
begin
  if (select auth.uid()) is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if p_person is null or p_new_id is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'no items' using errcode = 'HH003'; end if;
  perform pg_advisory_xact_lock(hashtextextended('proxy:' || (select auth.uid()), 0));
  if exists (select 1 from proxy_settlements where id = p_new_id) then          -- 同一次送了兩遍
    if exists (select 1 from proxy_settlements where id = p_new_id and user_id = (select auth.uid()) and person_id = p_person and amount = p_amount) then return p_new_id; end if;
    raise exception 'changed' using errcode = 'HH001';
  end if;
  select * into r from take_proxies(null, p_person, p_on, p_items, null, p_new_id);
  if r.total <> p_amount then raise exception 'sum mismatch' using errcode = 'HH003'; end if;
  return p_new_id;
end $$;

create function public.undo_proxy_settlement(p_settlement uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from proxy_settlements where id = p_settlement and user_id = (select auth.uid()) and household_settlement_id is null;
  if not found then raise exception 'not yours' using errcode = '42501'; end if;
end $$;

revoke execute on function public.proxy_dues(), public.take_proxies(uuid, uuid, date, jsonb, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.my_proxy_dues(), public.settle_proxy(uuid, int, date, jsonb, uuid), public.undo_proxy_settlement(uuid) from public, anon;
grant  execute on function public.my_proxy_dues(), public.settle_proxy(uuid, int, date, jsonb, uuid), public.undo_proxy_settlement(uuid) to authenticated;

-- 051 的兩支，標 060 的地方才是新的
drop function public.settle_household(uuid, int, date, jsonb, uuid, jsonb);
create or replace function public.settle_household(p_other uuid, p_amount int, p_on date, p_items jsonb, p_new_id uuid default gen_random_uuid(),
  p_trips jsonb default '[]', p_proxies jsonb default '[]')
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_me uuid := my_household_member_id(); v_home uuid := my_household_id(); v_id uuid; v_sum bigint := 0; v_gain bigint := 0;
  r record; v_payer uuid; v_debtor uuid; v_left int;
  v_mine household_members; v_theirs household_members; t trips; v_a uuid; v_b uuid;
begin
  if v_me is null or p_other = v_me
     or not exists (select 1 from household_members where id = p_other and household_id = v_home) then
    raise exception 'not yours' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_typeof(p_trips) is distinct from 'array'
     or jsonb_typeof(p_proxies) is distinct from 'array'
     or jsonb_array_length(p_items) + jsonb_array_length(p_trips) + jsonb_array_length(p_proxies) = 0 then
    raise exception 'no items' using errcode = 'HH003'; end if;
  insert into household_settlements (id, household_id, from_member_id, to_member_id, amount, settled_on, created_by)
    values (p_new_id, v_home, case when p_amount >= 0 then p_other else v_me end, case when p_amount >= 0 then v_me else p_other end,
            abs(p_amount), p_on, auth.uid()) on conflict (id) do nothing returning id into v_id;
  if v_id is null then                           -- 同一次結清送了兩次；金額不一樣就不是同一次
    if exists (select 1 from household_settlements where id = p_new_id and created_by = auth.uid()
                and p_other in (from_member_id, to_member_id) and amount = abs(p_amount)) then return p_new_id; end if;
    raise exception 'changed' using errcode = 'HH001'; end if;
  -- ── 旅遊和副卡（051）：先鎖行程再鎖日常的帳。金額都是「我」的角度，正＝對方給我 ──
  select * into v_mine from household_members where id = v_me;
  select * into v_theirs from household_members where id = p_other;
  perform 1 from trips where id in (select (x->>'trip_id')::uuid from jsonb_array_elements(p_trips) x) order by id for update;
  for r in select (x->>'trip_id')::uuid trip_id, (x->>'left')::int l, (x->>'repaid')::int repaid, coalesce((x->>'waived')::int, 0) waived
             from jsonb_array_elements(p_trips) x order by 1 loop
    select * into t from trips where id = r.trip_id;
    if not found or not household_trip_visible(t) then raise exception 'changed' using errcode = 'HH001'; end if;
    v_a := household_trip_member(v_mine, t); v_b := household_trip_member(v_theirs, t);
    -- 開行程的人可能正好在行程那邊按「標記付清」：等他按完再看
    perform 1 from settlement_items i join settlements s on s.id = i.settlement_id
      where s.trip_id = t.id and i.from_member_id in (v_a, v_b) and i.to_member_id in (v_a, v_b) order by i.id for update of i;
    v_left := (select q.owed from household_trip_state(t.id, v_a, v_b) q);
    if v_left is null or v_left = 0 or v_left is distinct from r.l then raise exception 'changed' using errcode = 'HH001'; end if;
    if r.repaid is null then raise exception 'bad trip' using errcode = 'HH003'; end if;
    continue when r.repaid = 0 and r.waived = 0;
    insert into household_settlement_trips (settlement_id, trip_id, from_member_id, to_member_id, name, kind, on_date, dir, repaid, waived)
      values (v_id, t.id, case when v_left > 0 then v_b else v_a end, case when v_left > 0 then v_a else v_b end, t.name, t.kind, t.end_date,
              case when (v_left > 0) = (p_amount >= 0) then 1 else -1 end, sign(v_left) * r.repaid, sign(v_left) * r.waived);
    update settlement_items i set is_cleared = true, cleared_at = now(), via_household = true
     where not i.is_cleared and i.from_member_id in (v_a, v_b) and i.to_member_id in (v_a, v_b)
       and i.settlement_id = (select s.id from settlements s where s.trip_id = t.id and s.status = 'confirmed' order by s.created_at desc, s.id desc limit 1);
    v_sum := v_sum + r.repaid;
    v_gain := v_gain - r.waived;
  end loop;
  for r in select (x->>'entry_id')::uuid entry_id, (x->>'left')::int as l, (x->>'repaid')::int repaid,
                  coalesce((x->>'waived')::int, 0) waived
             from jsonb_array_elements(p_items) x order by 1 loop
    select payer_member_id into v_payer from household_entries where id = r.entry_id and deleted_at is null for update;
    v_debtor := case when v_payer = v_me then p_other when v_payer = p_other then v_me end;
    if v_debtor is null then raise exception 'changed' using errcode = 'HH001'; end if;
    select amount - repaid - waived into v_left from household_shares
      where entry_id = r.entry_id and member_id = v_debtor for update;
    if v_left is distinct from r.l then raise exception 'changed' using errcode = 'HH001'; end if;
    continue when r.repaid = 0 and r.waived = 0;   -- 這次沒還到，不算結清過
    update household_shares set repaid = repaid + r.repaid, waived = waived + r.waived
      where entry_id = r.entry_id and member_id = v_debtor;
    update household_entries set updated_at = clock_timestamp(), updated_by = auth.uid() where id = r.entry_id;
    insert into household_settlement_items (settlement_id, entry_id, member_id, repaid, waived)
      values (v_id, r.entry_id, v_debtor, r.repaid, r.waived);
    v_sum := v_sum + case when v_debtor = p_other then r.repaid else -r.repaid end;
    v_gain := v_gain + case when v_debtor = p_other then -r.waived else r.waived end;
  end loop;
  -- ── 代購（060）：我幫這個人買的，跟上面的一起轉
  for r in select * from take_proxies(p_other, null, p_on, p_proxies, v_id, null) loop
    v_sum := v_sum + r.total;
    v_gain := v_gain + r.gain;
  end loop;
  -- 自己佔便宜的零頭最多 10 元，更多要由吃虧的那一位來說不用補
  if v_gain > 10 then raise exception 'waive only by creditor' using errcode = 'HH003'; end if;
  if v_sum <> p_amount then raise exception 'sum mismatch' using errcode = 'HH003'; end if;
  return v_id;
end $$;
revoke execute on function public.settle_household(uuid, int, date, jsonb, uuid, jsonb, jsonb) from public, anon;
grant  execute on function public.settle_household(uuid, int, date, jsonb, uuid, jsonb, jsonb) to authenticated;

create or replace function public.unlink_household_member(p_member uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_home uuid; v_uid uuid; v_new uuid; v_me uuid; v_entries uuid[]; v_settles uuid[]; m household_members; st household_settlements; v_half uuid; v_sum int;
  v_peer household_members; v_name text; k int;
begin
  select h.id into v_home from households h join household_members x on x.household_id = h.id
   where x.id = p_member and h.owner_id = (select auth.uid()) for update of h;
  if v_home is null then return false; end if;
  select * into m from household_members where id = p_member for update;
  v_uid := m.user_id;
  if v_uid = auth.uid() then return false; end if;              -- 開家的人不能把自己拿掉
  delete from household_invites where member_id = p_member;     -- 還沒用掉的連結一起作廢
  if v_uid is null then return true; end if;                    -- 已經解除過
  perform pg_advisory_xact_lock(hashtextextended('household:' || v_uid, 0));

  -- 只有他看得到的帳：有他、而且沒有別的帳號在裡面。留著的話，之後連上別的帳號就會被看光
  select array_agg(e.id) into v_entries from household_entries e where e.household_id = v_home
     and exists (select 1 from household_shares s where s.entry_id = e.id and s.member_id = p_member)
     and not exists (select 1 from household_shares s join household_members o on o.id = s.member_id
                      where s.entry_id = e.id and o.user_id is not null and o.id <> p_member);
  v_entries := coalesce(v_entries, '{}');
  -- 一次結清裡，有的帳跟著走、有的留下：拆成兩張，各自的金額照自己的明細加總
  for st in select x.* from household_settlements x where x.household_id = v_home and p_member in (x.from_member_id, x.to_member_id)
             -- 051：旅遊和副卡那幾行跟著他走；對方有帳號的那張兩個人都看得到，不拆
             and (exists (select 1 from household_settlement_items i where i.settlement_id = x.id and i.entry_id = any (v_entries))
               or exists (select 1 from household_settlement_trips i where i.settlement_id = x.id)
               or exists (select 1 from proxy_settlements i where i.household_settlement_id = x.id))      -- 060：代購是他收的，也跟著他走
             and not exists (select 1 from household_members o where o.id in (x.from_member_id, x.to_member_id) and o.user_id is not null and o.id <> p_member)
             and exists (select 1 from household_settlement_items i where i.settlement_id = x.id and i.entry_id <> all (v_entries)) loop
    insert into household_settlements (household_id, from_member_id, to_member_id, amount, settled_on, created_by, created_at)
      values (v_home, st.from_member_id, st.to_member_id, 0, st.settled_on, st.created_by, st.created_at) returning id into v_half;
    update household_settlement_items set settlement_id = v_half where settlement_id = st.id and entry_id = any (v_entries);
    update household_settlement_trips set settlement_id = v_half where settlement_id = st.id;
    update proxy_settlements set household_settlement_id = v_half where household_settlement_id = st.id;
    for v_half in select unnest(array[v_half, st.id]) loop
      select coalesce(sum(case when i.member_id = st.from_member_id then i.repaid else -i.repaid end), 0) into v_sum
        from household_settlement_items i where i.settlement_id = v_half;
      v_sum := v_sum + coalesce((select sum(i.dir * i.repaid) from household_settlement_trips i where i.settlement_id = v_half), 0)
                     + coalesce((select sum(case when i.user_id = v_uid and st.to_member_id = p_member then i.amount else -i.amount end)
                                   from proxy_settlements i where i.household_settlement_id = v_half), 0);
      if v_sum < 0 then update household_settlement_trips set dir = -dir where settlement_id = v_half; end if;     -- 下面會把誰給誰對調
      update household_settlements set amount = abs(v_sum), from_member_id = case when v_sum < 0 then st.to_member_id else st.from_member_id end,
             to_member_id = case when v_sum < 0 then st.from_member_id else st.to_member_id end where id = v_half;
    end loop;
  end loop;
  -- 結清紀錄：對方沒有帳號，而且裡面的每一筆都跟著走的才搬
  select array_agg(s.id) into v_settles from household_settlements s where s.household_id = v_home
     and p_member in (s.from_member_id, s.to_member_id)
     and not exists (select 1 from household_members o where o.id in (s.from_member_id, s.to_member_id) and o.user_id is not null and o.id <> p_member)
     and not exists (select 1 from household_settlement_items i where i.settlement_id = s.id and i.entry_id <> all (v_entries));

  -- 051：從原本那個家開始記的那天算起，不然他之前的旅遊會全部變成「開始記日常之前的」
  insert into households (owner_id, created_at) select v_uid, h.created_at from households h where h.id = v_home on conflict (owner_id) do update set owner_id = excluded.owner_id returning id into v_new;
  insert into household_members (household_id, name, emoji, sort_order) values (v_new, m.name, m.emoji, 0) returning id into v_me;
  perform household_move(v_entries, coalesce(v_settles, '{}'), v_new, p_member, v_me, v_uid);
  update household_members set user_id = null, known_user_id = v_uid where id = p_member;
  update household_members set user_id = v_uid where id = v_me;
  -- 051：一起結過旅遊的家人，他那邊也留一列。之後那一趟改帳，差額兩邊的日常都接得住
  for v_peer in select * from household_members x where x.household_id = v_home and x.id <> p_member and x.user_id is not null
             and not exists (select 1 from household_members y where y.household_id = v_new and x.user_id in (y.user_id, y.known_user_id))
             and exists (select 1 from household_settlements s join household_settlement_trips g on g.settlement_id = s.id
                          where p_member in (s.from_member_id, s.to_member_id) and x.id in (s.from_member_id, s.to_member_id))
           order by x.sort_order, x.id loop
    v_name := v_peer.name; k := 1;
    while exists (select 1 from household_members where household_id = v_new and name = v_name) loop
      k := k + 1; v_name := left(v_peer.name, 36) || ' ' || k;
    end loop;
    insert into household_members (household_id, name, emoji, known_user_id, brought_by, sort_order)
      values (v_new, v_name, v_peer.emoji, v_peer.user_id, v_uid, (select coalesce(max(sort_order), 0) + 1 from household_members where household_id = v_new));
  end loop;
  return true;
end $$;

create or replace function public.undo_household_settlement(p_settlement uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int; v_items int;
begin
  -- 051：先鎖行程，順序跟刪行程一樣，同時按才不會互卡
  perform 1 from trips where id in (select trip_id from household_settlement_trips where settlement_id = p_settlement) order by id for update;
  perform 1 from household_settlements where id = p_settlement
     and my_household_member_id() in (from_member_id, to_member_id) for update;
  if not found then raise exception 'not yours' using errcode = '42501'; end if;
  -- 旅遊和副卡（051）：拿掉這次付的。兩個人在這一趟都沒有別次了，行程那邊就變回還沒付清
  -- 060：最近一次只算差額（補過代購）的那一趟，只有最近那次變回還沒：更早的已經從差額裡扣掉了，留在日常這邊算
  with gone as (delete from household_settlement_trips where settlement_id = p_settlement returning *)
  update settlement_items i set is_cleared = false, cleared_at = null, via_household = false
    from gone g, settlements s
   where s.trip_id = g.trip_id and i.settlement_id = s.id and i.via_household
     and coalesce((select not x.carries or x.id = s.id from settlements x where x.trip_id = g.trip_id and x.status = 'confirmed' order by x.created_at desc, x.id desc limit 1), true)
     and i.from_member_id in (g.from_member_id, g.to_member_id) and i.to_member_id in (g.from_member_id, g.to_member_id)
     and not exists (select 1 from household_settlement_trips h where h.trip_id = g.trip_id and h.settlement_id <> p_settlement
                      and h.from_member_id in (g.from_member_id, g.to_member_id) and h.to_member_id in (g.from_member_id, g.to_member_id));
  -- 先鎖帳再動分攤，順序跟記帳一樣，兩邊同時按才不會互卡
  perform 1 from household_entries where id in (select entry_id from household_settlement_items where settlement_id = p_settlement)
    order by id for update;
  select count(*) into v_items from household_settlement_items where settlement_id = p_settlement;
  update household_shares s set repaid = s.repaid - i.repaid, waived = s.waived - i.waived
    from household_settlement_items i
   where i.settlement_id = p_settlement and s.entry_id = i.entry_id and s.member_id = i.member_id;
  get diagnostics v_n = row_count;
  if v_n <> v_items then raise exception 'undo mismatch' using errcode = 'HH003'; end if;
  update household_entries e set updated_at = clock_timestamp(), updated_by = auth.uid()
    from household_settlement_items i where i.settlement_id = p_settlement and e.id = i.entry_id;
  delete from household_settlements where id = p_settlement;
end $$;
create or replace function public.remove_household_member(p_member uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from household_members where id = p_member and household_id = my_household_id()) then
    raise exception 'not yours' using errcode = '42501'; end if;
  if exists (select 1 from household_members where id = p_member and user_id is not null)
     or exists (select 1 from household_shares where member_id = p_member)
     or exists (select 1 from household_settlements where p_member in (from_member_id, to_member_id)) then     -- 051：只結過旅遊的也算有帳
    raise exception 'member in use' using errcode = 'HH002'; end if;
  -- 051：在日常付過、還有差額的旅遊，拿掉這個人就沒地方結了
  if exists (select 1 from jsonb_array_elements(household_trip_dues()) d join trips t on t.id = (d->>'trip_id')::uuid
              join household_members m on m.id = p_member
              where (d->>'member_id')::uuid = p_member
                and (exists (select 1 from household_settlement_trips g where g.trip_id = t.id and household_trip_member(m, t) in (g.from_member_id, g.to_member_id))
                  -- 060：改回還沒、但行程那邊已經從差額裡扣掉的那一段，也只剩日常這裡看得到
                  or exists (select 1 from settlement_items i join settlements s on s.id = i.settlement_id
                              where s.trip_id = t.id and i.via_household and household_trip_member(m, t) in (i.from_member_id, i.to_member_id)))) then
    raise exception 'member in use' using errcode = 'HH002'; end if;
  delete from household_members where id = p_member;
  if not found then raise exception 'nothing deleted' using errcode = 'HH003'; end if;
end $$;

create or replace function public.household_trip_state(p_trip uuid, p_a uuid, p_b uuid)
returns table (settled_at timestamptz, times int, amount int, paid int, owed int)
language sql stable security definer set search_path = public, pg_temp as $$
  with cur as (
    select s.id, s.created_at, s.settled_at, s.carries from settlements s join trips t on t.id = s.trip_id
     where s.trip_id = p_trip and s.status = 'confirmed' and t.status in ('settled', 'archived')
     order by s.created_at desc, s.id desc limit 1
  ), it as (
    select s.id, s.created_at, sum(case when i.from_member_id = p_b then i.amount else -i.amount end)::int as v,
           bool_and(i.is_cleared) as ticked, bool_or(i.via_household) as via
      from settlement_items i join settlements s on s.id = i.settlement_id
     where s.trip_id = p_trip and s.status = 'confirmed' and i.from_member_id in (p_a, p_b) and i.to_member_id in (p_a, p_b)
     group by s.id
  ), h as (
    select count(*)::int as n, coalesce(sum(case when x.from_member_id = p_b then x.repaid + x.waived else -x.repaid - x.waived end), 0)::int as v
      from household_settlement_trips x where x.trip_id = p_trip and x.from_member_id in (p_a, p_b) and x.to_member_id in (p_a, p_b)
  ), o as (
    -- 更早那次結算在行程裡標過付清：標的時候那一筆就是全部付完，所以只看最近一次，不能每次相加
    select it.v from it, h where it.ticked and (not it.via or h.n = 0)
       and it.created_at < coalesce((select created_at from cur), 'infinity') order by it.created_at desc limit 1
  ), b as (
    -- 060：最近一次「全額算」而且付清的那次。之後的都是差額，要從它開始加
    select it.* from it join settlements s on s.id = it.id, cur where it.ticked and not s.carries and it.created_at < cur.created_at order by it.created_at desc limit 1
  ), c as (
    -- 060：這次結算只算差額（carries）。前面在日常一起結的，那一次說的金額要加回來，再扣日常真的付了多少；
    -- 在行程裡標過付清的，算差額時已經扣掉了，這裡不再出現。全額那次在日常結的時候，已經扣過更早在行程裡付的
    select coalesce((select sum(it.v) from it, cur where it.ticked and it.via and it.created_at < cur.created_at
                        and it.created_at >= coalesce((select created_at from b), '-infinity')), 0)::int
         - coalesce((select it.v from it, b where b.via and it.ticked and not it.via and it.created_at < b.created_at order by it.created_at desc limit 1), 0) as via
  ), z as (
    select coalesce((select it.v from it join cur on cur.id = it.id), 0) as v,
           coalesce((select it.ticked from it join cur on cur.id = it.id), true) as ticked, coalesce((select v from o), 0) as before
  )
  select (select settled_at from cur), h.n, z.v, z.before + h.v,
         case when not exists (select 1 from cur) then null
              when (select carries from cur) then                  -- 060
                (case when z.ticked and not coalesce((select it.via from it join cur on cur.id = it.id), true) then 0 else z.v end) + c.via - h.v
              when h.n > 0 then z.v - z.before - h.v          -- 結過的，差額歸日常管
              when not exists (select 1 from it join cur on cur.id = it.id) then -z.before     -- 這次沒有他們的帳了，之前付的要還
              when z.ticked then 0                            -- 行程裡標過付清，或兩個人之間本來就沒有
              else z.v - z.before end
    from z, h, c;
$$;

-- 051 的那支，多了：在日常結過、後來改回還沒的。最近一次只算差額的行程，那一段已經從差額裡扣掉了，
-- 行程頁的轉帳看不到，不提醒就會少給或多給。undone＝日常那邊現在一次都沒結
create or replace function public.trip_household_paid(p_trip uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('from', q.b, 'to', q.a, 'paid', case when s.times > 0 then s.paid else 0 end, 'left', s.owed,
           'undone', s.times = 0) order by q.a, q.b), '[]'::jsonb)
    from (select distinct least(h.from_member_id, h.to_member_id) as a, greatest(h.from_member_id, h.to_member_id) as b
            from household_settlement_trips h where h.trip_id = p_trip and h.from_member_id is not null and h.to_member_id is not null and can_see_trip(p_trip)
          union
          select least(i.from_member_id, i.to_member_id), greatest(i.from_member_id, i.to_member_id)
            from settlement_items i join settlements s on s.id = i.settlement_id
           where s.trip_id = p_trip and s.status = 'confirmed' and i.via_household and can_see_trip(p_trip)
             and (select x.carries from settlements x where x.trip_id = p_trip and x.status = 'confirmed' order by x.created_at desc, x.id desc limit 1)) q
   cross join lateral household_trip_state(p_trip, q.a, q.b) s;
$$;

-- 053 的那支，「有份」多算一種：幫忙買的人、東西是買給他的人，不在分攤裡也算
create or replace function public.household_trip_dues()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('member_id', q.member_id, 'trip_id', q.id, 'name', q.name, 'kind', q.kind, 'date', q.end_date,
           'mine', q.mine, 'left', q.owed, 'amount', q.amount, 'paid', q.paid, 'old', q.old) order by q.end_date desc, q.id), '[]'::jsonb)
    from (
      select o.id as member_id, t.id, t.name, t.kind, t.end_date, can_see_trip(t.id) as mine, s.owed, s.amount, s.paid,
             (s.owed is not null and s.times = 0 and s.settled_at < home.created_at) as old
        from household_members me
        join households home on home.id = me.household_id
        join household_members o on o.household_id = me.household_id and o.id <> me.id
        join trips t on t.owner_id = me.user_id or t.id in (select m.trip_id from trip_members m left join people p on p.id = m.person_id
                                                            where me.user_id in (m.user_id, p.account_id))
       cross join lateral (select household_trip_member(me, t) as a, household_trip_member(o, t) as b) x
       cross join lateral household_trip_state(t.id, x.a, x.b) s
       where me.user_id = (select auth.uid()) and x.a <> x.b and household_trip_visible(t)
         and (s.owed <> 0 or (s.owed is null and s.paid <> 0)     -- 付過的還是要列
              -- 兩個人都有份就列，不必在同一筆：結算會跨筆互抵，甲欠乙、乙欠丙會變成甲直接給丙
              or (s.owed is null and exists (select 1 from expenses e where e.trip_id = t.id and e.deleted_at is null and not e.settled_on_spot
                    and (e.payer_member_id = x.a or exists (select 1 from expense_splits p where p.expense_id = e.id and p.member_id = x.a and p.is_participating)
                      or exists (select 1 from expense_proxy_items i where i.expense_id = e.id and x.a in (i.buyer_member_id, i.for_member_id))))
                  and exists (select 1 from expenses e where e.trip_id = t.id and e.deleted_at is null and not e.settled_on_spot
                    and (e.payer_member_id = x.b or exists (select 1 from expense_splits p where p.expense_id = e.id and p.member_id = x.b and p.is_participating)
                      or exists (select 1 from expense_proxy_items i where i.expense_id = e.id and x.b in (i.buyer_member_id, i.for_member_id))))))) q;
$$;

-- ── 6. 分享頁（013）與後台（018）讀得到代購件，才算得出一樣的數字 ────────────
create or replace function public.get_shared_trip(p_token text)
returns jsonb language sql security definer set search_path = public, pg_temp stable as $$
  with t as (
    select * from public.trips
    where share_token is not null and share_token <> '' and share_token = p_token
    limit 1
  )
  select case when not exists (select 1 from t) then null::jsonb else jsonb_build_object(
    'trip', (select jsonb_build_object(
        'id',t.id,'name',t.name,'currency',t.currency,'start_date',t.start_date,
        'end_date',t.end_date,'status',t.status,'kind',t.kind,
        'settlement_mode',t.settlement_mode,'hub_member_id',t.hub_member_id,
        'tone_seq',t.tone_seq,'payment_methods',t.payment_methods,
        'cash_rate_twd',t.cash_rate_twd,'cash_rate_foreign',t.cash_rate_foreign) from t),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
        'id',m.id,'trip_id',m.trip_id,'name',m.name,'emoji',m.emoji,'sort_order',m.sort_order)
        order by m.sort_order) from public.trip_members m, t where m.trip_id = t.id), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object(
        'id',e.id,'trip_id',e.trip_id,'payer_member_id',e.payer_member_id,'title',e.title,
        'category_emoji',e.category_emoji,'category_emoji_manual',e.category_emoji_manual,
        'expense_date',e.expense_date,'foreign_amount',e.foreign_amount,'twd_amount',e.twd_amount,
        'exchange_rate',e.exchange_rate,'foreign_pending',e.foreign_pending,'twd_pending',e.twd_pending,
        'payment_method',e.payment_method,'payment_label',e.payment_label,'expense_type',e.expense_type,
        'settled_on_spot',e.settled_on_spot,'is_sponsor',e.is_sponsor,
        'individual_member_id',e.individual_member_id,'split_fill_currency',e.split_fill_currency,
        'created_at',e.created_at) order by e.expense_date, e.created_at)
        from public.expenses e, t where e.trip_id = t.id and e.deleted_at is null), '[]'::jsonb),
    'splits', coalesce((select jsonb_agg(jsonb_build_object(
        'id',s.id,'expense_id',s.expense_id,'member_id',s.member_id,
        'is_participating',s.is_participating,'split_amount',s.split_amount,
        'split_amount_foreign',s.split_amount_foreign,'split_pending',s.split_pending))
        from public.expense_splits s
        join public.expenses e on e.id = s.expense_id, t
        where e.trip_id = t.id and e.deleted_at is null), '[]'::jsonb),
    -- 060：代購件只給算得出金額的欄位，**沒有託買的人是誰**（那張表這裡完全不讀）
    'proxies', coalesce((select jsonb_agg(jsonb_build_object(
        'id',i.id,'expense_id',i.expense_id,'buyer_member_id',i.buyer_member_id,'for_member_id',i.for_member_id,
        'outside',i.outside,'amount_foreign',i.amount_foreign,'amount_twd',i.amount_twd,'cash',i.cash,'sort_order',i.sort_order) order by i.sort_order, i.id)
        from public.expense_proxy_items i
        join public.expenses e on e.id = i.expense_id, t
        where e.trip_id = t.id and e.deleted_at is null), '[]'::jsonb),
    'settlements', coalesce((select jsonb_agg(jsonb_build_object(
        'id',st.id,'trip_id',st.trip_id,'status',st.status,'settled_at',st.settled_at,'created_at',st.created_at,'carries',st.carries))
        from public.settlements st, t where st.trip_id = t.id), '[]'::jsonb),
    'settlement_items', coalesce((select jsonb_agg(jsonb_build_object(
        'id',si.id,'settlement_id',si.settlement_id,'from_member_id',si.from_member_id,
        'to_member_id',si.to_member_id,'amount',si.amount,'is_cleared',si.is_cleared))
        from public.settlement_items si
        join public.settlements st on st.id = si.settlement_id, t
        where st.trip_id = t.id), '[]'::jsonb)
  ) end;
$$;

create or replace function public.admin_snapshot()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'audit_started_at', (select audit_started_at from public.admin_meta where id = 1),
    'trips', coalesce((
      select jsonb_agg(to_jsonb(t) || jsonb_build_object(
        'trip_members', coalesce((select jsonb_agg(to_jsonb(m) order by m.sort_order)
                                  from public.trip_members m where m.trip_id = t.id), '[]'::jsonb),
        'last_activity_at', greatest(
          t.updated_at,
          (select max(greatest(e.created_at, e.updated_at)) from public.expenses e where e.trip_id = t.id),
          (select max(m.created_at) from public.trip_members m where m.trip_id = t.id),
          (select max(a.at) from public.audit_log a where a.trip_id = t.id)),
        'deleted_expense_count', (select count(*) from public.expenses e
                                  where e.trip_id = t.id and e.deleted_at is not null),
        'recent_error_count', (select count(*) from public.client_error_log c
                               where c.trip_id = t.id and c.at > now() - interval '7 days'))
      order by t.start_date desc)
      from public.trips t), '[]'::jsonb),
    'expenses', coalesce((
      select jsonb_agg(to_jsonb(e) || jsonb_build_object(
        'expense_splits', coalesce((select jsonb_agg(to_jsonb(s)) from public.expense_splits s
                                    where s.expense_id = e.id), '[]'::jsonb),
        'expense_proxy_items', coalesce((select jsonb_agg(to_jsonb(i) order by i.sort_order, i.id) from public.expense_proxy_items i
                                         where i.expense_id = e.id), '[]'::jsonb))
      order by e.expense_date, e.created_at)
      from public.expenses e where e.deleted_at is null), '[]'::jsonb),
    'settlements', coalesce((
      select jsonb_agg(to_jsonb(st) || jsonb_build_object(
        'settlement_items', coalesce((select jsonb_agg(to_jsonb(si)) from public.settlement_items si
                                      where si.settlement_id = st.id), '[]'::jsonb))
      order by st.created_at desc)
      from public.settlements st where st.status = 'confirmed'), '[]'::jsonb),
    'users', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', u.id,
        'email', u.email,
        'display_name', coalesce(p.display_name, u.raw_user_meta_data->>'full_name', u.email),
        'created_at', u.created_at,
        'last_sign_in_at', u.last_sign_in_at,
        'last_active_at', greatest(
          u.last_sign_in_at,
          (select max(greatest(ss.updated_at, ss.refreshed_at::timestamptz)) from auth.sessions ss
            where ss.user_id = u.id),
          (select max(a.at) from public.audit_log a where a.actor = u.id),
          (select max(e.created_at) from public.expenses e where e.created_by = u.id),
          (select max(c.at) from public.client_error_log c where c.user_id = u.id)),
        'is_admin', exists (select 1 from public.admin_users au where au.user_id = u.id))
      order by u.created_at)
      from auth.users u left join public.profiles p on p.id = u.id), '[]'::jsonb)
  );
end $$;

commit;

-- 退回：supabase/rollback/060.sql
