-- 退回 051（2026-12-25）。有人用日常一起結過旅遊之後就不要跑：行程裡會留著「已付清」，但日常查不到那次付了哪一趟。
-- 五支函式換回 030／032／041 的原文。
begin;
drop function if exists public.household_trip_dues(), public.trip_household_paid(uuid), public.settle_household(uuid, int, date, jsonb, uuid, jsonb);
create or replace function public.settle_household(p_other uuid, p_amount int, p_on date, p_items jsonb, p_new_id uuid default gen_random_uuid())
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_me uuid := my_household_member_id(); v_home uuid := my_household_id(); v_id uuid; v_sum bigint := 0; v_gain bigint := 0;
  r record; v_payer uuid; v_debtor uuid; v_left int;
begin
  if v_me is null or p_other = v_me
     or not exists (select 1 from household_members where id = p_other and household_id = v_home) then
    raise exception 'not yours' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'no items' using errcode = 'HH003'; end if;
  insert into household_settlements (id, household_id, from_member_id, to_member_id, amount, settled_on, created_by)
    values (p_new_id, v_home, case when p_amount >= 0 then p_other else v_me end, case when p_amount >= 0 then v_me else p_other end,
            abs(p_amount), p_on, auth.uid()) on conflict (id) do nothing returning id into v_id;
  if v_id is null then                           -- 同一次結清送了兩次；金額不一樣就不是同一次
    if exists (select 1 from household_settlements where id = p_new_id and created_by = auth.uid()
                and p_other in (from_member_id, to_member_id) and amount = abs(p_amount)) then return p_new_id; end if;
    raise exception 'changed' using errcode = 'HH001'; end if;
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
  perform 1 from household_settlements where id = p_settlement
     and my_household_member_id() in (from_member_id, to_member_id) for update;
  if not found then raise exception 'not yours' using errcode = '42501'; end if;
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
end $$;

create or replace function public.remove_household_member(p_member uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from household_members where id = p_member and household_id = my_household_id()) then
    raise exception 'not yours' using errcode = '42501'; end if;
  if exists (select 1 from household_members where id = p_member and user_id is not null)
     or exists (select 1 from household_shares where member_id = p_member) then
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

create or replace function public.unlink_household_member(p_member uuid)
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
revoke execute on function public.settle_household(uuid, int, date, jsonb, uuid) from public, anon;
grant execute on function public.settle_household(uuid, int, date, jsonb, uuid) to authenticated;
drop function if exists public.household_trip_state(uuid, uuid, uuid), public.household_trip_visible(public.trips), public.household_trip_member(public.household_members, public.trips);
drop table if exists public.household_settlement_trips;
alter table public.settlement_items drop column if exists via_household;
alter table public.household_members drop column if exists known_user_id;
commit;
