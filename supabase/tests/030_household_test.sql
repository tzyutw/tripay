-- 030 日常記帳的資料庫端實跑測試。用法同 018：先依序套全部 migration，再 `psql -v ON_ERROR_STOP=1 -f 本檔`。
-- 整段包在 begin … rollback，不留資料。全部通過最後印出 ALL-PASS。測試資料 ZZ 前綴，id 全部明列。
-- a＝開這個家的人　b＝已經加入的家人　c＝同一個家、但跟帳無關的家人　x＝不相干的帳號
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'zz-a@example.test'), ('bbbbbbbb-0000-0000-0000-00000000000b', 'zz-b@example.test'),
  ('cccccccc-0000-0000-0000-00000000000c', 'zz-c@example.test'), ('eeeeeeee-0000-0000-0000-00000000000e', 'zz-x@example.test') on conflict do nothing;
insert into public.profiles (id, display_name) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'ZZ甲'), ('bbbbbbbb-0000-0000-0000-00000000000b', 'ZZ乙'),
  ('cccccccc-0000-0000-0000-00000000000c', 'ZZ丙'), ('eeeeeeee-0000-0000-0000-00000000000e', 'ZZ外人') on conflict do nothing;
insert into public.people (id, owner_id, name, emoji) values
  ('11111111-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-00000000000a', 'ZZ甲自己', '🐵'),
  ('11111111-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-00000000000a', 'ZZ乙', '🐱');
insert into public.trips (id, owner_id, name, currency, start_date, end_date) values
  ('22222222-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-00000000000a', 'ZZ行程', 'JPY', '2026-11-01', '2026-11-05');
insert into public.trip_members (id, trip_id, name, sort_order, person_id) values
  ('33333333-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001', 'ZZ甲自己', 0, '11111111-0000-0000-0000-00000000000a');
update public.trips set owner_member_id = '33333333-0000-0000-0000-000000000001' where id = '22222222-0000-0000-0000-000000000001';

create temp table _ok(name text);
create temp table _k(k text primary key, v uuid);
grant all on _ok, _k to authenticated, anon;
create function pg_temp.act(p text) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', case p
    when 'a' then 'aaaaaaaa-0000-0000-0000-00000000000a' when 'b' then 'bbbbbbbb-0000-0000-0000-00000000000b'
    when 'c' then 'cccccccc-0000-0000-0000-00000000000c' else 'eeeeeeee-0000-0000-0000-00000000000e' end), true); end $$;
create function pg_temp.k(p text) returns uuid language sql as $$ select v from _k where k = p $$;
create function pg_temp.ok(p boolean, m text) returns void language plpgsql as $$ begin
  if p is not true then raise exception 'FAIL %', m; end if; insert into _ok values (m); end $$;
-- 跑一句，一定要用指定的錯誤代碼失敗
create function pg_temp.bad(p_sql text, p_code text, m text) returns void language plpgsql as $$ begin
  begin execute p_sql; exception when others then
    if sqlstate <> p_code then raise exception 'FAIL % 代碼 % 不是 %（%）', m, sqlstate, p_code, sqlerrm; end if;
    insert into _ok values (m); return; end;
  raise exception 'FAIL % 竟然成功', m; end $$;
create function pg_temp.entry(p_id uuid, p_mode text, p_payer text, p_amt int, p_sh jsonb, p_scope text default 'home') returns uuid language sql as $$
  select (public.save_household_entry(jsonb_build_object('id', p_id, 'kind', 'out', 'entry_date', '2026-12-05', 'category', '房租', 'category_emoji', '🏠',
    'title', 'ZZ房租', 'amount', p_amt, 'payer_member_id', pg_temp.k(p_payer), 'split_mode', p_mode, 'scope', p_scope,
    'shares', (select jsonb_agg(jsonb_build_object('member_id', pg_temp.k(key), 'amount', value)) from jsonb_each(p_sh))))->>'id')::uuid $$;

