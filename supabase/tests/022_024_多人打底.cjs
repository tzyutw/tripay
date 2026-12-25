/* 022～024 的實跑測試：連到通訊錄、誰記的誰改的、一次寫完、確認結算。
 * 用法：先開 /tmp/pg（埠 5544）跑過 過夜/工具/mkdb.sh，再 node supabase/tests/022_024_多人打底.cjs
 * 從資料庫 t 複製一份 tz_base 來用，不連任何正式或測試資料庫。
 * 要存的內容由前端真正的 buildRows() 產生，不是手寫的。 */
const { spawnSync, spawn } = require('child_process'), path = require('path'), fs = require('fs'), os = require('os');
const root = path.join(__dirname, '../..');
const out = path.join(os.tmpdir(), `tz_rows_${process.pid}.cjs`);
require('esbuild').buildSync({ stdin: { contents: `export { buildRows } from '@/components/ExpenseFormSheet'; export { backfillRows } from '@/components/TripFormSheet';`, resolveDir: root, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', outfile: out, alias: { '@': path.join(root, 'src') }, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{"VITE_SUPABASE_URL":"http://stub","VITE_SUPABASE_ANON_KEY":"stub","BASE_URL":"/"}', __BUILD_SHA__: '"t"' } });
globalThis.location ??= new URL('http://stub/'); globalThis.sessionStorage ??= globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };   // 登入後回到原頁那段一載入就會讀網址
const { buildRows, backfillRows } = require(out); fs.unlinkSync(out);

const DB = 'tz_base', PG = d => ['-h', '/tmp/pg', '-p', '5544', '-U', 'postgres', '-d', d, '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const sql = (q, d = DB) => { const r = spawnSync('psql', PG(d), { input: q, encoding: 'utf8', maxBuffer: 1 << 26 }); if (r.status) throw new Error(r.stderr.trim().slice(0, 500)); return r.stdout.trim(); };
const as = (u, q) => `begin; set local role ${u ? 'authenticated' : 'anon'}; set local request.jwt.claims='${u ? JSON.stringify({ sub: u, role: 'authenticated' }) : '{}'}'; ${q}; commit;`;
const run = (u, q) => sql(as(u, q)).split('\n').pop();
const err = (u, q) => { try { run(u, q); return ''; } catch (e) { return e.message; } };
const later = (u, q) => new Promise(r => { const p = spawn('psql', PG(DB)); let o = ''; p.stdout.on('data', x => { o += x; }); p.stderr.on('data', x => { o += x; }); p.on('close', c => r({ ok: c === 0, o: o.trim() })); p.stdin.end(Array.isArray(q) ? q.map(x => as(u, x)).join('\n') : as(u, q)); });
let bad = 0, n = 0;
const ok = (m, got, want = true) => { n++; const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { bad++; console.log(`✗ ${m}　得到 ${g}　應為 ${w}`); } else console.log(`✓ ${m}`); };
const id = k => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`;
const J = x => `'${JSON.stringify(x).replace(/'/g, "''")}'::jsonb`, one = q => sql(q), row = (e, c = '*') => JSON.parse(sql(`select to_jsonb(x) from (select ${c} from expenses where id='${e}') x`) || 'null');

sql(`drop database if exists ${DB}`, 'postgres'); sql(`create database ${DB} template t`, 'postgres');
const [A, B, C] = [1, 2, 3].map(id);
/* t 裡可能留著別支測試的資料，複製過來先清空 */
sql(`truncate auth.users, profiles, audit_log cascade; insert into auth.users(id,email) values ('${A}','a@x'),('${B}','b@x'),('${C}','c@x') on conflict do nothing;
     insert into profiles(id,display_name) values ('${A}','甲'),('${B}','乙'),('${C}','丙') on conflict do nothing;`);
