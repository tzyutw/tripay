-- 051　跟同一位家人：旅遊、副卡、日常可以一起結，也可以分開結（2026-12-25）
--
-- 狀態：**還沒套用正式資料庫**，要 Rozi 點頭。接在 042 之後，比新版前端先套用。
-- 依據：Rozi 2026-12-24「我想要Ａ＋Ｂ都做」。做法：/mnt/project-files/household/合起來結_資料位置核對.md
--
-- 原則
--   * 旅遊和副卡的帳留在原處，不抄進日常，所以不會算進「這個月實際付了」。
--   * 日常只記「這次結清，也付了哪一趟的多少」（household_settlement_trips）。
--   * 兩個人在某一趟用日常結過，那一趟他們之間的差額就歸日常管：之後重新結算，
--     行程那邊自動標成付清，差的（多的或少的）回到日常「還沒結的帳」。已經付的不會再要一次。
--   * 結算怎麼算完全沒動；這裡只讀結算的結果。

begin;

-- 這一筆是日常那邊付的，不是在行程裡按的
alter table public.settlement_items add column via_household boolean not null default false;
-- 解除一起記之後，旅遊還要認得出這個人是誰；只拿來對人，不給任何權限
alter table public.household_members add column known_user_id uuid references public.profiles(id) on delete set null;

create table public.household_settlement_trips (
  id             uuid primary key default gen_random_uuid(),
  settlement_id  uuid not null references public.household_settlements(id) on delete cascade,
  trip_id        uuid references public.trips(id) on delete set null,          -- 行程刪掉了，結清紀錄還要對得起來
  from_member_id uuid references public.trip_members(id) on delete set null,    -- 行程裡的誰付給誰
  to_member_id   uuid references public.trip_members(id) on delete set null,
  name           text not null,
  kind           trip_kind not null,
  on_date        date not null,
  dir            smallint not null check (dir in (1, -1)),                      -- 1＝跟這次轉帳同方向，-1＝反方向（抵掉的）
  repaid         integer not null,
  waived         integer not null default 0,
  unique (settlement_id, trip_id)
);
create index household_settlement_trips_trip   on public.household_settlement_trips (trip_id);
create index household_settlement_trips_from   on public.household_settlement_trips (from_member_id);
create index household_settlement_trips_to     on public.household_settlement_trips (to_member_id);
alter table public.household_settlement_trips enable row level security;
revoke all on public.household_settlement_trips from anon, authenticated;
grant select on public.household_settlement_trips to authenticated;
-- 轉帳的兩個人都看得到這次包含哪一趟、多少錢；套用 household_settlements 自己的政策
create policy "household_settlement_trips: involved read" on public.household_settlement_trips
  for select to authenticated using (exists (select 1 from public.household_settlements s where s.id = settlement_id));

-- ── 內部用（前端叫不到）──────────────────────────────────────────────────────
-- 這位家人是這一趟裡的誰。帳號對不起來就當作不同人；只有名字一樣不算
create function public.household_trip_member(h public.household_members, t public.trips)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select m.id from trip_members m left join people p on p.id = m.person_id
   cross join lateral (select coalesce(h.user_id, h.known_user_id) as uid) u
   where m.trip_id = t.id
     and (m.user_id = u.uid or (t.owner_id = u.uid and m.id = t.owner_member_id) or m.person_id = h.person_id or p.account_id = u.uid)
     and not coalesce(m.user_id <> u.uid, false) and not coalesce(p.account_id <> u.uid, false)
     -- 名單上有兩列是同一個人（解除後又用新的一列加入）：只算在有帳號的那一列，不然同一趟會算兩次
     and not (h.user_id is null and exists (select 1 from household_members o where o.household_id = h.household_id and o.id <> h.id
               and (o.user_id in (m.user_id, p.account_id, case when m.id = t.owner_member_id then t.owner_id end)
                    or (o.user_id is null and o.known_user_id = h.known_user_id and o.id < h.id       -- 被留下的那一列也要真的對得上這位旅伴
                        and (u.uid in (m.user_id, p.account_id, case when m.id = t.owner_member_id then t.owner_id end) or o.person_id = m.person_id)))))
   order by (m.user_id = u.uid) is true desc, (t.owner_id = u.uid and m.id = t.owner_member_id) is true desc,
            (m.person_id = h.person_id) is true desc, m.sort_order, m.id limit 1;
$$;

