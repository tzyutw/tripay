-- 032 邀家人一起記的實跑測試。用法同 030：先依序套全部 migration，再 `psql -v ON_ERROR_STOP=1 -f 本檔`。整段回滾。
-- a＝開家的人（甲）　b＝收到邀請、自己先記過帳的人（乙）　c＝撿到連結的人　d＝第二位家人
\set ON_ERROR_STOP 1
begin;
create temp table _u as select k, (repeat(k, 8) || '-0000-0000-0000-00000000000' || k)::uuid id from unnest(array['a', 'b', 'c', 'd']) k;
insert into auth.users (id, email) select id, 'zz-' || k || '@example.test' from _u on conflict do nothing;
insert into public.profiles (id, display_name) select id, 'ZZ' || k from _u on conflict (id) do update set display_name = excluded.display_name;
insert into public.people (id, owner_id, name) select '11111111-0000-0000-0000-00000000000b', id, 'ZZ乙' from _u where k = 'a';
create temp table _ok(name text); create temp table _k(k text primary key, v text);
grant all on _ok, _k, _u to authenticated, anon;
create function pg_temp.act(p text) returns void language sql as $$
  select set_config('request.jwt.claims', coalesce((select format('{"sub":"%s","role":"authenticated"}', id) from _u where k = p), '{}'), true) $$;
create function pg_temp.k(p text) returns text language sql as $$ select v from _k where k = p $$;
create function pg_temp.ok(p boolean, m text) returns void language plpgsql as $$ begin
  if p is not true then raise exception 'FAIL %', m; end if; insert into _ok values (m); end $$;
create function pg_temp.mem(p text) returns uuid language sql as $$ select id from household_members where name = p and household_id = my_household_id() $$;
create function pg_temp.put(p_title text, p_mode text, p_payer uuid, p_sh jsonb, p_scope text default 'home') returns uuid language sql as $$
  select (save_household_entry(jsonb_build_object('kind', 'out', 'entry_date', '2026-12-05', 'category', '房租', 'title', p_title,
    'amount', (select sum(value::int) from jsonb_each_text(p_sh)), 'payer_member_id', p_payer, 'split_mode', p_mode, 'scope', p_scope,
    'shares', (select jsonb_agg(jsonb_build_object('member_id', key, 'amount', value::int)) from jsonb_each_text(p_sh))))->>'id')::uuid $$;
create function pg_temp.sees(p_title text) returns boolean language sql as $$ select exists (select 1 from household_entries where title = p_title) $$;
set local role authenticated;

-- 甲開家：自己的一筆、跟乙分的一筆
select pg_temp.act('a'), ensure_household(), add_household_member('ZZ丁'), add_household_member('ZZ乙');
select pg_temp.put('甲私', 'self', pg_temp.mem('ZZa'), jsonb_build_object(pg_temp.mem('ZZa'), 100), 'personal');
select pg_temp.put('甲乙', 'split', pg_temp.mem('ZZa'), jsonb_build_object(pg_temp.mem('ZZa'), 500, pg_temp.mem('ZZ乙'), 500));
-- 乙自己先開過：私人一筆、跟「ZZa」分的一筆、跟丙同學分並結清一筆、名單裡還有一個跟自己在甲家同名的人
select pg_temp.act('b'), ensure_household(), add_household_member('ZZa'), add_household_member('ZZ同學'), add_household_member('ZZ乙'), add_household_member('ZZ沒用到');
insert into _k values ('bhome', my_household_id()::text);
select pg_temp.put('乙私', 'self', pg_temp.mem('ZZb'), jsonb_build_object(pg_temp.mem('ZZb'), 70), 'personal');
select pg_temp.put('乙甲', 'split', pg_temp.mem('ZZb'), jsonb_build_object(pg_temp.mem('ZZb'), 30, pg_temp.mem('ZZa'), 30));
select pg_temp.put('乙同名', 'lend', pg_temp.mem('ZZb'), jsonb_build_object(pg_temp.mem('ZZb'), 0, pg_temp.mem('ZZ乙'), 11));
insert into _k select '同學', pg_temp.put('乙同學', 'split', pg_temp.mem('ZZb'), jsonb_build_object(pg_temp.mem('ZZb'), 40, pg_temp.mem('ZZ同學'), 40))::text;
insert into _k select 'st', settle_household(pg_temp.mem('ZZ同學'), 40, '2026-12-06', jsonb_build_array(jsonb_build_object('entry_id', pg_temp.k('同學'), 'left', 40, 'repaid', 40)))::text;

