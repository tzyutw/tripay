-- 030　日常記帳（家用＋個人）：自己的表，不碰 trips／expenses／trip_members／結算
--
-- ⚠️ 只寫不套用。放寬誰看得到資料屬於隱私，套用 production 前要 Rozi 同意。
--
-- 依據（Rozi 2026-12-23～24 選定）：
--   * 付多少算多少，家人還了再扣
--   * 個人和家用記在一起、分得出來
--   * 一開始就大家都能記；共同支出有時不是平分
--   * 旅遊和副卡帳單不加進來
--
-- 怎麼分誰看得到（團隊定的）：
--   一筆帳只有「付錢的人」和「要分的人」看得到。自己付自己出的、收入，只有本人看得到。
--
-- 寫入一律走函式（一次交易，不會存到一半），資料表只開放讀。
-- 可回滾：全部是新增，rollback 在檔尾。

begin;

-- ── 1. 資料表 ────────────────────────────────────────────────────────────────
create table public.households (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid references public.profiles(id) on delete set null,      -- 開家的人刪帳號，其他家人的帳還在
  created_at timestamptz not null default now()
);
create unique index households_owner_uniq on public.households (owner_id);

create table public.household_members (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name         text not null check (btrim(name) <> '' and char_length(name) <= 40),
  emoji        text not null default '' check (char_length(emoji) <= 32),
  user_id      uuid references public.profiles(id) on delete set null,   -- 空的＝還沒加入，別人先幫忙記
  person_id    uuid references public.people(id) on delete set null,     -- 對應通訊錄的誰
  sort_order   int not null default 0,
  created_at   timestamptz not null default now()
);
create unique index household_members_name_uniq on public.household_members (household_id, name);
-- 一個帳號只在一個家裡，前端不用問「你要記在哪一家」
create unique index household_members_user_uniq on public.household_members (user_id) where user_id is not null;

create table public.household_entries (
  id              uuid primary key default gen_random_uuid(),
  household_id    uuid not null references public.households(id) on delete cascade,
  kind            text not null default 'out' check (kind in ('out', 'in')),
  entry_date      date not null,
  category        text check (char_length(category) <= 40),              -- 空的＝還沒分類（之後匯入用）
  category_emoji  text not null default '' check (char_length(category_emoji) <= 32),
  title           text not null check (btrim(title) <> '' and char_length(title) <= 100),
  amount          integer not null check (amount <> 0 and abs(amount) <= 999999999),
  payer_member_id uuid not null references public.household_members(id) deferrable initially deferred,
  split_mode      text not null default 'self' check (split_mode in ('self', 'split', 'lend')),
  -- 以下留給之後匯入正卡、把旅遊和副卡的淨額放進同一本帳，現在都是空的
  source          text not null default 'manual' check (source in ('manual', 'card_import', 'trip', 'card_bill')),
  source_ref      uuid,                                                  -- 哪一趟旅遊的結算、哪一期副卡帳單
  pay_method      text check (char_length(pay_method) <= 20),
  card_last4      text check (card_last4 ~ '^[0-9]{4}$'),
  statement_month date,
  posted_date     date,
  created_by      uuid references public.profiles(id) on delete set null,
  updated_by      uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,                                           -- 刪除是蓋掉，後台救得回來
  -- 手動記的一定大於 0；退刷（負的）只會從帳單匯入來
  constraint household_entries_amount_chk check (source <> 'manual' or amount > 0),
  constraint household_entries_income_chk check (kind = 'out' or split_mode = 'self')
);
create index household_entries_list on public.household_entries (household_id, entry_date desc) where deleted_at is null;

-- 指向家人的外鍵用 deferred：刪掉整個家時，家人和帳的先後不固定，等整批刪完再檢查。

-- 每個跟這筆有關的人一列。amount＝這個人該出多少，全部加起來＝這筆的金額。
create table public.household_shares (
  entry_id  uuid not null references public.household_entries(id) on delete cascade,
  member_id uuid not null references public.household_members(id) deferrable initially deferred,
  amount    integer not null,
  fixed     boolean not null default false,                              -- 使用者自己填的，不是平分出來的
  repaid    integer not null default 0,                                  -- 已經還給付錢的人多少
  waived    integer not null default 0,                                  -- 說好不用補的零頭（負的＝不用找）
  scope     text not null default 'personal' check (scope in ('home', 'personal')),  -- 這個人自己標的
  primary key (entry_id, member_id)
);
create index household_shares_member on public.household_shares (member_id);

