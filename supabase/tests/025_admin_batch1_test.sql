-- 025／026 的資料庫端實跑測試。用法同 018：先依序套全部 migration，再 `psql -v ON_ERROR_STOP=1 -f 本檔`。
-- 整段包在 begin … rollback，不留資料。測試資料 ZZ 前綴，id 全部明列。
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'zz-admin@example.test'),
  ('bbbbbbbb-0000-0000-0000-00000000000b', 'zz-family@example.test') on conflict do nothing;
insert into public.profiles (id, display_name) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'ZZ管理者'),
  ('bbbbbbbb-0000-0000-0000-00000000000b', 'ZZ家人') on conflict do nothing;
insert into public.admin_users (user_id) values ('aaaaaaaa-0000-0000-0000-00000000000a') on conflict do nothing;
create temp table _ok(name text);
create temp table _keep(k text primary key, v jsonb);
grant all on _ok, _keep to authenticated, anon;
-- 以某個身分執行；a＝管理者 b＝家人
create function pg_temp.act(p text) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}',
    case p when 'a' then 'aaaaaaaa-0000-0000-0000-00000000000a' else 'bbbbbbbb-0000-0000-0000-00000000000b' end), true);
end $$;

-- ── 1. 家人記帳、改行程、刪一筆 ─────────────────────────────────────────────
set local role authenticated; select pg_temp.act('b');
insert into public.trips (id, owner_id, name, currency, start_date, end_date)
values ('cccccccc-0000-0000-0000-00000000000c', 'bbbbbbbb-0000-0000-0000-00000000000b',
        'ZZ測試行程', 'JPY', '2026-11-01', '2026-11-05');
insert into public.trip_members (id, trip_id, name, sort_order) values
  ('dddddddd-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-00000000000c', 'ZZ甲', 0),
  ('dddddddd-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-00000000000c', 'ZZ乙', 1);
insert into public.expenses (id, trip_id, payer_member_id, created_by, title, expense_date, twd_amount, payment_method, expense_type)
values ('eeeeeeee-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-00000000000c',
        'dddddddd-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-00000000000b',
        'ZZ拉麵', '2026-11-02', 1000, 'cash', 'individual');
insert into public.expense_splits (expense_id, member_id, is_participating, split_amount) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000001', true, 300),
  ('eeeeeeee-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000002', true, 700);
insert into _keep select 'exp', to_jsonb(e) - 'deleted_at' - 'updated_at' - 'version' - 'updated_by' from public.expenses e where id = 'eeeeeeee-0000-0000-0000-000000000001';
insert into _keep select 'spl', jsonb_agg(to_jsonb(s) order by s.id) from public.expense_splits s where expense_id = 'eeeeeeee-0000-0000-0000-000000000001';

update public.trips set end_date = '2026-11-06', updated_at = now() where id = 'cccccccc-0000-0000-0000-00000000000c';
update public.trips set updated_at = now() + interval '1 second' where id = 'cccccccc-0000-0000-0000-00000000000c';
update public.trips set share_token = 'ZZ-new-token' where id = 'cccccccc-0000-0000-0000-00000000000c';
update public.expenses set deleted_at = now() where id = 'eeeeeeee-0000-0000-0000-000000000001';

-- ── 2. 家人叫不動後台的寫入，影響 0 筆 ──────────────────────────────────────
do $$ declare f text; begin
  foreach f in array array[
    'select public.admin_restore_expense(''eeeeeeee-0000-0000-0000-000000000001'')',
    'select public.admin_set_handled(''error'', ''1'', true)',
    'select public.admin_extras()', 'select public.admin_guest_errors()',
    'select public.admin_set_guest_handled(1, true)'] loop
    begin execute f; raise exception 'FAIL 2: 家人叫得動 %', f;
    exception when insufficient_privilege then insert into _ok values ('2 家人叫不動 ' || split_part(split_part(f, '.', 2), '(', 1)); end;
  end loop;
end $$;
reset role;
do $$ begin
  if (select deleted_at is null from public.expenses where id = 'eeeeeeee-0000-0000-0000-000000000001')
    then raise exception 'FAIL 2: 被家人救回來了'; end if;
  insert into _ok values ('2 家人呼叫之後，刪掉的帳還是刪掉的');
end $$;

