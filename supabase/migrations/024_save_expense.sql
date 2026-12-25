-- 024　多人一起記 單 3、單 4：一筆帳一次寫完；確認結算只認登入的人
--
-- 狀態：**還沒套用正式資料庫**，要 Rozi 點頭。⚠ 要比新版前端先套用：新版存檔只走這裡的函式。
-- 舊版前端照舊直接寫資料表，套用後不受影響。
--
-- 由來：存檔原本分「刪分帳 → 改消費 → 寫分帳」三次，中間斷線那筆就剩 0 份分帳，結算會把整筆算在付款人身上。
--
-- 每次存檔帶三樣東西：
--   p_writer / p_seq  哪支手機、第幾次按（用時間）。訊號慢時先按的可能比後按的晚到，晚到的不算數
--   p_version         打開時的版本；null＝不檢查（第一批前端先不送，單 10 才接上）
-- 回傳 status：saved 存好了｜stale 同一支手機之後又存過，這次不算｜conflict 中間別人改過（附現在的內容）｜deleted 已經被刪掉
-- 除了 saved，資料都沒有動。其他情形一律丟錯誤，整次不做。

begin;

create table if not exists public.expense_saves (
  expense_id uuid   not null references public.expenses(id) on delete cascade,
  writer     uuid   not null,
  seq        bigint not null,
  version    integer not null,          -- 那次存完是第幾版：後面沒有別人改過的話，不算跟自己衝突
  at         timestamptz not null default now(),
  primary key (expense_id, writer)
);
alter table public.expense_saves enable row level security;
revoke all on public.expense_saves from public, anon, authenticated;

/* 存、刪、還原共用的開頭：排隊、認身分、看是不是晚到的。
   回傳 null＝可以做；不是 null＝直接把它回給前端。
   不存在和沒有權限用同一個錯誤，不透露那個編號有沒有帳 */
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
  if not public.can_access_trip(e.trip_id) or (p_create and e.created_by <> v_uid) then
    raise exception 'expense_not_found' using errcode = 'P0002';
  end if;
  select * into s from public.expense_saves where expense_id = p_id and writer = p_writer;
  if found and p_seq < s.seq then return jsonb_build_object('status', 'stale', 'version', e.version, 'seq', s.seq); end if;
  if found and p_seq = s.seq then return jsonb_build_object('status', 'saved', 'version', e.version); end if;
  if p_version is not null and p_version <> e.version and s.version is distinct from e.version then
    return jsonb_build_object('status', case when e.deleted_at is null then 'conflict' else 'deleted' end, 'version', e.version,
      'current', to_jsonb(e) || jsonb_build_object('expense_splits', coalesce(
        (select jsonb_agg(to_jsonb(x) order by x.member_id) from public.expense_splits x where x.expense_id = p_id), '[]'::jsonb)));
  end if;
  return null;
end $$;

create or replace function public.expense_done(p_id uuid, p_writer uuid, p_seq bigint)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v integer;
begin
  perform set_config('tripay.touch', '', true);
  select version into v from public.expenses where id = p_id;
  insert into public.expense_saves (expense_id, writer, seq, version) values (p_id, p_writer, p_seq, v)
    on conflict (expense_id, writer) do update set seq = excluded.seq, version = excluded.version, at = now();
  delete from public.expense_saves where expense_id = p_id and at < now() - interval '30 days';
  return jsonb_build_object('status', 'saved', 'version', v);
end $$;

revoke execute on function public.expense_gate(uuid, boolean, uuid, bigint, integer) from public, anon, authenticated;
revoke execute on function public.expense_done(uuid, uuid, bigint)                   from public, anon, authenticated;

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

  if not public.can_access_trip(r.trip_id) then raise exception 'expense_not_found' using errcode = 'P0002'; end if;
  if v_found and r.trip_id <> e.trip_id and exists (       -- 只有帳單會換月份；旅遊的帳不能搬到別趟
       select 1 from public.trips t where t.id in (r.trip_id, e.trip_id) and t.kind <> 'statement') then
    raise exception 'wrong_trip' using errcode = '22023';
  end if;
  if r.card_id is not null and not exists (
       select 1 from public.cards c join public.trips t on t.owner_id = c.owner_id where c.id = r.card_id and t.id = r.trip_id) then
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

