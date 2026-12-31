-- 070　正卡紀錄：匯入帳單時，把自己正卡刷的一次記好，並記下帳單上每一筆算在哪裡
--
-- 狀態：**還沒套用正式資料庫**，要 Rozi 點頭。要比新版前端先套用；舊版前端不受影響。
-- 依據：/mnt/project-files/primary-card/規格_正卡紀錄.md（Rozi 2026-12-30「先可以」）
--
-- 錢只存一處：日常的帳寫在 household_entries（source='card_import'，030 已留），行程的寫在 expenses。
-- primary_card_rows 只是「帳單上這一筆算在哪裡」的對照，不參與任何加總。
-- 只有本人讀得到；副卡持卡人、旅伴、分享頁、後台都沒有開放。資料表只給讀，寫入一律走下面三支（一次交易）。
-- 可回滾：全部是新增。supabase/rollback/070.sql

begin;

create table public.primary_card_rows (
  id         uuid primary key,
  owner_id   uuid not null references public.profiles(id) on delete cascade,
  card_id    uuid not null references public.cards(id) on delete cascade,
  ym         text not null check (ym ~ '^\d{4}-(0[1-9]|1[0-2])$'),            -- 哪一期帳單
  pos        int  not null,                                                    -- 帳單上第幾筆
  save_id    uuid not null,                                                    -- 哪一次按下「記進去」
  raw        text not null check (char_length(raw) <= 300),                    -- 帳單上印的字
  title      text not null check (char_length(title) <= 300),
  bill_date  date not null,                                                    -- 帳單上的消費日
  book_date  date not null,                                                    -- 記進日常時算哪一天（分期照入帳日）
  post_date  date not null,                                                    -- 帳單上的入帳日：同店同金額是不是同一筆要看它
  amount     int  not null check (abs(amount) <= 999999999),
  frn        text check (char_length(frn) <= 40),
  -- daily 記進日常｜had 日常記過的｜trip 算在旅遊｜bill 算在副卡｜skip 不記｜pay 繳上期帳單
  kind       text not null check (kind in ('daily', 'had', 'trip', 'bill', 'skip', 'pay')),
  refs       uuid[] not null default '{}',                                     -- 那邊那一筆的編號；那邊刪掉就找不到，畫面會說
  trip_id    uuid,
  place      text not null default '' check (char_length(place) <= 400),       -- 當時算在哪裡，那邊刪掉後還說得出來
  plan       text check (char_length(plan) <= 340),                            -- 分期整筆記過：後面幾期不再問
  added      boolean not null default false,                                   -- 行程那筆是這次補進去的
  filled     boolean not null default false,                                   -- 行程那筆的台幣是這次補上的
  created_at timestamptz not null default now(),
  check (kind in ('skip', 'pay') = (refs = '{}'))
);
create index primary_card_rows_list on public.primary_card_rows (owner_id, card_id, ym, pos);
create index primary_card_rows_card on public.primary_card_rows (card_id);

alter table public.primary_card_rows enable row level security;
revoke all on public.primary_card_rows from public, anon, authenticated;
grant select on public.primary_card_rows to authenticated;
create policy "primary_card_rows: self read" on public.primary_card_rows
  for select to authenticated using (owner_id = (select auth.uid()));

-- 錯誤代碼沿用日常（030）：HH001 剛被改過，重讀再看一次　HH003 內容不對　42501 不是你的
--   HH005 補過台幣的那趟已經結算，或代購是照台幣算的：要先到行程裡改

/* 開頭共用：排隊（同一個人一次只做一件）、確認是自己的主卡、鎖住自己的家。回傳我在日常是哪一位 */
create function public.primary_card_gate(p_card uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := (select auth.uid()); v_home uuid;
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if not exists (select 1 from cards where id = p_card and owner_id = v_uid and parent_card_id is null) then
    raise exception 'not your card' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('primary-card:' || v_uid, 0));
  v_home := ensure_household();
  perform 1 from households where id = v_home for share;       -- 正在加入別人的家（032）：等那邊做完再看自己是誰
  return my_household_member_id();
end $$;