-- ── 3. 管理者救回：剛好 1 筆、內容與分帳跟刪除前一模一樣、多 1 則紀錄 ─────────
set local role authenticated; select pg_temp.act('a');
do $$ declare x jsonb; n int; b int; a int; begin
  x := public.admin_extras();
  if not exists (select 1 from jsonb_array_elements(x->'deleted_expenses') e
     where e->>'id' = 'eeeeeeee-0000-0000-0000-000000000001'
       and e->>'deleted_by' = 'bbbbbbbb-0000-0000-0000-00000000000b'
       and jsonb_array_length(e->'expense_splits') = 2)
    then raise exception 'FAIL 3: 刪掉的帳、誰刪的、分帳沒有列出來'; end if;
  insert into _ok values ('3 看得到刪掉的帳、誰刪的、怎麼分');
  b := jsonb_array_length(public.admin_audit('cccccccc-0000-0000-0000-00000000000c'));
  n := public.admin_restore_expense('eeeeeeee-0000-0000-0000-000000000001');
  if n <> 1 then raise exception 'FAIL 3: 應該救回 1 筆，實際 %', n; end if;
  a := jsonb_array_length(public.admin_audit('cccccccc-0000-0000-0000-00000000000c'));
  if a - b <> 1 then raise exception 'FAIL 3: 紀錄應該多 1 則，實際多 %', a - b; end if;
  if public.admin_restore_expense('eeeeeeee-0000-0000-0000-000000000001') <> 0
    then raise exception 'FAIL 3: 救第二次應該是 0'; end if;
  insert into _ok values ('3 救回剛好 1 筆、紀錄多 1 則、再按一次是 0 筆');
end $$;
-- 管理者自己直接改別人的帳：RLS 擋下，影響 0 筆
do $$ declare n int; begin
  update public.expenses set twd_amount = 1 where id = 'eeeeeeee-0000-0000-0000-000000000001';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL 3: 管理者改得動別人的帳'; end if;
  insert into _ok values ('3 管理者改不動別人的帳（影響 0 筆）');
end $$;
reset role;
do $$ begin
  if (select to_jsonb(e) - 'deleted_at' - 'updated_at' - 'version' - 'updated_by' from public.expenses e where id = 'eeeeeeee-0000-0000-0000-000000000001')
     is distinct from (select v from _keep where k = 'exp') then raise exception 'FAIL 3: 帳的內容變了'; end if;
  if (select jsonb_agg(to_jsonb(s) order by s.id) from public.expense_splits s where expense_id = 'eeeeeeee-0000-0000-0000-000000000001')
     is distinct from (select v from _keep where k = 'spl') then raise exception 'FAIL 3: 分帳變了'; end if;
  if not exists (select 1 from public.audit_log where row_id = 'eeeeeeee-0000-0000-0000-000000000001'
     and op = 'UPDATE' and actor = 'aaaaaaaa-0000-0000-0000-00000000000a' and new_row->>'deleted_at' is null)
    then raise exception 'FAIL 3: 紀錄沒寫是管理者救的'; end if;
  insert into _ok values ('3 救回後金額與分帳跟刪除前相同，紀錄寫明是管理者');
end $$;

-- ── 4. 操作紀錄：改行程 1 則、按結算 1 則 ───────────────────────────────────
do $$ declare n int; begin
  select count(*) into n from public.audit_log where table_name = 'trips' and trip_id = 'cccccccc-0000-0000-0000-00000000000c';
  if n <> 1 then raise exception 'FAIL 4: 改行程應該 1 則（只動更新時間、分享代碼不算），實際 %', n; end if;
  if exists (select 1 from public.audit_log where table_name = 'trips' and (old_row ? 'share_token' or new_row ? 'share_token'))
    then raise exception 'FAIL 4: 分享代碼進了紀錄'; end if;
  insert into _ok values ('4 改行程設定多 1 則，分享代碼不進紀錄');
end $$;
insert into public.settlements (id, trip_id, created_by, status) values
  ('99999999-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-00000000000c', 'bbbbbbbb-0000-0000-0000-00000000000b', 'draft');
set local role authenticated; select pg_temp.act('b');
select public.confirm_settlement('99999999-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-00000000000b');
reset role;
do $$ begin
  if (select count(*) from public.audit_log where table_name = 'settlements' and trip_id = 'cccccccc-0000-0000-0000-00000000000c') <> 1
    or (select status from public.trips where id = 'cccccccc-0000-0000-0000-00000000000c') <> 'settled'
    then raise exception 'FAIL 4: 按結算應該 1 則'; end if;
  insert into _ok values ('4 按結算多 1 則（試算草稿不算）');