set local role authenticated; select pg_temp.act('a');
-- ── 1. 第一次打開 ───────────────────────────────────────────────────────────
insert into _k values ('home', public.ensure_household());
select pg_temp.ok(public.ensure_household() = pg_temp.k('home'), '1a 再打開一次還是同一個家');
select pg_temp.ok((select name || emoji from household_members where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a') = 'ZZ甲自己🐵', '1b 自己＝行程裡標「這是我」的那位');
select pg_temp.ok((select count(*) from household_members) = 2, '1c 通訊錄的人都帶進來，不重複');
insert into _k select 'a', id from household_members where user_id is not null;
insert into _k select 'b', id from household_members where name = 'ZZ乙';
insert into _k values ('c', public.add_household_member('ZZ丙', ''));
select pg_temp.ok(public.add_household_member(' ZZ丙 ') = pg_temp.k('c'), '1d 同名不會變兩個');
select pg_temp.ok((select count(*) from people where name = 'ZZ丙') = 1, '1e 新家人也進通訊錄');
select pg_temp.bad($$select public.add_household_member('  ')$$, 'HH003', '1f 空名字擋下');
insert into _k values ('t', public.add_household_member('ZZ打錯', ''));
select public.remove_household_member(pg_temp.k('t'));
select pg_temp.ok(not exists (select 1 from household_members where name = 'ZZ打錯'), '1g 沒有帳的家人可以拿掉');
-- 邀請還沒做，這裡直接把帳號連上去
reset role;
update public.household_members set user_id = 'bbbbbbbb-0000-0000-0000-00000000000b' where id = pg_temp.k('b');
update public.household_members set user_id = 'cccccccc-0000-0000-0000-00000000000c' where id = pg_temp.k('c');
set local role authenticated;

-- ── 2. 記帳與誰看得到 ───────────────────────────────────────────────────────
insert into _k values ('rent', pg_temp.entry(null, 'split', 'a', 18000, '{"a":9000,"b":9000}'));
insert into _k values ('mine', pg_temp.entry(null, 'self', 'a', 110, '{"a":110}', 'personal'));
insert into _k values ('lend', pg_temp.entry(null, 'lend', 'a', 1490, '{"a":0,"b":1490}'));
insert into _k values ('inc', (public.save_household_entry(jsonb_build_object('kind', 'in', 'entry_date', '2026-12-10', 'category', '薪水', 'title', 'ZZ薪水',
  'amount', 45000, 'payer_member_id', pg_temp.k('a'), 'split_mode', 'self', 'shares', jsonb_build_array(jsonb_build_object('member_id', pg_temp.k('a'), 'amount', 45000))))->>'id')::uuid);
select pg_temp.ok((select count(*) from household_entries) = 4, '2a 自己四筆都看得到');
select pg_temp.act('b');
select pg_temp.ok((select count(*) from household_entries) = 2 and (select count(*) from household_shares) = 4, '2b 家人只看得到有關的兩筆');
select pg_temp.ok(not exists (select 1 from household_entries where title = 'ZZ薪水' or id = pg_temp.k('mine')), '2c 家人看不到收入和個人花費');
insert into _k values ('elec', pg_temp.entry(null, 'split', 'b', 1860, '{"a":930,"b":930}'));
select pg_temp.act('a');
select pg_temp.ok(exists (select 1 from household_entries where id = pg_temp.k('elec')), '2d 家人代墊的，自己這邊直接看到');
select pg_temp.act('c');
select pg_temp.ok((select count(*) from household_entries) + (select count(*) from household_shares) = 0, '2e 同一個家、跟帳無關的人看到 0 筆');
select pg_temp.act('x');
select pg_temp.ok((select count(*) from households) + (select count(*) from household_members) + (select count(*) from household_entries)
  + (select count(*) from household_shares) + (select count(*) from household_settlements) = 0, '2f 不相干的帳號看到 0 筆');

-- ── 3. 不該成功的 ───────────────────────────────────────────────────────────
select pg_temp.bad($$select pg_temp.entry(pg_temp.k('rent'), 'split', 'a', 1, '{"a":1,"b":0}')$$, '42501', '3a 外人改不了');
select pg_temp.bad($$select public.delete_household_entry(pg_temp.k('rent'))$$, '42501', '3b 外人刪不了');
select pg_temp.act('c');
select pg_temp.bad($$select public.delete_household_entry(pg_temp.k('rent'))$$, '42501', '3c 無關的家人刪不了');
select pg_temp.bad($$select pg_temp.entry(null, 'split', 'a', 100, '{"a":50,"b":50}')$$, 'HH003', '3d 不能幫別人記跟自己無關的帳');
select pg_temp.act('a');
select pg_temp.bad($$select pg_temp.entry(null, 'split', 'a', 100, '{"a":50,"b":40}')$$, 'HH003', '3e 分攤加起來不等於總額');
select pg_temp.bad($$select pg_temp.entry(null, 'split', 'a', 100, '{"b":100}')$$, 'HH003', '3f 付錢的人沒有列');
select pg_temp.bad($$select pg_temp.entry(null, 'split', 'a', 100, '{"a":200,"b":-100}')$$, 'HH003', '3g 不能分到負的');
select pg_temp.bad($$select pg_temp.entry(null, 'self', 'a', -5, '{"a":-5}')$$, '23514', '3h 手動記的一定大於 0');
select pg_temp.bad($$insert into public.household_entries (household_id, entry_date, title, amount, payer_member_id) values (pg_temp.k('home'), '2026-12-01', 'ZZ', 1, pg_temp.k('a'))$$, '42501', '3i 不能繞過函式直接寫表');
select pg_temp.bad($$update public.household_shares set repaid = 1$$, '42501', '3j 不能直接改還款');
select pg_temp.bad($$select public.save_household_entry(jsonb_build_object('id', pg_temp.k('rent'), 'updated_at', '2020-01-01', 'entry_date', '2026-12-05', 'title', 'ZZ', 'amount', 2, 'payer_member_id', pg_temp.k('a'), 'split_mode', 'split', 'shares', jsonb_build_array(jsonb_build_object('member_id', pg_temp.k('a'), 'amount', 1), jsonb_build_object('member_id', pg_temp.k('b'), 'amount', 1))))$$, 'HH001', '3k 別人剛改過就擋下');

-- ── 4. 改帳：家用或個人各自標 ───────────────────────────────────────────────
select pg_temp.act('b');
select pg_temp.entry(pg_temp.k('rent'), 'split', 'a', 18000, '{"a":9000,"b":9000}', 'personal');
select pg_temp.ok((select scope from household_shares where entry_id = pg_temp.k('rent') and member_id = pg_temp.k('b')) = 'personal'
  and (select scope from household_shares where entry_id = pg_temp.k('rent') and member_id = pg_temp.k('a')) = 'home', '4a 家人改自己的標籤，不動到我的');

-- ── 5. 結清 ─────────────────────────────────────────────────────────────────
-- 乙要還甲 9000＋1490，甲要給乙 930 → 9560，實際轉 9558，差的 2 元不用補
create function pg_temp.items() returns jsonb language sql as $$ select jsonb_build_array(
  jsonb_build_object('entry_id', pg_temp.k('rent'), 'left', 9000, 'repaid', 8998, 'waived', 2),
  jsonb_build_object('entry_id', pg_temp.k('lend'), 'left', 1490, 'repaid', 1490), jsonb_build_object('entry_id', pg_temp.k('elec'), 'left', 930, 'repaid', 930)) $$;
select pg_temp.act('c');
select pg_temp.bad($$select public.settle_household(pg_temp.k('b'), 9558, '2026-12-23', pg_temp.items())$$, 'HH001', '5a 無關的人結不了');
select pg_temp.act('a');
select pg_temp.bad($$select public.settle_household(pg_temp.k('b'), 9000, '2026-12-23', pg_temp.items())$$, 'HH003', '5b 金額對不起來擋下');
select pg_temp.ok((select sum(repaid + waived) from household_shares) = 0 and (select count(*) from household_settlements) = 0, '5c 擋下時一筆都沒改到');
insert into _k values ('st', public.settle_household(pg_temp.k('b'), 9558, '2026-12-23', pg_temp.items()));
select pg_temp.ok((select sum(s.amount - repaid - waived) from household_shares s join household_entries e on e.id = entry_id where member_id <> payer_member_id) = 0, '5d 三筆都結清');
select pg_temp.ok((select from_member_id = pg_temp.k('b') and to_member_id = pg_temp.k('a') and amount = 9558 from household_settlements), '5e 記下誰轉給誰多少');
select pg_temp.bad($$select public.settle_household(pg_temp.k('b'), 9558, '2026-12-23', pg_temp.items())$$, 'HH001', '5f 兩邊同時按，第二次擋下');
select pg_temp.act('b');
select pg_temp.ok((select count(*) from household_settlements) = 1 and (select count(*) from household_settlement_items) = 3, '5g 對方也看得到結過的');
select pg_temp.bad($$select public.delete_household_entry(pg_temp.k('rent'))$$, 'HH002', '5h 結清過的不能直接刪');
select pg_temp.bad($$select pg_temp.entry(pg_temp.k('lend'), 'self', 'b', 1490, '{"b":1490}')$$, 'HH002', '5i 結清過的不能換付錢的人');
select pg_temp.act('c');
select pg_temp.ok((select count(*) from household_settlements) = 0, '5j 無關的家人看不到');
select pg_temp.bad($$select public.undo_household_settlement(pg_temp.k('st'))$$, '42501', '5k 無關的家人改不了');
select pg_temp.act('b');
select public.undo_household_settlement(pg_temp.k('st'));
select pg_temp.ok((select sum(abs(repaid) + abs(waived)) from household_shares) = 0 and (select count(*) from household_settlements) = 0, '5l 改回還沒結');

-- ── 6. 刪除、類別、紀錄 ─────────────────────────────────────────────────────
select pg_temp.act('a');
select public.delete_household_entry(pg_temp.k('mine'));
select pg_temp.ok((select count(*) from household_entries where id = pg_temp.k('mine')) = 0, '6a 刪掉的看不到');
select public.delete_household_entry(pg_temp.k('mine'));
select pg_temp.ok(true, '6b 同一個人重送刪除不會報錯');
select pg_temp.act('b');
select pg_temp.bad($$select public.delete_household_entry(pg_temp.k('mine'))$$, '42501', '6b2 別人刪不了');
select pg_temp.act('a');
insert into public.household_categories (kind, name, emoji, scope) values ('out', 'ZZ寵物', '🐶', 'home') returning name;
select pg_temp.act('b');
select pg_temp.ok((select count(*) from household_categories) = 0, '6c 類別各自的，家人看不到');
select pg_temp.bad($$select public.remove_household_member(pg_temp.k('a'))$$, 'HH002', '6d 有帳的家人拿不掉');
reset role;
select pg_temp.ok((select deleted_at is not null from household_entries where id = pg_temp.k('mine')), '6e 刪除是蓋掉，救得回來');
select pg_temp.ok((select count(*) from household_audit) > 10 and exists (select 1 from household_audit where new_row->>'title' = 'ZZ薪水'), '6f 有留紀錄');
select pg_temp.ok((select count(*) from audit_log where table_name like 'household%') = 0, '6g 不寫進後台看得到的那張紀錄');
set local role authenticated; select pg_temp.act('a');
select pg_temp.bad('select * from public.household_audit', '42501', '6h 這張紀錄誰都讀不到');
reset role;
set local role anon;
select pg_temp.bad('select * from public.household_entries', '42501', '7a 沒登入讀不到');
select pg_temp.bad('select public.ensure_household()', '42501', '7b 沒登入叫不動函式');
reset role;
-- 訊號慢、同一次送了兩遍（id 由手機先產生）
set local role authenticated; select pg_temp.act('a');
create temp table _twice as select jsonb_build_object('new_id', '44444444-0000-0000-0000-000000000001', 'kind', 'out', 'entry_date', '2026-12-06', 'category', '晚餐',
  'title', 'ZZ慢網路', 'amount', 300, 'payer_member_id', pg_temp.k('a'), 'split_mode', 'self',
  'shares', jsonb_build_array(jsonb_build_object('member_id', pg_temp.k('a'), 'amount', 300))) p;
grant select on _twice to authenticated;
select pg_temp.ok((select public.save_household_entry(p)->>'id' from _twice) = '44444444-0000-0000-0000-000000000001', '8a 用手機給的 id 存');
select public.save_household_entry(p) from _twice;
select pg_temp.ok((select count(*) from household_entries where title = 'ZZ慢網路') = 1, '8b 重送不會變兩筆');
select public.save_household_entry(p || '{"amount":350}' || jsonb_build_object('shares', jsonb_build_array(jsonb_build_object('member_id', pg_temp.k('a'), 'amount', 350)))) from _twice;
select pg_temp.ok((select array_agg(amount) from household_entries where title = 'ZZ慢網路') = '{350}', '8g 重送前改了金額，存的是新的');
select public.save_household_entry(p) from _twice;
-- 修改也送兩遍：第二遍帶的還是舊的 updated_at
create temp table _edit as select p - 'new_id' || jsonb_build_object('id', '44444444-0000-0000-0000-000000000001', 'title', 'ZZ慢網路改',
  'updated_at', (select updated_at from household_entries where id = '44444444-0000-0000-0000-000000000001')) p from _twice;
select public.save_household_entry(p) from _edit;
select public.save_household_entry(p) from _edit;
select pg_temp.ok((select title from household_entries where id = '44444444-0000-0000-0000-000000000001') = 'ZZ慢網路改', '8e 修改重送也當作成功');
select pg_temp.bad($$select public.save_household_entry(p || '{"title":"ZZ別的內容"}') from _edit$$, 'HH001', '8f 內容不同還是擋下');
select pg_temp.act('b');
select pg_temp.bad($$select public.save_household_entry(p || jsonb_build_object('payer_member_id', pg_temp.k('b'), 'shares', jsonb_build_array(jsonb_build_object('member_id', pg_temp.k('b'), 'amount', 300)))) from _twice$$, '42501', '8c 別人不能借用同一個 id');
select pg_temp.act('a');
select public.settle_household(pg_temp.k('b'), 9558, '2026-12-23', pg_temp.items(), '55555555-0000-0000-0000-000000000001');
select public.settle_household(pg_temp.k('b'), 9558, '2026-12-23', pg_temp.items(), '55555555-0000-0000-0000-000000000001');
select pg_temp.ok((select count(*) from household_settlements) = 1, '8d 結清重送也只算一次');
select public.undo_household_settlement('55555555-0000-0000-0000-000000000001');
reset role;
-- ── 9. 審查時找到的 ─────────────────────────────────────────────────────────
set local role authenticated; select pg_temp.act('b');
select pg_temp.bad($$select pg_temp.entry(pg_temp.k('rent'), 'self', 'b', 18000, '{"b":18000}')$$, 'HH004', '9a 欠錢的人不能把帳改成自己付的');
select pg_temp.bad($$select public.delete_household_entry(pg_temp.k('rent'))$$, 'HH004', '9b 欠錢的人不能刪掉別人付的帳');
select pg_temp.bad($$select public.settle_household(pg_temp.k('a'), 0, '2026-12-23', jsonb_build_array(jsonb_build_object('entry_id', pg_temp.k('rent'), 'left', 9000, 'repaid', 0, 'waived', 9000)))$$, 'HH003', '9c 欠錢的人不能自己說不用還');
select pg_temp.act('a');
select public.settle_household(pg_temp.k('b'), 0, '2026-12-23', jsonb_build_array(jsonb_build_object('entry_id', pg_temp.k('rent'), 'left', 9000, 'repaid', 0, 'waived', 9000)), '55555555-0000-0000-0000-000000000002');
select pg_temp.ok((select waived from household_shares where entry_id = pg_temp.k('rent') and member_id = pg_temp.k('b')) = 9000, '9d 付錢的人可以說不用還');
select public.undo_household_settlement('55555555-0000-0000-0000-000000000002');
-- 一正一負抵成 0 之後，還是算結清過
insert into _k values ('s1', public.settle_household(pg_temp.k('b'), 9000, '2026-12-23', jsonb_build_array(jsonb_build_object('entry_id', pg_temp.k('rent'), 'left', 9000, 'repaid', 9000))));
select pg_temp.entry(pg_temp.k('rent'), 'split', 'a', 18000, '{"a":18000,"b":0}');
insert into _k values ('s2', public.settle_household(pg_temp.k('b'), -9000, '2026-12-23', jsonb_build_array(jsonb_build_object('entry_id', pg_temp.k('rent'), 'left', -9000, 'repaid', -9000))));
select pg_temp.bad($$select pg_temp.entry(pg_temp.k('rent'), 'split', 'b', 18000, '{"a":9000,"b":9000}')$$, 'HH002', '9e 抵成 0 也不能換付錢的人');
select pg_temp.bad($$select pg_temp.entry(pg_temp.k('rent'), 'self', 'a', 18000, '{"a":18000}')$$, 'HH002', '9f 抵成 0 也不能拿掉家人');
select pg_temp.bad($$select public.delete_household_entry(pg_temp.k('rent'))$$, 'HH002', '9g 抵成 0 也不能刪');
select public.undo_household_settlement(pg_temp.k('s1')); select public.undo_household_settlement(pg_temp.k('s2'));
select pg_temp.ok((select sum(abs(repaid) + abs(waived)) from household_shares) = 0, '9h 兩次都改回去就歸零');
-- 同一個結清 id 換了金額，不能當作同一次
insert into _k values ('s3', public.settle_household(pg_temp.k('b'), 3000, '2026-12-23', jsonb_build_array(jsonb_build_object('entry_id', pg_temp.k('lend'), 'left', 1490, 'repaid', 3000)), '55555555-0000-0000-0000-000000000003'));
select pg_temp.bad($$select public.settle_household(pg_temp.k('b'), 2000, '2026-12-23', jsonb_build_array(jsonb_build_object('entry_id', pg_temp.k('lend'), 'left', 1490, 'repaid', 2000)), '55555555-0000-0000-0000-000000000003')$$, 'HH001', '9i 同一個 id 金額不同會說');
select public.undo_household_settlement(pg_temp.k('s3'));
-- 甲存好、還沒等到回應，乙已經改過：甲重送不能悄悄蓋掉
create temp table _late as select jsonb_build_object('new_id', '44444444-0000-0000-0000-000000000002', 'entry_date', '2026-12-07', 'title', 'ZZ晚餐', 'amount', 100, 'payer_member_id', pg_temp.k('a'), 'split_mode', 'split',
  'shares', jsonb_build_array(jsonb_build_object('member_id', pg_temp.k('a'), 'amount', 50), jsonb_build_object('member_id', pg_temp.k('b'), 'amount', 50))) p;
create temp table _ret as select (public.save_household_entry(p)->>'updated_at')::timestamptz as at from _late;
select pg_temp.ok((select at from _ret) = (select updated_at from household_entries where id = '44444444-0000-0000-0000-000000000002'), '9j 回傳的時間跟存的一樣');
select pg_temp.act('b');
select public.save_household_entry(p - 'new_id' || '{"id":"44444444-0000-0000-0000-000000000002","title":"ZZ乙改的"}') from _late;
select pg_temp.act('a');
select pg_temp.bad($$select public.save_household_entry(p) from _late$$, 'HH001', '9k 重送不會蓋掉家人剛改的');

-- 甲（開家的人）刪帳號：甲只有自己看得到的帳消失，乙的帳和一起分的還在
select pg_temp.act('b');
insert into _k values ('part', public.settle_household(pg_temp.k('a'), -100, '2026-12-23', jsonb_build_array(
  jsonb_build_object('entry_id', pg_temp.k('lend'), 'left', 1490, 'repaid', 100), jsonb_build_object('entry_id', '44444444-0000-0000-0000-000000000002', 'left', 50, 'repaid', 0))));
select pg_temp.ok((select count(*) from household_settlement_items where settlement_id = pg_temp.k('part')) = 1, '9l 沒還到的那筆不算結清過');
select public.undo_household_settlement(pg_temp.k('part'));
-- 甲幫還沒有帳號的丁先付，還結清過一次
select pg_temp.act('a');
insert into _k values ('d', public.add_household_member('ZZ丁', ''));
insert into _k values ('ford', pg_temp.entry(null, 'lend', 'a', 5555, '{"a":0,"d":5555}'));
select public.settle_household(pg_temp.k('d'), 5000, '2026-12-23', jsonb_build_array(jsonb_build_object('entry_id', pg_temp.k('ford'), 'left', 5555, 'repaid', 5000)));
select pg_temp.act('b');
insert into _k values ('bown', pg_temp.entry(null, 'self', 'b', 77, '{"b":77}'));
reset role;
delete from public.profiles where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
set constraints all immediate; set constraints all deferred;
select pg_temp.ok(not exists (select 1 from household_entries where title = 'ZZ薪水') and not exists (select 1 from household_audit where new_row->>'title' = 'ZZ薪水'), '10a 刪帳號，他的收入和紀錄都清掉');
select pg_temp.ok((select count(*) from household_entries where id = pg_temp.k('ford')) + (select count(*) from household_audit where row_id = pg_temp.k('ford')) = 0, '10c 跟沒有帳號的人分的，沒人看得到了也清掉');
set local role authenticated; select pg_temp.act('b');
select pg_temp.ok(exists (select 1 from household_entries where id = pg_temp.k('bown')) and exists (select 1 from household_entries where id = pg_temp.k('rent')), '10b 其他家人的帳和一起分的還在');
select public.settle_household(pg_temp.k('a'), -1490, '2026-12-23', jsonb_build_array(jsonb_build_object('entry_id', pg_temp.k('lend'), 'left', 1490, 'repaid', 1490)));
reset role;
delete from public.profiles where id in ('bbbbbbbb-0000-0000-0000-00000000000b', 'cccccccc-0000-0000-0000-00000000000c');
set constraints all immediate;
select pg_temp.ok((select count(*) from household_members where household_id = pg_temp.k('home')) + (select count(*) from household_audit) = 0, '7c 全部的人都刪帳號，整個家和紀錄一起刪掉');
select name from _ok; select 'ALL-PASS ' || count(*) from _ok;
rollback;