create or replace function public.delete_expense(p_id uuid, p_writer uuid, p_seq bigint, p_version integer default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_gate jsonb;
begin
  v_gate := public.expense_gate(p_id, false, p_writer, p_seq, p_version);
  if v_gate is not null and v_gate->>'status' <> 'deleted' then return v_gate; end if;
  update public.expenses set deleted_at = now() where id = p_id and deleted_at is null;      -- 已經刪掉的，再刪一次算成功
  return public.expense_done(p_id, p_writer, p_seq);
end $$;

create or replace function public.restore_expense(p_id uuid, p_writer uuid, p_seq bigint)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_gate jsonb; v_gone bigint;
begin
  v_gate := public.expense_gate(p_id, false, p_writer, p_seq, null);
  if v_gate is not null then return v_gate; end if;
  /* 刪掉之後又移除了分帳裡的某個人，他那一份會跟著不見。硬還原金額就分錯了 */
  select max(id) into v_gone from public.audit_log
   where expense_id = p_id and table_name = 'expenses' and op = 'UPDATE' and old_row->>'deleted_at' is null and new_row->>'deleted_at' is not null;
  if exists (select 1 from public.expenses e where e.id = p_id and e.deleted_at is not null
              and ((e.expense_type <> 'personal' and not exists (select 1 from public.expense_splits s where s.expense_id = p_id and s.is_participating))
                or exists (select 1 from public.audit_log a where a.expense_id = p_id and a.table_name = 'expense_splits' and a.op = 'DELETE' and a.id > v_gone))) then
    raise exception 'splits_gone' using errcode = '22023';
  end if;
  update public.expenses set deleted_at = null where id = p_id and deleted_at is not null;
  return public.expense_done(p_id, p_writer, p_seq);
end $$;

/* 設好匯率之後補算台幣。只寫台幣那幾欄，別人剛改的標題、付款人不會被蓋掉。
   手動填過台幣的不動；外幣金額跟算的時候不一樣的也不動。
   p_rows：[{id, foreign_amount, twd_amount, exchange_rate}]；回傳實際算了幾筆，前端對不上就重讀再算 */
create or replace function public.apply_trip_rate(p_trip uuid, p_rows jsonb)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
  if (select auth.uid()) is null or not public.can_access_trip(p_trip) then raise exception 'trip_not_found' using errcode = 'P0002'; end if;
  update public.expenses e
     set twd_amount = r.twd_amount, exchange_rate = r.exchange_rate, twd_pending = false, twd_from_rate = true
    from jsonb_to_recordset(p_rows) as r(id uuid, foreign_amount numeric, twd_amount numeric, exchange_rate numeric)
   where e.id = r.id and e.trip_id = p_trip and e.deleted_at is null and r.twd_amount is not null
     and e.foreign_amount = r.foreign_amount and (e.twd_amount is null or e.twd_from_rate);
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.save_expense(uuid, jsonb, jsonb, boolean, uuid, bigint, integer) from public, anon;
revoke execute on function public.delete_expense(uuid, uuid, bigint, integer)                      from public, anon;
revoke execute on function public.restore_expense(uuid, uuid, bigint)                              from public, anon;
revoke execute on function public.apply_trip_rate(uuid, jsonb)                                     from public, anon;
grant  execute on function public.save_expense(uuid, jsonb, jsonb, boolean, uuid, bigint, integer) to authenticated;
grant  execute on function public.delete_expense(uuid, uuid, bigint, integer)                      to authenticated;
grant  execute on function public.restore_expense(uuid, uuid, bigint)                              to authenticated;
grant  execute on function public.apply_trip_rate(uuid, jsonb)                                     to authenticated;

-- 單 4：確認結算。原本相信傳進來的 p_user_id，知道別人的 id 就能替他確認；沒登入也有執行權。
-- 參數、錯誤代碼不變，confirm-settlement 那支伺服器函式不用重新部署。主體只多一個條件。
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

  if exists (
    select 1 from settlements
    where trip_id = v_trip_id
      and status = 'draft'
      and id != p_settlement_id
      and created_at > (select created_at from settlements where id = p_settlement_id)
  ) then
    raise exception 'settlement_superseded';
  end if;

  update settlements set status = 'confirmed', settled_at = now()
  where id = p_settlement_id;

  update trips set status = 'settled', updated_at = now()
  where id = v_trip_id;
end $$;
revoke execute on function public.confirm_settlement(uuid, uuid) from public, anon;
grant  execute on function public.confirm_settlement(uuid, uuid) to authenticated;

commit;

-- 回滾（先把前端退回舊版，新版存檔只走這裡）：
--   drop function save_expense(uuid, jsonb, jsonb, boolean, uuid, bigint, integer), delete_expense(uuid, uuid, bigint, integer),
--     restore_expense(uuid, uuid, bigint), apply_trip_rate(uuid, jsonb), expense_gate(uuid, boolean, uuid, bigint, integer), expense_done(uuid, uuid, bigint);
--   drop table expense_saves;
--   confirm_settlement 重跑 017 的後半段。
