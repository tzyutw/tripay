-- 040　多人一起記 單 6：邀請、加入、退出、移出
--
-- 狀態：**還沒套用正式資料庫**。讓另一個帳號看得到帳屬於隱私，要 Rozi 點頭。先套 020～024、030、032。
-- 單獨套這支，加入的人還看不到任何帳；看得到、能記帳的規則在 041，兩支一起套。
--
-- 跟副卡（021）、日常（032）的邀請同一套做法：代碼只存雜湊、登入前只說是誰邀的、失敗不說原因。
-- 差別：那兩種一條連結給一個人；這裡一條連結丟群組，點開的人自己選是誰。所以各用各的表，不共用。
--
-- 加入只寫 trip_members.user_id，**不寫 people**：能記這一趟，不等於看得到副卡。

begin;

/* 正式資料庫目前不該有人連著。有的話先停下來看是誰，不然套完 041 他就看得到帳了 */
do $$ begin
  if exists (select 1 from public.trip_members where user_id is not null) then
    raise exception '已經有成員連著帳號，先確認是誰再套用';
  end if;
end $$;
/* 帳號整個刪掉時，那個名字要空出來 */
alter table public.trip_members add constraint trip_members_user_id_fkey foreign key (user_id) references public.profiles(id) on delete set null;