create table public.household_settlements (
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid not null references public.households(id) on delete cascade,
  from_member_id uuid not null references public.household_members(id) deferrable initially deferred,
  to_member_id   uuid not null references public.household_members(id) deferrable initially deferred,
  amount         integer not null check (amount >= 0),                   -- 0＝互相抵掉，沒有轉帳
  settled_on     date not null,
  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  check (from_member_id <> to_member_id)
);
create index household_settlements_from on public.household_settlements (from_member_id);
create index household_settlements_to   on public.household_settlements (to_member_id);

create table public.household_settlement_items (
  settlement_id uuid not null references public.household_settlements(id) on delete cascade,
  entry_id      uuid not null references public.household_entries(id) deferrable initially deferred,
  member_id     uuid not null references public.household_members(id) deferrable initially deferred,  -- 欠錢的那個人
  repaid        integer not null,
  waived        integer not null default 0,
  primary key (settlement_id, entry_id)
);
create index household_settlement_items_entry on public.household_settlement_items (entry_id);

-- 自己加的、或拿掉不用的類別。預設的類別寫在前端，沒動過就沒有列。
create table public.household_categories (
  user_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind       text not null check (kind in ('out', 'in')),
  name       text not null check (btrim(name) <> '' and char_length(name) <= 40),
  emoji      text not null default '' check (char_length(emoji) <= 32),
  scope      text not null default 'personal' check (scope in ('home', 'personal')),
  hidden     boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (user_id, kind, name)
);

-- ── 2. 誰看得到 ──────────────────────────────────────────────────────────────
-- 三支函式各自只查「別張表」，不會有政策回頭查自己的問題。
create function public.my_household_member_id()
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select id from public.household_members where user_id = (select auth.uid());
$$;
create function public.my_household_id()
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select household_id from public.household_members where user_id = (select auth.uid());
$$;
create function public.can_see_household_entry(p_entry uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.household_shares s join public.household_members m on m.id = s.member_id
                 where s.entry_id = p_entry and m.user_id = (select auth.uid()));
$$;

alter table public.households                 enable row level security;
alter table public.household_members          enable row level security;
alter table public.household_entries          enable row level security;
alter table public.household_shares           enable row level security;
alter table public.household_settlements      enable row level security;
alter table public.household_settlement_items enable row level security;
alter table public.household_categories       enable row level security;

revoke all on public.households, public.household_members, public.household_entries, public.household_shares,
  public.household_settlements, public.household_settlement_items, public.household_categories from anon, authenticated;
grant select on public.households, public.household_members, public.household_entries, public.household_shares,
  public.household_settlements, public.household_settlement_items to authenticated;
grant select, insert, update, delete on public.household_categories to authenticated;

create policy "households: member read" on public.households
  for select to authenticated using (id = (select public.my_household_id()));
create policy "household_members: member read" on public.household_members
  for select to authenticated using (household_id = (select public.my_household_id()));
create policy "household_entries: involved read" on public.household_entries
  for select to authenticated using (deleted_at is null and public.can_see_household_entry(id));
create policy "household_shares: involved read" on public.household_shares
  for select to authenticated using (public.can_see_household_entry(entry_id));
create policy "household_settlements: involved read" on public.household_settlements
  for select to authenticated using ((select public.my_household_member_id()) in (from_member_id, to_member_id));
create policy "household_settlement_items: involved read" on public.household_settlement_items
  for select to authenticated using (exists (
    select 1 from public.household_settlements s where s.id = settlement_id));   -- 套用上面那條政策
create policy "household_categories: self read"   on public.household_categories
  for select to authenticated using (user_id = (select auth.uid()));
create policy "household_categories: self insert" on public.household_categories
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "household_categories: self update" on public.household_categories
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "household_categories: self delete" on public.household_categories
  for delete to authenticated using (user_id = (select auth.uid()));

-- ── 3. 寫入 ──────────────────────────────────────────────────────────────────
-- 錯誤用 errcode 分辨，前端照代碼換成看得懂的話：
--   HH001 剛被別人改過　HH002 已經結清過，要先改回還沒結　HH003 內容不對
--   HH004 只有付錢的人或記帳的人能做　42501 不是你的帳