-- 我看不看得到這一趟：自己開的、加入的，或別人的副卡帳單裡有我。只有一起記日常的人看不到
create function public.household_trip_visible(t public.trips)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select can_see_trip(t.id) or (t.kind = 'statement' and exists (
    select 1 from trip_members m join people p on p.id = m.person_id
     where m.trip_id = t.id and p.owner_id = t.owner_id and p.account_id = (select auth.uid())));
$$;

-- 這一趟兩個人之間還差多少。所有地方都問這一支。正＝b 要給 a
--   amount 最後一次結算說的　paid 已經付過的　owed 還差的（還沒結算＝空的）
create function public.household_trip_state(p_trip uuid, p_a uuid, p_b uuid)
returns table (settled_at timestamptz, times int, amount int, paid int, owed int)
language sql stable security definer set search_path = public, pg_temp as $$
  with cur as (
    select s.id, s.created_at, s.settled_at from settlements s join trips t on t.id = s.trip_id
     where s.trip_id = p_trip and s.status = 'confirmed' and t.status in ('settled', 'archived')
     order by s.created_at desc, s.id desc limit 1
  ), it as (
    select s.id, s.created_at, sum(case when i.from_member_id = p_b then i.amount else -i.amount end)::int as v,
           bool_and(i.is_cleared) as ticked, bool_or(i.via_household) as via
      from settlement_items i join settlements s on s.id = i.settlement_id
     where s.trip_id = p_trip and s.status = 'confirmed' and i.from_member_id in (p_a, p_b) and i.to_member_id in (p_a, p_b)
     group by s.id
  ), h as (
    select count(*)::int as n, coalesce(sum(case when x.from_member_id = p_b then x.repaid + x.waived else -x.repaid - x.waived end), 0)::int as v
      from household_settlement_trips x where x.trip_id = p_trip and x.from_member_id in (p_a, p_b) and x.to_member_id in (p_a, p_b)
  ), o as (
    -- 更早那次結算在行程裡標過付清：標的時候那一筆就是全部付完，所以只看最近一次，不能每次相加
    select it.v from it, h where it.ticked and (not it.via or h.n = 0)
       and it.created_at < coalesce((select created_at from cur), 'infinity') order by it.created_at desc limit 1
  ), z as (
    select coalesce((select it.v from it join cur on cur.id = it.id), 0) as v,
           coalesce((select it.ticked from it join cur on cur.id = it.id), true) as ticked, coalesce((select v from o), 0) as before
  )
  select (select settled_at from cur), h.n, z.v, z.before + h.v,
         case when not exists (select 1 from cur) then null
              when h.n > 0 then z.v - z.before - h.v          -- 結過的，差額歸日常管
              when not exists (select 1 from it join cur on cur.id = it.id) then -z.before     -- 這次沒有他們的帳了，之前付的要還
              when z.ticked then 0                            -- 行程裡標過付清，或兩個人之間本來就沒有
              else z.v - z.before end
    from z, h;
$$;

-- ── 畫面用 ───────────────────────────────────────────────────────────────────
-- 我跟每位家人，旅遊和副卡還差多少。left 正＝對方要給我，空的＝還沒結算
-- old＝開始記日常之前就結算好的：多半早就付了、只是沒標，所以不先算進去
create function public.household_trip_dues()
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

-- 行程的結算頁用：哪兩個人在日常結過這一趟、付過多少、還差多少。正＝from 給 to
create function public.trip_household_paid(p_trip uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('from', q.b, 'to', q.a, 'paid', s.paid, 'left', s.owed) order by q.a, q.b), '[]'::jsonb)
    from (select distinct least(h.from_member_id, h.to_member_id) as a, greatest(h.from_member_id, h.to_member_id) as b
            from household_settlement_trips h where h.trip_id = p_trip and h.from_member_id is not null and h.to_member_id is not null and can_see_trip(p_trip)) q
   cross join lateral household_trip_state(p_trip, q.a, q.b) s;
$$;

-- ── 結清、改回還沒：030 的兩支，多了旅遊和副卡那一段，其他一字未動 ─────────────
drop function public.settle_household(uuid, int, date, jsonb, uuid);
create or replace function public.settle_household(p_other uuid, p_amount int, p_on date, p_items jsonb, p_new_id uuid default gen_random_uuid(),
  p_trips jsonb default '[]')
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_me uuid := my_household_member_id(); v_home uuid := my_household_id(); v_id uuid; v_sum bigint := 0; v_gain bigint := 0;
  r record; v_payer uuid; v_debtor uuid; v_left int;
  v_mine household_members; v_theirs household_members; t trips; v_a uuid; v_b uuid;