-- 1 誰能邀
select pg_temp.ok(household_link_state(my_household_member_id()) is null, '1a 看自己沒有連結狀態');
select pg_temp.act('a');
insert into _k select 'bm', pg_temp.mem('ZZ乙')::text;
insert into _k select 'old', create_household_invite(pg_temp.k('bm')::uuid);
insert into _k select 'code', create_household_invite(pg_temp.k('bm')::uuid);
select pg_temp.act('b');
do $$ begin perform create_household_invite(pg_temp.k('bm')::uuid); raise exception 'FAIL 1b 別人也能邀';
  exception when insufficient_privilege then insert into _ok values ('1b 只有開家的人能邀'); end $$;
select pg_temp.ok(unlink_household_member(pg_temp.k('bm')::uuid) = false and household_link_state(pg_temp.k('bm')::uuid) is null, '1c 別人不能解除、看不到狀態');
do $$ begin perform 1 from household_invites; raise exception 'FAIL 1d'; exception when insufficient_privilege then insert into _ok values ('1d 邀請那張表前端讀不到'); end $$;
do $$ begin perform household_move('{}', '{}', null, null, null, null); raise exception 'FAIL 1e'; exception when insufficient_privilege then insert into _ok values ('1e 搬帳的函式前端叫不到'); end $$;

-- 2 點開連結
select pg_temp.act('');
set local role anon;
select pg_temp.ok(peek_household_invite(pg_temp.k('code')) = '{"ok":true,"owner":"ZZa","name":null,"emoji":null}', '2a 登入前只知道是誰邀的');
set local role authenticated;
select pg_temp.act('b');
select pg_temp.ok((peek_household_invite(pg_temp.k('old'))->>'ok')::boolean = false and accept_household_invite(pg_temp.k('old')) = false, '2b 換過連結，舊的不能用');
select pg_temp.ok(peek_household_invite(pg_temp.k('code')) @> '{"state":"ok","name":"ZZ乙","moving":4,"shared":1}', '2c 說得出幾筆會搬、幾筆對方看得到');
select pg_temp.act('a');
select pg_temp.ok(peek_household_invite(pg_temp.k('code'))->>'state' = 'self' and accept_household_invite(pg_temp.k('code')) = false, '2d 自己點開自己的連結，不會連上');

-- 3 加入：帳整本搬過來，每筆分攤加總不變
select pg_temp.act('b');
select pg_temp.ok(not pg_temp.sees('甲乙'), '3a 加入前看不到甲的帳');
select pg_temp.ok(accept_household_invite(pg_temp.k('code')) and accept_household_invite(pg_temp.k('code')), '3b 加入成功，再按一次也算成功');
select pg_temp.ok(my_household_member_id()::text = pg_temp.k('bm'), '3c 變成甲家裡的乙');
select pg_temp.ok(pg_temp.sees('乙私') and pg_temp.sees('乙甲') and pg_temp.sees('乙同學') and pg_temp.sees('甲乙') and not pg_temp.sees('甲私'), '3d 自己的帳都還在，多看到一起分的，看不到甲的私人帳');
select pg_temp.ok(not exists (select 1 from household_entries e where e.amount <> (select sum(amount) from household_shares s where s.entry_id = e.id)), '3e 每筆分攤加總＝金額');
select pg_temp.ok((select count(*) from household_entries where payer_member_id = my_household_member_id()) = 4, '3f 自己付的四筆都還是自己付的');
select pg_temp.ok(exists (select 1 from household_members where name = 'ZZ乙 2') and not exists (select 1 from household_members where name = 'ZZ沒用到'), '3g 同名的另一個人沒有併掉，沒用到的名單不搬');
select undo_household_settlement(pg_temp.k('st')::uuid);
select pg_temp.ok((select repaid from household_shares where entry_id = pg_temp.k('同學')::uuid and member_id = pg_temp.mem('ZZ同學')) = 0, '3h 搬過來的結清改得回去');
select settle_household(pg_temp.mem('ZZ同學'), 40, '2026-12-06', jsonb_build_array(jsonb_build_object('entry_id', pg_temp.k('同學'), 'left', 40, 'repaid', 40)));
select pg_temp.act('a');
select pg_temp.ok(pg_temp.sees('乙甲') and not pg_temp.sees('乙私') and not pg_temp.sees('乙同學'), '3i 甲只多看到跟自己分的那筆');
select pg_temp.ok(household_link_state(pg_temp.k('bm')::uuid) = '{"linked":true,"email":"zz-b@example.test"}', '3j 看得到連上的是哪個帳號');
do $$ begin perform create_household_invite(pg_temp.k('bm')::uuid); raise exception 'FAIL 3k'; exception when insufficient_privilege then insert into _ok values ('3k 已經連上的不能再邀'); end $$;
select pg_temp.act('c');
select pg_temp.ok((peek_household_invite(pg_temp.k('code'))->>'ok')::boolean = false and accept_household_invite(pg_temp.k('code')) = false, '3l 用過的連結，別人撿到也沒用');

