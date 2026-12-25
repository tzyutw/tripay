-- 022　多人一起記 單 1：行程成員連到通訊錄（trip_members.person_id）
--
-- 狀態：**還沒套用正式資料庫**，要 Rozi 點頭。套用前先跑 supabase/tests/022_補連預覽.sql 看會連上幾位。
--
-- 由來：新增旅伴只存名字和 emoji，不連通訊錄，同一個人在每趟行程都是新的一位。
-- 做在資料庫而不是前端：建立、編輯加人、複製行程、手機上還開著的舊版 App 都會經過這裡。
--
-- 認人的規則（只在同一個人的通訊錄裡找）：
--   1. 名字、emoji 都一樣 → 就是他
--   2. 其中一邊沒選 emoji，而且這個名字在通訊錄只有一位 → 也是他（新增旅伴時本來就沒有先選 emoji）
--   3. 兩邊都有 emoji 但不同 → 不同人，新增一位
--   4. 沒選 emoji、通訊錄同名的不只一位 → 分不出是誰，不猜，留空
--   同一趟裡不會有兩位成員連到同一個人。
-- 帳單（kind = 'statement'）的成員由前端指定是誰，這裡不碰。

begin;

create or replace function public.match_person(p_owner uuid, p_name text, p_emoji text, p_trip uuid, p_member uuid)
returns uuid language sql stable set search_path = public, pg_temp as $$
  select p.id
    from public.people p
   where p.owner_id = p_owner and btrim(p.name) = btrim(p_name)
     and (p.emoji = p_emoji
          or ((p.emoji = '' or p_emoji = '')
              and (select count(*) from public.people q where q.owner_id = p_owner and btrim(q.name) = btrim(p_name)) = 1))
     and not exists (select 1 from public.trip_members m
                      where m.trip_id = p_trip and m.person_id = p.id and m.id is distinct from p_member)
   order by (p.emoji = p_emoji) desc, p.created_at, p.id
   limit 1;
$$;
revoke execute on function public.match_person(uuid, text, text, uuid, uuid) from public, anon;
grant  execute on function public.match_person(uuid, text, text, uuid, uuid) to authenticated;   -- 觸發器用呼叫者的身分跑，查得到什麼仍由 RLS 決定

create or replace function public.link_member_person()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare v_owner uuid; v_person uuid;
begin
  begin
    select t.owner_id into v_owner from public.trips t where t.id = new.trip_id and t.kind = 'trip';
    if v_owner is null or btrim(new.name) = '' then return new; end if;
    v_person := public.match_person(v_owner, new.name, new.emoji, new.trip_id, new.id);
    if v_person is null and new.person_id is null and (new.emoji <> '' or
         (select count(*) from public.people p where p.owner_id = v_owner and btrim(p.name) = btrim(new.name)) < 2) then
      insert into public.people (owner_id, name, emoji) values (v_owner, btrim(new.name), new.emoji)
        on conflict (owner_id, name, emoji) do nothing returning id into v_person;
      /* 沒新增成功＝剛好有人同時加了同一位，再找一次。
         還是沒有＝這趟已經有一位名字、emoji 都一樣的人，分不出誰是誰，留空 */
      if v_person is null then v_person := public.match_person(v_owner, new.name, new.emoji, new.trip_id, new.id); end if;
    end if;
    /* 改名改成通訊錄裡的另一位，就換成那一位；找不到就維持原本連的人（可能只是改錯字） */
    new.person_id := coalesce(v_person, new.person_id);
  exception when others then
    raise warning 'link_member_person skipped: %', sqlerrm;     -- 通訊錄寫不進去，行程照樣要建得起來
  end;
  return new;
end $$;
revoke execute on function public.link_member_person() from public, anon, authenticated;

drop trigger if exists link_member_person_ins on public.trip_members;
create trigger link_member_person_ins before insert on public.trip_members
  for each row when (new.person_id is null) execute function public.link_member_person();
drop trigger if exists link_member_person_upd on public.trip_members;
create trigger link_member_person_upd before update of name on public.trip_members
  for each row when (new.name is distinct from old.name and new.person_id is not distinct from old.person_id)
  execute function public.link_member_person();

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

-- 回滾：
--   drop trigger link_member_person_ins on trip_members; drop trigger link_member_person_upd on trip_members;
--   drop function link_member_person(); drop function match_person(uuid, text, text, uuid, uuid);
--   已經連上的 person_id 留著不影響任何畫面與計算。
