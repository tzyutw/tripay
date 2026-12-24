-- 021　副卡持卡人看自己的帳：函式（2026-12-25）
-- ⚠️ 還沒套用，要先套 020，而且要 Rozi 同意。前端在 src/lib/myCards.ts；函式不存在時入口不會出現。
--
-- 給出去的東西只有這些，其他都不給：
--   · 自己的副卡刷的：日期、店名、金額、自己要出多少
--   · 別人的卡刷、有分給自己的：日期、店名、自己那一份（**不給整筆金額、不說誰刷的**）
--   · 旅遊行程一趟都不給
-- 全部 security definer、寫死 search_path；一律從 auth.uid() 找人，不收「我是誰」這種參數。

begin;

-- ── 內部用（前端叫不到）──────────────────────────────────────────────────────

-- 這一筆，這個成員要出多少。規則與結算同一套（src/lib/summary.ts 的 calc、settlement-engine.ts）：
-- 付款人自己不欠、零頭歸付款人、沒填的人平分剩下的（最後一位拿零頭）。
-- 四捨五入用 floor(x + 0.5)，跟 JS 的 Math.round 對負數（退款）的結果一樣。
create or replace function public.card_share(e public.expenses, p_member uuid)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  with part as (
    select m.id, row_number() over (order by m.sort_order, m.id) as ord,
           case when e.split_fill_currency = 'FOR' then s.split_amount_foreign else s.split_amount end as amt
      from public.trip_members m
      left join public.expense_splits s on s.expense_id = e.id and s.member_id = m.id
     where m.trip_id = e.trip_id
       and case when e.individual_member_id is not null then m.id = e.individual_member_id
                else coalesce(s.is_participating, false) end
  ), t as (
    select count(*) as n, count(*) filter (where amt is null) as blanks, coalesce(sum(amt), 0) as filled,
           max(ord) filter (where amt is null) as last_blank
      from part
  ), b as (
    select case when e.split_fill_currency is distinct from 'FOR' then e.twd_amount
                else coalesce(e.foreign_amount, case when t.blanks = 0 and t.filled > 0 then t.filled end) end as base
      from t
  ), v as (
    select part.id,
           coalesce(part.amt,
             greatest(0, floor((b.base - t.filled) / t.blanks))
             + case when part.ord = t.last_blank and b.base > t.filled
                    then b.base - t.filled - greatest(0, floor((b.base - t.filled) / t.blanks)) * t.blanks else 0 end) as val,
           t.n, b.base
      from part, t, b
  )
  select coalesce((
    select case
      when e.expense_type <> 'individual' then floor(e.twd_amount / v.n + 0.5)
      when e.split_fill_currency = 'FOR'  then floor(e.twd_amount * v.val / nullif(v.base, 0) + 0.5)
      else floor(v.val + 0.5) end
      from v
     where v.id = p_member and v.id is distinct from e.payer_member_id
       and e.expense_type <> 'personal' and not e.settled_on_spot and e.twd_amount is not null
  ), 0);
$$;
revoke execute on function public.card_share(public.expenses, uuid) from public, anon, authenticated;

-- 要還給誰：主卡的持卡人（帳單上先付錢的人）；沒填才用帳號的名字
create or replace function public.card_owner_name(p_person_id uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select h.name from public.cards c join public.cards pr on pr.id = c.parent_card_id
       join public.people h on h.id = pr.holder_person_id
      where c.holder_person_id = p.id and c.owner_id = p.owner_id and pr.owner_id = p.owner_id and h.owner_id = p.owner_id order by pr.sort_order, pr.created_at limit 1),
    (select h.name from public.cards pr join public.people h on h.id = pr.holder_person_id
      where pr.owner_id = p.owner_id and h.owner_id = p.owner_id and pr.is_primary order by pr.sort_order, pr.created_at limit 1),
    pf.display_name, '')
  from public.people p left join public.profiles pf on pf.id = p.owner_id
  where p.id = p_person_id;
$$;
revoke execute on function public.card_owner_name(uuid) from public, anon, authenticated;