end $$;

-- ── 5. 回報：能送、不重複、不能冒名、看不到、不能自己標處理好了 ───────────────
set local role authenticated; select pg_temp.act('b');
insert into public.user_reports (id, occurred_at, user_id, trip_id, screen, path, message, app_version)
values ('77777777-0000-0000-0000-000000000001', now(), 'bbbbbbbb-0000-0000-0000-00000000000b',
        'cccccccc-0000-0000-0000-00000000000c', '記帳頁', '/trips/x', 'ZZ 拉麵不見了', 'abc');
do $$ begin
  begin insert into public.user_reports (id, message) values ('77777777-0000-0000-0000-000000000001', 'ZZ 重送');
    raise exception 'FAIL 5: 重送變兩則';
  exception when unique_violation then insert into _ok values ('5 同一則重送不會變兩則'); end;
  begin insert into public.user_reports (id, user_id, message) values ('77777777-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-00000000000a', 'ZZ 冒名');
    raise exception 'FAIL 5: 可以冒名';
  exception when insufficient_privilege then insert into _ok values ('5 不能用別人名義回報'); end;
  begin insert into public.user_reports (id, message, handled_at) values ('77777777-0000-0000-0000-000000000003', 'ZZ', now());
    raise exception 'FAIL 5: 可以自己標處理好了';
  exception when insufficient_privilege then insert into _ok values ('5 家人不能自己標處理好了'); end;
  begin insert into public.user_reports (id, message) values ('77777777-0000-0000-0000-000000000004', '');
    raise exception 'FAIL 5: 空白也收';
  exception when check_violation then insert into _ok values ('5 空白的回報不收'); end;
  begin perform 1 from public.user_reports; raise exception 'FAIL 5: 家人讀得到回報';
  exception when insufficient_privilege then insert into _ok values ('5 家人讀不到回報'); end;
  begin insert into public.client_error_log (kind, message, handled_at) values ('save', 'ZZ', now());
    raise exception 'FAIL 5: 錯誤紀錄可以自己標處理好了';
  exception when insufficient_privilege then insert into _ok values ('5 錯誤紀錄不能自己標處理好了'); end;
end $$;
-- 前端現在的寫法（不帶 handled）照樣寫得進去
insert into public.client_error_log (occurred_at, trip_id, screen, path, kind, message, user_agent, app_version)
values (now(), null, '記帳頁', '/x', 'save', 'ZZ 測試錯誤', 'x', 'abc');
reset role;
set local role authenticated; select pg_temp.act('a');
do $$ declare x jsonb; e jsonb; begin
  if public.admin_set_handled('report', '77777777-0000-0000-0000-000000000001', true) <> 1 then raise exception 'FAIL 5: 標不了回報'; end if;
  select r into x from jsonb_array_elements(public.admin_extras()->'reports') r where r->>'id' = '77777777-0000-0000-0000-000000000001';
  if x->>'handled_at' is null or x->>'user_id' <> 'bbbbbbbb-0000-0000-0000-00000000000b' then raise exception 'FAIL 5: 回報內容不對'; end if;
  perform public.admin_set_handled('report', '77777777-0000-0000-0000-000000000001', false);
  select r into x from jsonb_array_elements(public.admin_extras()->'reports') r where r->>'id' = '77777777-0000-0000-0000-000000000001';
  if x->>'handled_at' is not null then raise exception 'FAIL 5: 改不回還沒處理'; end if;
  select r into e from jsonb_array_elements(public.admin_errors()) r where r->>'message' = 'ZZ 測試錯誤';
  if public.admin_set_handled('error', e->>'id', true) <> 1 then raise exception 'FAIL 5: 標不了錯誤'; end if;
  insert into _ok values ('5 管理者看得到回報，能標處理好了、也能改回來');
end $$;