create table public.trip_invites (
  id         uuid primary key default gen_random_uuid(),
  trip_id    uuid not null references public.trips(id) on delete cascade,
  code_hash  text not null unique,                 -- 只存雜湊，代碼只在產生時回傳一次
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index trip_invites_trip_idx on public.trip_invites (trip_id);
alter table public.trip_invites enable row level security;
revoke all on public.trip_invites from public, anon, authenticated;

-- 誰用哪個名字加入過。移出、退出之後還留著，那幾筆帳才寫得出「小美記的」
create table public.trip_joins (
  id          uuid primary key default gen_random_uuid(),
  trip_id     uuid not null references public.trips(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  member_id   uuid references public.trip_members(id) on delete set null,
  member_name text not null,                        -- 成員被拿掉之後用這個
  joined_at   timestamptz not null default clock_timestamp(),
  left_at     timestamptz
);
create index trip_joins_trip_idx on public.trip_joins (trip_id, user_id);
alter table public.trip_joins enable row level security;
revoke all on public.trip_joins from public, anon, authenticated;

-- 前端可以改成員的名字、emoji，但不能自己填帳號，只有下面的函式可以（跟 020 的 people_guard_account 同一招）。
-- 刻意不是 security definer：要靠 current_user 分辨是前端直接寫，還是函式在寫
create function public.trip_member_guard_account()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.user_id := case when tg_op = 'UPDATE' then old.user_id end;
    /* 成員搬到別趟，帳號會跟著過去。沒有這種用法，直接擋 */
    if tg_op = 'UPDATE' and new.trip_id <> old.trip_id then raise exception 'wrong_trip' using errcode = '22023'; end if;
  end if;
  return new;
end $$;
revoke execute on function public.trip_member_guard_account() from public, anon, authenticated;
create trigger trip_member_guard_account before insert or update on public.trip_members
  for each row execute function public.trip_member_guard_account();

-- 帳號離開成員那一列時（退出、移出、成員被刪、行程的人被改掉），加入紀錄補上離開時間
create function public.trip_member_left()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.user_id is not null and (tg_op = 'DELETE' or new.user_id is distinct from old.user_id) then
    update trip_joins set left_at = clock_timestamp()
     where trip_id = old.trip_id and user_id = old.user_id and left_at is null;
  end if;
  return null;
end $$;
revoke execute on function public.trip_member_left() from public, anon, authenticated;
create trigger trip_member_left after update or delete on public.trip_members
  for each row execute function public.trip_member_left();

-- ── 內部用（前端叫不到）──────────────────────────────────────────────────────
-- 開行程的人叫什麼：他在這趟的名字，沒有才用帳號的名字
create function public.trip_owner_name(p_trip uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(m.name, nullif(btrim(p.display_name), ''), '')
    from trips t left join trip_members m on m.id = t.owner_member_id and m.trip_id = t.id
                 left join profiles p on p.id = t.owner_id
   where t.id = p_trip;
$$;

create function public.trip_of_invite(p_code text)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select i.trip_id from trip_invites i join trips t on t.id = i.trip_id
   where i.code_hash = invite_hash(p_code) and i.expires_at > now() and t.kind = 'trip';
$$;

-- 還沒有人選、可以選的名字。開行程的人自己那一位不列
create function public.trip_open_members(p_trip uuid)
returns setof trip_members language sql stable security definer set search_path = public, pg_temp as $$
  select m.* from trip_members m join trips t on t.id = m.trip_id
   where m.trip_id = p_trip and m.user_id is null and m.id is distinct from t.owner_member_id;
$$;

-- 連過副卡的人直接認得，不用選。認錯的後果是用別人的名字記帳，所以寧可多問一次：
-- 成員改過名或表情（person_id 可能還連著原來那位）、同名的不只一位、被移出或退出過的，都不自動認
create function public.trip_known_member(p_trip uuid, p_uid uuid)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select min(m.id::text)::uuid
    from trip_open_members(p_trip) m join trips t on t.id = m.trip_id
    join people p on p.id = m.person_id and p.owner_id = t.owner_id
   where p.account_id = p_uid and btrim(p.name) = btrim(m.name)
     and (p.emoji = m.emoji or ((p.emoji = '' or m.emoji = '')
          and (select count(*) from people q where q.owner_id = t.owner_id and btrim(q.name) = btrim(m.name)) = 1))
     and not exists (select 1 from trip_joins j where j.trip_id = p_trip and j.user_id = p_uid)
  having count(*) = 1;
$$;
revoke execute on function public.trip_owner_name(uuid), public.trip_of_invite(text), public.trip_open_members(uuid),
  public.trip_known_member(uuid, uuid) from public, anon, authenticated;

-- ── 開行程的人 ───────────────────────────────────────────────────────────────
-- 每次給一條新的，之前傳出去的照樣能用（群組裡那條不會因為再按一次就壞掉）；要停就全部一起停
create function public.create_trip_invite(p_trip uuid)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_code text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  perform 1 from trips where id = p_trip and owner_id = (select auth.uid()) and kind = 'trip' for update;
  if not found then raise exception 'not invitable' using errcode = '42501'; end if;
  delete from trip_invites where trip_id = p_trip and expires_at <= now();
  insert into trip_invites (trip_id, code_hash, expires_at) values (p_trip, invite_hash(v_code), now() + interval '14 days');
  return v_code;
end $$;

create function public.revoke_trip_invites(p_trip uuid)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
  perform 1 from trips where id = p_trip and owner_id = (select auth.uid()) for update;    -- 正在加入的那一位先做完
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from trip_invites where trip_id = p_trip;
  get diagnostics n = row_count;
  return n;
end $$;

-- 邀請頁：每個名字連到哪個帳號、還有沒有能用的連結。不是開行程的人回 null
create function public.trip_companions(p_trip uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'live', exists (select 1 from trip_invites i where i.trip_id = t.id and i.expires_at > now()),
    'joined', coalesce((select jsonb_agg(jsonb_build_object('member_id', m.id, 'email', u.email) order by m.sort_order, m.id)
                          from trip_members m join auth.users u on u.id = m.user_id where m.trip_id = t.id), '[]'::jsonb))
    from trips t where t.id = p_trip and t.owner_id = (select auth.uid()) and t.kind = 'trip';
$$;

-- 移出。p_stop：之前傳出去的邀請連結和分享連結一起停用（不勾的話，他點原本的連結可以重選自己是誰）
create function public.remove_trip_companion(p_member uuid, p_stop boolean)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_trip uuid;
begin
  select m.trip_id into v_trip from trip_members m where m.id = p_member;
  perform 1 from trips where id = v_trip and owner_id = (select auth.uid()) for update;
  if not found then return false; end if;
  update trip_members set user_id = null where id = p_member;
  if p_stop then
    delete from trip_invites where trip_id = v_trip;
    update trips set share_token = gen_random_uuid()::text where id = v_trip;
  end if;
  return true;
end $$;

-- ── 收到連結的人 ─────────────────────────────────────────────────────────────
-- 登入前只有行程名和誰邀的；登入後才有名單。都沒有金額。
-- state：ok 可以加入　joined 已經加入了　owner 自己開的行程
create function public.peek_trip_invite(p_code text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_trip uuid := trip_of_invite(p_code); t trips; v_state text := 'ok';
begin
  if v_trip is null then return jsonb_build_object('ok', false); end if;
  select * into t from trips where id = v_trip;
  if v_uid is null then return jsonb_build_object('ok', true, 'owner', trip_owner_name(v_trip), 'trip', t.name); end if;
  if t.owner_id = v_uid then v_state := 'owner';
  elsif exists (select 1 from trip_members where trip_id = v_trip and user_id = v_uid) then v_state := 'joined'; end if;
  return jsonb_build_object('ok', true, 'owner', trip_owner_name(v_trip), 'trip', t.name, 'state', v_state)
    || case when v_state <> 'ok' then jsonb_build_object('trip_id', v_trip)
       else jsonb_build_object('me', trip_known_member(v_trip, v_uid), 'members', coalesce(
         (select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'emoji', m.emoji, 'sort_order', m.sort_order) order by m.sort_order, m.id)
            from trip_open_members(v_trip) m), '[]'::jsonb)) end;
end $$;

-- 加入。回傳 status：ok（附 trip_id）｜taken 這個名字已經有人了｜gone 連結不能用了
create function public.accept_trip_invite(p_code text, p_member uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_trip uuid := trip_of_invite(p_code); m trip_members;
begin
  if v_uid is null or v_trip is null then return jsonb_build_object('status', 'gone'); end if;
  /* 同一趟的加入、停用、移出排隊做；排到時再看一次連結還在不在 */
  perform 1 from trips where id = v_trip for update;
  if trip_of_invite(p_code) is null then return jsonb_build_object('status', 'gone'); end if;
  if exists (select 1 from trips where id = v_trip and owner_id = v_uid)                       -- 自己開的不會變成旅伴
     or exists (select 1 from trip_members where trip_id = v_trip and user_id = v_uid) then     -- 上一次其實成功了，或換一支手機再點
    return jsonb_build_object('status', 'ok', 'trip_id', v_trip);
  end if;
  select * into m from trip_open_members(v_trip) x where x.id = p_member;
  if m.id is null then return jsonb_build_object('status', 'taken'); end if;
  update trip_members set user_id = v_uid where id = m.id;
  if not found then return jsonb_build_object('status', 'taken'); end if;      -- 開行程的人剛好把這位拿掉
  insert into trip_joins (trip_id, user_id, member_id, member_name) values (v_trip, v_uid, m.id, m.name);
  return jsonb_build_object('status', 'ok', 'trip_id', v_trip);
end $$;

create function public.leave_trip(p_trip uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then return false; end if;
  update trip_members set user_id = null where trip_id = p_trip and user_id = auth.uid();
  return found;
end $$;

revoke execute on function public.create_trip_invite(uuid), public.revoke_trip_invites(uuid), public.trip_companions(uuid),
  public.remove_trip_companion(uuid, boolean), public.accept_trip_invite(text, uuid), public.leave_trip(uuid) from public, anon;
grant execute on function public.create_trip_invite(uuid), public.revoke_trip_invites(uuid), public.trip_companions(uuid),
  public.remove_trip_companion(uuid, boolean), public.accept_trip_invite(text, uuid), public.leave_trip(uuid) to authenticated;
revoke execute on function public.peek_trip_invite(text) from public;
grant execute on function public.peek_trip_invite(text) to anon, authenticated;

commit;

-- 退回：supabase/rollback/040_042.sql
