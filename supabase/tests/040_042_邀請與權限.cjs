/* 040～042 的實跑測試：邀請加入、誰看得到、誰能記、最近的變動。
 * 用法：先開 /tmp/pg（埠 5544）跑過 過夜/工具/mkdb.sh，再 node supabase/tests/040_042_邀請與權限.cjs
 * 從資料庫 t 複製一份 tz_tog 來用，不連任何正式或測試資料庫。
 * 甲開行程，乙是旅伴，丙是外人，丁連過甲的副卡。 */
const { spawnSync, spawn } = require('child_process');
const DB = 'tz_tog', PG = d => ['-h', '/tmp/pg', '-p', '5544', '-U', 'postgres', '-d', d, '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const sql = (q, d = DB) => { const r = spawnSync('psql', PG(d), { input: q, encoding: 'utf8', maxBuffer: 1 << 26 }); if (r.status) throw new Error(r.stderr.trim().slice(0, 500)); return r.stdout.trim(); };
const as = (u, q) => `begin; set local role ${u ? 'authenticated' : 'anon'}; set local request.jwt.claims='${u ? JSON.stringify({ sub: u, role: 'authenticated' }) : '{}'}'; ${q}; commit;`;
const run = (u, q) => sql(as(u, q)).split('\n').pop();
const err = (u, q) => { try { run(u, q); return ''; } catch (e) { return e.message; } };
const later = (u, q) => new Promise(r => { const p = spawn('psql', PG(DB)); let o = ''; p.stdout.on('data', x => { o += x; }); p.stderr.on('data', x => { o += x; }); p.on('close', c => r({ ok: c === 0, o: o.trim() })); p.stdin.end(as(u, q)); });
let bad = 0, n = 0;
const ok = (m, got, want = true) => { n++; const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { bad++; console.log(`✗ ${m}　得到 ${g}　應為 ${w}`); } else console.log(`✓ ${m}`); };
const id = k => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`;
const J = x => `'${JSON.stringify(x).replace(/'/g, "''")}'::jsonb`, one = q => sql(q), R = (u, q) => JSON.parse(run(u, q) || 'null');
/* 影響幾列：RLS 會把沒權限的更新、刪除變成 0 列，不是錯誤 */
const hit = (u, q) => +run(u, `with x as (${q} returning 1) select count(*) from x`);

sql(`drop database if exists ${DB}`, 'postgres'); sql(`create database ${DB} template t`, 'postgres');
const [A, B, C, D] = [1, 2, 3, 4].map(id), W = id(901); let seq = 1000;
sql(`truncate auth.users, profiles, audit_log cascade; insert into auth.users(id,email) values ('${A}','a@x.test'),('${B}','b@x.test'),('${C}','c@x.test'),('${D}','d@x.test') on conflict do nothing;
     insert into profiles(id,display_name) values ('${A}','甲帳號'),('${B}','乙帳號'),('${C}','丙帳號'),('${D}','丁帳號') on conflict (id) do update set display_name=excluded.display_name;`);
