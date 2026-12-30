-- 032　日常記帳：邀家人一起記、解除（2026-12-25）
-- ⚠️ 還沒套用。讓另一個帳號看得到帳屬於隱私，要 Rozi 同意才能套 production。先套 020、021、030。
--
-- 跟副卡的邀請（020／021）同一套做法：一條連結給一位家人、只存雜湊、7 天有效、只能連一個帳號。
-- 不共用 person_invites 那張表：答應看副卡，不等於答應一起記家用，兩件事各自同意。
--
-- 加入時，他原本自己記的帳整本搬過來；解除時，只有他看得到的帳跟著他走，一起分的留下。

begin;

create table public.household_invites (
  member_id  uuid primary key references public.household_members(id) on delete cascade,   -- 重發就蓋掉舊的
  code_hash  text not null unique,
  expires_at timestamptz not null,
  used_by    uuid references public.profiles(id) on delete cascade,      -- 用過了留著：沒等到回應、同一個人再按一次要算成功
  created_at timestamptz not null default now()
);
alter table public.household_invites enable row level security;
revoke all on public.household_invites from public, anon, authenticated;
-- 刻意不開任何政策：只有下面的函式碰得到

-- 這位家人是誰加入時帶來的。開家的人不能邀他：連上的人會看到帶他來的那個人的帳
alter table public.household_members add column brought_by uuid references public.profiles(id) on delete set null;

-- ── 內部用（前端叫不到）──────────────────────────────────────────────────────
-- 把幾筆帳和結清紀錄搬到另一個家。p_self → p_new_self 是同一個人。
-- 其他人只有「跟開家的人同名」才當作同一個，其餘一律新增（撞名就加數字）：兩邊的「媽媽」多半是兩個人，併錯會看到別人的帳。
create function public.household_move(p_entries uuid[], p_settles uuid[], p_to uuid, p_self uuid, p_new_self uuid, p_by uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_map jsonb := jsonb_build_object(p_self, p_new_self); m household_members; v_id uuid; v_name text; i int;
begin
  for m in select * from household_members x where x.id <> p_self
             and (exists (select 1 from household_shares s where s.member_id = x.id and s.entry_id = any (p_entries))
               or exists (select 1 from household_settlements s where s.id = any (p_settles) and x.id in (s.from_member_id, s.to_member_id)))
           order by x.sort_order, x.id loop
    select x.id into v_id from household_members x join households h on h.id = x.household_id
      where x.household_id = p_to and x.name = m.name and x.id <> p_new_self and x.user_id = h.owner_id;
    if v_id is null then
      v_name := m.name; i := 1;                    -- 同名的另一個人：後面加數字
      while exists (select 1 from household_members where household_id = p_to and name = v_name) loop
        i := i + 1; v_name := left(m.name, 36) || ' ' || i;
      end loop;
      insert into household_members (household_id, name, emoji, brought_by, sort_order)
        values (p_to, v_name, m.emoji, p_by, (select coalesce(max(sort_order), 0) + 1 from household_members where household_id = p_to))
        returning id into v_id;
    end if;
    v_map := v_map || jsonb_build_object(m.id, v_id);
  end loop;

  update household_entries set household_id = p_to, payer_member_id = (v_map->>payer_member_id::text)::uuid where id = any (p_entries);
  update household_shares set member_id = (v_map->>member_id::text)::uuid where entry_id = any (p_entries);
  update household_settlements set household_id = p_to, from_member_id = (v_map->>from_member_id::text)::uuid,
         to_member_id = (v_map->>to_member_id::text)::uuid where id = any (p_settles);
  update household_settlement_items set member_id = (v_map->>member_id::text)::uuid where settlement_id = any (p_settles);
end $$;

-- 開這個家的人的名字（邀請頁要說是誰邀的）
create function public.household_owner_name(p_home uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select m.name from household_members m where m.household_id = h.id and m.user_id = h.owner_id), '')
    from households h where h.id = p_home;
$$;

