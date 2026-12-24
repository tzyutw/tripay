-- 026 還沒登入的人遇到的錯誤也記得到（登入頁、分享頁）
--
-- ⚠️ **還沒套用到正式資料庫**。這一份讓「沒登入的人」也能寫進一張表，屬權限變更，要 Rozi 同意。
--    不套用也不影響其他功能：前端叫不到這支函式時，紀錄先留在那台手機上。
--
-- 不記個資：
--   - 不記是誰、不記 IP、不記手機型號、不記網址、不記是哪一趟
--   - 錯誤訊息先在手機端、再在這裡各清一次：email、網址、長代碼、4 位以上的數字都換成 …
--   - 只留 30 天
-- 防灌爆：
--   - 不開放直接寫表，只能走這支函式；畫面與種類只收固定的幾種，訊息最長 200 字
--   - 同一種錯誤一小時內只佔一列，只加次數（最多加到 1000 就不再寫）
--   - 全站一小時最多新增 30 列，超過就安靜地不記

create table if not exists public.guest_error_log (
  id          bigint generated always as identity primary key,
  first_at    timestamptz not null default now(),
  last_at     timestamptz not null default now(),
  hits        int  not null default 1,
  screen      text not null check (screen in ('登入', '分享頁', '其他')),
  kind        text not null check (kind in ('save', 'sync', 'other')),
  message     text not null check (char_length(message) <= 200),
  app_version text not null default '' check (char_length(app_version) <= 40),
  handled_at  timestamptz,
  handled_by  uuid
);
create index if not exists guest_error_log_first on public.guest_error_log (first_at desc);
alter table public.guest_error_log enable row level security;
revoke all on public.guest_error_log from anon, authenticated;

create or replace function public.scrub_message(p text)
returns text language sql immutable set search_path = pg_catalog, pg_temp as $$
  select left(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(p, ''),
      '[a-z][a-z0-9+.-]*://\S+', '…', 'gi'),
      '[^\s@<>"'']+@[^\s@<>"'']+', '…', 'g'),
      '[A-Za-z0-9_-]{20,}', '…', 'g'),
      '\+?\d[\d\s-]{6,}\d', '…', 'g'),
      '\d{4,}', '…', 'g'), 200);
$$;
revoke execute on function public.scrub_message(text) from public, anon, authenticated;

create or replace function public.guest_log_error(
  p_screen text, p_kind text, p_message text, p_version text default '')
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_screen text := case when p_screen in ('登入', '分享頁') then p_screen else '其他' end;
  v_kind   text := case when p_kind in ('save', 'sync') then p_kind else 'other' end;
  v_msg    text := public.scrub_message(left(p_message, 2000));
  v_ver    text := left(regexp_replace(coalesce(p_version, ''), '[^A-Za-z0-9.-]', '', 'g'), 40);
  v_id bigint; v_hits int;
begin
  -- 同時間只讓一個人寫；搶不到就算了，不排隊（不讓人用等待塞住資料庫）
  if not pg_try_advisory_xact_lock(hashtext('guest_error_log')) then return; end if;

  select id, hits into v_id, v_hits from public.guest_error_log
   where screen = v_screen and kind = v_kind and message = v_msg and app_version = v_ver
     and first_at > now() - interval '1 hour'
   order by first_at desc limit 1;
  if v_id is not null then
    if v_hits < 1000 then
      update public.guest_error_log set hits = hits + 1, last_at = now(),
        handled_at = null, handled_by = null     -- 標過「處理好了」又發生：要再出現一次
       where id = v_id;
    end if;
    return;
  end if;

  if (select count(*) from public.guest_error_log where first_at > now() - interval '1 hour') >= 30
    then return; end if;
  delete from public.guest_error_log where first_at < now() - interval '30 days';
  insert into public.guest_error_log (screen, kind, message, app_version)
  values (v_screen, v_kind, v_msg, v_ver);
end $$;
revoke execute on function public.guest_log_error(text, text, text, text) from public, authenticated;
grant  execute on function public.guest_log_error(text, text, text, text) to anon;

create or replace function public.admin_guest_errors()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(g) order by g.last_at desc) from (
    select * from public.guest_error_log order by (handled_at is null) desc, last_at desc limit 200) g), '[]'::jsonb);
end $$;

create or replace function public.admin_set_guest_handled(p_id bigint, p_handled boolean)
returns int language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.guest_error_log
     set handled_at = case when p_handled then now() end,
         handled_by = case when p_handled then (select auth.uid()) end
   where id = p_id;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.admin_guest_errors()                     from public, anon;
revoke execute on function public.admin_set_guest_handled(bigint, boolean) from public, anon;
grant  execute on function public.admin_guest_errors()                     to authenticated;
grant  execute on function public.admin_set_guest_handled(bigint, boolean) to authenticated;

notify pgrst, 'reload schema';

-- 回滾：
--   drop function if exists public.guest_log_error(text, text, text, text),
--     public.admin_guest_errors(), public.admin_set_guest_handled(bigint, boolean), public.scrub_message(text);
--   drop table if exists public.guest_error_log;