begin
  if v_me is null or p_other = v_me
     or not exists (select 1 from household_members where id = p_other and household_id = v_home) then
    raise exception 'not yours' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_typeof(p_trips) is distinct from 'array'
     or jsonb_array_length(p_items) + jsonb_array_length(p_trips) = 0 then
    raise exception 'no items' using errcode = 'HH003'; end if;
  insert into household_settlements (id, household_id, from_member_id, to_member_id, amount, settled_on, created_by)
    values (p_new_id, v_home, case when p_amount >= 0 then p_other else v_me end, case when p_amount >= 0 then v_me else p_other end,
            abs(p_amount), p_on, auth.uid()) on conflict (id) do nothing returning id into v_id;
  if v_id is null then                           -- 同一次結清送了兩次；金額不一樣就不是同一次
    if exists (select 1 from household_settlements where id = p_new_id and created_by = auth.uid()
                and p_other in (from_member_id, to_member_id) and amount = abs(p_amount)) then return p_new_id; end if;
    raise exception 'changed' using errcode = 'HH001'; end if;
  -- ── 旅遊和副卡（051）：先鎖行程再鎖日常的帳。金額都是「我」的角度，正＝對方給我 ──
  select * into v_mine from household_members where id = v_me;
  select * into v_theirs from household_members where id = p_other;
  perform 1 from trips where id in (select (x->>'trip_id')::uuid from jsonb_array_elements(p_trips) x) order by id for update;
  for r in select (x->>'trip_id')::uuid trip_id, (x->>'left')::int l, (x->>'repaid')::int repaid, coalesce((x->>'waived')::int, 0) waived
             from jsonb_array_elements(p_trips) x order by 1 loop
    select * into t from trips where id = r.trip_id;
    if not found or not household_trip_visible(t) then raise exception 'changed' using errcode = 'HH001'; end if;
    v_a := household_trip_member(v_mine, t); v_b := household_trip_member(v_theirs, t);
    -- 開行程的人可能正好在行程那邊按「標記付清」：等他按完再看
    perform 1 from settlement_items i join settlements s on s.id = i.settlement_id
      where s.trip_id = t.id and i.from_member_id in (v_a, v_b) and i.to_member_id in (v_a, v_b) order by i.id for update of i;
    v_left := (select q.owed from household_trip_state(t.id, v_a, v_b) q);
    if v_left is null or v_left = 0 or v_left is distinct from r.l then raise exception 'changed' using errcode = 'HH001'; end if;
    if r.repaid is null then raise exception 'bad trip' using errcode = 'HH003'; end if;
    continue when r.repaid = 0 and r.waived = 0;
    insert into household_settlement_trips (settlement_id, trip_id, from_member_id, to_member_id, name, kind, on_date, dir, repaid, waived)
      values (v_id, t.id, case when v_left > 0 then v_b else v_a end, case when v_left > 0 then v_a else v_b end, t.name, t.kind, t.end_date,
              case when (v_left > 0) = (p_amount >= 0) then 1 else -1 end, sign(v_left) * r.repaid, sign(v_left) * r.waived);
    update settlement_items i set is_cleared = true, cleared_at = now(), via_household = true
     where not i.is_cleared and i.from_member_id in (v_a, v_b) and i.to_member_id in (v_a, v_b)
       and i.settlement_id = (select s.id from settlements s where s.trip_id = t.id and s.status = 'confirmed' order by s.created_at desc, s.id desc limit 1);
    v_sum := v_sum + r.repaid;
    v_gain := v_gain - r.waived;
  end loop;
  for r in select (x->>'entry_id')::uuid entry_id, (x->>'left')::int as l, (x->>'repaid')::int repaid,
                  coalesce((x->>'waived')::int, 0) waived
             from jsonb_array_elements(p_items) x order by 1 loop
    select payer_member_id into v_payer from household_entries where id = r.entry_id and deleted_at is null for update;
    v_debtor := case when v_payer = v_me then p_other when v_payer = p_other then v_me end;
    if v_debtor is null then raise exception 'changed' using errcode = 'HH001'; end if;
    select amount - repaid - waived into v_left from household_shares
      where entry_id = r.entry_id and member_id = v_debtor for update;
    if v_left is distinct from r.l then raise exception 'changed' using errcode = 'HH001'; end if;
    continue when r.repaid = 0 and r.waived = 0;   -- 這次沒還到，不算結清過
    update household_shares set repaid = repaid + r.repaid, waived = waived + r.waived
      where entry_id = r.entry_id and member_id = v_debtor;
    update household_entries set updated_at = clock_timestamp(), updated_by = auth.uid() where id = r.entry_id;
    insert into household_settlement_items (settlement_id, entry_id, member_id, repaid, waived)
      values (v_id, r.entry_id, v_debtor, r.repaid, r.waived);
    v_sum := v_sum + case when v_debtor = p_other then r.repaid else -r.repaid end;
    v_gain := v_gain + case when v_debtor = p_other then -r.waived else r.waived end;
  end loop;
  -- 自己佔便宜的零頭最多 10 元，更多要由吃虧的那一位來說不用補
  if v_gain > 10 then raise exception 'waive only by creditor' using errcode = 'HH003'; end if;
  if v_sum <> p_amount then raise exception 'sum mismatch' using errcode = 'HH003'; end if;
  return v_id;