-- ── 開這個家的人：看狀態、產生連結、解除 ─────────────────────────────────────
create function public.household_link_state(p_member uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('linked', m.user_id is not null, 'email', (select u.email from auth.users u where u.id = m.user_id))
    from household_members m join households h on h.id = m.household_id
   where m.id = p_member and h.owner_id = (select auth.uid()) and m.user_id is distinct from h.owner_id;
$$;

create function public.create_household_invite(p_member uuid)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_code text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  perform 1 from household_members m join households h on h.id = m.household_id
    where m.id = p_member and m.user_id is null and h.owner_id = (select auth.uid())
      and (m.brought_by is null or m.brought_by = h.owner_id) for update of m;
  if not found then raise exception 'not invitable' using errcode = '42501'; end if;
  insert into household_invites (member_id, code_hash, expires_at) values (p_member, invite_hash(v_code), now() + interval '7 days')
    on conflict (member_id) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at, used_by = null, created_at = now();
  return v_code;
end $$;

create function public.unlink_household_member(p_member uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_home uuid; v_uid uuid; v_new uuid; v_me uuid; v_entries uuid[]; v_settles uuid[]; m household_members; st household_settlements; v_half uuid; v_sum int;
begin
  select h.id into v_home from households h join household_members x on x.household_id = h.id
   where x.id = p_member and h.owner_id = (select auth.uid()) for update of h;
  if v_home is null then return false; end if;
  select * into m from household_members where id = p_member for update;
  v_uid := m.user_id;
  if v_uid = auth.uid() then return false; end if;              -- 開家的人不能把自己拿掉
  delete from household_invites where member_id = p_member;     -- 還沒用掉的連結一起作廢
  if v_uid is null then return true; end if;                    -- 已經解除過
  perform pg_advisory_xact_lock(hashtextextended('household:' || v_uid, 0));

  -- 只有他看得到的帳：有他、而且沒有別的帳號在裡面。留著的話，之後連上別的帳號就會被看光
  select array_agg(e.id) into v_entries from household_entries e where e.household_id = v_home
     and exists (select 1 from household_shares s where s.entry_id = e.id and s.member_id = p_member)
     and not exists (select 1 from household_shares s join household_members o on o.id = s.member_id
                      where s.entry_id = e.id and o.user_id is not null and o.id <> p_member);
  v_entries := coalesce(v_entries, '{}');
  -- 一次結清裡，有的帳跟著走、有的留下：拆成兩張，各自的金額照自己的明細加總
  for st in select x.* from household_settlements x where x.household_id = v_home and p_member in (x.from_member_id, x.to_member_id)
             and exists (select 1 from household_settlement_items i where i.settlement_id = x.id and i.entry_id = any (v_entries))
             and exists (select 1 from household_settlement_items i where i.settlement_id = x.id and i.entry_id <> all (v_entries)) loop
    insert into household_settlements (household_id, from_member_id, to_member_id, amount, settled_on, created_by, created_at)
      values (v_home, st.from_member_id, st.to_member_id, 0, st.settled_on, st.created_by, st.created_at) returning id into v_half;
    update household_settlement_items set settlement_id = v_half where settlement_id = st.id and entry_id = any (v_entries);
    for v_half in select unnest(array[v_half, st.id]) loop
      select coalesce(sum(case when i.member_id = st.from_member_id then i.repaid else -i.repaid end), 0) into v_sum
        from household_settlement_items i where i.settlement_id = v_half;
      update household_settlements set amount = abs(v_sum), from_member_id = case when v_sum < 0 then st.to_member_id else st.from_member_id end,
             to_member_id = case when v_sum < 0 then st.from_member_id else st.to_member_id end where id = v_half;
    end loop;
  end loop;
  -- 結清紀錄：對方沒有帳號，而且裡面的每一筆都跟著走的才搬
  select array_agg(s.id) into v_settles from household_settlements s where s.household_id = v_home
     and p_member in (s.from_member_id, s.to_member_id)
     and not exists (select 1 from household_members o where o.id in (s.from_member_id, s.to_member_id) and o.user_id is not null and o.id <> p_member)
     and not exists (select 1 from household_settlement_items i where i.settlement_id = s.id and i.entry_id <> all (v_entries));

  insert into households (owner_id) values (v_uid) on conflict (owner_id) do update set owner_id = excluded.owner_id returning id into v_new;
  insert into household_members (household_id, name, emoji, sort_order) values (v_new, m.name, m.emoji, 0) returning id into v_me;
  perform household_move(v_entries, coalesce(v_settles, '{}'), v_new, p_member, v_me, v_uid);
  update household_members set user_id = null where id = p_member;
  update household_members set user_id = v_uid where id = v_me;
  return true;
end $$;

-- ── 收到連結的人 ─────────────────────────────────────────────────────────────
-- 登入前只說是誰邀的；登入後才說是哪個人、自己有幾筆會搬過去。兩種都沒有金額和店名。
-- state：ok 可以加入　joined 已經加入了　self 這個家的人自己點開　busy 已經跟別的家人一起記了
create function public.peek_household_invite(p_code text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); m household_members; v_used uuid; v_mine household_members; v_state text := 'ok'; v_n int := 0; v_shared int := 0;
begin
  select x.* into m from household_invites i join household_members x on x.id = i.member_id
   where i.code_hash = invite_hash(p_code) and i.expires_at > now();
  select i.used_by into v_used from household_invites i where i.member_id = m.id;
  if m.id is null or (m.user_id is not null and m.user_id is distinct from v_uid)
     or (v_used is not null and v_used is distinct from v_uid) then
    return jsonb_build_object('ok', false, 'owner', null, 'name', null, 'emoji', null); end if;
  if v_uid is null then
    return jsonb_build_object('ok', true, 'owner', household_owner_name(m.household_id), 'name', null, 'emoji', null); end if;
  select * into v_mine from household_members where user_id = v_uid;
  if v_mine.id = m.id then v_state := 'joined';
  elsif v_mine.household_id = m.household_id then v_state := 'self';
  elsif exists (select 1 from household_members where household_id = v_mine.household_id and user_id is not null and user_id <> v_uid) then v_state := 'busy';
  elsif v_mine.id is not null then
    select count(*), count(*) filter (where exists (
             select 1 from household_shares s join household_members o on o.id = s.member_id
               join household_members t on t.household_id = m.household_id and t.name = o.name
               join households h on h.id = t.household_id and h.owner_id = t.user_id
              where s.entry_id = e.id and o.id <> v_mine.id))
      into v_n, v_shared from household_entries e where e.household_id = v_mine.household_id and e.deleted_at is null;
  end if;
  return jsonb_build_object('ok', true, 'owner', household_owner_name(m.household_id), 'name', m.name, 'emoji', m.emoji,
                            'state', v_state, 'moving', v_n, 'shared', v_shared);
end $$;

-- 加入。失敗只回 false，不說原因（原因在 peek 的 state）
create function public.accept_household_invite(p_code text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_member uuid; v_home uuid; v_used uuid; v_old uuid; v_me uuid; v_entries uuid[]; v_settles uuid[];
begin
  if v_uid is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('household:' || v_uid, 0));   -- 跟第一次打開「日常」同一把鎖
  select i.member_id, i.used_by into v_member, v_used from household_invites i
   where i.code_hash = invite_hash(p_code) and i.expires_at > now() for update;
  if v_member is null then return false; end if;
  select id, household_id into v_me, v_old from household_members where user_id = v_uid;
  if v_me = v_member then return true; end if;                                 -- 上一次其實成功了
  if v_used is not null then return false; end if;
  select household_id into v_home from household_members where id = v_member and user_id is null for update;
  if v_home is null or v_home = v_old then return false; end if;

  if v_old is not null then
    perform 1 from households where id = v_old for update;                     -- 另一支手機正在記的那筆先等它存完
    if exists (select 1 from household_members where household_id = v_old and user_id <> v_uid) then return false; end if;
    select coalesce(array_agg(id), '{}') into v_entries from household_entries where household_id = v_old;
    select coalesce(array_agg(id), '{}') into v_settles from household_settlements where household_id = v_old;
    perform household_move(v_entries, v_settles, v_home, v_me, v_member, v_uid);
    delete from households where id = v_old;                                   -- 帳都搬走了，剩下的只有名單
  end if;
  update household_members set user_id = v_uid where id = v_member;
  update household_invites set used_by = v_uid where member_id = v_member;
  return true;
end $$;

revoke execute on function public.household_move(uuid[], uuid[], uuid, uuid, uuid, uuid), public.household_owner_name(uuid) from public, anon, authenticated;
revoke execute on function public.household_link_state(uuid), public.create_household_invite(uuid), public.unlink_household_member(uuid),
  public.accept_household_invite(text) from public, anon;
revoke execute on function public.peek_household_invite(text) from public;
grant execute on function public.household_link_state(uuid), public.create_household_invite(uuid), public.unlink_household_member(uuid),
  public.accept_household_invite(text) to authenticated;
grant execute on function public.peek_household_invite(text) to anon, authenticated;

commit;

-- rollback（已經加入的人會留在家裡，只是不能再邀）：
-- drop function if exists public.household_link_state(uuid), public.create_household_invite(uuid), public.unlink_household_member(uuid),
--   public.peek_household_invite(text), public.accept_household_invite(text), public.household_move(uuid[], uuid[], uuid, uuid, uuid, uuid), public.household_owner_name(uuid);
-- drop table if exists public.household_invites; alter table public.household_members drop column if exists brought_by;