-- 4 已經跟別人一起記的，不會被拉走
select pg_temp.act('c'), ensure_household(), add_household_member('ZZ丁丁');
insert into _k select 'cc', create_household_invite(pg_temp.mem('ZZ丁丁'));
select pg_temp.act('b');
select pg_temp.ok(peek_household_invite(pg_temp.k('cc'))->>'state' = 'busy' and accept_household_invite(pg_temp.k('cc')) = false and pg_temp.sees('甲乙'), '4a 已經在別的家，連不上、原本的還在');
-- 沒開過日常的人直接加入
select pg_temp.act('d');
select pg_temp.ok(accept_household_invite(pg_temp.k('cc')), '4b0 加入');
select pg_temp.ok((select count(*) from household_members) = 2, '4b 沒開過日常也能直接加入');

-- 5 解除：只有他看得到的跟著走，一起分的留下
select pg_temp.act('a');
select pg_temp.ok(unlink_household_member(pg_temp.k('bm')::uuid) and unlink_household_member(pg_temp.k('bm')::uuid), '5a 解除，再按一次也算成功');
select pg_temp.ok(pg_temp.sees('甲乙') and pg_temp.sees('乙甲') and pg_temp.sees('甲私'), '5b 甲這邊一筆都沒少');
select pg_temp.ok(unlink_household_member(my_household_member_id()) = false, '5c 不能把自己解除');
select pg_temp.act('b');
select pg_temp.ok(my_household_id()::text <> pg_temp.k('bhome') and pg_temp.sees('乙私') and pg_temp.sees('乙同學') and pg_temp.sees('乙同名') and not pg_temp.sees('甲乙') and not pg_temp.sees('乙甲'), '5d 乙帶走只有自己看得到的，看不到一起分的');
select pg_temp.ok((select count(*) from household_settlements) = 1 and not exists (select 1 from household_entries e where e.amount <> (select sum(amount) from household_shares s where s.entry_id = e.id)), '5e 結清紀錄也帶走，加總不變');
select pg_temp.act('a');
insert into _k select 'again', create_household_invite(pg_temp.k('bm')::uuid);
select pg_temp.act('c');
select pg_temp.ok(peek_household_invite(pg_temp.k('again'))->>'state' = 'busy', '5f 撿到新連結的人也看得到狀態，不會連上');
select pg_temp.act('b');
select pg_temp.ok(accept_household_invite(pg_temp.k('again')) and pg_temp.sees('乙私') and pg_temp.sees('甲乙'), '5g 再加入一次，兩邊又合在一起');
reset role;
set constraints all immediate;
select pg_temp.ok(not exists (select 1 from household_shares s join household_entries e on e.id = s.entry_id join household_members m on m.id = s.member_id where m.household_id <> e.household_id)
  and not exists (select 1 from household_entries e join household_members m on m.id = e.payer_member_id where m.household_id <> e.household_id), '6a 沒有一筆帳的人在另一個家');
select pg_temp.ok((select count(*) from households) = 2 and (select count(*) from household_entries) = 6, '6b 沒有留下空的家，帳一筆沒多沒少');

-- 7 過期
set local role authenticated; select pg_temp.act('a');
insert into _k select 'exp', create_household_invite(pg_temp.mem('ZZ丁'));
reset role; update household_invites set expires_at = now() - interval '1 second' where member_id in (select id from household_members where name = 'ZZ丁');
set local role authenticated; select pg_temp.act('d');
select pg_temp.ok((peek_household_invite(pg_temp.k('exp'))->>'ok')::boolean = false, '7a 過期的不能用');

