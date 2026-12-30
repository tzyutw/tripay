-- 退回 060（2026-12-25）。先把前端和 calculate-settlement 換回舊版再跑。
-- 已經有人記了代購或收過錢就會停下來：退回後那些錢會變成大家分，收過的紀錄也會不見。
begin;
do $$ begin
  if exists (select 1 from public.expense_proxy_items) or exists (select 1 from public.proxy_payments) or exists (select 1 from public.settlements where carries) then
    raise exception '已經有代購的資料，不能直接退回';
  end if;
end $$;
create or replace function public.expense_gate(p_id uuid, p_create boolean, p_writer uuid, p_seq bigint, p_version integer)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := (select auth.uid()); e public.expenses; s public.expense_saves;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_id is null or p_writer is null or p_seq is null then raise exception 'bad_request' using errcode = '22004'; end if;
  perform pg_advisory_xact_lock(hashtextextended('expense:' || p_id, 0));       -- 還沒有那一列時，FOR UPDATE 鎖不到東西
  select * into e from public.expenses where id = p_id for update;
  if not found then
    if p_create then return null; end if;
    raise exception 'expense_not_found' using errcode = 'P0002';
  end if;
  if not public.can_see_trip(e.trip_id) or (p_create and e.created_by <> v_uid) then
    raise exception 'expense_not_found' using errcode = 'P0002';
  end if;
  if e.deleted_at < public.trip_shared_since(e.trip_id) then raise exception 'expense_not_found' using errcode = 'P0002'; end if;
  select * into s from public.expense_saves where expense_id = p_id and writer = p_writer;
  if found and p_seq < s.seq then return jsonb_build_object('status', 'stale', 'version', e.version, 'seq', s.seq); end if;
  if found and p_seq = s.seq then return jsonb_build_object('status', 'saved', 'version', e.version); end if;
  /* 排在「同一次存檔」後面：存成功但沒等到回應、這時行程被結算了，再送一次要說存好了 */
  perform 1 from public.trips where id = e.trip_id for share;      -- 正在按結算的話等它做完，才不會結算後又混進一筆
  if not public.can_book_trip(e.trip_id) then raise exception 'trip_locked' using errcode = '42501'; end if;
  if p_version is not null and p_version <> e.version and s.version is distinct from e.version then
    return jsonb_build_object('status', case when e.deleted_at is null then 'conflict' else 'deleted' end, 'version', e.version,
      'current', to_jsonb(e) || jsonb_build_object('expense_splits', coalesce(
        (select jsonb_agg(to_jsonb(x) order by x.member_id) from public.expense_splits x where x.expense_id = p_id), '[]'::jsonb)));
  end if;
  return null;
