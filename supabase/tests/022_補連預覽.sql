-- 022 套用前跑（唯讀）：舊行程的成員會連到通訊錄的誰。規則與 022 的 match_person 相同。
-- 結果有名字，只給 Rozi 看，不要貼進這個公開的 repo。
with m as (
  select tm.id, t.name as trip, tm.name, tm.emoji, t.owner_id, p.id as pid, p.name || p.emoji as person, n.same,
         row_number() over (partition by tm.id order by (p.emoji = tm.emoji) desc, p.created_at, p.id) as k,
         row_number() over (partition by tm.trip_id, p.id order by tm.created_at, tm.sort_order, tm.id) as turn      -- 同一趟不會有兩位連到同一個人
    from trip_members tm join trips t on t.id = tm.trip_id and t.kind = 'trip'
    cross join lateral (select count(*) as same from people q where q.owner_id = t.owner_id and btrim(q.name) = btrim(tm.name)) n
    left join people p on p.owner_id = t.owner_id and btrim(p.name) = btrim(tm.name)
      and (p.emoji = tm.emoji or ((p.emoji = '' or tm.emoji = '') and n.same = 1))
      and not exists (select 1 from trip_members x where x.trip_id = tm.trip_id and x.person_id = p.id)
   where tm.person_id is null)
select trip as 行程, name || emoji as 成員, case when pid is not null and turn = 1 then person end as 會連到,
       case when pid is not null and turn = 1 then '' when same > 0 then '同名，分不出是哪一位，留空' else '通訊錄沒有這個人，留空' end as 說明
  from m where k = 1 order by 3 nulls last, 1, 2;
