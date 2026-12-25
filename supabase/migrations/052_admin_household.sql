-- 052　後台看得到日常的帳、救回刪掉的日常帳；按「付清」留操作紀錄
--
-- 2026-12-25 已套用到正式資料庫（Rozi 在決策卡同意；管理者會多看到別人的日常帳與收入）。
-- 接在 025、030、032、051 之後（後台原本預留 025～029，但這份要用到 030 和 051 的表，只能排在後面）。
--
-- 依據（Rozi 2026-12-24 決策卡）：別人的帳在後台「全部都看得到」（旅遊、副卡帳單、家用、收入），只限管理者；
-- 後台「只能救回刪掉的，不能改內容」。
--
-- 紀律（沿用 018／025）：
--   1. 既有資料表的政策一個都不放寬，不加「管理者可讀」。家人自己的畫面看到的跟以前一樣。
--   2. 每一支 `admin_*` 第一行檢查 `is_admin()`，不是就拋 42501。
--   3. 會寫入的只有 `admin_restore_household_entry`：只收帳的 id，只動 deleted_at 與 updated_at。
--   4. 寫紀錄失敗不可以擋住家人按「付清」。
-- 可重複套用。退回：supabase/rollback/052.sql

begin;

-- ── 1. 按「付清」留紀錄 ──────────────────────────────────────────────────────
-- 025 的那一支，只多了 settlement_items 查哪一趟的那一段，其他一字未動
create or replace function public.audit_row_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_old jsonb; v_new jsonb; v_id uuid; v_trip uuid; v_exp uuid;
begin
  begin
    if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
    if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;

    if tg_table_name = 'trips' then
      -- 分享連結的代碼等於鑰匙，不留在紀錄裡
      v_old := v_old - 'share_token';
      v_new := v_new - 'share_token';
      if tg_op = 'UPDATE' and v_old - 'updated_at' = v_new - 'updated_at' then return null; end if;
    end if;
    if tg_op = 'UPDATE' and v_old = v_new then return null; end if;   -- 沒有實際變動不記

    -- 結算只記「確認」那一下；試算草稿、被取代的草稿不記
    if tg_table_name = 'settlements' and (v_new->>'status' is distinct from 'confirmed'
       or v_old->>'status' is not distinct from 'confirmed') then return null; end if;

    v_id := coalesce(v_new->>'id', v_old->>'id')::uuid;
    if tg_table_name = 'trips' then
      v_trip := v_id;
    elsif tg_table_name = 'expense_splits' then
      v_exp := coalesce(v_new->>'expense_id', v_old->>'expense_id')::uuid;
      select e.trip_id into v_trip from public.expenses e where e.id = v_exp;
    elsif tg_table_name = 'settlement_items' then                    -- 052：哪一趟要從結算查
      select s.trip_id into v_trip from public.settlements s where s.id = (v_new->>'settlement_id')::uuid;
    else
      v_trip := coalesce(v_new->>'trip_id', v_old->>'trip_id')::uuid;
      if tg_table_name = 'expenses' then v_exp := v_id; end if;
    end if;

    insert into public.audit_log (actor, table_name, op, row_id, trip_id, expense_id, old_row, new_row)
    values ((select auth.uid()), tg_table_name, tg_op, v_id, v_trip, v_exp, v_old, v_new);
  exception when others then
    -- 寫紀錄失敗**絕不**擋住原本的動作
    raise warning 'audit_row_change skipped: %', sqlerrm;
  end;
  return null;
end $$;
revoke execute on function public.audit_row_change() from public, anon, authenticated;

-- 只記有人按下去的那一下。日常「一起結」順便付清的（via_household）不記：那是結算自動標的，日常那邊有結清紀錄
drop trigger if exists zz_audit_settlement_items on public.settlement_items;
create trigger zz_audit_settlement_items after update on public.settlement_items
  for each row when (old.is_cleared is distinct from new.is_cleared and not old.via_household and not new.via_household)
  execute function public.audit_row_change();

-- ── 2. 後台讀日常 ────────────────────────────────────────────────────────────
-- 另開一支，不改 admin_snapshot／admin_extras：舊版後台照樣能用。
-- 邀請連結的代碼等於鑰匙（household_invites），不拿出來。
create or replace function public.admin_household()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', h.id,
      'members', coalesce((
        select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'emoji', m.emoji, 'user_id', m.user_id, 'sort_order', m.sort_order)
                         order by m.sort_order, m.id)
          from public.household_members m where m.household_id = h.id), '[]'::jsonb),
      -- 刪掉的也在裡面，看 deleted_at。刪除只會改 deleted_at／updated_by／updated_at，所以刪掉的那幾筆 updated_by 就是誰刪的
      'entries', coalesce((
        select jsonb_agg(to_jsonb(e) || jsonb_build_object('household_shares', coalesce((
                 select jsonb_agg(to_jsonb(s) order by s.member_id) from public.household_shares s where s.entry_id = e.id), '[]'::jsonb))
               order by e.entry_date desc, e.id)
          from public.household_entries e where e.household_id = h.id), '[]'::jsonb),
      'settlements', coalesce((
        select jsonb_agg(to_jsonb(st) || jsonb_build_object(
                 'household_settlement_items', coalesce((
                   select jsonb_agg(to_jsonb(i)) from public.household_settlement_items i where i.settlement_id = st.id), '[]'::jsonb),
                 'household_settlement_trips', coalesce((
                   select jsonb_agg(to_jsonb(t)) from public.household_settlement_trips t where t.settlement_id = st.id), '[]'::jsonb))
               order by st.settled_on desc, st.created_at desc)
          from public.household_settlements st where st.household_id = h.id), '[]'::jsonb))
      order by h.created_at, h.id)
      from public.households h), '[]'::jsonb);
end $$;

-- ── 3. 救回一筆刪掉的日常帳 ──────────────────────────────────────────────────
-- 回傳實際救回幾筆：1＝救回來了；0＝這筆本來就在（或沒有這一筆）。
-- updated_at 要動：家人手機上還開著舊的那一筆時，存檔會先提醒「剛被改過」。
-- 結清過的刪不掉（030），所以救回來的一定是還沒結的，不會動到已經付過的錢。
create or replace function public.admin_restore_household_entry(p_entry uuid)
returns int language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_old public.household_entries; v_row jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_old from public.household_entries where id = p_entry and deleted_at is not null for update;
  if not found then return 0; end if;
  update public.household_entries set deleted_at = null, updated_at = clock_timestamp() where id = p_entry;
  -- 後台動過別人的帳一定要留下紀錄：這一列寫不進去，救回也不算數
  v_row := jsonb_build_object('title', v_old.title, 'amount', v_old.amount, 'entry_date', v_old.entry_date, 'kind', v_old.kind);
  insert into public.audit_log (actor, table_name, op, row_id, old_row, new_row)
  values ((select auth.uid()), 'household_entries', 'UPDATE', p_entry,
          v_row || jsonb_build_object('deleted_at', v_old.deleted_at), v_row || jsonb_build_object('deleted_at', null));
  return 1;
end $$;

revoke execute on function public.admin_household()                    from public, anon;
revoke execute on function public.admin_restore_household_entry(uuid)  from public, anon;
grant  execute on function public.admin_household()                    to authenticated;
grant  execute on function public.admin_restore_household_entry(uuid)  to authenticated;

notify pgrst, 'reload schema';

commit;