-- 第一次打開「日常」：建一個家，把自己和通訊錄的人放進去。已經有家就直接回傳。
create function public.ensure_household()
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_home uuid; v_person uuid;
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('household:' || v_uid, 0));   -- 兩支手機同時第一次打開
  select household_id into v_home from household_members where user_id = v_uid;
  if v_home is not null then return v_home; end if;

  insert into households (owner_id) values (v_uid)
    on conflict (owner_id) do update set owner_id = excluded.owner_id returning id into v_home;
  -- 自己是通訊錄的誰：行程裡標成「這是我」最多次的那一位
  select tm.person_id into v_person
    from trips t join trip_members tm on tm.id = t.owner_member_id join people p on p.id = tm.person_id
   where t.owner_id = v_uid and p.owner_id = v_uid
   group by tm.person_id order by count(*) desc, tm.person_id limit 1;
  if v_person is not null then
    insert into household_members (household_id, name, emoji, user_id, person_id, sort_order)
      select v_home, left(btrim(name), 40), emoji, v_uid, id, 0 from people where id = v_person;
  else
    insert into household_members (household_id, name, user_id, sort_order)
      select v_home, coalesce(nullif(left(btrim(display_name), 40), ''), '我'), v_uid, 0 from profiles where id = v_uid;
  end if;
  insert into household_members (household_id, name, emoji, person_id, sort_order)
    select v_home, left(btrim(name), 40), emoji, id, row_number() over (order by created_at, id)
      from people where owner_id = v_uid and id is distinct from v_person and btrim(name) <> ''
    on conflict (household_id, name) do nothing;
  return v_home;
end $$;

-- 新增家人。名字已經有了就回傳原本那一位，不會變兩個。
create function public.add_household_member(p_name text, p_emoji text default '')
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := auth.uid(); v_home uuid := my_household_id(); v_name text := btrim(p_name); v_id uuid; v_person uuid;
begin
  if v_home is null then raise exception 'no household' using errcode = '42501'; end if;
  if coalesce(v_name, '') = '' then raise exception 'empty name' using errcode = 'HH003'; end if;
  select id into v_id from household_members where household_id = v_home and name = v_name;
  if v_id is not null then return v_id; end if;
  -- 開這個家的人加的，同時放進他的通訊錄，旅遊也選得到
  if exists (select 1 from households where id = v_home and owner_id = v_uid) then
    select id into v_person from people where owner_id = v_uid and name = v_name order by created_at limit 1;
    if v_person is null then
      insert into people (owner_id, name, emoji) values (v_uid, v_name, coalesce(p_emoji, '')) returning id into v_person;
    end if;
  end if;
  insert into household_members (household_id, name, emoji, person_id, sort_order)
    values (v_home, v_name, coalesce(p_emoji, ''), v_person,
            (select coalesce(max(sort_order), 0) + 1 from household_members where household_id = v_home))
    on conflict (household_id, name) do update set name = excluded.name returning id into v_id;
  return v_id;
end $$;

-- 拿掉還沒有任何帳、也還沒加入的家人。通訊錄不動。
create function public.remove_household_member(p_member uuid)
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

-- 付錢的人沒有帳號、記帳的人也不在這個家了（被解除或刪帳號）：不然這筆會永遠沒人能改
create function public.household_entry_orphan(e household_entries)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select not exists (select 1 from household_members m where m.household_id = e.household_id and m.user_id is not null
                      and (m.id = e.payer_member_id or m.user_id = e.created_by));
$$;
revoke execute on function public.household_entry_orphan(household_entries) from public, anon, authenticated;