-- ── 6. 沒登入的人 ───────────────────────────────────────────────────────────
reset role; set local role anon; set local request.jwt.claims = '{"role":"anon"}';
do $$ begin
  begin insert into public.guest_error_log (screen, kind, message) values ('登入', 'other', 'x'); raise exception 'FAIL 6';
  exception when insufficient_privilege then insert into _ok values ('6 沒登入的人不能直接寫表'); end;
  begin perform 1 from public.guest_error_log; raise exception 'FAIL 6';
  exception when insufficient_privilege then insert into _ok values ('6 沒登入的人讀不到'); end;
  begin insert into public.user_reports (id, message) values ('77777777-0000-0000-0000-000000000009', 'x'); raise exception 'FAIL 6';
  exception when insufficient_privilege then insert into _ok values ('6 沒登入的人不能回報'); end;
  begin perform public.admin_restore_expense('eeeeeeee-0000-0000-0000-000000000001'); raise exception 'FAIL 6';
  exception when insufficient_privilege then insert into _ok values ('6 沒登入的人叫不動救回'); end;
  perform public.guest_log_error('登入', 'other', 'ZZ bad zz.person@example.test https://x.test/share/abc?t=1 tok_ABCDEFGHIJKLMNOPQRSTUV 0912345678', 'abc');
  perform public.guest_log_error('登入', 'other', 'ZZ bad zz.person@example.test https://x.test/share/abc?t=1 tok_ABCDEFGHIJKLMNOPQRSTUV 0912345678', 'abc');
  for i in 1..60 loop perform public.guest_log_error('隨便填的畫面', 'zzz', 'ZZ flood ' || chr(64 + i % 26 + 1) || i, 'v'); end loop;
end $$;
reset role;
do $$ declare r record; n int; begin
  select * into r from public.guest_error_log where message like 'ZZ bad%';
  if r.hits <> 2 then raise exception 'FAIL 6: 重複的沒有合併（%）', r.hits; end if;
  if r.message ~ '@|https?:|ABCDEFG|0912' then raise exception 'FAIL 6: 個資沒清乾淨：%', r.message; end if;
  insert into _ok values ('6 同樣的錯誤只佔 1 列；email、網址、長代碼、電話都清掉');
  select count(*) into n from public.guest_error_log;
  if n <> 30 then raise exception 'FAIL 6: 一小時應該最多 30 列，實際 %', n; end if;
  insert into _ok values ('6 灌 60 種不同的錯誤，一小時最多 30 列');
end $$;

-- ── 7. 刪整趟：只列 1 則，底下的列仍留著 ────────────────────────────────────
-- 同一個交易裡 now() 不會動，先把前面的紀錄往前挪，才分得出「刪整趟」那一批
update public.audit_log set at = at - interval '1 minute' where trip_id = 'cccccccc-0000-0000-0000-00000000000c';
set local role authenticated; select pg_temp.act('b');
create temp table _n as select 0 as before;
reset role; set local role authenticated; select pg_temp.act('a');
insert into _keep select 'before', to_jsonb(jsonb_array_length(public.admin_audit(null, null, 1000)));
select pg_temp.act('b');
delete from public.settlements where trip_id = 'cccccccc-0000-0000-0000-00000000000c';
delete from public.trips where id = 'cccccccc-0000-0000-0000-00000000000c';
select pg_temp.act('a');
do $$ declare a int; b int; x jsonb; begin
  x := public.admin_audit(null, null, 1000);
  a := jsonb_array_length(x); select v::text::int into b from _keep where k = 'before';
  if a - b <> 1 or x->0->>'table_name' <> 'trips' or x->0->'old_row'->>'name' <> 'ZZ測試行程'
    then raise exception 'FAIL 7: 刪整趟應該多 1 則，實際多 %（%）', a - b, x->0; end if;
  insert into _ok values ('7 刪整趟只列 1 則，寫得出行程名稱');
end $$;
reset role;
do $$ begin
  if (select count(*) from public.audit_log where op = 'DELETE' and row_id = 'eeeeeeee-0000-0000-0000-000000000001') <> 1
    then raise exception 'FAIL 7: 底下的帳沒留底'; end if;
  insert into _ok values ('7 連帶刪掉的帳仍留在紀錄表');
end $$;

-- ── 9. 審查後補的 ───────────────────────────────────────────────────────────
insert into public.client_error_log (user_id, kind, message, at)
values ('bbbbbbbb-0000-0000-0000-00000000000b', 'save', 'ZZ舊的沒處理', now() - interval '300 days');
insert into public.client_error_log (user_id, kind, message, handled_at)
select 'bbbbbbbb-0000-0000-0000-00000000000b', 'save', 'ZZ已處理', now() from generate_series(1, 200);
insert into public.trips (id, owner_id, name, start_date, end_date)
values ('cccccccc-0000-0000-0000-00000000000e', 'bbbbbbbb-0000-0000-0000-00000000000b', 'ZZ移人', '2026-11-01', '2026-11-05');
insert into public.trip_members (id, trip_id, name) values
  ('dddddddd-0000-0000-0000-0000000000e1', 'cccccccc-0000-0000-0000-00000000000e', 'ZZ留'),
  ('dddddddd-0000-0000-0000-0000000000e2', 'cccccccc-0000-0000-0000-00000000000e', 'ZZ走');
