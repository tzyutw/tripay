-- 031　每週備份（Rozi 2026-12-24 同意：資料庫自己每週存一份，留最近 8 份）
--
-- 每週一台灣時間 03:00 把 public 底下每一張表整張存進 backup.snapshots。
-- 表是執行當下才列出來的，之後新增的表（副卡、家用）會自動納入。
-- 只防誤刪、誤改；備份跟正式資料在同一個資料庫，整個資料庫出事救不回來。
--
-- 還原方式（以 trips 為例，先在 begin … rollback 裡試）：
--   insert into public.trips
--   select r.* from backup.snapshots s,
--     jsonb_populate_recordset(null::public.trips, s.rows) r
--   where s.table_name = 'trips' and s.taken_at = '<哪一份>' and r.id = '<哪一趟>';
--   再依序還原 trip_members、expenses、expense_splits、settlements、settlement_items。
--
-- 撤掉：select cron.unschedule('weekly-backup'); drop schema backup cascade;

create extension if not exists pg_cron;

create schema backup;
revoke all on schema backup from public, anon, authenticated, service_role;

create table backup.snapshots (
  taken_at   timestamptz not null,
  table_name text        not null,
  row_count  integer     not null,
  rows       jsonb       not null,
  primary key (taken_at, table_name)
);
alter table backup.snapshots enable row level security;
revoke all on backup.snapshots from public, anon, authenticated, service_role;

create function backup.take_snapshot() returns timestamptz
language plpgsql
set search_path = ''
as $$
declare
  v_at  timestamptz := clock_timestamp();
  v_sql text;
begin
  -- 所有表併成同一句，才會是同一個時間點的帳
  select string_agg(
    format('select $1, %L, count(*)::int, coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t',
           c.relname, c.relname),
    ' union all ')
  into v_sql
  from pg_catalog.pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r';

  execute 'insert into backup.snapshots (taken_at, table_name, row_count, rows) ' || v_sql using v_at;

  delete from backup.snapshots
  where taken_at not in (
    select distinct s.taken_at from backup.snapshots s order by s.taken_at desc limit 8);

  return v_at;
end;
$$;
revoke all on function backup.take_snapshot() from public, anon, authenticated, service_role;

-- 週日 19:00 UTC ＝ 週一 03:00 台灣時間
select cron.schedule('weekly-backup', '0 19 * * 0', 'select backup.take_snapshot()');
