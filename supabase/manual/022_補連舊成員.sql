-- 022 之後才能跑：把舊行程的成員連到通訊錄。**要 Rozi 先看過 supabase/tests/022_補連預覽.sql 的名單**。
-- 不影響記帳、分帳、結算。跑幾次結果都一樣。
begin;

-- 舊資料：只補空的、只連得到通訊錄裡已經有的人，不新增人。連不上的留空。一位一位做，同一趟才不會連到同一個人。
do $$
declare m record; v_person uuid;
begin
  for m in select tm.id, tm.trip_id, tm.name, tm.emoji, t.owner_id
             from public.trip_members tm join public.trips t on t.id = tm.trip_id
            where tm.person_id is null and t.kind = 'trip' order by tm.created_at, tm.sort_order, tm.id
  loop
    v_person := public.match_person(m.owner_id, m.name, m.emoji, m.trip_id, m.id);
    if v_person is not null then update public.trip_members set person_id = v_person where id = m.id; end if;
  end loop;
end $$;

commit;
