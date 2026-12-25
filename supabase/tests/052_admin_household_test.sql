-- 052 的資料庫端實跑測試。用法同 025：先依序套全部 migration，再 `psql -v ON_ERROR_STOP=1 -f 本檔`。
-- 整段包在 begin … rollback，不留資料。全部通過最後印出 ALL-PASS。測試資料 ZZ 前綴，id 全部明列。
-- a＝管理者（不在這個家）　b＝開這個家的人　c＝已經加入的家人　x＝不相干的帳號
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'zz-a@example.test'), ('bbbbbbbb-0000-0000-0000-00000000000b', 'zz-b@example.test'),
  ('cccccccc-0000-0000-0000-00000000000c', 'zz-c@example.test'), ('eeeeeeee-0000-0000-0000-00000000000e', 'zz-x@example.test') on conflict do nothing;
insert into public.profiles (id, display_name) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'ZZ管理者'), ('bbbbbbbb-0000-0000-0000-00000000000b', 'ZZ乙'),
  ('cccccccc-0000-0000-0000-00000000000c', 'ZZ丙'), ('eeeeeeee-0000-0000-0000-00000000000e', 'ZZ外人') on conflict do nothing;
insert into public.admin_users (user_id) values ('aaaaaaaa-0000-0000-0000-00000000000a') on conflict do nothing;
create temp table _ok(name text);
create temp table _keep(k text primary key, v jsonb);
grant all on _ok, _keep to authenticated, anon;
create function pg_temp.act(p text) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', case p
    when 'a' then 'aaaaaaaa-0000-0000-0000-00000000000a' when 'b' then 'bbbbbbbb-0000-0000-0000-00000000000b'
    when 'c' then 'cccccccc-0000-0000-0000-00000000000c' else 'eeeeeeee-0000-0000-0000-00000000000e' end), true);
end $$;
create function pg_temp.ok(c boolean, m text) returns void language plpgsql as $$ begin
  if c is not true then raise exception 'FAIL %', m; end if; insert into _ok values (m); end $$;

insert into public.households (id, owner_id) values ('11111111-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-00000000000b');
insert into public.household_members (id, household_id, name, user_id, sort_order) values
  ('22222222-0000-0000-0000-00000000000b', '11111111-0000-0000-0000-000000000001', 'ZZ乙', 'bbbbbbbb-0000-0000-0000-00000000000b', 0),
  ('22222222-0000-0000-0000-00000000000c', '11111111-0000-0000-0000-000000000001', 'ZZ丙', 'cccccccc-0000-0000-0000-00000000000c', 1),
  ('22222222-0000-0000-0000-00000000000d', '11111111-0000-0000-0000-000000000001', 'ZZ沒帳號', null, 2);

-- ── 1. 家人照平常的方式記：一起分、自己的、收入，再刪掉一起分的那筆 ───────────
set local role authenticated; select pg_temp.act('b');
do $$ begin
  perform public.save_household_entry('{"new_id":"33333333-0000-0000-0000-000000000001","entry_date":"2026-12-20","title":"ZZ買菜","category":"食材","amount":1201,"payer_member_id":"22222222-0000-0000-0000-00000000000b","split_mode":"split","scope":"home",
    "shares":[{"member_id":"22222222-0000-0000-0000-00000000000b","amount":601},{"member_id":"22222222-0000-0000-0000-00000000000c","amount":600}]}');
  perform public.save_household_entry('{"new_id":"33333333-0000-0000-0000-000000000002","entry_date":"2026-12-21","title":"ZZ咖啡","amount":120,"payer_member_id":"22222222-0000-0000-0000-00000000000b","split_mode":"self",
    "shares":[{"member_id":"22222222-0000-0000-0000-00000000000b","amount":120}]}');
  perform public.save_household_entry('{"new_id":"33333333-0000-0000-0000-000000000003","kind":"in","entry_date":"2026-12-05","title":"ZZ收入","amount":100,"payer_member_id":"22222222-0000-0000-0000-00000000000b","split_mode":"self",
    "shares":[{"member_id":"22222222-0000-0000-0000-00000000000b","amount":100}]}');
end $$;
reset role;
insert into _keep select 'e', to_jsonb(e) - 'updated_at' - 'deleted_at' from public.household_entries e where id = '33333333-0000-0000-0000-000000000001';
insert into _keep select 's', jsonb_agg(to_jsonb(s) order by member_id) from public.household_shares s where entry_id = '33333333-0000-0000-0000-000000000001';
insert into _keep select 'n', to_jsonb(count(*)) from public.audit_log;
set local role authenticated; select pg_temp.act('b');
select public.delete_household_entry('33333333-0000-0000-0000-000000000001');