-- 9 一次結清跨到兩邊、兩邊都有同名的人（審查退回的三點，2026-12-25）
select pg_temp.act('b');
insert into _k select '三人', pg_temp.put('三人晚餐', 'split', my_household_member_id(), jsonb_build_object(my_household_member_id(), 100, pg_temp.mem('ZZa'), 100, pg_temp.mem('ZZ丁'), 100));
insert into _k select '兩人', pg_temp.put('兩人私帳', 'split', my_household_member_id(), jsonb_build_object(my_household_member_id(), 100, pg_temp.mem('ZZ丁'), 100));
insert into _k select '丁欠', pg_temp.put('丁先付', 'lend', pg_temp.mem('ZZ丁'), jsonb_build_object(my_household_member_id(), 250, pg_temp.mem('ZZ丁'), 0));
select settle_household(pg_temp.mem('ZZ丁'), -50, '2026-12-08', jsonb_build_array(jsonb_build_object('entry_id', pg_temp.k('三人'), 'left', 100, 'repaid', 100),
  jsonb_build_object('entry_id', pg_temp.k('兩人'), 'left', 100, 'repaid', 100), jsonb_build_object('entry_id', pg_temp.k('丁欠'), 'left', 250, 'repaid', 250)));
reset role;
create function pg_temp.repaid_ok() returns boolean language sql as $$ select not exists (select 1 from household_shares s
  where s.repaid + 1000000 * s.waived <> (select coalesce(sum(i.repaid + 1000000 * i.waived), 0) from household_settlement_items i where i.entry_id = s.entry_id and i.member_id = s.member_id))
  and not exists (select 1 from household_settlements t where t.amount <> (select coalesce(sum(case when i.member_id = t.from_member_id then i.repaid else -i.repaid end), 0) from household_settlement_items i where i.settlement_id = t.id)) $$;
create function pg_temp.home_ok() returns boolean language sql as $$ select not exists (select 1 from household_shares s join household_entries e on e.id = s.entry_id join household_members m on m.id = s.member_id where m.household_id <> e.household_id)
  and not exists (select 1 from household_entries e join household_members m on m.id = e.payer_member_id where m.household_id <> e.household_id)
  and not exists (select 1 from household_settlements t join household_members m on m.id in (t.from_member_id, t.to_member_id) where m.household_id <> t.household_id)
  and not exists (select 1 from household_settlement_items i join household_settlements t on t.id = i.settlement_id join household_entries e on e.id = i.entry_id where e.household_id <> t.household_id) $$;
select pg_temp.ok(pg_temp.repaid_ok() and pg_temp.home_ok(), '9a 解除前：已還＝結清明細加總');
set local role authenticated; select pg_temp.act('a');
select pg_temp.ok(unlink_household_member(pg_temp.k('bm')::uuid), '9b0 解除');
reset role;
select pg_temp.ok(pg_temp.repaid_ok() and pg_temp.home_ok(), '9b 解除後：已還仍等於明細加總，紀錄沒有不見');
select pg_temp.ok((select array_agg(t.amount order by t.amount) from household_settlements t where t.settled_on = '2026-12-08') = array[100, 150], '9c 一張拆成兩張，方向相反也對');
set local role authenticated; select pg_temp.act('a');
do $$ begin perform delete_household_entry(pg_temp.k('三人')::uuid); raise exception 'FAIL 9d'; exception when sqlstate 'HH002' then insert into _ok values ('9d 結清過的還是刪不掉'); end $$;
select delete_household_entry((select id from household_entries where title = '乙甲'));
select pg_temp.ok(not pg_temp.sees('乙甲'), '9e 對方付、對方記的一起分，解除後這邊刪得掉');
select pg_temp.act('b');
select pg_temp.ok(exists (select 1 from household_settlements where settled_on = '2026-12-08' and amount = 150), '9f 對方那邊看得到自己那張結清');
select undo_household_settlement((select id from household_settlements where settled_on = '2026-12-08'));
select pg_temp.act('a');
insert into _k select 'c9', create_household_invite(pg_temp.k('bm')::uuid);
select pg_temp.act('b');
select pg_temp.ok(accept_household_invite(pg_temp.k('c9')), '9g 再加入');
reset role; select pg_temp.ok(pg_temp.repaid_ok() and pg_temp.home_ok(), '9h 再加入後都對得起來');
select pg_temp.ok((select count(*) from household_members m where m.household_id = (select household_id from household_members where id = pg_temp.k('bm')::uuid) and m.name like 'ZZ丁%') = 2, '9i 同名的「丁」不自動併成一個');
set local role authenticated; select pg_temp.act('a');
do $$ begin perform create_household_invite((select id from household_members where name = 'ZZ丁 2')); raise exception 'FAIL 9j'; exception when insufficient_privilege then insert into _ok values ('9j 對方帶來的人，開家的人不能邀'); end $$;

