/* 在容器裡的暫時 Postgres 驗 020／021（不連任何正式或測試資料庫）。先開 /tmp/pg（埠 5544）再跑 mkdb.sh。
   用法：node 過夜/工具/測試_020_021.cjs */
const { spawnSync } = require('child_process');
const path = require('path'), root = path.join(__dirname, '../..');
const PG = ['-h', '/tmp/pg', '-p', '5544', '-U', 'postgres', '-d', 't', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const sql = q => { const r = spawnSync('psql', PG, { input: q, encoding: 'utf8', maxBuffer: 1 << 26 }); if (r.status) throw new Error(r.stderr.slice(0, 600)); return r.stdout.trim(); };
const as = (uid, q) => sql(`begin; set local role ${uid ? 'authenticated' : 'anon'}; set local request.jwt.claims='${uid ? JSON.stringify({ sub: uid, role: 'authenticated' }) : '{}'}'; ${q}; commit;`);
const fails = (uid, q) => { try { as(uid, q); return false; } catch { return true; } };
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let bad = 0, n = 0;
const ok = (name, got, want) => { n++; const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { bad++; console.log(`✗ ${name}　得到 ${g}　應為 ${w}`); } else console.log(`✓ ${name}`); };
const J = s => JSON.parse(s || 'null');

const [R, M, X, O] = [1, 2, 3, 4].map(id);                         // 主人、小美、路人、別的主人
const [pR, pM, pB, pO] = [11, 12, 13, 14].map(id), [cR, cM, cM2, cB, cR2] = [21, 22, 23, 24, 25].map(id);
const [nov, dec, trip, nov2] = [31, 32, 33, 34].map(id);
const mem = (t, k) => id(1000 + t * 10 + k);                       // 帳單 t 的第 k 個成員：1 主人 2 小美 3 小白
/* 測試方便：created_by 不填就算主人（只改這個暫時資料庫） */
sql(`alter table expenses alter created_by set default '${R}'; truncate auth.users, profiles cascade;
 insert into auth.users(id,email,raw_user_meta_data) values ('${R}','r@x','{"full_name":"主人"}'),('${M}','mei@x','{}'),('${X}','x@x','{}'),('${O}','o@x','{}');`);
as(R, `insert into people(id,owner_id,name,emoji,account_id) values ('${pR}','${R}','Rozi','',null),('${pM}','${R}','小美','🐱','${X}'),('${pB}','${R}','小白','🐶',null);
 insert into cards(id,owner_id,nickname,last4,is_primary,parent_card_id,holder_person_id) values
  ('${cR}','${R}','主卡','1111',true,null,'${pR}'),('${cM}','${R}','小美的副卡','5521',false,'${cR}','${pM}'),('${cB}','${R}','小白的副卡','7777',false,'${cR}','${pB}')`);
const T = [[31, '2026-11-30', 'statement'], [32, '2026-12-31', 'statement'], [33, '2026-12-20', 'trip']];
for (const [t, end, kind] of T) as(R, `insert into trips(id,owner_id,name,emoji,currency,start_date,end_date,status,share_token,kind,card_id) values
  ('${id(t)}','${R}','t','💳','TWD','${end.slice(0, 8)}01','${end}','planned',gen_random_uuid(),'${kind}',${kind === 'trip' ? 'null' : `'${cR}'`}) returning id;
  insert into trip_members(id,trip_id,name,emoji,sort_order,person_id) values ('${mem(t, 1)}','${id(t)}','Rozi','',0,'${pR}'),('${mem(t, 2)}','${id(t)}','小美','',1,'${pM}'),('${mem(t, 3)}','${id(t)}','小白','',2,'${pB}')`);
let seq = 5000;
const add = (t, title, amt, card, parts, o = {}) => { const e = id(++seq); as(R, `insert into expenses(id,trip_id,payer_member_id,title,category_emoji,expense_date,twd_amount,payment_method,expense_type,card_id,is_sponsor)
  values ('${e}','${id(t)}','${mem(t, 1)}','${title}','🛒','${o.date || '2026-11-05'}',${amt},'credit_card','${o.type || 'shared'}',${card ? `'${card}'` : 'null'},${Boolean(o.sponsor)}) returning id;
  insert into expense_splits(expense_id,member_id,is_participating,split_amount) values ${parts.map(p => Array.isArray(p) ? `('${e}','${mem(t, p[0])}',true,${p[1]})` : `('${e}','${mem(t, p)}',true,null)`).join(',')} returning id`); return e; };
const e1 = add(31, '超市', 1000, cM, [2]); add(31, '一起分', 100, cM, [1, 2, 3]); add(31, '主人出', 180, cM, [1], { sponsor: true });
add(31, '退款', -300, cM, [2], { sponsor: true }); add(31, '家具', 2400, cR, [1, 2, 3]); add(31, '主卡私密店', 9999, cR, [1]); add(31, '小白私密店', 888, cB, [3]);
add(31, '小白刷分小美', 777, cB, [[2, 77], [3, 700]], { type: 'individual' });
add(32, '十二月', 250, cM, [2], { date: '2026-12-05' }); add(33, '旅遊私密', 5000, cM, [1, 2]);

console.log('\n第 15 條　邀請與連上');
ok('主人直接寫 account_id 會被擋掉', sql(`select count(*) from people where account_id is not null`), '0');
as(R, `update people set account_id='${X}' where id='${pM}'`);
ok('主人直接改 account_id 也一樣', sql(`select count(*) from people where account_id is not null`), '0');
const old = as(R, `select create_person_invite('${pM}')`), code = as(R, `select create_person_invite('${pM}')`);
ok('代碼夠長、每次不同', [code.length, code !== old], [64, true]);
ok('資料庫裡只有雜湊', sql(`select count(*) from person_invites where code_hash in ('${code}','${old}')`), '0');
ok('有效 7 天', sql(`select round(extract(epoch from expires_at-created_at)/86400) from person_invites`), '7');
ok('沒有副卡的人不能邀', fails(R, `select create_person_invite('${pR}')`), true);
ok('別人的通訊錄不能邀', fails(X, `select create_person_invite('${pM}')`), true);
ok('沒登入：只說誰邀的', J(as(null, `select peek_person_invite('${code}')`)), { ok: true, name: null, emoji: null, owner: 'Rozi' });
ok('登入後：有名字，沒有金額和店名', J(as(M, `select peek_person_invite('${code}')`)), { ok: true, name: '小美', emoji: '🐱', owner: 'Rozi' });
ok('按「我是小美」前看不到任何帳', J(as(M, `select my_card_books()`)), []);
ok('被換掉的舊連結', [J(as(M, `select peek_person_invite('${old}')`)).ok, as(M, `select accept_person_invite('${old}')`)], [false, 'f']);
ok('亂打的、空的代碼', [as(M, `select accept_person_invite('x')`), as(M, `select accept_person_invite(null)`)], ['f', 'f']);
ok('主人不能連成別人', as(R, `select accept_person_invite('${code}')`), 'f');
ok('沒登入不能連', fails(null, `select accept_person_invite('${code}')`), true);
sql(`update person_invites set expires_at=now()-interval '1 second'`);
ok('過期的連結', [J(as(M, `select peek_person_invite('${code}')`)).ok, as(M, `select accept_person_invite('${code}')`)], [false, 'f']);
sql(`update person_invites set expires_at=now()+interval '1 day'`);
ok('有效的連得上', as(M, `select accept_person_invite('${code}')`), 't');
ok('第二個帳號連上 0 個', [as(X, `select accept_person_invite('${code}')`), sql(`select account_id from people where account_id is not null`)], ['f', M]);
ok('已經連上就不能再產生連結', fails(R, `select create_person_invite('${pM}')`), true);
const cB_ = as(R, `select create_person_invite('${pB}')`);
ok('同一個帳號不能再當小白', as(M, `select accept_person_invite('${cB_}')`), 'f');
ok('主人看得到連到哪個帳號', J(as(R, `select person_link_state('${pM}')`)), { email: 'mei@x', linked: true });
ok('別人看不到', [as(X, `select person_link_state('${pM}')`), as(M, `select person_link_state('${pM}')`)], ['', '']);

console.log('\n第 16 條　看得到的內容');
const book = () => J(as(M, `select my_card_books()`));
const b = book()[0], m11 = b.months[0], sum = (a, k) => a.reduce((x, y) => x + y[k], 0);
ok('一本、兩個月、主卡人名字、只有自己的卡', [book().length, b.months.map(m => m.ym), b.owner, b.cards], [1, ['2026-11', '2026-12'], 'Rozi', [{ last4: '5521', nickname: '小美的副卡' }]]);
ok('11 月自己刷的四筆', m11.rows.map(r => [r.title, r.amt, r.owe]), [['超市', 1000, 1000], ['一起分', 100, 33], ['主人出', 180, 0], ['退款', -300, -300]]);
ok('分到的只有自己那份', m11.share.map(r => Object.values(r).sort().join()), ['2026-11-05,800,家具', '2026-11-05,77,小白刷分小美'].map(x => x.split(',').sort().join()));
const raw = JSON.stringify(book());
ok('別人的店名、整筆金額、旅遊都沒有', ['私密', '2400', '777', '888', '9999', '7777', '1111', '5000'].filter(x => raw.includes(x)), []);
ok('要還的＝結算算出來的', sum(m11.rows, 'owe') + sum(m11.share, 'owe'), 1000 + 33 - 300 + 800 + 77);

console.log('\n第 17 條　直接讀寫任何一張表');
const TB = ['trips', 'trip_members', 'expenses', 'expense_splits', 'settlements', 'settlement_items', 'cards', 'people'];
ok('讀 0 列', TB.map(t => as(M, `select count(*) from ${t}`)), TB.map(() => '0'));
ok('邀請表誰都讀不到', [fails(M, 'select * from person_invites'), fails(R, 'select * from person_invites'), fails(null, 'select * from person_invites')], [true, true, true]);
ok('改 0 列', TB.filter(t => as(M, `with x as (update ${t} set id=id returning 1) select count(*) from x`) !== '0'), []);
ok('刪 0 列', TB.filter(t => as(M, `with x as (delete from ${t} returning 1) select count(*) from x`) !== '0'), []);
ok('新增被擋', fails(M, `insert into expenses(trip_id,title,category_emoji,expense_date,payment_method,twd_amount) values('${nov}','x','x','2026-11-01','cash',1)`), true);
ok('不能進那份帳單', [sql(`select count(*) from trip_members where user_id is not null`), as(M, `select can_access_trip('${nov}')`)], ['0', 'f']);
ok('內部函式叫不到', [`select card_owner_name('${pM}')`, `select invite_hash('x')`, `select card_share(null::expenses,'${pM}')`].map(q => fails(M, q)), [true, true, true]);
ok('沒登入叫不到讀帳函式', fails(null, `select my_card_books()`), true);
ok('路人看到 0 本', J(as(X, `select my_card_books()`)), []);
ok('全部函式都寫死 search_path', sql(`select count(*) from pg_proc where pronamespace='public'::regnamespace and proname in ('card_share','card_owner_name','invite_hash','my_card_books','person_link_state','create_person_invite','unlink_person','peek_person_invite','accept_person_invite','people_guard_account','expense_card_holder') and proconfig is not null`), '11');

console.log('\n第 18 條　還清');
const st = id(41), item = id(42);
as(R, `insert into settlements(id,trip_id,created_by,status,settled_at) values('${st}','${nov}','${R}','confirmed',now()) returning id;
 insert into settlement_items(id,settlement_id,from_member_id,to_member_id,amount) values('${item}','${st}','${mem(31, 2)}','${mem(31, 1)}',1610) returning id; update trips set status='settled' where id='${nov}'`);
ok('結算了、還沒打勾＝還沒還', book()[0].months.map(m => m.paid), [false, false]);
as(R, `update settlement_items set is_cleared=true where id='${item}'`);
ok('打勾＝還清了', book()[0].months.map(m => [m.paid, m.total, m.left]), [[true, 1610, 0], [false, 250, 250]]);
as(R, `insert into cards(id,owner_id,nickname,is_primary,holder_person_id) values('${cR2}','${R}','第二張主卡',true,'${pR}');
 insert into trips(id,owner_id,name,emoji,currency,start_date,end_date,status,share_token,kind,card_id) values('${nov2}','${R}','t','💳','TWD','2026-11-01','2026-11-30','planned',gen_random_uuid(),'statement','${cR2}') returning id;
 insert into trip_members(id,trip_id,name,emoji,sort_order,person_id) values('${mem(34, 1)}','${nov2}','Rozi','',0,'${pR}'),('${mem(34, 2)}','${nov2}','小美','',1,'${pM}')`);
add(34, '第二張', 60, cR2, [1, 2]);
{ const m = book()[0].months[0]; ok('兩張主卡同一個月，只還一張：剩 30', [m.paid, m.total, m.left], [false, 1640, 30]); }
{ const late = add(31, '還清後補記', 200, cM, [2]); const m = book()[0].months[0]; ok('還清後補記：不會變成已還更多', [m.total, m.left], [1640, 30]);
  as(R, `update expenses set deleted_at=now() where id='${late}'`);
  sql(`insert into settlement_items(settlement_id,from_member_id,to_member_id,amount,is_cleared) values('${st}','${mem(31, 2)}','${mem(31, 3)}',300,false)`);
  ok('拆成兩筆轉帳、只還了一筆：剩沒還的那筆', (x => [x.total, x.left])(book()[0].months[0]), [1940, 330]);
  sql(`update settlement_items set from_member_id=to_member_id, to_member_id=from_member_id where settlement_id='${st}'; update settlement_items set is_cleared=false where id='${item}'; delete from settlement_items where settlement_id='${st}' and id<>'${item}'`);
  ok('退款比刷的多：對方要還小美，沒打勾就不算還清', (x => [x.paid, x.left])(book()[0].months[0]), [false, -1580]);
  sql(`update settlement_items set from_member_id=to_member_id, to_member_id=from_member_id where id='${item}'; update expenses set deleted_at=now() where trip_id in ('${nov}','${nov2}') and deleted_at is null`);
  ok('結算後明細全刪：欠的還在，那個月不會不見', (x => [x.ym, x.total, x.left, x.rows, x.share])(book()[0].months[0]), ['2026-11', 1610, 1610, [], []]);
  sql(`update expenses set deleted_at=null where trip_id in ('${nov}','${nov2}') and id<>'${late}'`); }

console.log('\n第 19～21 條　換卡號、卡給別人、刪卡');
as(R, `update cards set last4='4417' where id='${cM}'`);
ok('換卡號後還看得到以前的', book()[0].months[0].rows.length, 4);
as(R, `update cards set holder_person_id='${pB}' where id='${cM}'`);
add(32, '換人之後刷的', 321, cM, [3], { date: '2026-12-20' });
as(R, `update expenses set title='超市改名' where id='${e1}'`);
as(R, `update expenses set card_holder_id='${pB}' where id='${e1}'`);
as(X, `select accept_person_invite('${cB_}')`);
const w = J(as(X, `select my_card_books()`))[0], own = x => x.months.flatMap(m => m.rows.map(r => r.title));
ok('新的人看不到前一位的帳', own(w), ['小白私密店', '小白刷分小美', '換人之後刷的']);
ok('前一位還看得到自己的，看不到後來的', own(book()[0]), ['超市改名', '一起分', '主人出', '退款', '十二月']);
as(R, `delete from cards where id='${cM}'`);
ok('卡片刪掉，帳還在', own(book()[0]).length, 5);
ok('拿別人的卡號來記，不會記到那個人頭上', (() => { as(O, `insert into trips(id,owner_id,name,emoji,currency,start_date,end_date,status,share_token,kind) values('${id(90)}','${O}','t','x','TWD','2026-11-01','2026-11-30','planned',gen_random_uuid(),'trip') returning id;
  insert into trip_members(id,trip_id,name,emoji,sort_order,person_id) values('${id(91)}','${id(90)}','o','',0,'${pB}') returning id;
  insert into expenses(id,trip_id,payer_member_id,title,category_emoji,expense_date,twd_amount,payment_method,card_id) values('${id(92)}','${id(90)}','${id(91)}','假的','x','2026-11-01',1,'cash','${cB}') returning id`); return [sql(`select coalesce(card_holder_id::text,'空') from expenses where id='${id(92)}'`), JSON.stringify(J(as(X, `select my_card_books()`))).includes('假的')]; })(), ['空', false]);

console.log('\n第 22 條　解除');
ok('別人不能解除', [as(X, `select unlink_person('${pM}')`), as(M, `select unlink_person('${pM}')`)], ['f', 'f']);
ok('主人解除後看到 0 本', [as(R, `select unlink_person('${pM}')`), J(as(M, `select my_card_books()`))], ['t', []]);
as(R, `delete from people where id='${pB}'`);
ok('通訊錄刪人不會卡住', [sql(`select count(*) from people where id='${pB}'`), J(as(X, `select my_card_books()`))], ['0', []]);
ok('刪帳號：連結自動斷開', (() => { sql(`update people set account_id='${M}' where id='${pM}'; delete from auth.users where id='${M}'`); return sql(`select count(*) from people where id='${pM}' and account_id is null`); })(), '1');

/* 每一筆要出多少：跟 src/lib/summary.ts 的 calc() 比 */
console.log('\n要出多少＝結算那一套');
const out = '/tmp/pg/summary.cjs';
require(path.join(root, 'node_modules/esbuild')).buildSync({ entryPoints: [path.join(root, 'src/lib/summary.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, alias: { '@': path.join(root, 'src') }, logLevel: 'error' });
const { calc } = require(out);
let s = 7; const rnd = k => (s = (s * 48271) % 2147483647) % k;
const ms = [1, 2, 3].map(k => ({ id: mem(32, k), sort_order: k - 1 })), list = [], q = [];
for (let i = 0; i < 600; i++) {
  const type = ['shared', 'individual', 'personal'][rnd(9) % 8 ? rnd(2) : 2], forr = type === 'individual' && rnd(4) === 0;
  const twd = rnd(25) ? (rnd(20000) - (type === 'shared' ? 5000 : 0)) / (rnd(5) ? 1 : 10) : null;
  const sp = ms.filter(() => rnd(3)).map(m => ({ member_id: m.id, is_participating: rnd(6) > 0, split_amount: !forr && type === 'individual' && rnd(3) ? rnd(3000) : null, split_amount_foreign: forr && rnd(3) ? rnd(3000) : null }));
  const e = { id: id(700000 + i), twd_amount: twd, foreign_amount: forr && rnd(3) ? 1 + rnd(9000) : null, expense_type: type, payer_member_id: ms[rnd(5) ? 0 : 1].id, individual_member_id: rnd(12) ? null : ms[rnd(3)].id, split_fill_currency: forr ? 'FOR' : 'TWD', settled_on_spot: rnd(20) === 0, expense_splits: sp };
  list.push(e); const v = x => x === null ? 'null' : typeof x === 'string' ? `'${x}'` : x;
  q.push(`insert into expenses(id,trip_id,payer_member_id,title,category_emoji,expense_date,payment_method,twd_amount,foreign_amount,expense_type,individual_member_id,split_fill_currency,settled_on_spot) values(${[e.id, dec, e.payer_member_id, 'r', 'x', '2026-12-01', 'cash', e.twd_amount, e.foreign_amount, type, e.individual_member_id, e.split_fill_currency].map(v).join()},${e.settled_on_spot});`);
  for (const x of sp) q.push(`insert into expense_splits(expense_id,member_id,is_participating,split_amount,split_amount_foreign) values('${e.id}','${x.member_id}',${x.is_participating},${v(x.split_amount)},${v(x.split_amount_foreign)});`);
}
sql(q.join('\n'));
const got = new Map(sql(`select e.id::text||m.id, card_share(e,m.id)::float8 from expenses e join trip_members m on m.trip_id=e.trip_id where e.trip_id='${dec}' and e.title='r'`).split('\n').map(l => l.split('|')));
let diff = 0, nz = 0;
for (const e of list) { const c = calc(e, { cash_rate_twd: null, cash_rate_foreign: null }, ms); for (const m of ms) {
  const want = e.settled_on_spot ? 0 : c.debts.filter(d => d.from === m.id).reduce((a, d) => a + d.amount, 0); if (want) nz++;
  if (Number(got.get(e.id + m.id)) !== want + 0 && diff++ < 3) console.log('  不同', e, m.id, got.get(e.id + m.id), want); } }
ok(`亂數 600 筆 × 3 人（其中 ${nz} 格不是 0）全部相同`, [diff, nz > 300], [0, true]);
console.log(`\n${n} 項，紅 ${bad}`); process.exit(bad ? 1 : 0);