-- ── 2. 不是管理者的人：叫不動，而且看得到的跟以前一樣 ───────────────────────
do $$ declare p text; f text; begin
  foreach p in array array['b', 'c', 'x'] loop
    perform pg_temp.act(p);
    foreach f in array array['select public.admin_household()', 'select public.admin_restore_household_entry(''33333333-0000-0000-0000-000000000001'')'] loop
      begin execute f; raise exception 'FAIL 2 % 叫得動 %', p, f;
      exception when insufficient_privilege then insert into _ok values ('2 ' || p || ' 叫不動 ' || f); end;
    end loop;
  end loop;
  perform pg_temp.act('c');
  perform pg_temp.ok((select count(*) = 0 from public.household_entries), '2 家人看不到別人自己付的、收入、刪掉的');
end $$;
reset role; set local role anon;
do $$ declare f text; begin
  foreach f in array array['select public.admin_household()', 'select public.admin_restore_household_entry(''33333333-0000-0000-0000-000000000001'')'] loop
    begin execute f; raise exception 'FAIL 2 沒登入叫得動 %', f;
    exception when insufficient_privilege then insert into _ok values ('2 沒登入叫不動 ' || f); end;
  end loop;
end $$;
reset role;
do $$ begin perform pg_temp.ok((select deleted_at is not null from public.household_entries where id = '33333333-0000-0000-0000-000000000001'), '2 他們按過之後，刪掉的還是刪掉的'); end $$;

-- ── 3. 管理者：看得到全部；資料表直接讀、直接改都不行 ─────────────────────────
set local role authenticated; select pg_temp.act('a');
do $$ declare h jsonb; e jsonb; n int; begin
  select x into h from jsonb_array_elements(public.admin_household()) x where x->>'id' = '11111111-0000-0000-0000-000000000001';
  perform pg_temp.ok(jsonb_array_length(h->'entries') = 3 and jsonb_array_length(h->'members') = 3, '3 看得到 3 筆（含收入、刪掉的）、3 位家人（含沒帳號的）');
  select x into e from jsonb_array_elements(h->'entries') x where x->>'id' = '33333333-0000-0000-0000-000000000001';
  perform pg_temp.ok(e->>'deleted_at' is not null and e->>'updated_by' = 'bbbbbbbb-0000-0000-0000-00000000000b'
    and jsonb_array_length(e->'household_shares') = 2, '3 刪掉的那筆看得到是誰刪的、怎麼分');
  perform pg_temp.ok(position('token' in h::text) = 0, '3 沒有邀請連結的代碼');
  perform pg_temp.ok((select count(*) = 0 from public.household_entries) and (select count(*) = 0 from public.household_shares)
    and (select count(*) = 0 from public.household_members), '3 直接讀資料表：管理者跟別人一樣讀不到');
  begin update public.household_entries set amount = 1 where id = '33333333-0000-0000-0000-000000000001'; raise exception 'FAIL 3 改得動';
  exception when insufficient_privilege then insert into _ok values ('3 管理者直接改別人的帳：不行'); end;

  -- ── 4. 救回 ──
  n := public.admin_restore_household_entry('33333333-0000-0000-0000-000000000001');
  perform pg_temp.ok(n = 1, '4 救回剛好 1 筆');
  perform pg_temp.ok(public.admin_restore_household_entry('33333333-0000-0000-0000-000000000001') = 0, '4 再按一次是 0 筆');
  perform pg_temp.ok(public.admin_restore_household_entry('33333333-0000-0000-0000-0000000000ff') = 0, '4 沒有這一筆是 0 筆');
  perform pg_temp.ok((select count(*) = 1 from jsonb_array_elements(public.admin_audit()) x where x->>'table_name' = 'household_entries'
    and x->>'actor' = 'aaaaaaaa-0000-0000-0000-00000000000a' and x->'old_row'->>'title' = 'ZZ買菜' and x->'new_row'->'deleted_at' = 'null'), '4 紀錄剛好 1 則，寫明是管理者救的');