/* 記一筆自己付、自己出的。金額可以是負的（退款） */
create function public.primary_card_entry(p_me uuid, p_id uuid, p_date date, p_amount int, e jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if jsonb_typeof(e) is distinct from 'object' or p_id is null then raise exception 'no entry' using errcode = 'HH003'; end if;
  insert into household_entries (id, household_id, kind, entry_date, category, category_emoji, title, amount, payer_member_id, split_mode, source, created_by, updated_by)
    select p_id, m.household_id, 'out', p_date, nullif(e->>'category', ''), coalesce(e->>'emoji', ''), btrim(e->>'title'), p_amount, m.id, 'self', 'card_import', (select auth.uid()), (select auth.uid())
      from household_members m where m.id = p_me;
  if not found then raise exception 'no household' using errcode = '42501'; end if;
  insert into household_shares (entry_id, member_id, amount, scope) values (p_id, p_me, p_amount, coalesce(e->>'scope', 'personal'));
end $$;

/* 一次寫完一期的正卡。p：
     save_id  手機產生的，同一次重送帶同一個：已經存好就直接說好了
     seen     畫面上看到這張卡已經有幾列；不一樣＝中間在別處匯入過，擋下來重讀，才不會記兩份
     rows     [{id, pos, raw, title, bill_date, book_date, post_date, amount, frn, kind, refs, trip_id, place, plan, fill,
                entry: {id, title, category, emoji, scope}   ← kind='daily'
                add:   {id, title, emoji, side, foreign}}]   ← 補進行程，side：split 大家一起分／mine 只算我的
   金額一律用帳單那一列的，不另外傳。回傳 {status, daily, trip, filled} */
create function public.save_primary_bill(p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := (select auth.uid()); v_card uuid := (p->>'card_id')::uuid; v_save uuid := (p->>'save_id')::uuid; v_me uuid;
  r record; v_refs uuid[]; v_trip uuid; v_owner uuid; v_n int; v_daily int := 0; v_add int := 0; v_fill int := 0; v_reply jsonb; v_date date;
begin
  v_me := primary_card_gate(v_card);
  if v_save is null or jsonb_typeof(p->'rows') is distinct from 'array' or jsonb_array_length(p->'rows') = 0 then
    raise exception 'bad request' using errcode = 'HH003'; end if;
  if exists (select 1 from primary_card_rows where owner_id = v_uid and save_id = v_save) then
    return jsonb_build_object('status', 'again'); end if;
  if (select count(*) from primary_card_rows where owner_id = v_uid and card_id = v_card) is distinct from (p->>'seen')::bigint then
    raise exception 'changed' using errcode = 'HH001'; end if;

  for r in select * from jsonb_to_recordset(p->'rows') x(id uuid, pos int, raw text, title text, bill_date date, book_date date, post_date date, amount int, frn text,
                   kind text, refs uuid[], trip_id uuid, place text, plan text, fill boolean, entry jsonb, "add" jsonb) order by pos loop
    v_refs := coalesce(r.refs, '{}'); v_trip := r.trip_id;
    if r.kind = 'daily' then
      v_refs := array[(r.entry->>'id')::uuid]; v_trip := null;
      perform primary_card_entry(v_me, v_refs[1], r.book_date, r.amount, r.entry);
      v_daily := v_daily + 1;
    elsif r.kind = 'trip' and r."add" is not null then
      select owner_member_id into v_owner from trips where id = r.trip_id and kind = 'trip' and owner_id = v_uid and status not in ('settled', 'archived') for share;
      if v_owner is null then raise exception 'changed' using errcode = 'HH001'; end if;       -- 剛剛結算、封存，或不知道我是哪一位
      if r.amount <= 0 or coalesce((r."add"->>'foreign')::numeric, 0) <= 0 or r."add"->>'side' not in ('split', 'mine') then raise exception 'bad trip row' using errcode = 'HH003'; end if;
      v_refs := array[(r."add"->>'id')::uuid];
      v_reply := save_expense(v_refs[1], jsonb_build_object(
          'trip_id', r.trip_id, 'payer_member_id', v_owner, 'title', left(r."add"->>'title', 100), 'category_emoji', coalesce(r."add"->>'emoji', ''), 'category_emoji_manual', true,
          'expense_date', r.bill_date, 'foreign_amount', (r."add"->>'foreign')::numeric, 'twd_amount', r.amount, 'foreign_pending', false, 'twd_pending', false, 'twd_from_rate', false,
          'exchange_rate', r.amount / (r."add"->>'foreign')::numeric, 'payment_method', 'credit_card', 'expense_type', 'shared', 'split_fill_currency', 'FOR',
          'individual_member_id', case when r."add"->>'side' = 'mine' then v_owner end, 'settled_on_spot', false, 'is_sponsor', false),
        (select jsonb_agg(jsonb_build_object('member_id', m.id, 'is_participating', true, 'split_pending', false) order by m.sort_order, m.id)
           from trip_members m where m.trip_id = r.trip_id and (r."add"->>'side' = 'split' or m.id = v_owner)),
        true, v_save, 1);
      if v_reply->>'status' is distinct from 'saved' then raise exception 'changed' using errcode = 'HH001'; end if;
      v_add := v_add + 1;
    elsif r.kind in ('had', 'trip', 'bill') then
      /* 認成同一筆的那邊要還在；同一筆不能被帳單上兩筆認走（分期整筆記過的除外） */
      if r.kind = 'had' then
        select count(*) into v_n from household_entries e where e.id = any (v_refs) and e.deleted_at is null
           and (e.payer_member_id = v_me or e.source = 'card_import' and e.created_by = v_uid);           -- 匯入時記的，後來改成別人付的也算
      else
        select count(*) into v_n from expenses e join trips t on t.id = e.trip_id
         where e.id = any (v_refs) and e.deleted_at is null and can_see_trip(t.id) and (t.kind = 'trip') = (r.kind = 'trip');        -- 別人開、我加入的行程也算
      end if;
      if v_n = 0 or v_n <> cardinality(v_refs)
         or r.plan is null and exists (select 1 from primary_card_rows x where x.owner_id = v_uid and x.plan is null and x.refs && v_refs)
         or r.plan is not null and exists (select 1 from primary_card_rows x where x.owner_id = v_uid and x.card_id = v_card and x.ym = p->>'ym' and x.refs && v_refs) then   -- 整筆記過一台，同一期只能抵一次
        raise exception 'changed' using errcode = 'HH001'; end if;
      if coalesce(r.fill, false) and r.plan is not null then raise exception 'bad trip row' using errcode = 'HH003'; end if;
      if coalesce(r.fill, false) then
        update expenses e set twd_amount = r.amount, twd_pending = false, twd_from_rate = false, exchange_rate = r.amount / nullif(e.foreign_amount, 0)
          from trips t where e.id = v_refs[1] and r.kind = 'trip' and r.amount > 0 and t.id = e.trip_id and t.owner_id = v_uid and t.status not in ('settled', 'archived') and e.foreign_amount > 0 and e.twd_amount is null;
        get diagnostics v_n = row_count;
        if v_n <> 1 then raise exception 'changed' using errcode = 'HH001'; end if;
        perform check_proxy_items(v_refs[1]);
        v_fill := v_fill + 1;
      end if;
    elsif r.kind in ('skip', 'pay') then
      v_refs := '{}'; v_trip := null;
    else
      raise exception 'bad kind' using errcode = 'HH003';
    end if;
    insert into primary_card_rows (id, owner_id, card_id, ym, pos, save_id, raw, title, bill_date, book_date, post_date, amount, frn, kind, refs, trip_id, place, plan, added, filled)
      values (r.id, v_uid, v_card, p->>'ym', r.pos, v_save, r.raw, r.title, r.bill_date, r.book_date, r.post_date, r.amount, r.frn, r.kind, v_refs, v_trip, coalesce(r.place, ''),
              case when r.kind in ('had', 'trip', 'bill') and r."add" is null then r.plan end, r.kind = 'trip' and r."add" is not null, coalesce(r.fill, false));
  end loop;
  return jsonb_build_object('status', 'saved', 'daily', v_daily, 'trip', v_add, 'filled', v_fill);
end $$;

/* 說錯了：這一筆改成記進日常。原本不記的、在日常刪掉的也走這裡。
   當時順便補上的台幣是照這一筆填的，既然不是同一筆就要拿掉，不然行程會留著錯的金額 */
create function public.primary_row_to_daily(p_row uuid, p_entry jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := (select auth.uid()); r primary_card_rows; v_me uuid; v_id uuid := (p_entry->>'id')::uuid; v_undone int := 0;
begin
  select * into r from primary_card_rows where id = p_row and owner_id = v_uid;
  if not found then raise exception 'not yours' using errcode = '42501'; end if;
  v_me := primary_card_gate(r.card_id);
  select * into r from primary_card_rows where id = p_row and owner_id = v_uid for update;      -- 排完隊再看一次
  if not found then raise exception 'changed' using errcode = 'HH001'; end if;
  if r.kind = 'daily' and exists (select 1 from household_entries where id = any (r.refs) and deleted_at is null) then
    return jsonb_build_object('status', 'again'); end if;
  if r.kind = 'pay' or r.amount = 0 or r.added and exists (select 1 from expenses where id = any (r.refs) and deleted_at is null) then raise exception 'bad kind' using errcode = 'HH003'; end if;
  if r.filled then
    /* 拿不掉就不能改：台幣留在行程、日常又多一筆，同一筆錢會算兩次 */
    if exists (select 1 from expenses e join trips t on t.id = e.trip_id where e.id = r.refs[1] and e.deleted_at is null and e.twd_amount = r.amount
                and (t.status in ('settled', 'archived') or exists (select 1 from expense_proxy_items i where i.expense_id = e.id and i.amount_twd is not null))) then
      raise exception 'trip has it' using errcode = 'HH005'; end if;
    update expenses e set twd_amount = null, twd_pending = true, exchange_rate = null
      from trips t where e.id = r.refs[1] and t.id = e.trip_id and t.status not in ('settled', 'archived') and e.deleted_at is null
       and e.twd_amount = r.amount and not e.twd_from_rate and e.foreign_amount is not null;
    get diagnostics v_undone = row_count;
  end if;
  perform primary_card_entry(v_me, v_id, r.book_date, r.amount, p_entry);
  update primary_card_rows set kind = 'daily', refs = array[v_id], trip_id = null, place = '', plan = null, filled = false where id = p_row;
  return jsonb_build_object('status', 'saved', 'unfilled', v_undone);
end $$;

/* 把一期從日常拿掉：只拿匯入時記進日常、還是自己付自己出的。後來改成跟家人分、別人付、結清過的留著，
   對照也留著（下次匯入才認得，不會再記一次）；自己記的、行程裡的都不動。
   日常那幾筆是蓋掉（deleted_at），後台救得回來。回傳 {entries 拿掉幾筆, rows 對照少幾列, kept 留著幾筆} */
create function public.drop_primary_bill(p_card uuid, p_ym text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := (select auth.uid()); v_me uuid; v_ids uuid[]; v_gone int; v_rows int; v_kept int;
begin
  v_me := primary_card_gate(p_card);
  select array_agg(x) into v_ids from primary_card_rows r cross join unnest(r.refs) x where r.owner_id = v_uid and r.card_id = p_card and r.ym = p_ym and r.kind = 'daily';
  perform 1 from household_entries where id = any (v_ids) order by id for update;
  update household_entries e set deleted_at = now(), updated_by = v_uid, updated_at = clock_timestamp()
   where e.id = any (v_ids) and e.deleted_at is null and e.payer_member_id = v_me and e.created_by = v_uid and e.split_mode = 'self'
     and not exists (select 1 from household_settlement_items i where i.entry_id = e.id);
  get diagnostics v_gone = row_count;
  delete from primary_card_rows r where r.owner_id = v_uid and r.card_id = p_card and r.ym = p_ym
     and not (r.kind = 'daily' and exists (select 1 from household_entries e where e.id = any (r.refs) and e.deleted_at is null));
  get diagnostics v_rows = row_count;
  select count(*) into v_kept from primary_card_rows r where r.owner_id = v_uid and r.card_id = p_card and r.ym = p_ym;
  return jsonb_build_object('entries', v_gone, 'rows', v_rows, 'kept', v_kept);
end $$;

revoke execute on function public.primary_card_gate(uuid), public.primary_card_entry(uuid, uuid, date, int, jsonb) from public, anon, authenticated;
revoke execute on function public.save_primary_bill(jsonb), public.primary_row_to_daily(uuid, jsonb), public.drop_primary_bill(uuid, text) from public, anon;
grant  execute on function public.save_primary_bill(jsonb), public.primary_row_to_daily(uuid, jsonb), public.drop_primary_bill(uuid, text) to authenticated;

notify pgrst, 'reload schema';

commit;
