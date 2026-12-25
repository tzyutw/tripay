-- 042　多人一起記 單 11：最近的變動
--
-- 狀態：**還沒套用正式資料庫**。先套 041。
-- 不開放整張 audit_log：只給這一趟的消費與分帳，只給看得到這趟的人。
-- 旅伴從第一個人加入之後開始看：你一個人記的時候刪掉、改掉的，不給別人翻。

begin;

/* p_before：往前翻。一次給 40 次存檔（同一次存檔的消費與分帳時間相同，不會切成兩半）。
   gone＝現在是刪掉的那幾筆，畫面才知道哪一則可以還原。more＝前面還有 */
create function public.trip_changes(p_trip uuid, p_before timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_from timestamptz; v_out jsonb;
begin
  if not can_see_trip(p_trip) then return jsonb_build_object('rows', '[]'::jsonb, 'gone', '[]'::jsonb, 'more', false); end if;
  v_from := coalesce(trip_shared_since(p_trip), '-infinity');
  with a as (
    select * from audit_log x where x.trip_id = p_trip and x.table_name in ('expenses', 'expense_splits')
       and x.at >= v_from and (p_before is null or x.at < p_before)
       and not exists (select 1 from expenses e where e.id = x.expense_id and e.deleted_at < v_from)      -- 之後連帶動到的也不列
       -- 那筆整列都清掉了，上面查不到，改看它最後的樣子
       and not exists (select 1 from audit_log g where g.expense_id = x.expense_id and g.table_name = 'expenses'
                        and g.op = 'DELETE' and (g.old_row->>'deleted_at')::timestamptz < v_from)
  ), saves as (
    select at from a group by at order by at desc limit 41
  ), page as (
    select at from saves order by at desc limit 40
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(a) order by a.at desc, a.id desc) from a where a.at in (select at from page)), '[]'::jsonb),
    'gone', coalesce((select jsonb_agg(e.id) from expenses e where e.trip_id = p_trip and e.deleted_at >= v_from), '[]'::jsonb),
    'more', (select count(*) > 40 from saves)) into v_out;
  return v_out;
end $$;
revoke execute on function public.trip_changes(uuid, timestamptz) from public, anon;
grant execute on function public.trip_changes(uuid, timestamptz) to authenticated;

commit;

-- 退回：supabase/rollback/040_042.sql