insert into public.expenses (id, trip_id, payer_member_id, title, twd_amount, expense_date, created_by, payment_method, expense_type)
values ('eeeeeeee-0000-0000-0000-0000000000e1', 'cccccccc-0000-0000-0000-00000000000e', 'dddddddd-0000-0000-0000-0000000000e1', 'ZZ晚餐', 100, '2026-11-01', 'bbbbbbbb-0000-0000-0000-00000000000b', 'cash', 'shared');
insert into public.expense_splits (expense_id, member_id) values
  ('eeeeeeee-0000-0000-0000-0000000000e1', 'dddddddd-0000-0000-0000-0000000000e1'),
  ('eeeeeeee-0000-0000-0000-0000000000e1', 'dddddddd-0000-0000-0000-0000000000e2');
update public.expenses set deleted_at = now() where id = 'eeeeeeee-0000-0000-0000-0000000000e1';
delete from public.trip_members where id = 'dddddddd-0000-0000-0000-0000000000e2';
set local role authenticated; select pg_temp.act('a');
do $$ declare x jsonb; begin
  if not exists (select 1 from jsonb_array_elements(public.admin_errors(null, null, 200)) e where e->>'message' = 'ZZ舊的沒處理')
    then raise exception 'FAIL 9: 沒處理的舊錯誤被擠掉'; end if;
  insert into _ok values ('9 沒處理的舊錯誤不會被 200 筆新的擠掉');
  select e->'lost_members' into x from jsonb_array_elements(public.admin_extras()->'deleted_expenses') e
   where e->>'id' = 'eeeeeeee-0000-0000-0000-0000000000e1';
  if x is distinct from '["ZZ走"]'::jsonb then raise exception 'FAIL 9: 少掉的人不對 %', x; end if;
  insert into _ok values ('9 刪帳後被移出行程的人列得出來');
end $$;
reset role;
do $$ declare h timestamptz; begin
  delete from public.guest_error_log;
  perform public.guest_log_error('登入', 'other', 'ZZ又來 0912-345-678', 'v1');
  if (select message from public.guest_error_log) ~ '\d' then raise exception 'FAIL 9: 電話沒清乾淨'; end if;
  update public.guest_error_log set handled_at = now();
  perform public.guest_log_error('登入', 'other', 'ZZ又來 0912-345-678', 'v1');
  select handled_at into h from public.guest_error_log;
  if h is not null then raise exception 'FAIL 9: 又發生卻還算處理好了'; end if;
  insert into _ok values ('9 分段的電話清得掉；標過處理好了又發生會再出現');
end $$;

-- ── 8. 紀錄壞掉時，改行程、結算、刪行程照常 ─────────────────────────────────
alter table public.audit_log rename to audit_log_zz_broken;
set local client_min_messages = error;
set local role authenticated; select pg_temp.act('b');
insert into public.trips (id, owner_id, name, start_date, end_date)
values ('cccccccc-0000-0000-0000-00000000000d', 'bbbbbbbb-0000-0000-0000-00000000000b', 'ZZ壞掉時', '2026-11-01', '2026-11-05');
do $$ declare n int; begin
  update public.trips set name = 'ZZ改名' where id = 'cccccccc-0000-0000-0000-00000000000d';
  get diagnostics n = row_count; if n <> 1 then raise exception 'FAIL 8: 改不了'; end if;
  insert into public.settlements (trip_id, created_by, status) values ('cccccccc-0000-0000-0000-00000000000d', 'bbbbbbbb-0000-0000-0000-00000000000b', 'confirmed');
  delete from public.trips where id = 'cccccccc-0000-0000-0000-00000000000d';
  get diagnostics n = row_count; if n <> 1 then raise exception 'FAIL 8: 刪不掉'; end if;
  insert into _ok values ('8 紀錄表壞掉時，改行程、結算、刪行程照常成功');
end $$;
reset role;
alter table public.audit_log_zz_broken rename to audit_log;

select name as "通過" from _ok order by name;
select 'ALL-PASS ' || count(*) || ' 條' from _ok;
rollback;
