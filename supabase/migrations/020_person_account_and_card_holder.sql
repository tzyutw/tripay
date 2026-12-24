-- 020　副卡持卡人看自己的帳：資料欄位（2026-12-25）
-- ⚠️ 還沒套用。牽涉隱私與權限，要 Rozi 同意才能套 production。函式在 021。
--
-- 1　people.account_id：通訊錄這個人連到哪個登入帳號。
--    **不寫 trip_members.user_id、不改 can_access_trip()**：那代表「可以進這趟」，
--    寫了等於把整份帳單打開給持卡人。連上帳號的人直接讀任何一張表仍然是 0 列。
-- 2　expenses.card_holder_id：這筆是誰拿副卡刷的，記帳當下就記住。
--    之後卡改給別人，前一位的帳不會跟著跑到新的人那裡。
-- 3　person_invites：邀請。代碼只存雜湊，一個人同時只有一個有效的邀請。
-- 全部是新增，不改既有資料的意思；rollback 在檔尾。

begin;

-- ── 1　通訊錄的人連帳號 ──────────────────────────────────────────────────────
alter table public.people
  add column if not exists account_id uuid references public.profiles(id) on delete set null;

-- 同一本通訊錄裡，一個帳號只能是一個人
create unique index if not exists people_owner_account_uniq
  on public.people (owner_id, account_id) where account_id is not null;
create index if not exists people_account_idx on public.people (account_id) where account_id is not null;

-- 前端可以改 people（名字、emoji），但不能自己填 account_id，只有 021 的函式可以。
-- 這支刻意不是 security definer：要靠 current_user 分辨是前端直接寫，還是函式在寫。
create or replace function public.people_guard_account()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.account_id := case when tg_op = 'UPDATE' then old.account_id end;
  end if;
  return new;
end $$;
revoke execute on function public.people_guard_account() from public, anon, authenticated;

drop trigger if exists people_guard_account on public.people;
create trigger people_guard_account before insert or update on public.people
  for each row execute function public.people_guard_account();

-- ── 2　每一筆記下當時的持卡人 ────────────────────────────────────────────────
alter table public.expenses
  add column if not exists card_holder_id uuid references public.people(id) on delete set null;
create index if not exists expenses_card_holder_idx on public.expenses (card_holder_id) where card_holder_id is not null;

-- 不是 security definer：查卡片時照樣受 cards 的權限管，拿別人的卡號來填會查不到、記成空的。
-- 主卡刷的不記（持卡人看不到主卡）。
create or replace function public.expense_card_holder()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and new.card_id is not distinct from old.card_id then
    -- 卡沒換就維持原本那個人；人從通訊錄刪掉時外鍵會把它清空，要放行
    if new.card_holder_id is not null then new.card_holder_id := old.card_holder_id; end if;
  elsif tg_op = 'UPDATE' and new.card_id is null
        and not exists (select 1 from public.cards c where c.id = old.card_id) then
    new.card_holder_id := old.card_holder_id;      -- 卡片整張刪掉：這筆還是當時那個人刷的
  else
    new.card_holder_id := (select c.holder_person_id from public.cards c
                           where c.id = new.card_id and not c.is_primary);
  end if;
  return new;
end $$;
revoke execute on function public.expense_card_holder() from public, anon, authenticated;

-- 既有的帳照現在的持卡人補上（要在掛觸發器之前）
update public.expenses e set card_holder_id = c.holder_person_id
  from public.cards c
 where c.id = e.card_id and not c.is_primary and c.holder_person_id is not null and e.card_holder_id is null;

drop trigger if exists expense_card_holder on public.expenses;
create trigger expense_card_holder before insert or update on public.expenses
  for each row execute function public.expense_card_holder();

-- ── 3　邀請 ──────────────────────────────────────────────────────────────────
create table if not exists public.person_invites (
  person_id  uuid primary key references public.people(id) on delete cascade,   -- 重發就蓋掉舊的
  code_hash  text not null unique,                                             -- 只存雜湊，代碼只在產生時回傳一次
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.person_invites enable row level security;
revoke all on public.person_invites from public, anon, authenticated;
-- 刻意不開任何政策：只有 021 的函式碰得到

commit;

-- rollback（先退 021）：
-- drop table if exists public.person_invites;
-- drop trigger if exists expense_card_holder on public.expenses;
-- drop function if exists public.expense_card_holder();
-- alter table public.expenses drop column if exists card_holder_id;
-- drop trigger if exists people_guard_account on public.people;
-- drop function if exists public.people_guard_account();
-- alter table public.people drop column if exists account_id;
