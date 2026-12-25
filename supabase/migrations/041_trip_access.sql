-- 041　多人一起記 單 5：誰看得到、誰能記帳、誰管行程
--
-- 狀態：**還沒套用正式資料庫**，放寬誰看得到帳，要 Rozi 點頭。先套 040。
--
-- 三種判斷：
--   can_see_trip()     看得到：開行程的人，和加入的旅伴（只限旅遊，帳單不算）
--   can_book_trip()    能記帳：看得到，而且沒封存；結算後只剩開行程的人
--   can_access_trip()  管行程：開行程的人（原本就有，不改。改行程、成員、匯率、結算、刪除都還是看它）
-- 旅伴多的只有「讀」。寫入一律走函式，資料表沒有對他開放，舊版 App 也繞不過去。

begin;

/* 不查 trips：下面 trips 自己的政策要用，繞回去查會壞在 insert … returning（014） */
create function public.is_trip_companion(p_trip uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from trip_members m where m.trip_id = p_trip and m.user_id = (select auth.uid()));
$$;

create function public.can_see_trip(p_trip uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from trips t where t.id = p_trip
                  and (t.owner_id = (select auth.uid()) or (t.kind = 'trip' and is_trip_companion(t.id))));
$$;

/* volatile：一個動作裡要先鎖住行程再看狀態，stable 會看到鎖之前的 */
create function public.can_book_trip(p_trip uuid)
returns boolean language sql volatile security definer set search_path = public, pg_temp as $$
  select exists (select 1 from trips t where t.id = p_trip
                  and (t.kind = 'statement' and t.owner_id = (select auth.uid())            -- 帳單照舊
                    or t.kind = 'trip' and t.status <> 'archived'
                       and (t.owner_id = (select auth.uid()) or (t.status <> 'settled' and is_trip_companion(t.id)))));
$$;

/* 旅伴從第一個人加入之後開始看：你一個人記的時候刪掉、改掉的，不給別人翻。開行程的人全部看得到（null） */
create function public.trip_shared_since(p_trip uuid)
returns timestamptz language sql stable security definer set search_path = public, pg_temp as $$
  select case when can_access_trip(p_trip) then null else (select min(j.joined_at) from trip_joins j where j.trip_id = p_trip) end;
$$;
revoke execute on function public.trip_shared_since(uuid) from public, anon, authenticated;

create function public.can_see_expense(p_expense uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from expenses e where e.id = p_expense and e.deleted_at is null and can_see_trip(e.trip_id));
$$;
create function public.can_see_settlement(p_settlement uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from settlements s where s.id = p_settlement and can_see_trip(s.trip_id));
$$;
revoke execute on function public.is_trip_companion(uuid), public.can_see_trip(uuid), public.can_book_trip(uuid),
  public.can_see_expense(uuid), public.can_see_settlement(uuid) from public, anon;
grant execute on function public.is_trip_companion(uuid), public.can_see_trip(uuid), public.can_book_trip(uuid),
  public.can_see_expense(uuid), public.can_see_settlement(uuid) to authenticated;

-- 讀：各多一條。原本那幾條不動，沒邀人的行程走的還是原本的規則。
-- 刪掉的帳不給旅伴直接讀，要從「最近的變動」（042）看
create policy "trips: companion read"            on public.trips            for select to authenticated using (kind = 'trip' and public.is_trip_companion(id));
create policy "trip_members: companion read"     on public.trip_members     for select to authenticated using (public.can_see_trip(trip_id));
create policy "expenses: companion read"         on public.expenses         for select to authenticated using (deleted_at is null and public.can_see_trip(trip_id));
create policy "expense_splits: companion read"   on public.expense_splits   for select to authenticated using (public.can_see_expense(expense_id));
create policy "settlements: companion read"      on public.settlements      for select to authenticated using (public.can_see_trip(trip_id));
create policy "settlement_items: companion read" on public.settlement_items for select to authenticated using (public.can_see_settlement(settlement_id));

/* 我加入的行程是誰開的、我是哪一位；和每筆帳要寫的「小美記的」。
   owner＝開行程的人叫什麼（旅伴讀不到他的個人資料，要從這裡給）
   people＝帳號 → 名字，移出的人也在，同一個帳號看最後一次用的名字。沒有電子郵件 */
create function public.trip_together(p_trips uuid[])
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('trip_id', t.id, 'owner_id', t.owner_id, 'owner', trip_owner_name(t.id),
      'me', (select m.id from trip_members m where m.trip_id = t.id and m.user_id = (select auth.uid())),
      'people', coalesce((select jsonb_object_agg(j.user_id, j.name) from (
          select distinct on (x.user_id) x.user_id, coalesce(m.name, x.member_name) as name
            from trip_joins x left join trip_members m on m.id = x.member_id
           where x.trip_id = t.id order by x.user_id, x.joined_at desc) j), '{}'::jsonb))), '[]'::jsonb)
    from trips t where t.id = any (p_trips) and t.kind = 'trip' and can_see_trip(t.id);