end $$;

create or replace function public.undo_household_settlement(p_settlement uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int; v_items int;
begin
  -- 051：先鎖行程，順序跟刪行程一樣，同時按才不會互卡
  perform 1 from trips where id in (select trip_id from household_settlement_trips where settlement_id = p_settlement) order by id for update;
  perform 1 from household_settlements where id = p_settlement
     and my_household_member_id() in (from_member_id, to_member_id) for update;
  if not found then raise exception 'not yours' using errcode = '42501'; end if;
  -- 旅遊和副卡（051）：拿掉這次付的。兩個人在這一趟都沒有別次了，行程那邊就變回還沒付清
  with gone as (delete from household_settlement_trips where settlement_id = p_settlement returning *)
  update settlement_items i set is_cleared = false, cleared_at = null, via_household = false
    from gone g, settlements s
   where s.trip_id = g.trip_id and i.settlement_id = s.id and i.via_household
     and i.from_member_id in (g.from_member_id, g.to_member_id) and i.to_member_id in (g.from_member_id, g.to_member_id)
     and not exists (select 1 from household_settlement_trips h where h.trip_id = g.trip_id and h.settlement_id <> p_settlement
                      and h.from_member_id in (g.from_member_id, g.to_member_id) and h.to_member_id in (g.from_member_id, g.to_member_id));
  -- 先鎖帳再動分攤，順序跟記帳一樣，兩邊同時按才不會互卡
  perform 1 from household_entries where id in (select entry_id from household_settlement_items where settlement_id = p_settlement)
    order by id for update;
  select count(*) into v_items from household_settlement_items where settlement_id = p_settlement;
  update household_shares s set repaid = s.repaid - i.repaid, waived = s.waived - i.waived
    from household_settlement_items i
   where i.settlement_id = p_settlement and s.entry_id = i.entry_id and s.member_id = i.member_id;
  get diagnostics v_n = row_count;
  if v_n <> v_items then raise exception 'undo mismatch' using errcode = 'HH003'; end if;
  update household_entries e set updated_at = clock_timestamp(), updated_by = auth.uid()
    from household_settlement_items i where i.settlement_id = p_settlement and e.id = i.entry_id;
  delete from household_settlements where id = p_settlement;
end $$;

-- ── 確認結算：041 的那一支，最後多一段 ───────────────────────────────────────
create or replace function public.confirm_settlement(p_settlement_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_trip_id uuid;
begin
  select s.trip_id into v_trip_id
  from settlements s
  join trips t on t.id = s.trip_id
  where s.id = p_settlement_id
    and s.status = 'draft'
    and t.owner_id = p_user_id
    and p_user_id = (select auth.uid());

  if not found then
    raise exception 'settlement_not_found_or_unauthorized';
  end if;
  perform 1 from trips where id = v_trip_id for update;            -- 旅伴正在存的那筆先做完，下面才看得到

  if exists (
    select 1 from settlements
    where trip_id = v_trip_id
      and status = 'draft'
      and id != p_settlement_id
      and created_at > (select created_at from settlements where id = p_settlement_id)
  ) then
    raise exception 'settlement_superseded';
  end if;

  /* 有旅伴一起記的行程：算完到按下確認之間旅伴改了帳，金額就不對了，要重算。
     往前多抓 10 秒：讀帳到寫下結算之間也有空隙。自己改的不算，沒邀過人的行程不檢查，都跟以前一樣 */
  if exists (select 1 from trip_joins where trip_id = v_trip_id)
     and exists (select 1 from expenses e join settlements s on s.id = p_settlement_id
                  where e.trip_id = v_trip_id and coalesce(e.updated_by, e.created_by) <> p_user_id
                    and e.updated_at > s.created_at - interval '10 seconds') then
    raise exception 'settlement_superseded';
  end if;

  update settlements set status = 'confirmed', settled_at = now()
  where id = p_settlement_id;

  update trips set status = 'settled', updated_at = now()
  where id = v_trip_id;

  /* 051：這兩個人在日常一起結過這一趟，差額歸日常管。這裡不能再出現一顆「標記付清」，不然會照全額再付一次 */
  update settlement_items i set is_cleared = true, cleared_at = now(), via_household = true
   where i.settlement_id = p_settlement_id and not i.is_cleared
     and exists (select 1 from household_settlement_trips h where h.trip_id = v_trip_id
                  and least(h.from_member_id, h.to_member_id) = least(i.from_member_id, i.to_member_id)
                  and greatest(h.from_member_id, h.to_member_id) = greatest(i.from_member_id, i.to_member_id));
end $$;

-- ── 拿掉家人、搬家、解除：030／032 的三支，標 051 的地方才是新的 ─────────────────
create or replace function public.remove_household_member(p_member uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from household_members where id = p_member and household_id = my_household_id()) then
    raise exception 'not yours' using errcode = '42501'; end if;
  if exists (select 1 from household_members where id = p_member and user_id is not null)
     or exists (select 1 from household_shares where member_id = p_member)
     or exists (select 1 from household_settlements where p_member in (from_member_id, to_member_id)) then     -- 051：只結過旅遊的也算有帳
    raise exception 'member in use' using errcode = 'HH002'; end if;
  -- 051：在日常付過、還有差額的旅遊，拿掉這個人就沒地方結了
  if exists (select 1 from jsonb_array_elements(household_trip_dues()) d join trips t on t.id = (d->>'trip_id')::uuid
              join household_members m on m.id = p_member
              join household_settlement_trips g on g.trip_id = t.id and household_trip_member(m, t) in (g.from_member_id, g.to_member_id)
              where (d->>'member_id')::uuid = p_member) then
    raise exception 'member in use' using errcode = 'HH002'; end if;
  delete from household_members where id = p_member;
  if not found then raise exception 'nothing deleted' using errcode = 'HH003'; end if;
end $$;

create or replace function public.household_move(p_entries uuid[], p_settles uuid[], p_to uuid, p_self uuid, p_new_self uuid, p_by uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_map jsonb := jsonb_build_object(p_self, p_new_self); m household_members; v_id uuid; v_name text; i int;
begin
  for m in select * from household_members x where x.id <> p_self
             and (exists (select 1 from household_shares s where s.member_id = x.id and s.entry_id = any (p_entries))
               or exists (select 1 from household_settlements s where s.id = any (p_settles) and x.id in (s.from_member_id, s.to_member_id))
               -- 051：整個家搬過去時，解除後留著對旅遊差額的那幾列也要帶著，不然那一趟就沒地方結
               or (x.known_user_id is not null and x.user_id is null
                   and exists (select 1 from household_members me join households o on o.id = me.household_id
                                where me.id = p_self and me.household_id = x.household_id and o.owner_id = p_by)
                   and not exists (select 1 from household_members y where y.household_id = p_to and y.user_id = x.known_user_id)))
           order by x.sort_order, x.id loop
    select x.id into v_id from household_members x join households h on h.id = x.household_id
      where x.household_id = p_to and x.id <> p_new_self and x.user_id = h.owner_id and x.name = m.name;
    if v_id is null then
      v_name := m.name; i := 1;                    -- 同名的另一個人：後面加數字
      while exists (select 1 from household_members where household_id = p_to and name = v_name) loop
        i := i + 1; v_name := left(m.name, 36) || ' ' || i;
      end loop;
      insert into household_members (household_id, name, emoji, person_id, known_user_id, brought_by, sort_order)   -- 051：帶著通訊錄的誰，旅遊才認得出來
        values (p_to, v_name, m.emoji, m.person_id, coalesce(m.known_user_id, m.user_id), p_by, (select coalesce(max(sort_order), 0) + 1 from household_members where household_id = p_to))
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

create or replace function public.unlink_household_member(p_member uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_home uuid; v_uid uuid; v_new uuid; v_me uuid; v_entries uuid[]; v_settles uuid[]; m household_members; st household_settlements; v_half uuid; v_sum int;
  v_peer household_members; v_name text; k int;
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
             -- 051：旅遊和副卡那幾行跟著他走；對方有帳號的那張兩個人都看得到，不拆
             and (exists (select 1 from household_settlement_items i where i.settlement_id = x.id and i.entry_id = any (v_entries))
               or exists (select 1 from household_settlement_trips i where i.settlement_id = x.id))
             and not exists (select 1 from household_members o where o.id in (x.from_member_id, x.to_member_id) and o.user_id is not null and o.id <> p_member)
             and exists (select 1 from household_settlement_items i where i.settlement_id = x.id and i.entry_id <> all (v_entries)) loop
    insert into household_settlements (household_id, from_member_id, to_member_id, amount, settled_on, created_by, created_at)
      values (v_home, st.from_member_id, st.to_member_id, 0, st.settled_on, st.created_by, st.created_at) returning id into v_half;
    update household_settlement_items set settlement_id = v_half where settlement_id = st.id and entry_id = any (v_entries);
    update household_settlement_trips set settlement_id = v_half where settlement_id = st.id;
    for v_half in select unnest(array[v_half, st.id]) loop
      select coalesce(sum(case when i.member_id = st.from_member_id then i.repaid else -i.repaid end), 0) into v_sum
        from household_settlement_items i where i.settlement_id = v_half;
      v_sum := v_sum + coalesce((select sum(i.dir * i.repaid) from household_settlement_trips i where i.settlement_id = v_half), 0);
      if v_sum < 0 then update household_settlement_trips set dir = -dir where settlement_id = v_half; end if;     -- 下面會把誰給誰對調
      update household_settlements set amount = abs(v_sum), from_member_id = case when v_sum < 0 then st.to_member_id else st.from_member_id end,
             to_member_id = case when v_sum < 0 then st.from_member_id else st.to_member_id end where id = v_half;
    end loop;
  end loop;
  -- 結清紀錄：對方沒有帳號，而且裡面的每一筆都跟著走的才搬
  select array_agg(s.id) into v_settles from household_settlements s where s.household_id = v_home
     and p_member in (s.from_member_id, s.to_member_id)
     and not exists (select 1 from household_members o where o.id in (s.from_member_id, s.to_member_id) and o.user_id is not null and o.id <> p_member)
     and not exists (select 1 from household_settlement_items i where i.settlement_id = s.id and i.entry_id <> all (v_entries));

  -- 051：從原本那個家開始記的那天算起，不然他之前的旅遊會全部變成「開始記日常之前的」
  insert into households (owner_id, created_at) select v_uid, h.created_at from households h where h.id = v_home on conflict (owner_id) do update set owner_id = excluded.owner_id returning id into v_new;
  insert into household_members (household_id, name, emoji, sort_order) values (v_new, m.name, m.emoji, 0) returning id into v_me;
  perform household_move(v_entries, coalesce(v_settles, '{}'), v_new, p_member, v_me, v_uid);
  update household_members set user_id = null, known_user_id = v_uid where id = p_member;
  update household_members set user_id = v_uid where id = v_me;
  -- 051：一起結過旅遊的家人，他那邊也留一列。之後那一趟改帳，差額兩邊的日常都接得住
  for v_peer in select * from household_members x where x.household_id = v_home and x.id <> p_member and x.user_id is not null
             and not exists (select 1 from household_members y where y.household_id = v_new and x.user_id in (y.user_id, y.known_user_id))
             and exists (select 1 from household_settlements s join household_settlement_trips g on g.settlement_id = s.id
                          where p_member in (s.from_member_id, s.to_member_id) and x.id in (s.from_member_id, s.to_member_id))
           order by x.sort_order, x.id loop
    v_name := v_peer.name; k := 1;
    while exists (select 1 from household_members where household_id = v_new and name = v_name) loop
      k := k + 1; v_name := left(v_peer.name, 36) || ' ' || k;
    end loop;
    insert into household_members (household_id, name, emoji, known_user_id, brought_by, sort_order)
      values (v_new, v_name, v_peer.emoji, v_peer.user_id, v_uid, (select coalesce(max(sort_order), 0) + 1 from household_members where household_id = v_new));
  end loop;
  return true;
end $$;

revoke execute on function public.household_trip_member(public.household_members, public.trips), public.household_trip_visible(public.trips),
  public.household_trip_state(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.household_trip_dues(), public.trip_household_paid(uuid), public.settle_household(uuid, int, date, jsonb, uuid, jsonb) from public, anon;
grant execute on function public.household_trip_dues(), public.trip_household_paid(uuid), public.settle_household(uuid, int, date, jsonb, uuid, jsonb) to authenticated;

commit;

-- 退回：supabase/rollback/051.sql