end $$;
drop function public.save_expense(uuid, jsonb, jsonb, boolean, uuid, bigint, integer, jsonb);
create or replace function public.save_expense(
  p_id uuid, p_row jsonb, p_splits jsonb, p_create boolean, p_writer uuid, p_seq bigint, p_version integer default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_gate jsonb; e public.expenses; r public.expenses; v_found boolean; v_same boolean; v_bad text;
  c_cols constant text[] := array['trip_id', 'payer_member_id', 'title', 'category_emoji', 'category_emoji_manual', 'expense_date',
    'foreign_amount', 'twd_amount', 'foreign_pending', 'twd_pending', 'twd_from_rate', 'exchange_rate', 'payment_method', 'payment_label',
    'expense_type', 'individual_member_id', 'split_fill_currency', 'settled_on_spot', 'is_sponsor', 'note', 'card_id'];
begin
  v_gate := public.expense_gate(p_id, p_create, p_writer, p_seq, p_version);
  if v_gate is not null then return v_gate; end if;
  select * into e from public.expenses where id = p_id;
  v_found := found;
  if v_found and e.deleted_at is not null and not p_create then
    return jsonb_build_object('status', 'deleted', 'version', e.version);
  end if;

  /* 前端多送了這裡不認得的欄位：寧可整次失敗，也不要默默少存一欄 */
  select k into v_bad from jsonb_object_keys(p_row) k where k <> all (c_cols) limit 1;
  if v_bad is not null then raise exception 'unknown_field %', v_bad using errcode = '22023'; end if;
  r := jsonb_populate_record(e, p_row);

  if not public.can_see_trip(r.trip_id) then raise exception 'expense_not_found' using errcode = 'P0002'; end if;
  perform 1 from public.trips where id = r.trip_id for share;
  if not public.can_book_trip(r.trip_id) then raise exception 'trip_locked' using errcode = '42501'; end if;
  if v_found and r.trip_id <> e.trip_id and exists (       -- 只有帳單會換月份；旅遊的帳不能搬到別趟
       select 1 from public.trips t where t.id in (r.trip_id, e.trip_id) and t.kind <> 'statement') then
    raise exception 'wrong_trip' using errcode = '22023';
  end if;
  if r.card_id is not null and not exists (
       select 1 from public.cards c join public.trips t on t.owner_id = c.owner_id where c.id = r.card_id and t.id = r.trip_id) then
    raise exception 'wrong_card' using errcode = '22023';
  end if;

  /* 卡片是開行程的人的，旅伴不能把帳掛上去；原本就掛著的可以留 */
  if r.card_id is not null and r.card_id is distinct from e.card_id and not public.can_access_trip(r.trip_id) then
    raise exception 'wrong_card' using errcode = '22023';
  end if;

  if jsonb_typeof(p_splits) is distinct from 'array' then raise exception 'bad_request' using errcode = '22004'; end if;
  /* 沒有人分的帳：錢算進付款人付出、卻沒有人要還 */
  if r.expense_type <> 'personal' and not exists (
       select 1 from jsonb_array_elements(p_splits) s where (s->>'is_participating')::boolean) then
    raise exception 'no_splits' using errcode = '22023';
  end if;
  if (select count(*) <> count(distinct (s->>'member_id')::uuid) from jsonb_array_elements(p_splits) s) then
    raise exception 'bad_splits' using errcode = '22023';
  end if;
  if exists (select 1 from (select r.payer_member_id as id union all select r.individual_member_id
                            union all select (s->>'member_id')::uuid from jsonb_array_elements(p_splits) s) x
              where x.id is not null
                and not exists (select 1 from public.trip_members m where m.id = x.id and m.trip_id = r.trip_id)) then
    raise exception 'member_not_in_trip' using errcode = '22023';
  end if;

  /* 分帳一樣就不動它：原樣再存一次，版本不變、操作紀錄也不會多一批 */
  select v_found and not exists (
      (select member_id, is_participating, split_amount, split_amount_foreign, split_pending from public.expense_splits where expense_id = p_id
       except all select member_id, is_participating, split_amount, split_amount_foreign, split_pending from jsonb_populate_recordset(null::public.expense_splits, p_splits))
      union all
      (select member_id, is_participating, split_amount, split_amount_foreign, split_pending from jsonb_populate_recordset(null::public.expense_splits, p_splits)
       except all select member_id, is_participating, split_amount, split_amount_foreign, split_pending from public.expense_splits where expense_id = p_id))
    into v_same;

  if v_found then
    perform set_config('tripay.touch', case when v_same then '' else p_id::text end, true);
    update public.expenses set
      trip_id = r.trip_id, payer_member_id = r.payer_member_id, title = r.title, category_emoji = r.category_emoji,
      category_emoji_manual = r.category_emoji_manual, expense_date = r.expense_date, foreign_amount = r.foreign_amount,
      twd_amount = r.twd_amount, foreign_pending = r.foreign_pending, twd_pending = r.twd_pending, twd_from_rate = r.twd_from_rate,
      exchange_rate = r.exchange_rate, payment_method = r.payment_method, payment_label = r.payment_label, expense_type = r.expense_type,
      individual_member_id = r.individual_member_id, split_fill_currency = r.split_fill_currency, settled_on_spot = r.settled_on_spot,
      is_sponsor = r.is_sponsor, note = r.note, card_id = r.card_id, deleted_at = null
     where id = p_id;
  else
    insert into public.expenses (id, created_by, trip_id, payer_member_id, title, category_emoji, category_emoji_manual, expense_date,
      foreign_amount, twd_amount, foreign_pending, twd_pending, twd_from_rate, exchange_rate, payment_method, payment_label,
      expense_type, individual_member_id, split_fill_currency, settled_on_spot, is_sponsor, note, card_id)
    values (p_id, (select auth.uid()), r.trip_id, r.payer_member_id, r.title, r.category_emoji, r.category_emoji_manual, r.expense_date,
      r.foreign_amount, r.twd_amount, r.foreign_pending, r.twd_pending, r.twd_from_rate, r.exchange_rate, r.payment_method, r.payment_label,
      r.expense_type, r.individual_member_id, r.split_fill_currency, r.settled_on_spot, r.is_sponsor, r.note, r.card_id);
  end if;
  if not v_same then
    delete from public.expense_splits where expense_id = p_id;
    insert into public.expense_splits (id, expense_id, member_id, is_participating, split_amount, split_amount_foreign, split_pending)
    select coalesce(s.id, gen_random_uuid()), p_id, s.member_id, s.is_participating, s.split_amount, s.split_amount_foreign, s.split_pending
      from jsonb_populate_recordset(null::public.expense_splits, p_splits) s;
  end if;
  return public.expense_done(p_id, p_writer, p_seq);
end $$;
revoke execute on function public.save_expense(uuid, jsonb, jsonb, boolean, uuid, bigint, integer) from public, anon;
grant  execute on function public.save_expense(uuid, jsonb, jsonb, boolean, uuid, bigint, integer) to authenticated;
drop function public.settle_household(uuid, int, date, jsonb, uuid, jsonb, jsonb);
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
revoke execute on function public.settle_household(uuid, int, date, jsonb, uuid, jsonb) from public, anon;
grant  execute on function public.settle_household(uuid, int, date, jsonb, uuid, jsonb) to authenticated;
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
create or replace function public.household_trip_state(p_trip uuid, p_a uuid, p_b uuid)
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
create or replace function public.get_shared_trip(p_token text)
returns jsonb language sql security definer set search_path = public, pg_temp stable as $$
  with t as (
    select * from public.trips
    where share_token is not null and share_token <> '' and share_token = p_token
    limit 1
  )
  select case when not exists (select 1 from t) then null::jsonb else jsonb_build_object(
    'trip', (select jsonb_build_object(
        'id',t.id,'name',t.name,'currency',t.currency,'start_date',t.start_date,
        'end_date',t.end_date,'status',t.status,'kind',t.kind,
        'settlement_mode',t.settlement_mode,'hub_member_id',t.hub_member_id,
        'tone_seq',t.tone_seq,'payment_methods',t.payment_methods,
        'cash_rate_twd',t.cash_rate_twd,'cash_rate_foreign',t.cash_rate_foreign) from t),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
        'id',m.id,'trip_id',m.trip_id,'name',m.name,'emoji',m.emoji,'sort_order',m.sort_order)
        order by m.sort_order) from public.trip_members m, t where m.trip_id = t.id), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object(
        'id',e.id,'trip_id',e.trip_id,'payer_member_id',e.payer_member_id,'title',e.title,
        'category_emoji',e.category_emoji,'category_emoji_manual',e.category_emoji_manual,
        'expense_date',e.expense_date,'foreign_amount',e.foreign_amount,'twd_amount',e.twd_amount,
        'exchange_rate',e.exchange_rate,'foreign_pending',e.foreign_pending,'twd_pending',e.twd_pending,
        'payment_method',e.payment_method,'payment_label',e.payment_label,'expense_type',e.expense_type,
        'settled_on_spot',e.settled_on_spot,'is_sponsor',e.is_sponsor,
        'individual_member_id',e.individual_member_id,'split_fill_currency',e.split_fill_currency,
        'created_at',e.created_at) order by e.expense_date, e.created_at)
        from public.expenses e, t where e.trip_id = t.id and e.deleted_at is null), '[]'::jsonb),
    'splits', coalesce((select jsonb_agg(jsonb_build_object(
        'id',s.id,'expense_id',s.expense_id,'member_id',s.member_id,
        'is_participating',s.is_participating,'split_amount',s.split_amount,
        'split_amount_foreign',s.split_amount_foreign,'split_pending',s.split_pending))
        from public.expense_splits s
        join public.expenses e on e.id = s.expense_id, t
        where e.trip_id = t.id and e.deleted_at is null), '[]'::jsonb),
    'settlements', coalesce((select jsonb_agg(jsonb_build_object(
        'id',st.id,'trip_id',st.trip_id,'status',st.status,'settled_at',st.settled_at))
        from public.settlements st, t where st.trip_id = t.id), '[]'::jsonb),
    'settlement_items', coalesce((select jsonb_agg(jsonb_build_object(
        'id',si.id,'settlement_id',si.settlement_id,'from_member_id',si.from_member_id,
        'to_member_id',si.to_member_id,'amount',si.amount,'is_cleared',si.is_cleared))
        from public.settlement_items si
        join public.settlements st on st.id = si.settlement_id, t
        where st.trip_id = t.id), '[]'::jsonb)
  ) end;