create or replace function public.invite_hash(p_code text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select encode(sha256(convert_to(coalesce(p_code, ''), 'UTF8')), 'hex');
$$;
revoke execute on function public.invite_hash(text) from public, anon, authenticated;

-- ── 持卡人看自己的 ───────────────────────────────────────────────────────────
create or replace function public.my_card_books()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  with me as (
    select * from public.people where account_id = (select auth.uid())
  ), st as (      -- 只有帳單，而且一定是同一個主人的
    select me.id as person_id, t.id as trip_id, to_char(t.end_date, 'YYYY-MM') as ym, m.id as member_id,
           (t.status in ('settled', 'archived') and s.id is not null) as frozen, f.total, f.remain
      from me
      join public.trips t on t.owner_id = me.owner_id and t.kind = 'statement'
      left join lateral (select x.id from public.trip_members x
                          where x.trip_id = t.id and x.person_id = me.id order by x.sort_order, x.id limit 1) m on true
      left join lateral (select x.id from public.settlements x
                          where x.trip_id = t.id and x.status = 'confirmed' order by x.created_at desc limit 1) s on true
      -- 結算過的月份一律看結算當時的金額（跟主人那邊的 billRow() 一樣），正數＝要還，負數＝要拿回
      left join lateral (select coalesce(sum(case when i.from_member_id = m.id then i.amount else -i.amount end), 0) as total,
                                coalesce(sum(case when i.from_member_id = m.id then i.amount else -i.amount end) filter (where not i.is_cleared), 0) as remain
                           from public.settlement_items i
                          where i.settlement_id = s.id and m.id in (i.from_member_id, i.to_member_id)) f on true
  ), li as (
    select st.person_id, st.ym, st.trip_id, e.expense_date, e.created_at, e.title, e.twd_amount as amt,
           (e.card_holder_id is not distinct from st.person_id) as own,
           public.card_share(e, st.member_id) as owe
      from st join public.expenses e on e.trip_id = st.trip_id and e.deleted_at is null and e.twd_amount is not null
     where e.card_holder_id = st.person_id
        or exists (select 1 from public.expense_splits s
                    where s.expense_id = e.id and s.member_id = st.member_id and s.is_participating)
        or e.individual_member_id = st.member_id
  ), mo as (
    select person_id, ym,
           coalesce(jsonb_agg(jsonb_build_object('date', expense_date, 'title', title, 'amt', amt, 'owe', owe)
             order by expense_date, created_at) filter (where own), '[]'::jsonb) as rows,
           coalesce(jsonb_agg(jsonb_build_object('date', expense_date, 'title', title, 'owe', owe)
             order by expense_date, created_at) filter (where not own), '[]'::jsonb) as share
      from li where own or owe <> 0
     group by person_id, ym
  ), du as (      -- 同一個月可能有兩份帳單（兩張主卡），各自看有沒有結算過
    select person_id, ym, bool_and(frozen and remain = 0) as paid,
           sum(case when frozen then total else live end) as total, sum(case when frozen then remain else live end) as remain
      from (select st.*, coalesce(l.live, 0) as live, l.trip_id is not null as has
              from st left join (select person_id, trip_id, sum(owe) as live from li
                                  where own or owe <> 0 group by person_id, trip_id) l using (person_id, trip_id)) x
     where has or (frozen and (total <> 0 or remain <> 0))      -- 結算後明細被刪光，欠的還在，不能整個月不見
     group by person_id, ym
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'person_id', me.id, 'name', me.name, 'emoji', me.emoji, 'owner', public.card_owner_name(me.id),
    'cards', coalesce((select jsonb_agg(jsonb_build_object('nickname', c.nickname, 'last4', c.last4) order by c.sort_order, c.created_at)
                         from public.cards c where c.holder_person_id = me.id and c.owner_id = me.owner_id and not c.is_primary), '[]'::jsonb),
    'months', coalesce((select jsonb_agg(jsonb_build_object('ym', du.ym, 'paid', du.paid, 'total', du.total, 'left', du.remain, 'rows', coalesce(mo.rows, '[]'::jsonb), 'share', coalesce(mo.share, '[]'::jsonb)) order by du.ym)
                          from du left join mo using (person_id, ym) where du.person_id = me.id), '[]'::jsonb)
  ) order by me.created_at, me.id), '[]'::jsonb)
  from me;