const newTrip = (u, t, kind = 'trip', card = null) => run(u, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,share_token,kind,card_id) values ('${t}','${u}','ZZ${t.slice(-3)}','JPY','2026-12-01','2026-12-05','planned',gen_random_uuid(),'${kind}',${card ? `'${card}'` : 'null'}) returning id`);
const addMem = (u, t, list) => sql(as(u, `insert into trip_members(trip_id,name,emoji,sort_order) values ${list.map(([nm, em], i) => `('${t}','${nm}','${em}',${i})`).join(',')} returning id`)).split('\n').filter(x => x.length === 36);
const T = id(101), T2 = id(102), S = id(103), KA = id(801), KD = id(802);
ok('甲建立行程並讀回（9 月壞過的那條路）', newTrip(A, T), T);
const M = addMem(A, T, [['甲', '🐵'], ['小美', '🐱'], ['名字非常非常長的王小明同學', ''], ['丁丁', '👨‍👩‍👧']]);
run(A, `update trips set owner_member_id='${M[0]}' where id='${T}' returning id`);
newTrip(A, T2); const M2 = addMem(A, T2, [['甲', '🐵'], ['小美', '🐱']]);
run(A, `insert into cards(id,owner_id,nickname,is_primary) values ('${KA}','${A}','主卡',true) returning id`);
newTrip(A, S, 'statement', KA); const MS = run(A, `insert into trip_members(trip_id,name) values ('${S}','甲') returning id`);
const row = o => ({ trip_id: T, payer_member_id: M[0], title: '晚餐', category_emoji: '🍜', category_emoji_manual: false, expense_date: '2026-12-02', foreign_amount: null, twd_amount: 900, foreign_pending: false, twd_pending: false, twd_from_rate: false,
  exchange_rate: null, payment_method: 'cash', payment_label: '現金', expense_type: 'shared', individual_member_id: null, split_fill_currency: 'TWD', settled_on_spot: false, is_sponsor: false, note: '', ...o });
const save = (e, o = {}, create = false, who = M.slice(0, 3)) => `select save_expense('${e}',${J(row(o))},${J(who.map(m => ({ member_id: m, is_participating: true, split_amount: null, split_amount_foreign: null, split_pending: false })))},${create},'${W}',${++seq})`;
const del = e => `select delete_expense('${e}','${W}',${++seq})`, back = e => `select restore_expense('${e}','${W}',${++seq})`;
const E = [id(3001), id(3002), id(3003)];
R(A, save(E[0], {}, true)); R(A, save(E[1], { title: '計程車', twd_amount: 350 }, true));
run(A, save(id(3100), { trip_id: T2, payer_member_id: M2[0] }, true, M2)); run(A, save(id(3101), { trip_id: S, payer_member_id: MS, card_id: KA }, true, [MS]));
const TABLES = [['trips', t => `id='${t}'`], ['trip_members', t => `trip_id='${t}'`], ['expenses', t => `trip_id='${t}'`], ['expense_splits', t => `expense_id in (select id from expenses where trip_id='${t}')`],
  ['settlements', t => `trip_id='${t}'`], ['settlement_items', t => `settlement_id in (select id from settlements where trip_id='${t}')`]];
const st = id(4001); run(A, `insert into settlements(id,trip_id,created_by) values ('${st}','${T}','${A}') returning id; insert into settlement_items(id,settlement_id,from_member_id,to_member_id,amount) values ('${id(4101)}','${st}','${M[2]}','${M[1]}',10),('${id(4102)}','${st}','${M[1]}','${M[0]}',20) returning id`);
/* 直接查整張表，不帶條件：看到幾筆就是幾筆 */
const all = u => TABLES.map(([t]) => +run(u, `select count(*) from ${t}`));
const peek = (u, c) => R(u, `select peek_trip_invite('${c}')`), join = (u, c, m) => R(u, `select accept_trip_invite('${c}',${m ? `'${m}'` : 'null'})`), invite = () => run(A, `select create_trip_invite('${T}')`);
const linked = () => +one(`select count(*) from trip_members where user_id is not null`);
const ledger = () => one(`select md5(string_agg(to_jsonb(e)::text,'' order by id)) || (select md5(string_agg(to_jsonb(s)::text,'' order by id)) from expense_splits s) from expenses e`);

(async () => {
  console.log('— 單 6　邀請、加入');
  const c1 = invite();
  ok('資料庫裡找不到代碼原文', [c1.length, +one(`select count(*) from trip_invites x where to_jsonb(x)::text like '%${c1}%'`), +one('select count(*) from trip_invites')], [64, 0, 1]);
  ok('登入前：只有行程名和誰邀的，0 個名字、0 個金額', peek(null, c1), { ok: true, trip: 'ZZ101', owner: '甲' });
  ok('登入後：還沒人選的 3 位，沒有開行程的人，也沒有金額', [peek(B, c1).members.map(m => m.name), /amount|total|share/.test(JSON.stringify(peek(B, c1)))], [['小美', '名字非常非常長的王小明同學', '丁丁'], false]);
  ok('還沒加入：六張表都是 0 筆', all(B), [0, 0, 0, 0, 0, 0]);
  ok('自己開的點自己的連結：不會變成旅伴', [peek(A, c1).state, join(A, c1, M[1]).status, linked()], ['owner', 'ok', 0]);
  ok('亂打的、副卡或日常的代碼：同一種說法，連上 0 個', [peek(B, 'x'), join(B, 'x', M[1]), peek(null, ''), linked()], [{ ok: false }, { status: 'gone' }, { ok: false }, 0]);
  ok('沒登入按加入：沒有執行權', /permission denied/.test(err(null, `select accept_trip_invite('${c1}','${M[1]}')`)));
  ok('選別趟的人、選開行程的人：連上 0 個', [join(B, c1, M2[1]).status, join(B, c1, M[0]).status, linked()], ['taken', 'taken', 0]);
  const race = await Promise.all([B, C].map(u => later(u, `select accept_trip_invite('${c1}','${M[1]}')`)));
  ok('兩人同時選同一個名字：連上 1 個，另一個是「已經有人了」', [race.map(x => JSON.parse(x.o).status).sort(), linked()], [['ok', 'taken'], 1]);
  sql(`update trip_members set user_id=null; delete from trip_joins`);
  const [w1, w2] = await Promise.all([later(B, `select accept_trip_invite('${c1}','${M[1]}'); select pg_sleep(0.8)`), new Promise(r => setTimeout(r, 300)).then(() => later(C, `select accept_trip_invite('${c1}','${M[1]}')`))]);
  ok('先選的還沒做完，後選的才來：不會把先選的蓋掉', [/ok/.test(w1.o), JSON.parse(w2.o).status, one(`select user_id from trip_members where id='${M[1]}'`)], [true, 'taken', B]);
  sql(`update trip_members set user_id=null; delete from trip_joins`);
  const ppl = one('select md5(string_agg(to_jsonb(p)::text,\'\' order by id)) from people p');
  ok('選「我是小美」加入', [join(B, c1, M[1]), join(B, c1, M[2]), linked()], [{ status: 'ok', trip_id: T }, { status: 'ok', trip_id: T }, 1]);
  ok('同一個帳號在同一趟只能是一個人', one(`select string_agg(name,',') from trip_members where user_id='${B}'`), '小美');
  ok('通訊錄變動 0 列、看不到副卡', [one('select md5(string_agg(to_jsonb(p)::text,\'\' order by id)) from people p') === ppl, R(B, 'select my_card_books()'), +run(B, 'select count(*) from cards'), +run(B, 'select count(*) from people')], [true, [], 0, 0]);
  ok('甲看得到每個名字連到哪個帳號；旅伴和外人看不到', [R(A, `select trip_companions('${T}')`), R(B, `select trip_companions('${T}')`), R(C, `select trip_companions('${T}')`)], [{ live: true, joined: [{ email: 'b@x.test', member_id: M[1] }] }, null, null]);
  const c2 = invite();
  ok('再複製一次：舊的那條照樣能用', [peek(C, c1).ok, peek(C, c2).ok], [true, true]);
  ok('不是開行程的人：不能產生、停用、移出', [`select create_trip_invite('${T}')`, `select revoke_trip_invites('${T}')`].map(q => /42501|not /.test(err(B, q))).concat(R(B, `select to_jsonb(remove_trip_companion('${M[1]}',true))`)), [true, true, false]);
  sql(`update trip_invites set expires_at=now()-interval '1 second' where code_hash=invite_hash('${c2}')`);
  ok('過期的：說法跟亂打的一樣', [peek(C, c2), join(C, c2, M[2])], [{ ok: false }, { status: 'gone' }]);
  ok('停用：之前傳的全部失效，加入的人不受影響', [+run(A, `select revoke_trip_invites('${T}')`) > 0, peek(C, c1), join(C, c1, M[2]).status, linked()], [true, { ok: false }, 'gone', 1]);
  ok('帳單不能邀人', /not invitable/.test(err(A, `select create_trip_invite('${S}')`)));
  /* 丁連過甲的副卡 */
  sql(`update people set account_id='${D}' where owner_id='${A}' and name='丁丁'`);
  const c3 = invite();
  ok('連過副卡的人：直接認得是哪一位', peek(D, c3).me, M[3]);
  run(A, `update trip_members set name='阿明' where id='${M[3]}' returning id`);
  sql(`update trip_members set person_id=(select id from people where owner_id='${A}' and name='丁丁') where id='${M[3]}'`);
  ok('成員改了名、通訊錄還連著原來的人：不自動認，要自己選', peek(D, c3).me, null);
  run(A, `update trip_members set name='丁丁' where id='${M[3]}' returning id`);
  sql(`update trip_members set emoji='' where id='${M[3]}'; update people set emoji='' where owner_id='${A}' and name='丁丁'; insert into people(owner_id,name,emoji) values ('${A}','丁丁','🐶')`);
  run(A, `update trip_members set emoji='🐶' where id='${M[3]}' returning id`);
  ok('通訊錄有兩位同名、成員改了表情：不自動認', peek(D, c3).me, null);
  sql(`delete from people where owner_id='${A}' and name='丁丁' and emoji='🐶'`);
  ok('同名的只有一位、一邊沒選表情：認得', peek(D, c3).me, M[3]);
  ok('只連副卡、還沒加入：帳單和行程的判斷都是 false', ['can_see_trip', 'can_book_trip', 'can_access_trip'].flatMap(f => [S, T].map(t => run(D, `select ${f}('${t}')`))), Array(6).fill('f'));
  ok('只連副卡的人直接查表：0 筆', all(D), [0, 0, 0, 0, 0, 0]);
  ok('連不到帳號的欄位：甲直接改不進去，成員也搬不到別趟', [hit(A, `update trip_members set user_id='${C}' where id='${M[2]}'`), linked(), /wrong_trip/.test(err(A, `update trip_members set trip_id='${T2}' where id='${M[1]}' returning 1`))], [1, 1, true]);
  run(A, `insert into trip_members(trip_id,name,user_id) values ('${T2}','ZZ','${C}') returning id`);
  ok('新增成員時硬填帳號：也沒有用', linked(), 1);
  ok('內部函式、兩張表前端碰不到', [`select trip_known_member('${T}','${D}')`, `select trip_open_members('${T}')`, `select trip_of_invite('x')`, `select trip_owner_name('${T}')`, 'select * from trip_invites', 'select * from trip_joins'].map(q => /permission denied/.test(err(A, q))), Array(6).fill(true));

  console.log('— 單 5　誰看得到、誰能改');
  const own = TABLES.map(([t, w]) => +one(`select count(*) from ${t} where ${w(T)}`));
  ok('乙：這一趟六張表跟甲看到的一樣，其他行程與帳單 0 筆', [all(B), own.every(x => x > 0)], [own, true]);
  ok('丙：六張表都是 0 筆', all(C), [0, 0, 0, 0, 0, 0]);
  ok('沒登入：0 筆', all(null), [0, 0, 0, 0, 0, 0]);
  const v = +one(`select version from expenses where id='${E[0]}'`);
  ok('乙新增、改甲記的、刪、還原，各 1 筆', [R(B, save(E[2], { title: '乙記的' }, true)).status, R(B, save(E[0], { twd_amount: 950 })).version, one(`select created_by::text||updated_by from expenses where id='${E[0]}'`), R(B, del(E[1])).status, one(`select deleted_at is not null from expenses where id='${E[1]}'`), R(B, back(E[1])).status], ['saved', v + 1, A + B, 'saved', 't', 'saved']);
  const L = ledger();
  ok('乙直接改資料表：影響 0 筆', [hit(B, `update expenses set title='x'`), hit(B, 'delete from expenses'), hit(B, `update expense_splits set split_amount=1`), hit(B, 'delete from expense_splits'),
    /row-level/.test(err(B, `insert into expenses(trip_id,payer_member_id,title,expense_date,payment_method,created_by) values ('${T}','${M[1]}','x','2026-12-02','cash','${B}')`)), /row-level/.test(err(B, `insert into expense_splits(expense_id,member_id) values ('${E[0]}','${M[3]}')`)), ledger() === L], [0, 0, 0, 0, true, true, true]);
  ok('乙改行程、匯率、成員、結算、刪行程：影響 0 筆', [`update trips set name='x'`, 'update trips set cash_rate_twd=1', `update trips set status='settled'`, `update trips set owner_id='${B}'`, 'delete from trips', `update trip_members set name='x'`, 'delete from trip_members',
    `update settlements set status='confirmed'`, 'delete from settlements', 'update settlement_items set is_cleared=true', 'delete from settlement_items'].map(q => hit(B, q)), Array(11).fill(0));
  ok('乙加成員、寫結算、補匯率、確認結算：拒絕', [`insert into trip_members(trip_id,name) values ('${T}','x')`, `insert into settlements(trip_id,created_by) values ('${T}','${B}')`, `select apply_trip_rate('${T}','[]')`, `select confirm_settlement('${st}','${B}')`, `select confirm_settlement('${st}','${A}')`].map(q => err(B, q) !== ''), Array(5).fill(true));
  ok('乙把帳掛到甲的卡、搬到甲別趟：拒絕', [/wrong_card/.test(err(B, save(E[2], { card_id: KA }))), /not_found|wrong_trip/.test(err(B, save(E[2], { trip_id: T2 })))], [true, true]);
  ok('丙存、刪、還原：說找不到，不透露內容', [save(E[0]), save(id(3900), {}, true), del(E[0]), back(E[0])].map(q => /expense_not_found/.test(err(C, q))), Array(4).fill(true));
  ok('乙記帳到甲的帳單：說找不到', /expense_not_found/.test(err(B, save(id(3901), { trip_id: S, payer_member_id: MS }, true, [MS]))));
  ok('開行程的人叫什麼、我是哪一位、誰記的；沒有電子郵件', [R(B, `select trip_together(array['${T}','${T2}','${S}']::uuid[])`), R(C, `select trip_together(array['${T}']::uuid[])`)], [[{ me: M[1], owner: '甲', people: { [B]: '小美' }, trip_id: T, owner_id: A }], []]);
  ok('標付清：結算還沒確認，誰標都不算', run(A, `select clear_settlement_item('${id(4101)}')`), 'f');

  console.log('— 結算、封存');
  ok('算完之後旅伴又改了帳：要重算，不會用舊的金額確認', [R(B, save(E[0], { twd_amount: 960 })).status, /superseded/.test(err(A, `select confirm_settlement('${st}','${A}')`))], ['saved', true]);
  sql(`update settlements set created_at=now()+interval '1 minute' where id='${st}'`);
  run(A, `select confirm_settlement('${st}','${A}')`);
  ok('沒人再改：確認得了', one(`select status from trips where id='${T}'`), 'settled');
  ok('結算後：乙存、新增、刪都不行；甲可以', [save(E[0]), save(id(3902), {}, true), del(E[0])].map(q => /trip_locked/.test(err(B, q))).concat(R(A, save(E[0], { twd_amount: 970 })).status), [true, true, true, 'saved']);
  R(A, del(E[1])); ok('結算後：乙不能還原', /trip_locked/.test(err(B, back(E[1]))));
  ok('標付清：乙標別人收的 0 筆、丙 0 筆', [run(B, `select clear_settlement_item('${id(4102)}')`), run(C, `select clear_settlement_item('${id(4101)}')`), +one('select count(*) from settlement_items where is_cleared')], ['f', 'f', 0]);
  ok('標付清：乙標自己收的 1 筆，再按一次也算成功；甲標得了另一筆', [run(B, `select clear_settlement_item('${id(4101)}')`), run(B, `select clear_settlement_item('${id(4101)}')`), +one('select count(*) from settlement_items where is_cleared'), run(A, `select clear_settlement_item('${id(4102)}')`)], ['t', 't', 1, 't']);
  sql(`update trips set status='archived' where id='${T}'`);
  ok('封存後：兩人都不能存、刪、還原，還看得到', [A, B].flatMap(u => [save(E[0]), del(E[0]), back(E[1])].map(q => /trip_locked/.test(err(u, q)))).concat(all(B)[0]), [...Array(6).fill(true), 1]);
  /* 一邊做完先不送出、卡住 0.8 秒，另一邊 0.3 秒後才來。拿掉對應的鎖就會失敗 */
  const hold = (u, q) => later(u, `${q}; select pg_sleep(0.8)`), soon = async (u, q) => { await new Promise(r => setTimeout(r, 300)); return later(u, q); };
  const draft = k => { sql(`update trips set status='active' where id='${T}'; insert into settlements(id,trip_id,created_by,created_at) values ('${id(k)}','${T}','${A}',clock_timestamp()+interval '9.9 seconds')`); return `select confirm_settlement('${id(k)}','${A}')`; };
  let q = draft(5000);
  const [x1, y1] = await Promise.all([hold(B, save(id(5100), {}, true)), soon(A, q)]);
  ok('旅伴存到一半按結算：結算等它存完，要重算', [x1.ok, /superseded/.test(y1.o), one(`select status from trips where id='${T}'`)], [true, true, 'active']);
  q = draft(5001); sql(`update settlements set created_at=now()+interval '1 minute' where id='${id(5001)}'`);
  const [x2, y2] = await Promise.all([hold(A, q), soon(B, save(id(5101), {}, true))]);
  ok('結算到一半旅伴來存：等結算完，被擋下', [x2.ok, /trip_locked/.test(y2.o), +one(`select count(*) from expenses where id='${id(5101)}'`)], [true, true, 0]);
  q = draft(5002); sql(`update settlements set created_at=now()+interval '1 minute' where id='${id(5002)}'`);
  const [, y3] = await Promise.all([hold(A, q), soon(B, del(E[2]))]);
  ok('結算到一半旅伴來刪：等結算完，被擋下', [/trip_locked/.test(y3.o), one(`select deleted_at is null from expenses where id='${E[2]}'`)], [true, 't']);
  sql(`update trips set status='active' where id='${T}'`);
  R(B, save(id(5102), {}, true)); const again = save(id(5102), { twd_amount: 5 }); R(B, again); sql(`update trips set status='settled' where id='${T}'`);
  ok('存成功但沒等到回應，這時行程被結算了：再送一次說存好了，不是說存不進去', R(B, again).status, 'saved');
  sql(`update trips set status='active' where id='${T}'`);

  console.log('— 移出、退出');
  const N = +one(`select count(*) from expenses`), tok = () => one(`select share_token from trips where id='${T}'`), t0 = tok();
  ok('乙自己退出：查這趟 0 筆，帳一筆沒少，仍寫得出小美記的', [run(B, `select leave_trip('${T}')`), all(B), +one(`select count(*) from expenses`) - N, R(A, `select trip_together(array['${T}']::uuid[])`)[0].people[B], one(`select left_at is not null from trip_joins where user_id='${B}'`)], ['t', [0, 0, 0, 0, 0, 0], 0, '小美', 't']);
  ok('退出後不能再記', /expense_not_found/.test(err(B, save(E[2]))));
  ok('點原本的連結重選：這次是另一位，之前記的也跟著改名字', [join(B, c3, M[2]).status, R(A, `select trip_together(array['${T}']::uuid[])`)[0].people[B]], ['ok', '名字非常非常長的王小明同學']);
  ok('移出、不停用：看不到了，分享連結不變，邀請還能用', [run(A, `select remove_trip_companion('${M[2]}',false)`), all(B)[0], tok() === t0, peek(B, c3).ok], ['t', 0, true, true]);
  join(D, c3, M[3]);
  ok('移出、連結也停用：舊的分享連結打開是空的，邀請也失效', [run(A, `select remove_trip_companion('${M[3]}',true)`), one(`select get_shared_trip('${t0}') is null`), one(`select get_shared_trip('${tok()}') is null`), peek(D, c3)], ['t', 't', 'f', { ok: false }]);
  const c4 = invite();
  ok('被移出過的人：不再自動認，要自己選', peek(D, c4).me, null);
  join(B, c4, M[1]); run(A, `delete from trip_members where id='${M[3]}' returning id`);
  ok('成員從行程拿掉：記過的帳仍寫得出名字', R(A, `select trip_together(array['${T}']::uuid[])`)[0].people[D], '丁丁');
  ok('加入別人的行程，不影響自己開的', [newTrip(B, id(110)), +run(B, 'select count(*) from trips'), +run(B, `select count(*) from trips where owner_id='${B}'`)], [id(110), 2, 1]);

  console.log('— 單 11　最近的變動');
  const chg = (u, b) => R(u, `select trip_changes('${T}'${b ? `,'${b}'` : ''})`), first = one(`select min(joined_at) from trip_joins where trip_id='${T}'`);
  ok('外人、沒登入：0 則', [chg(C).rows.length, /permission denied/.test(err(null, `select trip_changes('${T}')`))], [0, true]);
  const Ch = chg(B);
  ok('旅伴：有這一趟的，沒有電子郵件、沒有成員那張表、沒有加入之前的', [Ch.rows.length > 0, /@/.test(JSON.stringify(Ch)), [...new Set(Ch.rows.map(r => r.table_name))].sort(), Ch.rows.every(r => r.trip_id === T && new Date(r.at) >= new Date(first))], [true, false, ['expense_splits', 'expenses'], true]);
  ok('刪掉的那一筆：旅伴直接讀不到，但在可以還原的名單裡', [+run(B, `select count(*) from expenses where id='${E[1]}'`), +run(B, `select count(*) from expense_splits where expense_id='${E[1]}'`), Ch.gone.includes(E[1])], [0, 0, true]);
  const old = id(3950); sql(`insert into expenses(id,trip_id,payer_member_id,title,expense_date,twd_amount,payment_method,created_by,deleted_at) values ('${old}','${T}','${M[0]}','以前刪掉的','2026-12-01',1,'cash','${A}','${first}'::timestamptz - interval '1 day')`);
  ok('邀人之前就刪掉的：甲看得到可以還原，乙沒有', [chg(A).gone.includes(old), chg(B).gone.includes(old)], [true, false]);
  const gone = R(A, `select to_jsonb(id) from expenses where id='${old}'`), oldM = run(A, `insert into trip_members(trip_id,name) values ('${T}','ZZ走的') returning id`);
  sql(`insert into expense_splits(expense_id,member_id) values ('${old}','${oldM}')`); run(A, `delete from trip_members where id='${oldM}' returning id`);
  ok('邀人之前就刪掉的：之後連帶動到也不列，拿編號去存也不給內容', [chg(B).rows.some(r => r.expense_id === gone), /expense_not_found/.test(err(B, `select save_expense('${old}',${J(row())},'[]',false,'${W}',${++seq},77)`))], [false, true]);
  sql(`delete from expense_splits where expense_id='${old}'; delete from expenses where id='${old}'`);
  ok('邀人之前就刪掉的：之後整筆清掉也不列', chg(B).rows.some(r => r.expense_id === old), false);
  ok('新增的帳：建立和更新是同一刻', one(`select created_at = updated_at from expenses where id='${id(5100)}'`), 't');
  const k0 = chg(B).rows[0].at; R(B, save(E[2], { twd_amount: 1234 }));
  const mine = chg(B).rows.filter(r => r.at > k0);
  ok('改一次金額：只有一次存檔，帶改前改後', [new Set(mine.map(r => r.at)).size, mine.length, mine[0].old_row.twd_amount, mine[0].new_row.twd_amount, mine[0].actor], [1, 1, 900, 1234, B]);
  const snap = () => one(`select (to_jsonb(e)-'version'-'updated_at'-'updated_by')||jsonb_build_object('s',(select jsonb_agg(to_jsonb(s) order by id) from expense_splits s where expense_id=e.id)) from expenses e where id='${E[0]}'`), s0 = snap();
  R(B, del(E[0])); R(B, back(E[0]));
  ok('刪一筆再還原：金額、分帳、記帳人跟刪之前相同', snap() === s0);
  for (let i = 0; i < 45; i++) R(A, save(E[2], { twd_amount: 100 + i }));
  const p1 = chg(A), p2 = chg(A, p1.rows[p1.rows.length - 1].at);
  ok('往前翻：一次 40 次存檔，接得起來、不重複', [new Set(p1.rows.map(r => r.at)).size, p1.more, p2.rows.length > 0, p2.rows.some(r => p1.rows.some(x => x.id === r.id))], [40, true, true, false]);
  ok('刪掉整趟：跟著清乾淨', [hit(A, `delete from settlements where trip_id='${T}'`) > 0, hit(A, `delete from trips where id='${T}'`), +one('select count(*) from trip_joins') + +one('select count(*) from trip_invites')], [true, 1, 0]);
  console.log(`${n} 項，${bad} 項沒過`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