$$;
create or replace function public.admin_snapshot()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'audit_started_at', (select audit_started_at from public.admin_meta where id = 1),
    'trips', coalesce((
      select jsonb_agg(to_jsonb(t) || jsonb_build_object(
        'trip_members', coalesce((select jsonb_agg(to_jsonb(m) order by m.sort_order)
                                  from public.trip_members m where m.trip_id = t.id), '[]'::jsonb),
        'last_activity_at', greatest(
          t.updated_at,
          (select max(greatest(e.created_at, e.updated_at)) from public.expenses e where e.trip_id = t.id),
          (select max(m.created_at) from public.trip_members m where m.trip_id = t.id),
          (select max(a.at) from public.audit_log a where a.trip_id = t.id)),
        'deleted_expense_count', (select count(*) from public.expenses e
                                  where e.trip_id = t.id and e.deleted_at is not null),
        'recent_error_count', (select count(*) from public.client_error_log c
                               where c.trip_id = t.id and c.at > now() - interval '7 days'))
      order by t.start_date desc)
      from public.trips t), '[]'::jsonb),
    'expenses', coalesce((
      select jsonb_agg(to_jsonb(e) || jsonb_build_object(
        'expense_splits', coalesce((select jsonb_agg(to_jsonb(s)) from public.expense_splits s
                                    where s.expense_id = e.id), '[]'::jsonb))
      order by e.expense_date, e.created_at)
      from public.expenses e where e.deleted_at is null), '[]'::jsonb),
    'settlements', coalesce((
      select jsonb_agg(to_jsonb(st) || jsonb_build_object(
        'settlement_items', coalesce((select jsonb_agg(to_jsonb(si)) from public.settlement_items si
                                      where si.settlement_id = st.id), '[]'::jsonb))
      order by st.created_at desc)
      from public.settlements st where st.status = 'confirmed'), '[]'::jsonb),
    'users', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', u.id,
        'email', u.email,
        'display_name', coalesce(p.display_name, u.raw_user_meta_data->>'full_name', u.email),
        'created_at', u.created_at,
        'last_sign_in_at', u.last_sign_in_at,
        'last_active_at', greatest(
          u.last_sign_in_at,
          (select max(greatest(ss.updated_at, ss.refreshed_at::timestamptz)) from auth.sessions ss
            where ss.user_id = u.id),
          (select max(a.at) from public.audit_log a where a.actor = u.id),
          (select max(e.created_at) from public.expenses e where e.created_by = u.id),
          (select max(c.at) from public.client_error_log c where c.user_id = u.id)),
        'is_admin', exists (select 1 from public.admin_users au where au.user_id = u.id))
      order by u.created_at)
      from auth.users u left join public.profiles p on p.id = u.id), '[]'::jsonb)
  );
