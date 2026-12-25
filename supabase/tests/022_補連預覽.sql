-- 022 套用前跑（唯讀）：舊成員會連上幾位、連不上幾位。只看人數，不列名字。規則與 022 的 match_person 相同。
select case when n.exact > 0 then '名字和 emoji 都一樣' when n.blank > 0 and n.same = 1 then '名字一樣、一邊沒選 emoji'
            when n.same > 0 then '同名但認不出是哪一位，留空' else '通訊錄沒有這個人，留空' end as 結果, count(*) as 幾位
  from trip_members tm join trips t on t.id = tm.trip_id and t.kind = 'trip'
  cross join lateral (select count(*) as same, count(*) filter (where p.emoji = tm.emoji) as exact,
                             count(*) filter (where p.emoji = '' or tm.emoji = '') as blank
                        from people p where p.owner_id = t.owner_id and btrim(p.name) = btrim(tm.name)) n
 where tm.person_id is null group by 1 order by 2 desc;