-- 新增（p.id 空的，p.new_id 是手機產生的）或修改一筆。p.shares：[{member_id, amount, fixed}]，付錢的人一定要有一列。
-- 回傳 {id, updated_at}
create function public.save_household_entry(p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_me uuid := my_household_member_id(); v_home uuid := my_household_id();
  v_id uuid := (p->>'id')::uuid; v_new uuid := coalesce((p->>'new_id')::uuid, gen_random_uuid()); v_payer uuid := (p->>'payer_member_id')::uuid;
  v_amount int := (p->>'amount')::int; v_kind text := coalesce(p->>'kind', 'out');
  v_mode text := coalesce(p->>'split_mode', 'self'); v_scope text := coalesce(p->>'scope', 'personal');
  v_shares jsonb := p->'shares'; v_n int; v_old household_entries; v_at timestamptz := clock_timestamp();
begin
  -- 正在加入別的家、或正被解除（032）：等那邊做完，再重新看自己是誰。用等之前的身分寫，私人帳會留給下一個連上的帳號
  perform 1 from households where id = v_home for share;
  v_me := my_household_member_id(); v_home := my_household_id();
  if v_me is null then raise exception 'no household' using errcode = '42501'; end if;
  if jsonb_typeof(v_shares) is distinct from 'array' then raise exception 'no shares' using errcode = 'HH003'; end if;

  select count(*) into v_n from jsonb_array_elements(v_shares);
  if v_n <> (select count(distinct m.id) from jsonb_array_elements(v_shares) x
               join household_members m on m.id = (x->>'member_id')::uuid and m.household_id = v_home)
     or not exists (select 1 from jsonb_array_elements(v_shares) x where (x->>'member_id')::uuid = v_payer)
     or not exists (select 1 from jsonb_array_elements(v_shares) x where (x->>'member_id')::uuid = v_me)
     or (select sum((x->>'amount')::int) from jsonb_array_elements(v_shares) x) is distinct from v_amount
     or exists (select 1 from jsonb_array_elements(v_shares) x
                 where sign((x->>'amount')::int) not in (0, sign(v_amount)))
     or (v_mode = 'self' and (v_n <> 1 or v_payer <> v_me))
     or (v_mode <> 'self' and v_n < 2)
     or (v_mode = 'lend' and (v_n <> 2 or (select (x->>'amount')::int from jsonb_array_elements(v_shares) x
                                            where (x->>'member_id')::uuid = v_payer) <> 0))
  then raise exception 'bad shares' using errcode = 'HH003'; end if;

  -- 新增的 id 由手機先產生：訊號慢、同一張表單送兩次，第二次就當作修改第一次存好的那筆（中間可能又改了金額）
  if v_id is null and exists (select 1 from household_entries where id = v_new) then
    if not exists (select 1 from household_entries where id = v_new and created_by = v_uid) then
      raise exception 'not yours' using errcode = '42501'; end if;
    -- 存好之後、重送之前，家人已經改過：不能悄悄蓋掉
    if p->>'updated_at' is null and exists (select 1 from household_entries where id = v_new and updated_by is distinct from v_uid) then
      raise exception 'changed by someone else' using errcode = 'HH001'; end if;
    v_id := v_new;
  end if;
  if v_id is null then
    insert into household_entries (id, household_id, kind, entry_date, category, category_emoji, title, amount,
                                   payer_member_id, split_mode, created_by, updated_by, updated_at)
      values (v_new, v_home, v_kind, (p->>'entry_date')::date, p->>'category', coalesce(p->>'category_emoji', ''),
              btrim(p->>'title'), v_amount, v_payer, v_mode, v_uid, v_uid, v_at)
      on conflict (id) do nothing returning id into v_id;
    if v_id is null then                           -- 兩次幾乎同時到，另一次已經存好
      return (select jsonb_build_object('id', id, 'updated_at', updated_at) from household_entries where id = v_new); end if;
  else
    select * into v_old from household_entries where id = v_id and deleted_at is null for update;
    if not found or not can_see_household_entry(v_id) then raise exception 'not yours' using errcode = '42501'; end if;
    if p->>'updated_at' is not null and (p->>'updated_at')::timestamptz <> v_old.updated_at then
      -- 同一次修改送了兩遍（第一次其實存進去了）：內容一模一樣就當作成功
      if v_old.updated_by = v_uid and (v_old.kind, v_old.entry_date, v_old.category, v_old.title, v_old.amount, v_old.payer_member_id, v_old.split_mode)
           is not distinct from (v_kind, (p->>'entry_date')::date, p->>'category', btrim(p->>'title'), v_amount, v_payer, v_mode)
         and (select count(*) from household_shares where entry_id = v_id) = v_n
         and not exists (select 1 from jsonb_array_elements(v_shares) x left join household_shares s
                          on s.entry_id = v_id and s.member_id = (x->>'member_id')::uuid
                         where s.amount is distinct from (x->>'amount')::int
                            or (s.member_id = v_me and s.scope <> v_scope)) then
        return jsonb_build_object('id', v_id, 'updated_at', v_old.updated_at); end if;
      raise exception 'changed by someone else' using errcode = 'HH001'; end if;
    -- 結清過的，不能換付錢的人，也不能把還錢的人拿掉：那筆還款會不知道算誰的。
    -- 看結清紀錄，不看 repaid 是不是 0：一正一負兩次結清加起來也是 0
    if exists (select 1 from household_settlement_items i where i.entry_id = v_id
                and (v_payer <> v_old.payer_member_id
                     or not exists (select 1 from jsonb_array_elements(v_shares) x where (x->>'member_id')::uuid = i.member_id))) then
      raise exception 'already settled' using errcode = 'HH002'; end if;
    -- 別人付的錢，不能由欠錢的人改成自己付的
    if v_payer <> v_old.payer_member_id and v_me <> v_old.payer_member_id and v_old.created_by is distinct from v_uid and not household_entry_orphan(v_old) then
      raise exception 'payer only' using errcode = 'HH004'; end if;
    update household_entries set kind = v_kind, entry_date = (p->>'entry_date')::date, category = p->>'category',
           category_emoji = coalesce(p->>'category_emoji', ''), title = btrim(p->>'title'), amount = v_amount,
           payer_member_id = v_payer, split_mode = v_mode, updated_by = v_uid, updated_at = v_at
     where id = v_id;
    delete from household_shares s where s.entry_id = v_id
       and not exists (select 1 from jsonb_array_elements(v_shares) x where (x->>'member_id')::uuid = s.member_id);
  end if;

  -- 家用或個人各自標：改帳時只動自己那一列；新加進來的人先跟著記帳的人
  insert into household_shares (entry_id, member_id, amount, fixed, scope)
    select v_id, (x->>'member_id')::uuid, (x->>'amount')::int, coalesce((x->>'fixed')::boolean, false), v_scope
      from jsonb_array_elements(v_shares) x
    on conflict (entry_id, member_id) do update set amount = excluded.amount, fixed = excluded.fixed,
       scope = case when household_shares.member_id = v_me then excluded.scope else household_shares.scope end;
  return jsonb_build_object('id', v_id, 'updated_at', v_at);
end $$;

create function public.delete_household_entry(p_entry uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old household_entries;
begin
  if exists (select 1 from household_entries where id = p_entry and deleted_at is not null and updated_by = auth.uid()) then
    return; end if;                              -- 同一次刪除送了兩遍
  select * into v_old from household_entries where id = p_entry and deleted_at is null for update;
  if not found or not can_see_household_entry(p_entry) then raise exception 'not yours' using errcode = '42501'; end if;
  if exists (select 1 from household_settlement_items where entry_id = p_entry) then
    raise exception 'already settled' using errcode = 'HH002'; end if;
  if v_old.payer_member_id <> my_household_member_id() and v_old.created_by is distinct from auth.uid() and not household_entry_orphan(v_old) then
    raise exception 'payer only' using errcode = 'HH004'; end if;
  update household_entries set deleted_at = now(), updated_by = auth.uid(), updated_at = clock_timestamp() where id = p_entry;
end $$;

-- 跟一位家人結清。p_items：[{entry_id, left, repaid, waived}]
--   left＝畫面上看到的還沒結的金額，跟資料庫不一樣就擋下（對方剛改過或剛結過）
--   p_amount：正＝對方轉給我，負＝我轉給對方，0＝互相抵掉
create function public.settle_household(p_other uuid, p_amount int, p_on date, p_items jsonb, p_new_id uuid default gen_random_uuid())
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

-- 結錯了：改回還沒結
create function public.undo_household_settlement(p_settlement uuid)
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

revoke execute on function public.my_household_member_id(), public.my_household_id(), public.can_see_household_entry(uuid),
  public.ensure_household(), public.add_household_member(text, text), public.remove_household_member(uuid),
  public.save_household_entry(jsonb), public.delete_household_entry(uuid),
  public.settle_household(uuid, int, date, jsonb, uuid), public.undo_household_settlement(uuid) from public, anon;
grant execute on function public.my_household_member_id(), public.my_household_id(), public.can_see_household_entry(uuid),
  public.ensure_household(), public.add_household_member(text, text), public.remove_household_member(uuid),
  public.save_household_entry(jsonb), public.delete_household_entry(uuid),
  public.settle_household(uuid, int, date, jsonb, uuid), public.undo_household_settlement(uuid) to authenticated;

-- ── 4. 留紀錄（刪掉或改錯時救得回來）────────────────────────────────────────
-- 不寫進 018 的 audit_log：後台的 admin_audit() 會整張回傳，等於看得到每個人的薪水和個人花費。
-- 這張表沒有任何人讀得到，要開放給後台看，得先經 Rozi 同意。
create table public.household_audit (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  actor      uuid,
  table_name text not null,
  op         text not null,
  row_id     uuid,                               -- 帳或結清的 id；分攤那張表記的是帳的 id
  old_row    jsonb,
  new_row    jsonb
);
create index household_audit_row on public.household_audit (row_id, at desc);
alter table public.household_audit enable row level security;
revoke all on public.household_audit from anon, authenticated;

create function public.household_audit_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old jsonb; v_new jsonb; v_row jsonb;
begin
  if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;
  -- 只動到「誰記的、誰改的」（有人刪帳號時）不留紀錄，不然刪掉的人的帳會在這裡又冒出來
  if v_old - array['created_by', 'updated_by'] is not distinct from v_new - array['created_by', 'updated_by'] then return null; end if;
  v_row := coalesce(v_new, v_old);
  insert into household_audit (actor, table_name, op, row_id, old_row, new_row)
    values (auth.uid(), tg_table_name, tg_op, coalesce(v_row->>'id', v_row->>'entry_id')::uuid, v_old, v_new);
  return null;
exception when others then
  raise warning 'household_audit skipped: %', sqlerrm;   -- 寫紀錄失敗不擋住原本的動作
  return null;
end $$;
create trigger zz_audit_household_entries     after insert or update or delete on public.household_entries
  for each row execute function public.household_audit_change();
create trigger zz_audit_household_shares      after insert or update or delete on public.household_shares
  for each row execute function public.household_audit_change();
create trigger zz_audit_household_settlements after insert or update or delete on public.household_settlements
  for each row execute function public.household_audit_change();

-- ── 5. 有人刪帳號 ────────────────────────────────────────────────────────────
-- 只剩他看得到的帳跟著刪（連同紀錄）；跟其他有帳號的家人分的留著。家裡沒有任何帳號了，整個家刪掉。
create function public.household_member_left()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_gone uuid[];
begin
  if not exists (select 1 from household_members where household_id = new.household_id and user_id is not null) then
    select array_agg(id) into v_gone from household_entries where household_id = new.household_id;
    v_gone := v_gone || (select array_agg(id) from household_settlements where household_id = new.household_id);
    delete from households where id = new.household_id;
    delete from household_audit where coalesce(new_row, old_row)->>'household_id' = new.household_id::text;
  else
    -- 跟這筆有關的人都沒有帳號了＝再也沒有人看得到
    select array_agg(e.id) into v_gone from household_entries e where e.household_id = new.household_id
       and not exists (select 1 from household_shares s join household_members m on m.id = s.member_id where s.entry_id = e.id and m.user_id is not null);
    v_gone := v_gone || (select array_agg(s.id) from household_settlements s where s.household_id = new.household_id
       and not exists (select 1 from household_members m where m.id in (s.from_member_id, s.to_member_id) and m.user_id is not null)
       -- 結的是還留著的帳：紀錄要留，「結清過的不能刪」才擋得住
       and not exists (select 1 from household_settlement_items i where i.settlement_id = s.id and i.entry_id <> all (coalesce(v_gone, '{}'))));
    delete from household_settlements where id = any (v_gone);
    delete from household_settlement_items where entry_id = any (v_gone);
    delete from household_entries where id = any (v_gone);
  end if;
  delete from household_audit where row_id = any (v_gone);
  return null;
end $$;
create trigger household_member_left after update of user_id on public.household_members
  for each row when (old.user_id is not null and new.user_id is null) execute function public.household_member_left();
revoke execute on function public.household_audit_change(), public.household_member_left() from public, anon, authenticated;

commit;

-- rollback（會刪掉日常記帳的資料，有人開始用之後不要跑）：
-- drop function if exists public.undo_household_settlement(uuid), public.settle_household(uuid, int, date, jsonb, uuid),
--   public.delete_household_entry(uuid), public.save_household_entry(jsonb), public.remove_household_member(uuid),
--   public.add_household_member(text, text), public.ensure_household();
-- drop table if exists public.household_audit, public.household_categories, public.household_settlement_items, public.household_settlements,
--   public.household_shares, public.household_entries, public.household_members, public.households cascade;
-- drop function if exists public.can_see_household_entry(uuid), public.my_household_id(), public.my_household_member_id(),
--   public.household_audit_change(), public.household_member_left(), public.household_entry_orphan(household_entries);