let tn = 100;
const newTrip = (u, extra = {}) => { const t = id(++tn), x = { kind: 'trip', card_id: null, currency: 'KRW', start_date: '2026-12-01', end_date: '2026-12-05', ...extra };
  run(u, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,share_token,kind,card_id) values ('${t}','${u}','ZZ','${x.currency}','${x.start_date}','${x.end_date}','planned',gen_random_uuid(),'${x.kind}',${x.card_id ? `'${x.card_id}'` : 'null'}) returning id`); return t; };
const addMem = (u, t, list) => sql(as(u, `insert into trip_members(trip_id,name,emoji,sort_order) values ${list.map(([nm, em], i) => `('${t}','${nm}','${em}',${i})`).join(',')} returning id`)).split('\n').filter(x => x.length === 36);
const people = u => +one(`select count(*) from people where owner_id='${u}'`), pid = m => one(`select person_id from trip_members where id='${m}'`);

(async () => {
  console.log('— 單 1　連到通訊錄');
  const t1 = newTrip(A), m1 = addMem(A, t1, [['小美', '🐱'], ['名字非常非常長的王小明同學', ''], ['家人', '👨‍👩‍👧']]);
  ok('建立行程：person_id 空的 0 位', +one(`select count(*) from trip_members where trip_id='${t1}' and person_id is null`), 0);
  const had = people(A), t2 = newTrip(A), m2 = addMem(A, t2, [['小美', '🐱'], ['名字非常非常長的王小明同學', ''], ['家人', '👨‍👩‍👧']]);
  ok('同樣的人加進第二趟：通訊錄多 0 筆', people(A) - had, 0);
  ok('兩趟指到同一個人', m1.map(pid), m2.map(pid));
  const t3 = newTrip(A), [m3] = addMem(A, t3, [['小美', '']]);
  ok('只打名字、沒選 emoji，通訊錄只有一位：認得是她', pid(m3), pid(m1[0]));
  const [m3b] = addMem(A, t3, [['小美', '🐶']]);
  ok('同名但 emoji 不同：是另一個人', [pid(m3b) !== pid(m1[0]), pid(m3b) !== ''], [true, true]);
  const t4 = newTrip(A), n4 = people(A), [m4] = addMem(A, t4, [['小美', '']]);
  ok('通訊錄有兩位小美、又沒選 emoji：不猜，留空，也不多加一位', [pid(m4), people(A) - n4], ['', 0]);
  const [d1, d2] = addMem(A, t4, [['小華', ''], ['小華', '']]);
  ok('同一趟兩位同名同 emoji：不會連到同一個人', [pid(d1) !== '', pid(d2)], [true, '']);
  run(A, `update trip_members set name='小美', emoji='🐱' where id='${m2[1]}' returning id`);
  ok('改名成同一趟已經有的人：不搶', pid(m2[1]), pid(m1[1]));
  const [m5] = addMem(A, t4, [['小梅', '🐱']]);
  run(A, `update trip_members set name='小美' where id='${m5}' returning id`);
  ok('改名改成通訊錄裡的人：換成那一位', pid(m5), pid(m1[0]));
  const tb = newTrip(B), [mb] = addMem(B, tb, [['小美', '🐱']]);
  ok('別人的通訊錄是分開的', [one(`select owner_id from people where id='${pid(mb)}'`), pid(mb) !== pid(m1[0])], [B, true]);
  ok('不能把人加進別人的行程', /row-level security/.test(err(B, `insert into trip_members(trip_id,name) values ('${t1}','闖入') returning id`)) && +one(`select count(*) from people where name='闖入'`) === 0);
  sql(`create function boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$; create trigger boom before insert on people for each row execute function boom();`);
  const t5 = newTrip(A), m55 = addMem(A, t5, [['新來的', '']]);
  ok('通訊錄寫不進去：行程和成員照樣建得起來', [m55.length, pid(m55[0])], [1, '']);
  sql('drop trigger boom on people; drop function boom()');
  /* 補舊資料：把觸發器停掉造出舊的樣子，再重跑整支檔案 */
  sql(`alter table trip_members disable trigger user; update trip_members set person_id=null where trip_id in ('${t1}','${t2}','${t3}'); alter table trip_members enable trigger user;`);
  const rest = `select md5(string_agg((to_jsonb(m) - 'person_id')::text, '' order by id)) from trip_members m`, r0 = one(rest), p0 = people(A);
  const file = fs.readFileSync(path.join(root, 'supabase/manual/022_補連舊成員.sql'), 'utf8'), log = () => +one(`select count(*) from audit_log where table_name='trip_members' and op='UPDATE'`);
  const l0 = log(); sql(file); const l1 = log(); sql(file); const l2 = log();
  ok('補舊資料：有連上，第二次影響 0 列', [l1 - l0 > 0, l2 - l1], [true, 0]);
  ok('補舊資料：除了 person_id 沒有欄位變動，通訊錄沒多人', [one(rest) === r0, people(A) - p0], [true, 0]);
  ok('補舊資料：分不出是哪位小美的留空', pid(m3), '');

  console.log('— 單 2、3　存一筆');
  const T = newTrip(A), M = addMem(A, T, [['甲', '🐵'], ['乙', ''], ['丙', '🍋']]);
  const trip = { id: T, currency: 'KRW', cash_rate_twd: 1, cash_rate_foreign: 43, payment_methods: null, owner_member_id: null, settlement_mode: 'direct' };
  const members = M.map((x, i) => ({ id: x, trip_id: T, name: '甲乙丙'[i], emoji: '', sort_order: i }));
  const form = o => ({ title: '晚餐', emoji: '🍜', emojiManual: false, date: '2026-12-02', forAmt: '', twdAmt: '900', pay: '現金', payer: M[0], kind: 'shared', parts: M, single: null, indiv: {}, fillCur: 'TWD', partsOpen: false, onSpot: false, sponsor: false, note: '', ...o });
  const rowsOf = o => { const r = buildRows(form(o), trip, members, { tripId: T }); return { row: r.row, splits: r.splitRows }; };
  const W = [id(901), id(902)]; let seq = 1000;
  const save = (e, o = {}, k = {}) => { const r = k.raw ?? rowsOf(o); return `select save_expense('${e}',${J({ ...r.row, ...k.row })},${J(k.splits ?? r.splits)},${k.create ?? false},'${k.w ?? W[0]}',${k.seq ?? ++seq},${k.v ?? 'null'})`; };
  const R = (u, q) => JSON.parse(run(u, q)), sp = e => +one(`select count(*) from expense_splits where expense_id='${e}'`);

  let k = 2000;
  for (const [name, o] of [['一起分', {}], ['各自', { kind: 'individual', indiv: { [M[0]]: '100', [M[1]]: '300', [M[2]]: '500' } }], ['各自填外幣', { kind: 'individual', fillCur: 'FOR', forAmt: '43,000', twdAmt: '', indiv: { [M[0]]: '3,000', [M[1]]: '10,000', [M[2]]: '30,000' } }],
    ['只算一人', { kind: 'single', single: M[1] }], ['外幣', { forAmt: '12,345', twdAmt: '' }], ['贊助', { sponsor: true, note: "it's" }], ['當場付清', { onSpot: true }], ['金額都沒填', { twdAmt: '', title: '' }]]) {
    const r = rowsOf(o), a = id(++k), b = id(++k);
    run(A, `insert into expenses select * from jsonb_populate_record(null::expenses, ${J({ id: a, created_by: A, created_at: '2026-12-02', updated_at: '2026-12-02', version: 1, ...r.row })}) returning id; insert into expense_splits(expense_id,member_id,is_participating,split_amount,split_amount_foreign,split_pending) select '${a}',member_id,is_participating,split_amount,split_amount_foreign,split_pending from jsonb_populate_recordset(null::expense_splits,${J(r.splits)}) returning id`);
    run(A, save(b, o, { create: true }));
    const look = e => one(`select to_jsonb(x)-'id'-'created_at'-'updated_at' || jsonb_build_object('s',(select jsonb_agg(to_jsonb(s)-'id'-'expense_id'-'created_at' order by member_id) from expense_splits s where expense_id=x.id)) from expenses x where id='${e}'`);
    ok(`新舊兩種存法逐欄相同：${name}`, look(a) === look(b) && look(a).includes('split_amount'));
  }
  const e1 = id(3001);
  ok('新增：第 1 版、記帳的人是登入的人', [R(A, save(e1, {}, { create: true })).version, row(e1).created_by, row(e1).updated_by], [1, A, null]);
  const a0 = +one('select count(*) from audit_log'), u0 = row(e1).updated_at;
  ok('原樣再存一次：版本＋0、操作紀錄＋0、時間不變', [R(A, save(e1)).version, +one('select count(*) from audit_log') - a0, row(e1).updated_at === u0], [1, 0, true]);
  ok('改金額：版本＋1、記下誰改的', [R(A, save(e1, { twdAmt: '950' })).version, row(e1).updated_by, row(e1).updated_at !== u0], [2, A, true]);
  ok('只改分給誰：版本也＋1', [R(A, save(e1, { twdAmt: '950', parts: M.slice(0, 2) })).version, sp(e1)], [3, 2]);
  /* 甲把行程交給乙（暫時換主人），用乙的身分改甲記的帳 */
  sql(`update trips set owner_id='${B}' where id='${T}'`);
  run(B, `update expenses set title='舊版改的', created_by='${B}' where id='${e1}' returning id`);
  ok('舊版寫法硬送 created_by：記帳的人仍是甲、改的人是乙', [row(e1).created_by, row(e1).updated_by, row(e1).version], [A, B, 4]);
  run(B, `update expenses set title='舊版改的', created_by='${B}', version=99, updated_by='${C}' where id='${e1}' returning id`);
  ok('自己亂填版本、改的人：沒有用', [row(e1).version, row(e1).updated_by], [4, B]);
  ok('乙用新函式改', [R(B, save(e1, { title: '乙改' })).version, row(e1).created_by, row(e1).updated_by], [5, A, B]);
  sql(`update trips set owner_id='${A}' where id='${T}'; update expenses set title='服務身分' where id='${e1}'`);
  ok('服務身分寫入：改的人不會被洗成空的', [row(e1).updated_by, row(e1).version], [B, 6]);

  const before = one(`select to_jsonb(x)||jsonb_build_object('s',(select jsonb_agg(to_jsonb(s) order by id) from expense_splits s where expense_id=x.id)) from expenses x where id='${e1}'`), same = () => one(`select to_jsonb(x)||jsonb_build_object('s',(select jsonb_agg(to_jsonb(s) order by id) from expense_splits s where expense_id=x.id)) from expenses x where id='${e1}'`) === before;
  sql(`create function boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$; create trigger boom before insert on expense_splits for each row execute function boom();`);
  ok('寫分帳那一步失敗：消費和分帳都是原樣', [/boom/.test(err(A, save(e1, { twdAmt: '1', parts: M.slice(1) }))), same()], [true, true]);
  ok('新增時寫分帳失敗：什麼都沒留下', [/boom/.test(err(A, save(id(3002), {}, { create: true }))), row(id(3002))], [true, null]);
  sql('drop trigger boom on expense_splits; drop function boom()');

  const cf = R(A, save(e1, { twdAmt: '1' }, { v: 2, w: W[1] }));
  ok('版本不符：影響 0 列，回傳現在的內容', [cf.status, cf.current.title, cf.current.expense_splits.length, same()], ['conflict', '服務身分', 3, true]);
  ok('版本符合：存得進去', R(A, save(e1, { twdAmt: '960' }, { v: 6, w: W[1] })), { status: 'saved', version: 7 });
  ok('編輯逾時（其實存進去了）再按：不會跟自己衝突', R(A, save(e1, { twdAmt: '970' }, { v: 6, w: W[1] })).status, 'saved');
  R(A, save(e1, { twdAmt: '980' }));
  ok('自己存過之後別支手機又改：還是要衝突', R(A, save(e1, { twdAmt: '970' }, { v: 6, w: W[1] })).status, 'conflict');

  const e2 = id(3010);
  R(A, save(e2, { twdAmt: '900' }, { create: true, seq: 5000 })); R(A, save(e2, { twdAmt: '900' }, { create: true, seq: 5001 }));
  ok('同一張表單重送 2 次：1 筆、分帳不重複', [+one(`select count(*) from expenses where id='${e2}'`), sp(e2)], [1, 3]);
  const e3 = id(3011); R(A, save(e3, { twdAmt: '950' }, { create: true, seq: 5001 }));
  ok('逾時後改金額再按、較早那次晚到：金額是後來的', [R(A, save(e3, { twdAmt: '900' }, { create: true, seq: 5000 })).status, row(e3).twd_amount, sp(e3)], ['stale', 950, 3]);
  ok('刪掉', [R(A, `select delete_expense('${e3}','${W[0]}',5002)`).status, row(e3).deleted_at !== null], ['saved', true]);
  ok('刪掉之後，較早的存檔才到：不會救回來', [R(A, save(e3, {}, { create: true, seq: 5000 })).status, row(e3).deleted_at !== null], ['stale', true]);
  ok('改一筆已經刪掉的：不存', [R(A, save(e3, { twdAmt: '1' }, { seq: 5003 })).status, row(e3).twd_amount], ['deleted', 950]);
  ok('再刪一次也算成功', R(A, `select delete_expense('${e3}','${W[0]}',5004)`).status, 'saved');
  const s3 = one(`select jsonb_agg(to_jsonb(s) order by id) from expense_splits s where expense_id='${e3}'`);
  ok('還原：金額、分帳、記帳人跟刪之前一樣', [R(A, `select restore_expense('${e3}','${W[0]}',5005)`).status, row(e3).deleted_at, row(e3).twd_amount, row(e3).created_by, one(`select jsonb_agg(to_jsonb(s) order by id) from expense_splits s where expense_id='${e3}'`) === s3], ['saved', null, 950, A, true]);
  const T2 = newTrip(A), MX = addMem(A, T2, [['甲', '🐵'], ['要走的', '🐸']]), e4 = id(3012);
  R(A, save(e4, {}, { create: true, row: { trip_id: T2, payer_member_id: MX[0] }, splits: rowsOf().splits.slice(0, 2).map((s, i) => ({ ...s, member_id: MX[i] })) }));
  R(A, `select delete_expense('${e4}','${W[0]}',${++seq})`); run(A, `delete from trip_members where id='${MX[1]}' returning id`);
  ok('刪帳後又移除了分帳裡的人：不准還原成少一個人分', [/splits_gone/.test(err(A, `select restore_expense('${e4}','${W[0]}',${++seq})`)), row(e4).deleted_at !== null], [true, true]);

  seq = 10000;
  const denied = q => { const m = [B, null].map(u => err(u, q)); return /expense_not_found/.test(m[0]) && /permission denied/.test(m[1]) && !m[0].includes('晚餐'); };
  ok('編號是別人的：存、刪、還原都拒絕，不透露內容', [save(e2), save(e2, {}, { create: true }), `select delete_expense('${e2}','${W[1]}',1)`, `select restore_expense('${e2}','${W[1]}',1)`].map(denied), [true, true, true, true]);
  ok('不存在的編號，錯誤一樣', /expense_not_found/.test(err(B, save(id(9999)))));
  ok('存進別人的行程：拒絕', /expense_not_found/.test(err(B, save(id(3013), {}, { create: true }))));
  ok('旅遊的帳搬到自己別趟：拒絕', /wrong_trip/.test(err(A, save(e2, {}, { create: true, row: { trip_id: T2 } }))));
  const mine = one(`select md5(string_agg(to_jsonb(e)::text,'' order by id)) from expenses e`);
  for (const [name, k2, want] of [['分帳的人不屬於這一趟', { splits: [{ ...rowsOf().splits[0], member_id: MX[0] }] }, 'member_not_in_trip'], ['付款的人不屬於這一趟', { row: { payer_member_id: MX[0] } }, 'member_not_in_trip'],
    ['只算一個人選到別趟的人', { row: { individual_member_id: MX[0] } }, 'member_not_in_trip'], ['0 人分攤', { splits: [] }, 'no_splits'], ['同一個人兩份', { splits: [rowsOf().splits[0], rowsOf().splits[0]] }, 'bad_splits'], ['不認得的欄位', { row: { newcol: 1 } }, 'unknown_field'], ['硬送 created_by', { row: { created_by: B } }, 'unknown_field']])
    ok(`${name}：拒絕`, err(A, save(e2, {}, k2)).includes(want));
  ok('上面都沒有動到任何一筆', one(`select md5(string_agg(to_jsonb(e)::text,'' order by id)) from expenses e`) === mine);
  ok('存檔紀錄那張表、內部函式前端碰不到', [`select * from expense_saves`, `select expense_done('${e2}','${W[0]}',1)`, `select expense_gate('${e2}',false,'${W[0]}',1,null)`].map(q => /permission denied/.test(err(A, q))), [true, true, true]);

  console.log('— 帳單（副卡）');
  const cards = [id(801), id(802)];
  run(A, `insert into cards(id,owner_id,nickname,is_primary) values ('${cards[0]}','${A}','主卡',true) returning id`); run(B, `insert into cards(id,owner_id,nickname,is_primary) values ('${cards[1]}','${B}','乙的卡',true) returning id`);
  const S = ['11', '12'].map(m => newTrip(A, { kind: 'statement', card_id: cards[0], currency: 'TWD', start_date: `2026-${m}-01`, end_date: `2026-${m}-28` }));
  const SM = S.map(t => { const p = pid(m1[2]) || one(`select id from people where owner_id='${A}' limit 1`); return run(A, `insert into trip_members(trip_id,name,person_id) values ('${t}','甲','${p}') returning id`); });
  const bill = (i, k2 = {}) => save(id(3020), {}, { row: { trip_id: S[i], payer_member_id: SM[i], card_id: cards[0], ...k2.row }, splits: [{ ...rowsOf().splits[0], member_id: SM[i] }], ...k2.k });
  ok('記進 11 月，再改成 12 月：搬過去、分帳跟著換人', [R(A, bill(0, { k: { create: true } })).status, R(A, bill(1)).status, row(id(3020)).trip_id, one(`select member_id from expense_splits where expense_id='${id(3020)}'`)], ['saved', 'saved', S[1], SM[1]]);
  ok('用別人的卡：拒絕', /wrong_card/.test(err(A, bill(1, { row: { card_id: cards[1] } }))));

  console.log('— 匯率補算');
  const e5 = id(3030), e6 = id(3031);
  for (const [e, o] of [[e5, { forAmt: '43,000', twdAmt: '' }], [e6, { forAmt: '43,000', twdAmt: '777' }]]) R(A, save(e, o, { create: true }));
  const calcd = backfillRows([row(e5), row(e6)], { cash_rate_twd: 1, cash_rate_foreign: 40 }).map(({ id: i, foreign_amount, twd_amount, exchange_rate }) => ({ id: i, foreign_amount, twd_amount, exchange_rate }));
  sql(`update expenses set title='剛改的標題' where id='${e5}'`);
  const nRate = run(A, `select apply_trip_rate('${T}',${J([...calcd, { ...calcd[0], id: e6, twd_amount: 1 }])})`);
  ok('同時改標題：標題留得住；手動填的台幣不動', [nRate, row(e5).title, row(e5).twd_amount, row(e6).twd_amount], ['1', '剛改的標題', 1075, 777]);
  ok('外幣金額剛被改過：這筆不套用舊的換算', [sql(`update expenses set foreign_amount=1 where id='${e5}'`), run(A, `select apply_trip_rate('${T}',${J(calcd)})`), row(e5).twd_amount], ['', '0', 1075]);
  ok('別人的行程：拒絕', /trip_not_found/.test(err(B, `select apply_trip_rate('${T}',${J(calcd)})`)));

  console.log('— 兩支手機同時存同一筆 50 次');
  const race = id(3040); R(A, save(race, {}, { create: true, seq: 1 }));
  const many = (w, o) => Array.from({ length: 50 }, (_, i) => save(race, { ...o, title: `${w}-${i}` }, { w, seq: 100 + i }) + `; select 'n' || count(*) || '/' || sum(split_amount) from expense_splits where expense_id='${race}'`);
  const two = await Promise.all([later(A, many(W[0], { kind: 'individual', indiv: { [M[0]]: '100', [M[1]]: '300', [M[2]]: '500' } })), later(A, many(W[1], { kind: 'individual', indiv: { [M[0]]: '400', [M[1]]: '400', [M[2]]: '100' } }))]);
  const seen = two.flatMap(x => x.o.split('\n').filter(l => l.startsWith('n')));
  ok('100 次都成功，每次分帳都是 3 份、總和 900', [two.map(x => x.ok), seen.length, [...new Set(seen)]], [[true, true], 100, ['n3/900']]);
  const born = id(3041), twin = await Promise.all([1, 2, 3, 4].map(i => later(A, save(born, {}, { create: true, w: id(910 + i) }))));
  ok('同一個編號 4 次新增同時到：1 筆 3 份', [twin.every(x => x.ok), +one(`select count(*) from expenses where id='${born}'`), sp(born)], [true, 1, 3]);

  console.log('— 單 4　確認結算');
  const st = id(4001), stat = () => [one(`select status from settlements where id='${st}'`), one(`select status from trips where id='${T}'`)];
  run(A, `insert into settlements(id,trip_id,created_by) values ('${st}','${T}','${A}') returning id`);
  ok('乙傳甲的 id：拒絕，什麼都沒變', [/unauthorized/.test(err(B, `select confirm_settlement('${st}','${A}')`)), ...stat()], [true, 'draft', 'planned']);
  ok('乙傳自己的 id：拒絕', /unauthorized/.test(err(B, `select confirm_settlement('${st}','${B}')`)));
  ok('沒登入：沒有執行權', /permission denied/.test(err(null, `select confirm_settlement('${st}','${A}')`)));
  run(A, `select confirm_settlement('${st}','${A}')`);
  ok('甲正常確認', stat(), ['confirmed', 'settled']);

  ok('分攤：沒有 0 人分攤的帳', +one(`select count(*) from expenses e where deleted_at is null and not exists (select 1 from expense_splits s where s.expense_id=e.id)`), 0);
  console.log(`${n} 項，${bad} 項沒過`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
