-- 053　「跟某人的帳」列「還沒結算」時，只列那個人真的有份的旅遊和帳單。
-- 原本只要那一趟有任何一筆帳就列，家人這期沒刷卡、沒分到，也寫「還沒結算」。
-- 只換 household_trip_dues 的條件；已結算的金額算法不變，不動任何資料。
-- 2026-12-30 已套用正式資料庫（SQL Editor，list_migrations 看不到，不要重套）。退回：supabase/rollback/053.sql
begin;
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
                    and (e.payer_member_id = x.a or exists (select 1 from expense_splits p where p.expense_id = e.id and p.member_id = x.a and p.is_participating)))
                  and exists (select 1 from expenses e where e.trip_id = t.id and e.deleted_at is null and not e.settled_on_spot
                    and (e.payer_member_id = x.b or exists (select 1 from expense_splits p where p.expense_id = e.id and p.member_id = x.b and p.is_participating)))))) q;
$$;
commit;
