-- 025 後台第一批：操作紀錄補齊、救回刪掉的帳、家人回報、處理好了
--
-- ⚠️ **還沒套用到正式資料庫**。套用前要先問 Rozi（她在後台看得到、救得回別人的帳，屬隱私與權限）。
--
-- 依據（Rozi 2026-12-24 決策卡）：
--   1. 別人的帳在後台「全部都看得到」（只限管理者）
--   2. 後台「只能救回刪掉的，不能改內容」
--
-- 紀律（沿用 018）：
--   1. 既有資料表的政策一個都不放寬；不加「管理者可讀」政策。
--   2. 每一支 `admin_*` 第一行檢查 `is_admin()`，不是就拋 42501。
--   3. 會寫入的只有兩支：`admin_restore_expense`（只把 deleted_at 清空）與
--      `admin_set_handled`（只動 handled_at／handled_by）。其餘一律 STABLE。
--   4. 寫紀錄失敗不可以擋住記帳。
-- 可重複套用。回滾見檔尾。

-- ── 1. 操作紀錄補齊：改行程設定、按結算、刪整趟 ─────────────────────────────
create or replace function public.audit_row_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_old jsonb; v_new jsonb; v_id uuid; v_trip uuid; v_exp uuid;
begin
  begin
    if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
    if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;

    if tg_table_name = 'trips' then
      -- 分享連結的代碼等於鑰匙，不留在紀錄裡
      v_old := v_old - 'share_token';
      v_new := v_new - 'share_token';
      if tg_op = 'UPDATE' and v_old - 'updated_at' = v_new - 'updated_at' then return null; end if;
    end if;
    if tg_op = 'UPDATE' and v_old = v_new then return null; end if;   -- 沒有實際變動不記

    -- 結算只記「確認」那一下；試算草稿、被取代的草稿不記
    if tg_table_name = 'settlements' and (v_new->>'status' is distinct from 'confirmed'
       or v_old->>'status' is not distinct from 'confirmed') then return null; end if;

    v_id := coalesce(v_new->>'id', v_old->>'id')::uuid;
    if tg_table_name = 'trips' then
      v_trip := v_id;
    elsif tg_table_name = 'expense_splits' then
      v_exp := coalesce(v_new->>'expense_id', v_old->>'expense_id')::uuid;
      select e.trip_id into v_trip from public.expenses e where e.id = v_exp;
    else
      v_trip := coalesce(v_new->>'trip_id', v_old->>'trip_id')::uuid;
      if tg_table_name = 'expenses' then v_exp := v_id; end if;
    end if;

    insert into public.audit_log (actor, table_name, op, row_id, trip_id, expense_id, old_row, new_row)
    values ((select auth.uid()), tg_table_name, tg_op, v_id, v_trip, v_exp, v_old, v_new);
  exception when others then
    -- 寫紀錄失敗**絕不**擋住原本的動作
    raise warning 'audit_row_change skipped: %', sqlerrm;
  end;
  return null;
end $$;
revoke execute on function public.audit_row_change() from public, anon, authenticated;

drop trigger if exists zz_audit_trips       on public.trips;
drop trigger if exists zz_audit_settlements on public.settlements;
create trigger zz_audit_trips       after update or delete on public.trips
  for each row execute function public.audit_row_change();
create trigger zz_audit_settlements after insert or update on public.settlements
  for each row execute function public.audit_row_change();

-- 刪整趟會連帶刪掉幾百列帳目、分帳、成員。那些列照樣留在 audit_log（唯一的底），
-- 但不列出來：同一個人、同一個交易時間（`at` 是交易開始時間）有「刪整趟」就只顯示那一則。
create or replace function public.admin_audit(
  p_trip uuid default null, p_actor uuid default null,
  p_limit int default 200, p_before timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.at desc, x.id desc) from (
      select a.* from public.audit_log a
      where (p_trip   is null or a.trip_id = p_trip)
        and (p_actor  is null or a.actor   = p_actor)
        and (p_before is null or a.at      < p_before)
        and not (a.op = 'DELETE' and a.table_name <> 'trips' and exists (
              select 1 from public.audit_log t
              where t.at = a.at and t.table_name = 'trips' and t.op = 'DELETE'
                and t.actor is not distinct from a.actor))
      order by a.at desc, a.id desc
      limit least(greatest(coalesce(p_limit, 200), 1), 1000)
    ) x), '[]'::jsonb);
end $$;

-- ── 2. 家人回報 ─────────────────────────────────────────────────────────────
create table if not exists public.user_reports (
  id          uuid primary key,                       -- 手機端產生：重送同一則會撞主鍵，不會變兩則
  at          timestamptz not null default now(),     -- 伺服器收到的時間
  occurred_at timestamptz,                            -- 按下送出的時間
  user_id     uuid not null default auth.uid(),
  trip_id     uuid,                                   -- 不設外鍵：行程刪了回報還在
  screen      text check (char_length(screen) <= 60),
  path        text check (char_length(path) <= 300),
  message     text not null check (char_length(message) between 1 and 500),
  user_agent  text check (char_length(user_agent) <= 400),
  app_version text check (char_length(app_version) <= 40),
  handled_at  timestamptz,
  handled_by  uuid
);
create index if not exists user_reports_at on public.user_reports (at desc);
alter table public.user_reports enable row level security;
revoke all on public.user_reports from anon, authenticated;
-- 只開放這幾欄：家人填不到「處理好了」與伺服器時間
grant insert (id, occurred_at, user_id, trip_id, screen, path, message, user_agent, app_version)
  on public.user_reports to authenticated;
drop policy if exists "user_reports: self insert" on public.user_reports;
create policy "user_reports: self insert" on public.user_reports
  for insert to authenticated with check (user_id = (select auth.uid()));