$$;

/* 標記付清：開行程的人，或收到錢的那個人。回傳有沒有標到 */
create function public.clear_settlement_item(p_item uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update settlement_items i set is_cleared = true, cleared_at = now()
    from settlements s join trips t on t.id = s.trip_id
   where i.id = p_item and s.id = i.settlement_id and s.status = 'confirmed' and not i.is_cleared
     and (t.owner_id = (select auth.uid())
          or t.kind = 'trip' and t.status = 'settled' and exists (select 1 from trip_members m where m.id = i.to_member_id and m.user_id = (select auth.uid())));
  return found or exists (      -- 已經標過的再按一次算成功
    select 1 from settlement_items i join settlements s on s.id = i.settlement_id
     where i.id = p_item and i.is_cleared and can_see_trip(s.trip_id));
end $$;
revoke execute on function public.trip_together(uuid[]), public.clear_settlement_item(uuid) from public, anon;
grant execute on function public.trip_together(uuid[]), public.clear_settlement_item(uuid) to authenticated;

/* 023 用的是開始的時間；排隊等很久才存進去的那筆，看起來會比結算早。改成真的寫進去的那一刻，新增的也算 */
create or replace function public.expense_version()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare n public.expenses;
begin
  if tg_op = 'INSERT' then
    new.version := 1;
    if new.created_at = now() then new.created_at := clock_timestamp(); new.updated_at := new.created_at; end if;      -- 兩個要一樣，不然後台會說它改過
    return new;
  end if;
  new.created_by := old.created_by;
  new.version := old.version; new.updated_at := old.updated_at; new.updated_by := old.updated_by;
  /* 整列一起比，之後加的欄位自動算進去。持卡人是另一個觸發器跟著卡片算的，不是使用者改的 */
  n := new; n.card_holder_id := old.card_holder_id;
  if n is distinct from old or current_setting('tripay.touch', true) = old.id::text then
    new.version := old.version + 1;
    new.updated_at := clock_timestamp();
    new.updated_by := coalesce((select auth.uid()), old.updated_by);     -- 服務身分沒有 uid，不能把原本的人洗掉
  end if;
  return new;
end $$;

-- ── 024 的三支改用新的判斷，其他一字未動 ─────────────────────────────────────
-- expense_gate、save_expense：看不到的照舊說找不到；看得到但不能記（結算後的旅伴、封存）丟 trip_locked
-- save_expense：旅伴不能把帳掛到別人的卡上　confirm_settlement：算完之後有人改過帳就要重算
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
        (select jsonb_agg(to_jsonb(x) order by x.member_id) from public.expense_splits x where x.expense_id = p_id), '[]'::jsonb)));
  end if;
  return null;
end $$;

create or replace function public.save_expense(
  p_id uuid, p_row jsonb, p_splits jsonb, p_create boolean, p_writer uuid, p_seq bigint, p_version integer default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_gate jsonb; e public.expenses; r public.expenses; v_found boolean; v_same boolean; v_bad text;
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

  if v_found then
    perform set_config('tripay.touch', case when v_same then '' else p_id::text end, true);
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
  return public.expense_done(p_id, p_writer, p_seq);
end $$;

create or replace function public.confirm_settlement(p_settlement_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_trip_id uuid;
begin
  select s.trip_id into v_trip_id
  from settlements s
  join trips t on t.id = s.trip_id
  where s.id = p_settlement_id
    and s.status = 'draft'
    and t.owner_id = p_user_id
    and p_user_id = (select auth.uid());

  if not found then
    raise exception 'settlement_not_found_or_unauthorized';
  end if;
  perform 1 from trips where id = v_trip_id for update;            -- 旅伴正在存的那筆先做完，下面才看得到

  if exists (
    select 1 from settlements
    where trip_id = v_trip_id
      and status = 'draft'
      and id != p_settlement_id
      and created_at > (select created_at from settlements where id = p_settlement_id)
  ) then
    raise exception 'settlement_superseded';
  end if;

  /* 有旅伴一起記的行程：算完到按下確認之間旅伴改了帳，金額就不對了，要重算。
     往前多抓 10 秒：讀帳到寫下結算之間也有空隙。自己改的不算，沒邀過人的行程不檢查，都跟以前一樣 */
  if exists (select 1 from trip_joins where trip_id = v_trip_id)
     and exists (select 1 from expenses e join settlements s on s.id = p_settlement_id
                  where e.trip_id = v_trip_id and coalesce(e.updated_by, e.created_by) <> p_user_id
                    and e.updated_at > s.created_at - interval '10 seconds') then
    raise exception 'settlement_superseded';
  end if;

  update settlements set status = 'confirmed', settled_at = now()
  where id = p_settlement_id;

  update trips set status = 'settled', updated_at = now()
  where id = v_trip_id;
end $$;

commit;

-- 退回：supabase/rollback/040_042.sql
