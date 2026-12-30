-- 退回 053：household_trip_dues 換回 051 的版本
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
         and (s.owed <> 0 or (s.owed is null and exists (select 1 from expenses e where e.trip_id = t.id and e.deleted_at is null)))) q;
$$;
commit;