end $$;
reset role;
do $$ begin
  perform pg_temp.ok((select to_jsonb(e) - 'updated_at' - 'deleted_at' from public.household_entries e where id = '33333333-0000-0000-0000-000000000001') = (select v from _keep where k = 'e')
    and (select jsonb_agg(to_jsonb(s) order by member_id) from public.household_shares s where entry_id = '33333333-0000-0000-0000-000000000001') = (select v from _keep where k = 's'),
    '4 救回後內容、怎麼分，跟刪除前一模一樣');
  perform pg_temp.ok((select count(*) from public.audit_log) = (select v::int from _keep where k = 'n') + 1, '4 家人平常記日常不會多出紀錄，只有救回那 1 則');
end $$;
-- 救回來之後兩邊照常能用
set local role authenticated; select pg_temp.act('c');
do $$ begin
  perform pg_temp.ok((select count(*) = 1 from public.household_entries), '4 家人又看得到那一筆');
  perform public.settle_household('22222222-0000-0000-0000-00000000000b', -600, '2026-12-25',
    '[{"entry_id":"33333333-0000-0000-0000-000000000001","left":600,"repaid":600}]', '44444444-0000-0000-0000-000000000001');
  perform pg_temp.act('a');
  perform pg_temp.ok((select jsonb_array_length(x->'settlements') = 1 and x->'settlements'->0->>'amount' = '600'
      and jsonb_array_length(x->'settlements'->0->'household_settlement_items') = 1
    from jsonb_array_elements(public.admin_household()) x where x->>'id' = '11111111-0000-0000-0000-000000000001'), '4 救回來的可以結清，後台看得到那次結清');
end $$;
reset role;

-- ── 5. 旅遊按「付清」：1 則；只改別的不算；一起結順便付清的不算 ───────────────
insert into public.trips (id, owner_id, name, currency, start_date, end_date) values
  ('55555555-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-00000000000b', 'ZZ行程', 'TWD', '2026-11-01', '2026-11-05');
insert into public.trip_members (id, trip_id, name, sort_order) values
  ('66666666-0000-0000-0000-000000000001', '55555555-0000-0000-0000-000000000001', 'ZZ乙', 0), ('66666666-0000-0000-0000-000000000002', '55555555-0000-0000-0000-000000000001', 'ZZ丙', 1);
insert into public.settlements (id, trip_id, created_by, status) values
  ('77777777-0000-0000-0000-000000000001', '55555555-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-00000000000b', 'draft');
insert into public.settlement_items (id, settlement_id, from_member_id, to_member_id, amount) values
  ('88888888-0000-0000-0000-000000000001', '77777777-0000-0000-0000-000000000001', '66666666-0000-0000-0000-000000000002', '66666666-0000-0000-0000-000000000001', 700),
  ('88888888-0000-0000-0000-000000000002', '77777777-0000-0000-0000-000000000001', '66666666-0000-0000-0000-000000000001', '66666666-0000-0000-0000-000000000002', 5);
set local role authenticated; select pg_temp.act('b');
select public.confirm_settlement('77777777-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-00000000000b');
do $$ declare n int; begin
  update public.settlement_items set is_cleared = true, cleared_at = now() where id = '88888888-0000-0000-0000-000000000001';
  get diagnostics n = row_count; perform pg_temp.ok(n = 1, '5 家人照樣按得到付清');
  update public.settlement_items set is_cleared = true, cleared_at = now() + interval '1 second' where id = '88888888-0000-0000-0000-000000000001';
end $$;
reset role;
update public.settlement_items set is_cleared = true, via_household = true where id = '88888888-0000-0000-0000-000000000002';
update public.settlement_items set is_cleared = false, via_household = false where id = '88888888-0000-0000-0000-000000000002';
do $$ begin
  perform pg_temp.ok((select count(*) = 1 and bool_and(actor = 'bbbbbbbb-0000-0000-0000-00000000000b' and trip_id = '55555555-0000-0000-0000-000000000001'
    and new_row->>'amount' = '700') from public.audit_log where table_name = 'settlement_items'), '5 付清剛好 1 則：誰按的、哪一趟、多少錢；日常順便付清的不算');
end $$;
-- 紀錄寫不進去，付清照樣要成功
alter table public.audit_log add constraint zz_block check (table_name <> 'settlement_items') not valid;
set local role authenticated; select pg_temp.act('b');
set local client_min_messages = error;
update public.settlement_items set is_cleared = true, cleared_at = now() where id = '88888888-0000-0000-0000-000000000002';
reset role;
do $$ begin perform pg_temp.ok((select is_cleared from public.settlement_items where id = '88888888-0000-0000-0000-000000000002'), '5 紀錄寫不進去，付清照樣成功'); end $$;

select 'ALL-PASS ' || count(*) from _ok;
rollback;