-- 10 舊家裡同時有「小美」「小美 2」，邀請對象也叫小美
reset role; insert into auth.users (id, email) values ('99999999-0000-0000-0000-000000000009', 'zz-9@example.test') on conflict do nothing;
insert into _u values ('9', '99999999-0000-0000-0000-000000000009'); insert into public.profiles (id, display_name) values ('99999999-0000-0000-0000-000000000009', 'ZZ9') on conflict (id) do update set display_name = 'ZZ9';
set local role authenticated; select pg_temp.act('9'), ensure_household(), add_household_member('ZZ丁'), add_household_member('ZZ丁 2');
select pg_temp.put('兩個丁', 'split', pg_temp.mem('ZZ9'), jsonb_build_object(pg_temp.mem('ZZ9'), 1, pg_temp.mem('ZZ丁'), 1, pg_temp.mem('ZZ丁 2'), 1));
select pg_temp.act('a');
insert into _k select 'c10', create_household_invite(pg_temp.mem('ZZ丁'));
select pg_temp.act('9');
select pg_temp.ok(accept_household_invite(pg_temp.k('c10')), '10a 加入得了');
select pg_temp.ok((select count(distinct s.member_id) from household_shares s join household_entries e on e.id = s.entry_id where e.title = '兩個丁') = 3, '10b 三個人還是三個人');

-- 8 旅遊、副卡、日常合起來結：資料連得起來（還沒做功能，只確認位置）
reset role;
insert into cards (id, owner_id, nickname, is_primary) select '55555555-0000-0000-0000-000000000001', id, 'ZZ主卡', true from _u where k = 'a';
insert into trips (id, owner_id, name, currency, start_date, end_date, kind, card_id) select ('22222222-0000-0000-0000-00000000000' || n)::uuid, (select id from _u where k = 'a'), 'ZZ' || kd, 'TWD', '2026-12-01', '2026-12-31', kd::trip_kind, case kd when 'statement' then '55555555-0000-0000-0000-000000000001'::uuid end from (values (1, 'trip'), (2, 'statement')) x(n, kd);
insert into trip_members (id, trip_id, name, sort_order, person_id) select ('33333333-0000-0000-0000-0000000000' || t || o)::uuid, ('22222222-0000-0000-0000-00000000000' || t)::uuid, 'ZZ' || o, o, case o when 1 then '11111111-0000-0000-0000-00000000000b'::uuid end from generate_series(1, 2) t, generate_series(0, 1) o;
insert into settlements (id, trip_id, status, created_by) select ('44444444-0000-0000-0000-00000000000' || t)::uuid, ('22222222-0000-0000-0000-00000000000' || t)::uuid, 'confirmed', (select id from _u where k = 'a') from generate_series(1, 2) t;
insert into settlement_items (settlement_id, from_member_id, to_member_id, amount) select ('44444444-0000-0000-0000-00000000000' || t)::uuid, ('33333333-0000-0000-0000-0000000000' || t || 1)::uuid, ('33333333-0000-0000-0000-0000000000' || t || 0)::uuid, 100 * t from generate_series(1, 2) t;
select pg_temp.ok((select jsonb_object_agg(t.kind, i.amount) from household_members h join trip_members m on m.person_id = h.person_id join settlement_items i on i.from_member_id = m.id and not i.is_cleared
  join settlements s on s.id = i.settlement_id and s.status = 'confirmed' join trips t on t.id = s.trip_id where h.id = pg_temp.k('bm')::uuid) = '{"trip":100,"statement":200}', '8a 邀請、解除、再加入之後，還是查得到同一個人在旅遊和副卡還沒付的錢');

select 'ALL-PASS ' || count(*) from _ok;
rollback;