end $$;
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
create or replace function public.trip_household_paid(p_trip uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('from', q.b, 'to', q.a, 'paid', s.paid, 'left', s.owed) order by q.a, q.b), '[]'::jsonb)
    from (select distinct least(h.from_member_id, h.to_member_id) as a, greatest(h.from_member_id, h.to_member_id) as b
            from household_settlement_trips h where h.trip_id = p_trip and h.from_member_id is not null and h.to_member_id is not null and can_see_trip(p_trip)) q
   cross join lateral household_trip_state(p_trip, q.a, q.b) s;
$$;
drop function public.my_proxy_dues(), public.settle_proxy(uuid, int, date, jsonb, uuid), public.undo_proxy_settlement(uuid),
  public.take_proxies(uuid, uuid, date, jsonb, uuid, uuid), public.proxy_dues();
drop table public.proxy_payments, public.proxy_settlements, public.expense_proxy_names, public.expense_proxy_items;
drop function public.audit_proxy_item(), public.check_proxy_items(uuid), public.write_proxy_items(uuid, jsonb), public.proxy_items_same(uuid, jsonb),
  public.expense_proxy_json(uuid), public.proxy_shares(uuid), public.can_see_proxy_name(uuid, uuid, uuid, uuid), public.member_account(uuid);
alter table public.settlements drop column carries;
commit;