-- ── 3. 錯誤紀錄可以標「處理好了」────────────────────────────────────────────
alter table public.client_error_log
  add column if not exists handled_at timestamptz,
  add column if not exists handled_by uuid;
-- 比 018 更緊：寫的人不能自己標成處理好了
drop policy if exists "client_error_log: self insert" on public.client_error_log;
create policy "client_error_log: self insert" on public.client_error_log
  for insert to authenticated
  with check (user_id = (select auth.uid()) and handled_at is null and handled_by is null);

-- 還沒處理的不受筆數限制，不會被新的（已處理的）擠掉
create or replace function public.admin_errors(
  p_trip uuid default null, p_user uuid default null, p_limit int default 200)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    with hit as (
      select c.* from public.client_error_log c
      where (p_trip is null or c.trip_id = p_trip)
        and (p_user is null or c.user_id = p_user))
    select jsonb_agg(to_jsonb(x) order by x.at desc, x.id desc) from (
      (select * from hit order by at desc, id desc limit least(greatest(coalesce(p_limit, 200), 1), 1000))
      union
      (select * from hit where handled_at is null order by at desc, id desc limit 1000)
    ) x), '[]'::jsonb);
end $$;

-- ── 4. 後台讀取：刪掉的帳、卡片、回報 ───────────────────────────────────────
-- 另開一支、不改 admin_snapshot：舊版後台照樣能用。
create or replace function public.admin_extras()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'deleted_expenses', coalesce((
      select jsonb_agg(to_jsonb(e) || jsonb_build_object(
        'expense_splits', coalesce((select jsonb_agg(to_jsonb(s)) from public.expense_splits s
                                    where s.expense_id = e.id), '[]'::jsonb),
        -- 誰刪的：看操作紀錄；紀錄開始之前刪的就沒有
        'deleted_by', (select a.actor from public.audit_log a
                       where a.trip_id = e.trip_id and a.table_name = 'expenses' and a.row_id = e.id
                         and a.op = 'UPDATE' and a.old_row->>'deleted_at' is null
                         and a.new_row->>'deleted_at' is not null
                       order by a.at desc, a.id desc limit 1),
        -- 刪掉之後才被移出行程的人：分帳列跟著成員一起沒了，救回來也不會有他的份
        'lost_members', (select jsonb_agg(distinct coalesce(
                          (select m.old_row->>'name' from public.audit_log m
                           where m.table_name = 'trip_members' and m.op = 'DELETE' and m.trip_id = e.trip_id
                             and m.old_row->>'id' = a.old_row->>'member_id' limit 1), '有人'))
                         from public.audit_log a
                         where a.table_name = 'expense_splits' and a.op = 'DELETE' and a.expense_id = e.id
                           and a.at >= e.deleted_at - interval '5 minutes'
                           and not exists (select 1 from public.trip_members tm
                                           where tm.id::text = a.old_row->>'member_id')))
      order by e.deleted_at desc)
      from public.expenses e where e.deleted_at is not null), '[]'::jsonb),
    'cards', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'nickname', c.nickname, 'last4', c.last4))
      from public.cards c), '[]'::jsonb),
    'reports', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.at desc) from (
        (select * from public.user_reports where handled_at is null order by at desc limit 500)
        union
        (select * from public.user_reports order by at desc limit 500)) r), '[]'::jsonb)
  );
end $$;

-- ── 5. 後台唯二的寫入 ───────────────────────────────────────────────────────
-- 救回一筆刪掉的帳。**只動 deleted_at 與 updated_at**，參數只有 id——改不了任何內容。
-- 回傳實際救回幾筆：1＝救回來了；0＝這筆本來就在（或已經整趟刪掉）。
create or replace function public.admin_restore_expense(p_expense uuid)
returns int language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.expenses set deleted_at = null, updated_at = now()
   where id = p_expense and deleted_at is not null;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.admin_set_handled(p_kind text, p_id text, p_handled boolean)
returns int language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare n int; v_at timestamptz := case when p_handled then now() end;
        v_by uuid := case when p_handled then (select auth.uid()) end;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_kind = 'report' then
    update public.user_reports set handled_at = v_at, handled_by = v_by where id = p_id::uuid;
  elsif p_kind = 'error' then
    update public.client_error_log set handled_at = v_at, handled_by = v_by where id = p_id::bigint;
  else
    raise exception 'unknown kind' using errcode = '22023';
  end if;
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.admin_extras()                         from public, anon;
revoke execute on function public.admin_restore_expense(uuid)            from public, anon;
revoke execute on function public.admin_set_handled(text, text, boolean) from public, anon;
grant  execute on function public.admin_extras()                         to authenticated;
grant  execute on function public.admin_restore_expense(uuid)            to authenticated;
grant  execute on function public.admin_set_handled(text, text, boolean) to authenticated;

-- PostgREST 重新讀一次有哪些函式與資料表
notify pgrst, 'reload schema';

-- ── 回滾 ────────────────────────────────────────────────────────────────────
--   drop trigger if exists zz_audit_trips on public.trips;
--   drop trigger if exists zz_audit_settlements on public.settlements;
--   drop function if exists public.admin_set_handled(text, text, boolean);
--   drop function if exists public.admin_restore_expense(uuid);
--   drop function if exists public.admin_extras();
--   drop table if exists public.user_reports;            -- 會刪掉已收到的回報，先匯出
--   alter table public.client_error_log drop column if exists handled_at, drop column if exists handled_by;
--     （drop column 會連帶拿掉上面那條政策，要重建 018 的 "client_error_log: self insert"）
--   admin_audit、admin_errors、audit_row_change 重跑 018 裡的定義即可。
