-- 023　多人一起記 單 2：每筆帳記住誰記的、誰最後改的、改過幾次
--
-- 狀態：**還沒套用正式資料庫**，要 Rozi 點頭。
--
-- 由來：編輯時前端會連 created_by 一起送，乙改了甲記的帳就變成乙記的；updated_at 從來沒更新過。
-- 守在資料庫：手機上還開著的舊版 App 會繼續硬送 created_by。
-- 只有分帳變了、消費本身沒變時，版本由 024 的 save_expense() 要求加 1（tripay.touch）；
-- 舊版 App 直接寫分帳表的不會加。

begin;

alter table public.expenses add column if not exists version integer not null default 1;
comment on column public.expenses.version is '內容改過幾次＋1。存檔時帶「打開時的版本」，不一樣就知道中間有人改過。只由觸發器寫。';

create or replace function public.expense_version()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare n public.expenses;
begin
  if tg_op = 'INSERT' then new.version := 1; return new; end if;
  new.created_by := old.created_by;
  new.version := old.version; new.updated_at := old.updated_at; new.updated_by := old.updated_by;
  /* 整列一起比，之後加的欄位自動算進去。持卡人是另一個觸發器跟著卡片算的，不是使用者改的 */
  n := new; n.card_holder_id := old.card_holder_id;
  if n is distinct from old or current_setting('tripay.touch', true) = old.id::text then
    new.version := old.version + 1;
    new.updated_at := now();
    new.updated_by := coalesce((select auth.uid()), old.updated_by);     -- 服務身分沒有 uid，不能把原本的人洗掉
  end if;
  return new;
end $$;
revoke execute on function public.expense_version() from public, anon, authenticated;

/* 同一時機的觸發器照名字順序跑：要排在 expense_card_holder 後面 */
drop trigger if exists expense_version on public.expenses;
create trigger expense_version before insert or update on public.expenses
  for each row execute function public.expense_version();

commit;

-- 回滾：drop trigger expense_version on expenses; drop function expense_version(); alter table expenses drop column version;
-- （024 用到 version，要先回滾 024）
