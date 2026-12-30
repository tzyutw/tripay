/* 051 的實跑測試：旅遊、副卡、日常一起結或分開結，已經付的不會再要一次。
 * 用法：先開 /tmp/pg（埠 5544）跑過 過夜/工具/mkdb.sh，再 node supabase/tests/051_合起來結.cjs
 * 從資料庫 t 複製一份 tz_both 來用，不連任何正式或測試資料庫。
 * 甲開家、開行程；乙＝小美，加入日常；丙＝小明，沒有帳號；丁是外人。 */
const { spawnSync, spawn } = require('child_process');
const DB = 'tz_both', PG = d => ['-h', '/tmp/pg', '-p', '5544', '-U', 'postgres', '-d', d, '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const sql = (q, d = DB) => { const r = spawnSync('psql', PG(d), { input: q, encoding: 'utf8', maxBuffer: 1 << 26 }); if (r.status) throw new Error(r.stderr.trim().slice(0, 600)); return r.stdout.trim(); };
const as = (u, q) => `begin; set local role authenticated; set local request.jwt.claims='${JSON.stringify({ sub: u, role: 'authenticated' })}'; ${q}; commit;`;
const run = (u, q) => sql(as(u, q)).split('\n').pop();
const err = (u, q) => { try { run(u, q); return ''; } catch (e) { return e.message; } };
const later = (u, q) => new Promise(r => { const p = spawn('psql', PG(DB)); let o = ''; p.stdout.on('data', x => { o += x; }); p.stderr.on('data', x => { o += x; }); p.on('close', c => r({ ok: c === 0, o: o.trim() })); p.stdin.end(as(u, q)); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let bad = 0, n = 0;
const ok = (m, got, want = true) => { n++; const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { bad++; console.log(`✗ ${m}　得到 ${g}　應為 ${w}`); } else console.log(`✓ ${m}`); };
const id = k => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`, J = x => `'${JSON.stringify(x)}'::jsonb`;
const [A, B, D] = [1, 2, 4].map(id); let seq = 5000; const next = () => id(++seq);

function fresh() {
  sql(`drop database if exists ${DB}`, 'postgres'); sql(`create database ${DB} template t`, 'postgres');
  sql(`truncate auth.users, profiles, audit_log cascade; insert into auth.users(id,email) values ('${A}','a@x.test'),('${B}','b@x.test'),('${D}','d@x.test') on conflict do nothing;
       insert into profiles(id,display_name) values ('${A}','甲'),('${B}','乙'),('${D}','丁') on conflict (id) do update set display_name=excluded.display_name;
       insert into people(id,owner_id,name,emoji) values ('${id(11)}','${A}','甲','🐵'),('${id(12)}','${A}','小美','🐱'),('${id(13)}','${A}','小明','');
       insert into cards(id,owner_id,nickname,is_primary,holder_person_id) values ('${id(801)}','${A}','主卡',true,'${id(11)}');`);
}
/* 建一趟，三個人：甲、小美、小明；帳用一筆代表就好，結算結果直接給（怎麼算不在這裡測） */
function trip(k, { kind = 'trip', owner = A } = {}) {
  const t = id(k), m = [1, 2, 3].map(i => id(k * 10 + i));
  run(owner, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,kind,card_id) values ('${t}','${owner}','ZZ${k}','JPY','2026-12-01','2026-12-05','active','${kind}',${kind === 'trip' ? 'null' : `'${id(801)}'`}) returning id`);
  run(owner, `insert into trip_members(id,trip_id,name,emoji,sort_order,person_id) values ('${m[0]}','${t}','甲','🐵',0,'${id(11)}'),('${m[1]}','${t}','小美','🐱',1,'${id(12)}'),('${m[2]}','${t}','小明','',2,'${id(13)}') returning id`);
  run(owner, `update trips set owner_member_id='${m[0]}' where id='${t}' returning id`);
  run(owner, `insert into expenses(trip_id,payer_member_id,title,expense_date,twd_amount,payment_method,created_by) values ('${t}','${m[0]}','ZZ飯','2026-12-02',300,'cash','${owner}') returning id`);
  return { t, m };
}
/* 按一次「結算行程」：list＝[[誰, 給誰, 多少]]，用 m 的第幾位 */
function settleTrip({ t, m }, list, owner = A) {
  const s = next();
  sql(`insert into settlements(id,trip_id,created_by,created_at) values ('${s}','${t}','${owner}',clock_timestamp());` + list.map(([f, g, v]) => `insert into settlement_items(settlement_id,from_member_id,to_member_id,amount) values ('${s}','${m[f]}','${m[g]}',${v});`).join(''));
  run(owner, `select confirm_settlement('${s}','${owner}')`); return s;
}
const reopen = ({ t }) => sql(`update trips set status='active' where id='${t}'`);
const items = s => sql(`select coalesce(string_agg(amount::int||(case when is_cleared then '付清' else '未付' end)||(case when via_household then '日常' else '' end),',' order by amount desc),'') from settlement_items where settlement_id='${s}'`);
const dues = (u, who) => JSON.parse(run(u, 'select household_trip_dues()')).filter(d => d.member_id === who);
const left = (u, who, { t }) => { const d = dues(u, who).find(x => x.trip_id === t); return d ? d.left : 0; };
const settle = (u, o, amount, entries, trips, nid = next()) => `select settle_household('${o}',${amount},'2026-12-24',${J(entries)},'${nid}',${J(trips)})`;
const T = ({ t }, l, r = l, w = 0) => ({ trip_id: t, left: l, repaid: r, waived: w });
const entry = (u, amount, payer, other) => JSON.parse(run(u, `select save_household_entry(${J({ kind: 'out', entry_date: '2026-12-05', category: '其他', title: 'ZZ日用', amount, payer_member_id: payer, split_mode: 'lend', scope: 'home', shares: [{ member_id: payer, amount: 0 }, { member_id: other, amount }] })})`)).id;

(async () => {
  fresh(); run(A, 'select ensure_household()');
  const who = name => sql(`select m.id from household_members m join households h on h.id=m.household_id where m.name='${name}' and h.owner_id='${A}'`), a = who('甲'), mei = who('小美'), ming = who('小明');
  const code = run(A, `select create_household_invite('${mei}')`);
  ok('小美加入日常', run(B, `select accept_household_invite('${code}')`), 't');

  console.log('— 認人、還差多少');
  const X = trip(100);
  ok('053：兩個人都沒有份就不列', dues(A, mei), []);
  { const e = next(); sql(`insert into expenses(id,trip_id,payer_member_id,title,expense_date,twd_amount,twd_pending,payment_method,created_by) values ('${e}','${X.t}','${X.m[0]}','ZZ','2026-12-02',100,false,'cash','${A}');
      insert into expense_splits(expense_id,member_id,is_participating) values ('${e}','${X.m[0]}',true),('${e}','${X.m[1]}',true)`); }
  ok('還沒結算：列出來但沒有金額', dues(A, mei).map(d => [d.name, d.left]), [['ZZ100', null]]);
  const s1 = settleTrip(X, [[1, 0, 8949], [2, 0, 500]]);
  ok('結算後：小美要還 8,949，小明要還 500', [left(A, mei, X), left(A, ming, X)], [8949, 500]);
  ok('小美沒加入這一趟：她的日常看不到這一趟', dues(B, a), []);
  ok('外人叫不出任何東西', run(D, 'select household_trip_dues()'), '[]');
  sql(`update trip_members set user_id='${B}' where id='${X.m[1]}'`);
  ok('小美加入這一趟之後：同一個數字，正負相反', left(B, a, X), -8949);

  console.log('— 一起結');
  const e1 = entry(A, 1000, a, mei), e2 = entry(B, 300, mei, a);
  const nid = next(), one = settle(A, mei, 9649, [{ entry_id: e1, left: 1000, repaid: 1000, waived: 0 }, { entry_id: e2, left: 300, repaid: 300, waived: 0 }], [T(X, 8949)], nid);
  ok('加總對不上就整次不成立', [/HH003|sum mismatch/.test(err(A, one.replace(',9649,', ',9650,'))), items(s1), +sql(`select count(*) from household_settlement_trips`)], [true, '8949未付,500未付', 0]);
  ok('畫面上的數字過期就擋下', /changed/.test(err(A, settle(A, mei, 8900, [], [T(X, 8900)]))));
  run(A, one);
  ok('一次轉帳：日常兩筆還清、行程小美那筆標成付清，小明那筆不動', [sql(`select string_agg((amount-repaid-waived)::text,',' ) from household_shares where amount>0`), items(s1), left(A, mei, X), left(A, ming, X)], ['0,0', '8949付清日常,500未付', 0, 500]);
  run(A, one); ok('同一次送兩遍：只算一次', +sql(`select sum(repaid) from household_settlement_trips`), 8949);
  ok('換一個編號再按一次：擋下', /changed/.test(err(B, settle(B, a, -8949, [], [T(X, -8949)]))));
  ok('結清紀錄兩個人都看得到是哪一趟，外人 0 筆', [A, B, D].map(u => +run(u, 'select count(*) from household_settlement_trips')), [1, 1, 0]);
  ok('不算進「這個月實際付了」：日常的帳沒有多一筆', +sql('select count(*) from household_entries'), 2);

  console.log('— 結過之後又改了帳、重新結算');
  reopen(X); ok('重新打開：還沒結算，但記得付過 8,949', dues(A, mei).map(d => [d.left, d.paid]), [[null, 8949]]);
  let s = settleTrip(X, [[1, 0, 8949], [2, 0, 500]]);
  ok('金額沒變：不再要一次，行程那邊自動標付清', [left(A, mei, X), items(s)], [0, '8949付清日常,500未付']);
  reopen(X); s = settleTrip(X, [[1, 0, 9000], [2, 0, 500]]);
  ok('變多 51：只剩 51 回到日常', [left(A, mei, X), left(B, a, X), items(s)], [51, -51, '9000付清日常,500未付']);
  ok('行程頁說得出來：付過 8,949、還差 51', JSON.parse(run(A, `select trip_household_paid('${X.t}')`)).map(x => [Math.abs(x.paid), Math.abs(x.left), x.from === X.m[1] ? x.left > 0 : x.left < 0]), [[8949, 51, true]]);
  reopen(X); s = settleTrip(X, [[1, 0, 8000]]);
  ok('變少：多付的 949 換甲要還小美', left(A, mei, X), -949);
  reopen(X); s = settleTrip(X, [[1, 2, 9000]]);
  ok('重算後改成小美要給小明：付過甲的 8,949 要拿得回來', [left(A, mei, X), items(s)], [-8949, '9000未付']);
  reopen(X); s = settleTrip(X, [[1, 0, 9000]]);
  run(B, settle(B, a, -51, [], [T(X, -51)])); ok('小美自己把差的 51 結掉', [left(A, mei, X), left(B, a, X)], [0, 0]);
  reopen(X); s = settleTrip(X, [[1, 0, 9000]]); ok('再重算一次一樣的：還是 0', left(A, mei, X), 0);

  console.log('— 改回還沒');
  const S = k => sql(`select h.id from household_settlements h join household_settlement_trips x on x.settlement_id=h.id where x.repaid=${k}`);
  run(B, `select undo_household_settlement('${S(51)}')`); ok('改回後那 51 回來，行程還是標付清（前一次還在）', [left(A, mei, X), items(s)], [51, '9000付清日常']);
  run(A, `select undo_household_settlement('${S(8949)}')`); ok('全部改回：整筆 9,000 回到還沒，日常兩筆也回來', [left(A, mei, X), items(s), sql(`select sum(repaid) from household_shares`), +sql(`select count(*) from settlement_items where via_household`)], [9000, '9000未付', '0', 0]);

  console.log('— 只結一邊');
  run(A, settle(A, mei, 700, [{ entry_id: e1, left: 1000, repaid: 1000, waived: 0 }, { entry_id: e2, left: 300, repaid: 300, waived: 0 }], [])); ok('只結日常：旅遊那 9,000 不動', [left(A, mei, X), items(s)], [9000, '9000未付']);
  run(A, `select clear_settlement_item(id) from settlement_items where settlement_id='${s}'`); ok('在行程裡標付清：日常就不再列', [left(A, mei, X), dues(A, mei).length], [0, 0]);
  reopen(X); s = settleTrip(X, [[1, 0, 9120]]); ok('在行程裡標過付清、又重算多 120：日常只列 120', dues(A, mei).map(d => [d.left, d.paid]), [[120, 9000]]);
  run(A, `select clear_settlement_item(id) from settlement_items where settlement_id='${s}'`); reopen(X); s = settleTrip(X, [[1, 0, 9150]]);
  ok('每次重算都標一次：只看最近那次，不會越加越多', left(A, mei, X), 30);
  run(A, settle(A, mei, 30, [], [T(X, 30)])); reopen(X); s = settleTrip(X, [[1, 0, 9160]]); ok('先在行程標過、再用日常結差額、又重算：只差 10', left(A, mei, X), 10);

  console.log('— 零頭、還一部分、互相抵掉');
  const Y = trip(200), y1 = settleTrip(Y, [[1, 0, 1003]]);
  ok('欠錢的人不能自己說 503 不用補', /waive only/.test(err(B, settle(B, a, -500, [], [T(Y, -1003, -500, -503)]))) || /changed/.test(err(B, settle(B, a, -500, [], [T(Y, -1003, -500, -503)]))));
  sql(`update trip_members set user_id='${B}' where id='${Y.m[1]}'`);
  ok('（加入之後再試）欠錢的人不能自己說 503 不用補', /waive only/.test(err(B, settle(B, a, -500, [], [T(Y, -1003, -500, -503)]))));
  run(A, settle(A, mei, 400, [], [T(Y, 1003, 400)])); ok('先還 400：還差 603，而且行程那邊不會再出現全額', [left(A, mei, Y), items(y1)], [603, '1003付清日常']);
  run(A, settle(A, mei, 600, [], [T(Y, 603, 600, 3)])); ok('3 元不用補：結清', left(A, mei, Y), 0);
  const Z = trip(300), z1 = settleTrip(Z, [[0, 1, 700]]), e3 = entry(A, 700, a, mei);
  run(A, settle(A, mei, 0, [{ entry_id: e3, left: 700, repaid: 700, waived: 0 }], [T(Z, -700)])); ok('日常 700 跟旅遊 700 互相抵掉：轉帳 0 元、兩邊都清', [left(A, mei, Z), items(z1), +sql('select count(*) from household_settlements where amount=0')], [0, '700付清日常', 1]);

  console.log('— 副卡帳單、開始記日常之前的旅遊');
  const K = trip(400, { kind: 'statement' }); settleTrip(K, [[1, 0, 860]]);
  ok('副卡帳單也列；小美沒連副卡就看不到', [left(A, mei, K), left(B, a, K)], [860, 0]);
  sql(`update people set account_id='${B}' where id='${id(12)}'`); ok('小美連了副卡：看得到，但不是行程頁', dues(B, a).filter(d => d.trip_id === K.t).map(d => [d.left, d.mine]), [[-860, false]]);
  run(B, settle(B, a, -860, [], [T(K, -860)])); ok('一起結之後，她的副卡頁也顯示付清', JSON.parse(run(B, 'select my_card_books()'))[0].months.map(m => [m.paid, m.left]), [[true, 0]]);
  /* 小美自己的主卡：她付的，小明刷了 500。這份帳單知不知道哪一位是甲都一樣，不能算成欠甲的 */
  sql(`update trips set start_date='2026-11-01' where id='${K.t}'; update people set account_id=null where id='${id(12)}'`);   //  同一張卡同一天只能有一份帳單
  const C = trip(410, { kind: 'statement' }); settleTrip(C, [[2, 1, 500]]);
  for (const [what, m] of [['標著甲', `'${C.m[0]}'`], ['空著', 'null']]) { sql(`update trips set owner_member_id=${m} where id='${C.t}'`);
    ok(`家人的主卡帳單（自己那一欄${what}）：甲這邊都是 0`, [left(A, mei, C), left(A, ming, C)], [0, 0]); }
  sql(`update trips set owner_member_id='${C.m[1]}' where id='${C.t}'`); ok('（對照）標成主卡人小美就會錯：小明變成欠甲 500，所以前端不標', left(A, ming, C), 500);
  sql(`update people set account_id='${B}' where id='${id(12)}'`);
  const O = trip(500); const o1 = settleTrip(O, [[1, 0, 32000]]); sql(`update settlements set settled_at='2023-05-01' where id='${o1}'`);
  ok('開始記日常之前就結算的：標成 old，畫面不先算進去', dues(A, mei).filter(d => d.trip_id === O.t).map(d => d.old), [true]);

  console.log('— 認錯人');
  const W = trip(600); sql(`update trip_members set user_id='${D}' where id='${W.m[1]}'`); settleTrip(W, [[1, 0, 77]]);
  ok('行程裡那位連的是別的帳號：不當作同一個小美', left(A, mei, W), 0);
  ok('拿別人的行程來結：擋下', /changed/.test(err(D, settle(D, mei, 9, [], [T(X, 9)]))) || /not yours/.test(err(D, settle(D, mei, 9, [], [T(X, 9)]))));
  const V = trip(700); settleTrip(V, [[1, 0, 55]]); ok('小美看不到的行程，她也不能拿來結', /changed/.test(err(B, settle(B, a, -55, [], [T(V, -55)]))));
  ok('內部函式叫不到', ['household_trip_state(null,null,null)', 'household_trip_visible(null)', 'household_trip_member(null,null)'].map(f => /permission denied/.test(err(A, `select ${f}`))), [true, true, true]);
  ok('沒登入的人叫不到', /permission denied/.test((() => { try { sql(`begin; set local role anon; select household_trip_dues(); commit;`); return ''; } catch (e) { return e.message; } })()));
  ok('不能自己寫那張表', /permission denied/.test(err(A, `delete from household_settlement_trips`)));

  console.log('— 兩支手機同時按');
  const Q = trip(800); sql(`update trip_members set user_id='${B}' where id='${Q.m[1]}'`); let q = settleTrip(Q, [[1, 0, 600]]);
  let R = await Promise.all([later(A, settle(A, mei, 600, [], [T(Q, 600)])), later(B, settle(B, a, -600, [], [T(Q, -600)]))]);
  ok('兩邊同時結：只成立一次', [R.filter(x => x.ok).length, left(A, mei, Q)], [1, 0]);
  const Q2 = trip(810); q = settleTrip(Q2, [[1, 0, 600]]);
  const p1 = later(A, `update settlement_items set is_cleared=true, cleared_at=now() where settlement_id='${q}'; select pg_sleep(1)`); await sleep(300);
  R = await Promise.all([p1, later(A, settle(A, mei, 600, [], [T(Q2, 600)]))]);
  ok('行程那邊正在標付清、日常同時結：後到的擋下，不會付兩次', [R[0].ok, R[1].ok, items(q)], [true, false, '600付清']);
  const Q3 = trip(820); q = settleTrip(Q3, [[1, 0, 600]]); reopen(Q3); const d3 = next();
  sql(`insert into settlements(id,trip_id,created_by,created_at) values ('${d3}','${Q3.t}','${A}',clock_timestamp()); insert into settlement_items(settlement_id,from_member_id,to_member_id,amount) values ('${d3}','${Q3.m[1]}','${Q3.m[0]}',650)`);
  const p2 = later(A, `select confirm_settlement('${d3}','${A}'); select pg_sleep(1)`); await sleep(300);
  R = await Promise.all([p2, later(A, settle(A, mei, 600, [], [T(Q3, 600)]))]);
  ok('正在重新結算、日常拿舊金額來結：擋下', [R[0].ok, R[1].ok, left(A, mei, Q3)], [true, false, 650]);

  console.log('— 刪行程、拿掉家人、解除');
  const N = trip(900); settleTrip(N, [[1, 0, 1234]]); run(A, settle(A, mei, 1234, [], [T(N, 1234)]));
  run(A, `delete from settlements where trip_id='${N.t}' returning id`); ok('有結過的行程照樣刪得掉（1 列）', +run(A, `with d as (delete from trips where id='${N.t}' returning 1) select count(*) from d`), 1);
  ok('刪掉之後，結清紀錄還說得出是哪一趟', sql(`select name||' '||repaid from household_settlement_trips where trip_id is null`), 'ZZ900 1234');
  run(A, `select undo_household_settlement('${sql('select settlement_id from household_settlement_trips where trip_id is null')}')`); ok('行程刪了也改得回去', +sql('select count(*) from household_settlement_trips where trip_id is null'), 0);
  const G = trip(910); settleTrip(G, [[2, 0, 90]]); run(A, settle(A, ming, 590, [], [T(G, 90), T((() => { const g = trip(920); settleTrip(g, [[2, 0, 500]]); return g; })(), 500)]));
  ok('只結過旅遊的家人：拿不掉，說得出原因', /member in use/.test(err(A, `select remove_household_member('${ming}')`)));
  const before = left(A, mei, X); run(A, `select unlink_household_member('${mei}')`);
  ok('解除小美：甲這邊的帳和紀錄都還在', [left(A, mei, X), +run(A, 'select count(*) from household_settlement_trips') > 0], [before, true]);
  ok('解除之後小美看不到那些結清紀錄', +run(B, 'select count(*) from household_settlement_trips'), 0);

  console.log('— 小美跟沒帳號的小明結過，再解除：各走各的，金額對得起來');
  fresh(); run(A, 'select ensure_household()'); { const a = who('甲'), mei = who('小美'), ming = who('小明'); run(B, `select accept_household_invite('${run(A, `select create_household_invite('${mei}')`)}')`);
    const P = trip(100); sql(`update trip_members set user_id='${B}' where id='${P.m[1]}'`); settleTrip(P, [[2, 1, 400]]);
    const both = JSON.parse(run(B, `select save_household_entry(${J({ kind: 'out', entry_date: '2026-12-05', title: 'ZZ三人', amount: 300, payer_member_id: mei, split_mode: 'split', scope: 'home', shares: [mei, a, ming].map(m => ({ member_id: m, amount: 100 })) })})`)).id;
    run(B, settle(B, ming, 500, [{ entry_id: both, left: 100, repaid: 100, waived: 0 }], [T(P, 400)])); run(A, `select unlink_household_member('${mei}')`);
    ok('小美那邊留著旅遊 400 的紀錄', run(B, `select s.amount||' '||x.name||' '||x.repaid*x.dir from household_settlements s join household_settlement_trips x on x.settlement_id=s.id`), '400 ZZ100 400');
    ok('另一張只剩日常 100', sql(`select amount from household_settlements s where exists (select 1 from household_settlement_items i where i.settlement_id=s.id)`), '100');
    const nm = sql(`select m.id from household_members m join households h on h.id=m.household_id where h.owner_id='${B}' and m.name='小明'`); ok('那一趟不會因為解除又冒出來要一次', left(B, nm, P), 0); }

  console.log('— 審查找到的：手動付清後改成沒有、解除後的差額、名單上兩列同一人、同時按');
  fresh(); run(A, 'select ensure_household()'); { const a = who('甲'), mei = who('小美'), ming = who('小明');
    run(B, `select accept_household_invite('${run(A, `select create_household_invite('${mei}')`)}')`);
    const tick = s => run(A, `update settlement_items set is_cleared=true, cleared_at=now() where settlement_id='${s}' returning id`);
    const Y = trip(100); tick(settleTrip(Y, [[1, 0, 1000]])); reopen(Y); settleTrip(Y, []); ok('行程裡付清過、重算後沒有這筆：甲要還 1000', left(A, mei, Y), -1000);
    reopen(Y); settleTrip(Y, [[1, 2, 1000]]); ok('改成付給小明：付給甲的 1000 要還', left(A, mei, Y), -1000);
    const Z = trip(200); tick(settleTrip(Z, [[1, 0, 1000]])); ok('付清之後沒改帳：不差', left(A, mei, Z), 0);

    // 三個人看到的都是同一趟：甲開的，小美用帳號加入
    const P = trip(300); sql(`update trip_members set user_id='${B}' where id='${P.m[1]}'`); settleTrip(P, [[1, 0, 1000]]);
    run(A, settle(A, mei, 600, [], [T(P, 1000, 600)]));
    // 別人（D）開的，甲和小美都加入
    const O = trip(400); settleTrip(O, [[1, 0, 700]]); sql(`update people set account_id=null where id in ('${id(11)}','${id(12)}')`);
    sql(`update trip_members set user_id='${B}', person_id=null where id='${O.m[1]}'; update trip_members set user_id='${A}', person_id=null where id='${O.m[0]}'; update trips set owner_id='${D}', owner_member_id='${O.m[2]}' where id='${O.t}'`);
    run(A, settle(A, mei, 300, [], [T(O, 700, 300)]));
    run(A, `select unlink_household_member('${mei}')`);
    ok('解除後，還差的 400 兩邊的日常都看得到', [left(A, mei, P), dues(B, sql(`select m.id from household_members m join households h on h.id=m.household_id where h.owner_id='${B}' and m.name='甲'`)).filter(d => d.trip_id === P.t).map(d => [d.left, d.old])], [400, [[-400, false]]]);
    const ja = sql(`select m.id from household_members m join households h on h.id=m.household_id where h.owner_id='${B}' and m.name='甲'`);
    ok('別人開的那趟也認得出來', [left(A, mei, O), left(B, ja, O)], [400, -400]);
    ok('還有差額的人拿不掉', /member in use/.test(err(B, `select remove_household_member('${ja}')`)));
    reopen(P); settleTrip(P, [[1, 0, 1500]]); ok('解除後重新結算：兩邊都只差 900', [left(A, mei, P), left(B, ja, P)], [900, -900]);
    run(B, settle(B, ja, -900, [], [T(P, -900)])); ok('小美那邊結得掉，甲那邊也跟著沒了', [left(A, mei, P), left(B, ja, P)], [0, 0]);
    ok('留的那一列沒有權限：小美看不到甲的家', +run(B, `select count(*) from household_members where id='${a}'`), 0);

    // 用新的一列再加入：同一趟不可以算兩次
    sql(`insert into household_members(household_id,name) select household_id,'小美二' from household_members where id='${a}'`);
    const m2 = who('小美二'); run(B, `select accept_household_invite('${run(A, `select create_household_invite('${m2}')`)}')`);
    ok('名單上兩列都是小美：只算在有帳號的那一列', [dues(A, mei).map(d => d.trip_id).filter(t => dues(A, m2).some(d => d.trip_id === t)), left(A, mei, O), left(A, m2, O)], [[], 0, 400]);
    ok('小美那邊也只有一筆', dues(B, a).filter(d => d.trip_id === O.t).length, 1);

    let bad40 = 0; for (let k = 0; k < 12; k++) { const g = trip(1000 + k * 10); sql(`update trip_members set user_id='${B}' where id='${g.m[1]}'`); settleTrip(g, [[1, 0, 500]]); run(A, settle(A, m2, 200, [], [T(g, 500, 200)]));
      const s = sql(`select settlement_id from household_settlement_trips where trip_id='${g.t}'`);
      const r = await Promise.all([later(A, `delete from trips where id='${g.t}'`), later(B, `select undo_household_settlement('${s}')`)]); if (r.some(x => !x.ok)) bad40++; }
    ok('刪行程和改回還沒同時按 12 次：不會互卡', bad40, 0); }

  console.log('— 第二輪審查找到的：兩列都解除、手動標過的人拿得掉、解除後加入別人的家');
  { const link = m => run(B, `select accept_household_invite('${run(A, `select create_household_invite('${m}')`)}')`), off = m => run(A, `select unlink_household_member('${m}')`);
    fresh(); run(A, 'select ensure_household()'); const mei = who('小美'), ming = who('小明'), a = who('甲');
    const P = trip(100); settleTrip(P, [[1, 0, 700]]); link(mei); off(mei);
    sql(`insert into household_members(id,household_id,name) select '${id(1)}',household_id,'小美二' from household_members where id='${a}'`); const m2 = id(1); link(m2); off(m2);
    sql(`update people set account_id=null where id='${id(12)}'`);
    ok('兩列都解除、只連通訊錄的那一趟：還是算得到一次', left(A, mei, P) + left(A, m2, P), 700);
    const Q = trip(200); sql(`update trip_members set user_id='${B}' where id='${Q.m[1]}'`); settleTrip(Q, [[1, 0, 90]]); ok('用帳號加入的那一趟：只算一次', left(A, mei, Q) + left(A, m2, Q), 90);

    const G = trip(300), g = settleTrip(G, [[2, 0, 1000]]); run(A, `update settlement_items set is_cleared=true where settlement_id='${g}' returning id`); reopen(G); settleTrip(G, [[2, 0, 1200]]);
    ok('只在行程裡標過付清、日常沒帳的人：拿得掉', err(A, `select remove_household_member('${ming}')`), '');

    fresh(); run(A, 'select ensure_household()'); const mb = who('小美'), aa = who('甲'); link(mb);
    const R = trip(400); sql(`update trip_members set user_id='${B}' where id='${R.m[1]}'`); settleTrip(R, [[1, 0, 1000]]); run(A, settle(A, mb, 1000, [], [T(R, 1000)])); off(mb);
    run(D, 'select ensure_household()'); sql(`insert into household_members(household_id,name) select id,'小美' from households where owner_id='${D}'`);
    const slot = sql(`select m.id from household_members m join households h on h.id=m.household_id where h.owner_id='${D}' and m.name='小美'`);
    ok('解除後加入丁的家', run(B, `select accept_household_invite('${run(D, `select create_household_invite('${slot}')`)}')`), 't');
    reopen(R); settleTrip(R, [[1, 0, 1500]]); const ja = sql(`select m.id from household_members m join households h on h.id=m.household_id where h.owner_id='${D}' and m.known_user_id='${A}'`);
    ok('那一趟的差額兩邊都看得到', [left(A, mb, R), left(B, ja, R)], [500, -500]);
    run(B, settle(B, ja, -500, [], [T(R, -500)])); ok('小美在丁的家也結得掉', [left(A, mb, R), left(B, ja, R)], [0, 0]);
    ok('丁看不到那一趟', JSON.parse(run(D, 'select household_trip_dues()')).length, 0); }

  console.log(bad ? `${bad}／${n} 項沒過` : `全部通過（${n} 項）`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error('✗ 走到一半：' + e.message); process.exit(2); });
