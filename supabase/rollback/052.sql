-- 退回 052。已經留下的「付清」「救回」紀錄還在 audit_log，不刪；日常的帳一筆都不動。
begin;
drop trigger if exists zz_audit_settlement_items on public.settlement_items;
drop function if exists public.admin_household();
drop function if exists public.admin_restore_household_entry(uuid);
-- 紀錄用的函式換回 025 的那一支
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
notify pgrst, 'reload schema';
commit;