$$;

-- ── 主人這邊：看狀態、產生連結、解除 ─────────────────────────────────────────
create or replace function public.person_link_state(p_person_id uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('linked', p.account_id is not null,
                            'email', (select u.email from auth.users u where u.id = p.account_id))
    from public.people p where p.id = p_person_id and p.owner_id = (select auth.uid());
$$;

create or replace function public.create_person_invite(p_person_id uuid)
returns text language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_code text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  perform 1 from public.people p
    where p.id = p_person_id and p.owner_id = (select auth.uid()) and p.account_id is null
      and exists (select 1 from public.cards c
                   where c.holder_person_id = p.id and c.owner_id = p.owner_id and not c.is_primary)
    for update;
  if not found then raise exception 'person_not_invitable'; end if;
  insert into public.person_invites (person_id, code_hash, expires_at)
  values (p_person_id, public.invite_hash(v_code), now() + interval '7 days')
  on conflict (person_id) do update
    set code_hash = excluded.code_hash, expires_at = excluded.expires_at, created_at = now();
  return v_code;
end $$;

create or replace function public.unlink_person(p_person_id uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update public.people set account_id = null
   where id = p_person_id and owner_id = (select auth.uid());
  if not found then return false; end if;
  delete from public.person_invites where person_id = p_person_id;      -- 還沒用掉的連結一起作廢
  return true;
end $$;

-- ── 收到連結的人 ─────────────────────────────────────────────────────────────
-- 登入前只說是誰邀的；登入後才說是哪個人。兩種都沒有金額和店名。
create or replace function public.peek_person_invite(p_code text)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select jsonb_build_object('ok', true, 'owner', public.card_owner_name(p.id),
             'name',  case when (select auth.uid()) is not null then p.name end,
             'emoji', case when (select auth.uid()) is not null then p.emoji end)
      from public.person_invites i join public.people p on p.id = i.person_id
     where i.code_hash = public.invite_hash(p_code) and i.expires_at > now() and p.account_id is null
  ), jsonb_build_object('ok', false, 'owner', null, 'name', null, 'emoji', null));
$$;

-- 連上。成功後邀請就用掉了；失敗一律只回 false，不說原因。
create or replace function public.accept_person_invite(p_code text)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_uid uuid := (select auth.uid()); v_person uuid;
begin
  if v_uid is null then return false; end if;
  select i.person_id into v_person from public.person_invites i
   where i.code_hash = public.invite_hash(p_code) and i.expires_at > now() for update;
  if not found then return false; end if;
  begin
    update public.people set account_id = v_uid
     where id = v_person and account_id is null and owner_id <> v_uid;   -- 不能把自己的帳號連成別人
    if not found then return false; end if;
  exception when unique_violation then return false;                      -- 這個帳號已經是通訊錄裡的另一個人
  end;
  delete from public.person_invites where person_id = v_person;
  return true;
end $$;

revoke execute on function public.my_card_books()            from public, anon;
revoke execute on function public.person_link_state(uuid)    from public, anon;
revoke execute on function public.create_person_invite(uuid) from public, anon;
revoke execute on function public.unlink_person(uuid)        from public, anon;
revoke execute on function public.accept_person_invite(text) from public, anon;
revoke execute on function public.peek_person_invite(text)   from public;
grant  execute on function public.my_card_books()            to authenticated;
grant  execute on function public.person_link_state(uuid)    to authenticated;
grant  execute on function public.create_person_invite(uuid) to authenticated;
grant  execute on function public.unlink_person(uuid)        to authenticated;
grant  execute on function public.accept_person_invite(text) to authenticated;
grant  execute on function public.peek_person_invite(text)   to anon, authenticated;

commit;

-- rollback：
-- drop function if exists public.my_card_books();
-- drop function if exists public.person_link_state(uuid);
-- drop function if exists public.create_person_invite(uuid);
-- drop function if exists public.unlink_person(uuid);
-- drop function if exists public.peek_person_invite(text);
-- drop function if exists public.accept_person_invite(text);
-- drop function if exists public.card_share(public.expenses, uuid);
-- drop function if exists public.card_owner_name(uuid);
-- drop function if exists public.invite_hash(text);
