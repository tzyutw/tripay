/* 060 的實跑測試：代購件存得進去、名字只有該看的人看得到、沒同行的人欠多少、收過的要退、付清後只轉差額。
 * 用法：先開 /tmp/pg（埠 5544）跑過 過夜/工具/mkdb.sh，再 node supabase/tests/060_代購.cjs
 * 從資料庫 t 複製一份 tz_proxy 來用，不連任何正式或測試資料庫。
 * 甲開行程；乙＝小美，有帳號、在同一趟；丙＝小明，沒有帳號；丁是外人。阿姨是小美通訊錄裡沒同行的人。 */
const { spawnSync } = require('child_process');
const DB = 'tz_proxy', PG = d => ['-h', '/tmp/pg', '-p', '5544', '-U', 'postgres', '-d', d, '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const sql = (q, d = DB) => { const r = spawnSync('psql', PG(d), { input: q, encoding: 'utf8', maxBuffer: 1 << 26 }); if (r.status) throw new Error(r.stderr.trim().slice(0, 600)); return r.stdout.trim(); };
const as = (u, q) => `begin; set local role ${u ? 'authenticated' : 'anon'}; set local request.jwt.claims='${JSON.stringify(u ? { sub: u, role: 'authenticated' } : { role: 'anon' })}'; ${q}; commit;`;
const run = (u, q) => sql(as(u, q)).split('\n').pop();
const err = (u, q) => { try { run(u, q); return ''; } catch (e) { return (e.message.match(/ERROR:\s+(.*)/) || [, e.message])[1]; } };
let bad = 0, n = 0;
const ok = (m, got, want = true) => { n++; const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { bad++; console.log(`✗ ${m}　得到 ${g}　應為 ${w}`); } else console.log(`✓ ${m}`); };
const id = k => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`, J = x => `'${JSON.stringify(x)}'::jsonb`;
const [A, B, D] = [1, 2, 4].map(id); let seq = 7000; const next = () => id(++seq);
const T = id(100), [m1, m2, m3] = [101, 102, 103].map(id), AUNT = id(21), UNCLE = id(22), PAL = id(23);

sql(`drop database if exists ${DB}`, 'postgres'); sql(`create database ${DB} template t`, 'postgres');
sql(`truncate auth.users, profiles, audit_log cascade; insert into auth.users(id,email) values ('${A}','a@x.test'),('${B}','b@x.test'),('${D}','d@x.test') on conflict do nothing;
     insert into profiles(id,display_name) values ('${A}','甲'),('${B}','小美'),('${D}','丁') on conflict (id) do update set display_name=excluded.display_name;
     insert into people(id,owner_id,name,emoji) values ('${id(11)}','${A}','甲','🐵'),('${id(12)}','${A}','小美','🐱'),('${id(13)}','${A}','小明',''),
       ('${AUNT}','${B}','阿姨👨‍👩‍👧',''),('${UNCLE}','${B}','舅舅','🐻'),('${PAL}','${A}','甲的朋友','');`);
run(A, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,kind) values ('${T}','${A}','ZZ東京','JPY','2026-12-01','2026-12-05','active','trip') returning id`);
run(A, `insert into trip_members(id,trip_id,name,emoji,sort_order,person_id) values ('${m1}','${T}','甲','🐵',0,'${id(11)}'),('${m2}','${T}','小美','🐱',1,'${id(12)}'),('${m3}','${T}','小明','',2,'${id(13)}') returning id`);
run(A, `update trips set owner_member_id='${m1}' where id='${T}' returning id`);
sql(`update trip_members set user_id='${B}' where id='${m2}'`);

/* 存一筆。f：foreign、twd、payer、type、ind、splits；px 不給＝舊版 App 的呼叫法 */
const T2 = id(200), other = id(201);
run(B, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,kind) values ('${T2}','${B}','ZZ別趟','JPY','2026-12-01','2026-12-05','active','trip') returning id`);
run(B, `insert into trip_members(id,trip_id,name,sort_order) values ('${other}','${T2}','小美',0) returning id`);
const SEQ = {};
function save(u, e, f, px, create = false) {
  const row = { trip_id: T, payer_member_id: f.payer || m1, title: f.title || 'ZZ藥妝', category_emoji: '💊', category_emoji_manual: false, foreign_pending: f.f == null, expense_date: '2026-12-02', foreign_amount: f.f ?? null, twd_amount: f.t ?? null, twd_pending: f.t == null,
    split_fill_currency: 'TWD', twd_from_rate: false, payment_method: 'cash', expense_type: f.type || 'shared', individual_member_id: f.ind || null, settled_on_spot: !!f.spot, is_sponsor: false };
  const sp = [m1, m2, m3].map(m => ({ member_id: m, is_participating: true, split_pending: false }));
  SEQ[e] = (SEQ[e] || 0) + 1;
  const v = create ? 'null' : `(select version from expenses where id='${e}')`;
  return `select save_expense('${e}',${J(row)},${J(sp)},${create},'${id(9000 + (u === A ? 1 : 2))}',${SEQ[e]},${v}${px ? ',p_proxies=>' + J(px) : ''})`;
}
const it = (o = {}) => ({ id: next(), buyer_member_id: null, for_member_id: null, outside: false, amount_foreign: null, amount_twd: null, cash: false, ...o });
const px = e => sql(`select coalesce(string_agg(id||'|'||coalesce(buyer_member_id::text,'-')||'|'||coalesce(for_member_id::text,'-')||'|'||outside||'|'||coalesce(amount_foreign::text,'-')||'|'||cash,';' order by sort_order),'') from expense_proxy_items where expense_id='${e}'`);
const shares = e => sql(`select string_agg(coalesce(s.twd::text,'?'),',' order by i.sort_order) from proxy_shares('${e}') s join expense_proxy_items i on i.id=s.item_id`);
const dues = u => JSON.parse(run(u, 'select my_proxy_dues()')).map(d => [d.name, d.left]);
const raw = u => JSON.parse(run(u, 'select my_proxy_dues()'));
const names = u => run(u, `select count(*) from expense_proxy_names`);
const pay = (u, person, amount, items, nid = next()) => `select settle_proxy('${person}',${amount},'2026-12-20',${J(items)},'${nid}')`;

console.log('— 存');
const E1 = next(), a = it({ buyer_member_id: m2, outside: true, person_id: AUNT, amount_foreign: 3000 });
ok('空著也存得進去', JSON.parse(run(A, save(A, E1, { f: 10000, t: 2100 }, [it()], true))).status, 'saved');
ok('小美把那一件改成幫阿姨買的 ¥3,000', JSON.parse(run(B, save(B, E1, { f: 10000, t: 2100 }, [a]))).status, 'saved');
ok('那一件 = 630', shares(E1), '630');
const before = px(E1);
ok('舊版 App 改標題：代購件一件都沒動', [JSON.parse(run(A, save(A, E1, { f: 10000, t: 2100, title: 'ZZ改名' }))).status, px(E1) === before], ['saved', true]);
ok('舊版 App 把總額改得比代購還小：擋下', err(A, save(A, E1, { f: 2000, t: 400 })), 'proxy_over');
ok('加起來超過整筆：擋下', err(A, save(A, E1, { f: 10000, t: 2100 }, [{ ...a, person_id: undefined, amount_foreign: 6000 }, it({ amount_foreign: 4001 })])), 'proxy_over');
ok('剛好等於整筆：可以', err(A, save(A, E1, { f: 10000, t: 2100 }, [{ ...a, person_id: undefined, amount_foreign: 6000 }, it({ amount_foreign: 4000 })])), '');
run(A, save(A, E1, { f: 10000, t: 2100 }, [{ ...a, person_id: undefined }]));
ok('沒有外幣總額卻填了外幣件：擋下', err(A, save(A, next(), { t: 2100 }, [it({ amount_foreign: 100 })], true)), 'proxy_no_total');
ok('當場結清、個人消費不能有代購', [err(A, save(A, next(), { t: 100, spot: true }, [it()], true)), err(A, save(A, next(), { t: 100, type: 'personal' }, [it()], true))], ['proxy_conflict', 'proxy_conflict']);
ok('不是這趟的成員：擋下', err(A, save(A, next(), { t: 100 }, [it({ buyer_member_id: other })], true)), 'member_not_in_trip');
ok('拿別筆的件來改：擋下', err(A, save(A, next(), { t: 100 }, [{ ...it(), id: a.id }], true)), 'bad_proxies');
ok('失敗的那幾次什麼都沒留下', sql(`select count(*) from expenses`), '1');
const ver = () => sql(`select version from expenses where id='${E1}'`), v0 = ver();
run(A, save(A, E1, { f: 10000, t: 2100 }, [{ ...a, person_id: undefined }])); ok('一模一樣再存一次：版本不變', ver(), v0);
run(A, save(A, E1, { f: 10000, t: 2100 }, [{ ...a, person_id: undefined, amount_foreign: 2999 }])); ok('只改代購：版本會變', ver() !== v0);
run(A, save(A, E1, { f: 10000, t: 2100 }, [{ ...a, person_id: undefined }]));

console.log('— 名字');
ok('小美看得到，甲看得到 0 筆，外人 0 筆', [names(B), names(A), names(D)], ['1', '0', '0']);
ok('甲讀得到那一件、知道是幫別人買的', run(A, `select outside from expense_proxy_items where expense_id='${E1}'`), 't');
ok('外人連件都讀不到', run(D, 'select count(*) from expense_proxy_items'), '0');
ok('沒登入的人讀不到', [err(null, 'select count(*) from expense_proxy_names') !== '', err(null, 'select my_proxy_dues()') !== ''], [true, true]);
ok('不能繞過函式自己寫', [err(B, `insert into expense_proxy_items(id,expense_id) values ('${next()}','${E1}')`), err(B, `update expense_proxy_names set name='x'`), err(B, `delete from proxy_payments`)].map(x => /permission denied/.test(x)), [true, true, true]);
ok('內部函式叫不到', ['proxy_dues()', `proxy_shares('${E1}')`, `expense_proxy_json('${E1}')`].map(f => /permission denied/.test(err(B, `select * from ${f}`))), [true, true, true]);
run(A, save(A, E1, { f: 10000, t: 2100 }, [{ ...a, person_id: undefined, buyer_member_id: m1 }]));
ok('甲把「誰幫的」改成自己：還是看不到名字，小美還看得到', [names(A), names(B), raw(A).length], ['0', '1', 0]);
run(A, save(A, E1, { f: 10000, t: 2100 }, [{ ...a, person_id: undefined }]));
ok('改回來，名字還在', [names(B), dues(B)], ['1', [['阿姨👨‍👩‍👧', 630]]]);
ok('拿名單一個一個猜：猜中、猜錯回的都一樣', [AUNT, UNCLE].map(g => err(A, save(A, E1, { f: 10000, t: 2100 }, [{ ...a, person_id: g }]))), ['proxy_person', 'proxy_person']);
run(A, `update trips set owner_member_id='${m2}' where id='${T}' returning id`);
ok('開行程的人把「我是誰」改成小美：還是看不到名字、也收不到小美的錢', [names(A), raw(A).length, dues(B)], ['0', 0, [['阿姨👨‍👩‍👧', 630]]]);
run(A, `update trips set owner_member_id='${m1}' where id='${T}' returning id`);
sql(`update trip_members set user_id='${D}' where id='${m2}'`);
ok('小美那一位換成別的帳號：新帳號看不到名字', [names(D), raw(D).length], ['0', 0]);
run(A, `update trips set owner_member_id='${m2}' where id='${T}' returning id`); sql(`update trip_members set user_id=null where id='${m2}'`);
ok('小美移出、開行程的人頂上去：也看不到', [names(A), raw(A).length], ['0', 0]);
sql(`update trip_members set user_id='${B}' where id='${m2}'`); run(A, `update trips set owner_member_id='${m1}' where id='${T}' returning id`);
ok('別人的通訊錄不能挑', err(A, save(A, E1, { f: 10000, t: 2100 }, [{ ...a, person_id: UNCLE }])), 'proxy_person');
{ const old = sql(`select version from expenses where id='${E1}'`); run(B, save(B, E1, { f: 10000, t: 2100, title: 'ZZ小美改的' }));
  const c = run(A, save(A, E1, { f: 10000, t: 2100 }).replace(/\(select version[^)]*\)/, old)); ok('衝突時回的那一包有代購件、沒有名字', [JSON.parse(c).status, JSON.parse(c).current?.expense_proxy_items?.length, /阿姨/.test(c)], ['conflict', 1, false]); }
ok('操作紀錄有代購件、沒有名字', [Number(sql(`select count(*) from audit_log where table_name='expense_proxy_items'`)) > 0, sql(`select count(*) from audit_log where old_row::text||new_row::text like '%阿姨%'`)], [true, '0']);
sql(`update trips set share_token='zzshare' where id='${T}'`);
const sh = run(null, `select get_shared_trip('zzshare')`); ok('分享頁有件、沒有名字、沒有通訊錄的人', [JSON.parse(sh).proxies.length, /阿姨/.test(sh), sh.includes(AUNT)], [1, false, false]);

console.log('— 收錢、退錢');
const S1 = next();
ok('畫面上的金額過期了：擋下', err(B, pay(B, AUNT, 600, [{ expense_id: E1, left: 600, repaid: 600 }])), 'changed');
ok('加總跟轉帳不一樣：擋下', err(B, pay(B, AUNT, 600, [{ expense_id: E1, left: 630, repaid: 630 }])), 'sum mismatch');
ok('甲不能替小美收', err(A, pay(A, AUNT, 630, [{ expense_id: E1, left: 630, repaid: 630 }])), 'changed');
run(B, pay(B, AUNT, 200, [{ expense_id: E1, left: 630, repaid: 200 }], S1)); ok('先收 200：剩 430', dues(B), [['阿姨👨‍👩‍👧', 430]]);
run(B, pay(B, AUNT, 200, [{ expense_id: E1, left: 630, repaid: 200 }], S1)); ok('同一次送兩遍：只算一次', dues(B), [['阿姨👨‍👩‍👧', 430]]);
run(B, pay(B, AUNT, 420, [{ expense_id: E1, left: 430, repaid: 420, waived: 10 }])); ok('收 420、10 元不用補：結清', dues(B), []);
run(A, save(A, E1, { f: 10000, t: 2100 }, [{ ...a, person_id: undefined, amount_foreign: 4000 }])); ok('改成 ¥4,000（840）：只補 210', dues(B), [['阿姨👨‍👩‍👧', 210]]);
run(A, save(A, E1, { f: 10000, t: 2100 }, [{ ...a, person_id: undefined, buyer_member_id: m1 }])); ok('改成甲幫的：小美收過的 620 要退', dues(B), [['阿姨👨‍👩‍👧', -620]]);
run(A, save(A, E1, { f: 10000, t: 2100 }, [])); ok('取消代購：620 要退', dues(B), [['阿姨👨‍👩‍👧', -620]]);
run(A, `update expenses set deleted_at=now() where id='${E1}' returning id`); ok('整筆刪掉：620 還是要退', dues(B), [['阿姨👨‍👩‍👧', -620]]);
sql(`delete from people where id='${AUNT}'`); ok('通訊錄刪掉這個人，錢還在', dues(B), [['阿姨👨‍👩‍👧', -620]]);
const S3 = next(); run(B, pay(B, AUNT, -620, [{ expense_id: E1, left: -620, repaid: -620 }], S3)); ok('退了 620：清掉', dues(B), []);
ok('別人不能改回還沒', err(A, `select undo_proxy_settlement('${S3}')`), 'not yours');
run(B, `select undo_proxy_settlement('${S3}')`); ok('改回還沒：又回來', dues(B), [['阿姨👨‍👩‍👧', -620]]);
ok('別人看不到收款紀錄', run(A, 'select count(*) from proxy_payments'), '0');

console.log('— 台幣未定、同一筆買兩件、當場收現金');
const E2 = next();
run(B, save(B, E2, { f: 10000, payer: m2 }, [it({ outside: true, person_id: UNCLE, amount_foreign: 1000 }), it({ outside: true, person_id: UNCLE, amount_foreign: 500 }), it({ outside: true, person_id: UNCLE, cash: true, amount_foreign: 800 })], true));
let u = raw(B).filter(d => d.name === '舅舅'); ok('台幣還沒有：一列、沒有金額、外幣 1,500', u.map(d => [d.left, d.foreign]), [[null, 1500]]);
ok('台幣沒有就不能收', err(B, pay(B, UNCLE, 0, [{ expense_id: E2, left: 0, repaid: 0 }])), 'changed');
run(B, save(B, E2, { f: 10000, t: 2100, payer: m2 })); ok('補上台幣：210＋105，現金那件不算', raw(B).filter(d => d.name === '舅舅').map(d => d.left), [315]);
const E3 = next(); run(A, save(A, E3, { t: 100 }, [it({ outside: true, person_id: PAL }), it({ for_member_id: m3 }), it()], true)); ok('都沒填金額：平分剩下的', shares(E3), '33,33,33');
run(A, save(A, E3, { t: 100 }, [it({ buyer_member_id: m2 })])); ok('別人幫的沒填：還不知道', shares(E3), '?');

console.log('— 跟日常合在一起');
run(B, 'select ensure_household()');
const H = sql(`select m.id from household_members m join households h on h.id=m.household_id where h.owner_id='${B}' and m.person_id='${UNCLE}'`);
ok('代購認得出日常的同一位', raw(B).filter(d => d.name === '舅舅').map(d => d.member_id), [H]);
const H1 = next(), hh = (amount, items) => `select settle_household('${H}',${amount},'2026-12-21','[]'::jsonb,'${H1}','[]'::jsonb,${J(items)})`;
ok('少帶 p_proxies 的舊呼叫還認得', err(B, `select settle_household('${H}',1,'2026-12-21','[]'::jsonb)`), 'no items');
run(B, hh(315, [{ expense_id: E2, person_id: UNCLE, left: 315, repaid: 315 }])); ok('一起結：清掉', raw(B).filter(d => d.name === '舅舅'), []);
ok('單獨改回還沒：擋下，要從日常那邊改', err(B, `select undo_proxy_settlement((select id from proxy_settlements where household_settlement_id='${H1}'))`), 'not yours');
run(B, `select undo_household_settlement('${H1}')`); ok('日常改回還沒：代購也回來', raw(B).filter(d => d.name === '舅舅').map(d => d.left), [315]);

const out = require('path').join(require('os').tmpdir(), `tz_proxy_${process.pid}.cjs`);
require('esbuild').buildSync({ entryPoints: [require('path').join(__dirname, '../functions/_shared/proxy.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out });
const { splitProxies, usesCarry, paidBefore } = require(out); require('fs').unlinkSync(out);
console.log('— 付清後只轉差額（日常那邊看到的）');
const st = (list, carries) => { const s = next(); sql(`insert into settlements(id,trip_id,created_by,created_at,carries) values ('${s}','${T}','${A}',clock_timestamp(),${carries});` + list.map(([f, g, v]) => `insert into settlement_items(settlement_id,from_member_id,to_member_id,amount) values ('${s}','${f}','${g}',${v});`).join('')); run(A, `select confirm_settlement('${s}','${A}')`); return s; };
const state = () => sql(`select times||'/'||coalesce(owed::text,'-') from household_trip_state('${T}','${m1}','${m2}')`), clear = s => sql(`update settlement_items set is_cleared=true, cleared_at=now() where settlement_id='${s}'`), again = () => sql(`update trips set status='active' where id='${T}'`);
const s1 = st([[m2, m1, 1000]], false); ok('第一次：小美要還 1,000', state(), '0/1000'); clear(s1); ok('付清', state(), '0/0');
again(); const s2 = st([[m2, m1, 210]], true); ok('只算差額的那一次：只要 210', state(), '0/210'); clear(s2); ok('差額也付清', state(), '0/0');
again(); st([[m1, m2, 50]], true); ok('又改，這次甲要還 50', state(), '0/-50');
again(); st([], true); ok('改回來：沒有差額', state(), '0/0');

again(); run(A, 'select ensure_household()');
const mei = sql(`select m.id from household_members m join households h on h.id=m.household_id where h.owner_id='${A}' and m.person_id='${id(12)}'`);
const q1 = st([[m2, m1, 1000]], false), H2 = next(), viaHome = (l, r, nid) => `select settle_household('${mei}',${r},'2026-12-22','[]'::jsonb,'${nid}',${J([{ trip_id: T, left: l, repaid: r }])})`;
ok('全額 1,000（沒有扣前面的）', sql(`select amount::int from settlement_items where settlement_id='${q1}'`), '1000');
const o1 = Number(state().split('/')[1]); run(A, viaHome(o1, o1 - 100, H2)); ok('在日常先付一部分，還差 100', state(), '1/100');
again(); st([[m2, m1, 210]], true); ok('之後補代購只轉差額 210：加上日常還差的 100', state(), '1/310');
run(A, viaHome(310, 310, next())); ok('一起付掉', state(), '2/0');

{ /* 另一趟，從頭走：行程裡付清 1,000 → 改帳重算全額 1,210、在日常付差的 210 → 才補代購，總共 1,420 */
  const T3 = id(300), [n1, n2] = [id(301), id(302)];
  run(A, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,kind) values ('${T3}','${A}','ZZ釜山','KRW','2026-12-01','2026-12-05','active','trip') returning id`);
  run(A, `insert into trip_members(id,trip_id,name,sort_order,person_id) values ('${n1}','${T3}','甲',0,'${id(11)}'),('${n2}','${T3}','小美',1,'${id(12)}') returning id`);
  run(A, `update trips set owner_member_id='${n1}' where id='${T3}' returning id`);
  const go = (v, carries) => { const x = next(); sql(`update trips set status='active' where id='${T3}'; insert into settlements(id,trip_id,created_by,created_at,carries) values ('${x}','${T3}','${A}',clock_timestamp(),${carries}); insert into settlement_items(settlement_id,from_member_id,to_member_id,amount) values ('${x}','${n2}','${n1}',${v});`); run(A, `select confirm_settlement('${x}','${A}')`); return x; };
  const owed = () => Number(sql(`select owed from household_trip_state('${T3}','${n1}','${n2}')`)), home = v => run(A, viaHome(v, v, next()).replaceAll(T, T3)), got = [];
  clear(go(1000, false)); got.push(owed()); go(1210, false); got.push(owed()); home(210); got.push(owed()); go(210, true); got.push(owed()); home(210); got.push(owed()); go(90, true); got.push(owed());
  const T4 = id(310), [k1, k2] = [id(311), id(312)], H9 = next(), c9 = next();
  run(A, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,kind) values ('${T4}','${A}','ZZ首爾','KRW','2026-12-01','2026-12-05','active','trip') returning id`);
  run(A, `insert into trip_members(id,trip_id,name,sort_order,person_id) values ('${k1}','${T4}','甲',0,'${id(11)}'),('${k2}','${T4}','小美',1,'${id(12)}') returning id`);
  run(A, `update trips set owner_member_id='${k1}' where id='${T4}' returning id`);
  sql(`insert into settlements(id,trip_id,created_by,created_at,carries) values ('${c9}','${T4}','${A}',clock_timestamp(),true); insert into settlement_items(settlement_id,from_member_id,to_member_id,amount) values ('${c9}','${k2}','${k1}',500);`); run(A, `select confirm_settlement('${c9}','${A}')`);
  run(A, viaHome(500, 500, H9).replaceAll(T, T4)); run(A, `select undo_household_settlement('${H9}')`);
  ok('一開始就有代購、日常付了又改回還沒：行程那邊也變回還沒付', sql(`select is_cleared||'/'||via_household||'/'||(select owed from household_trip_state('${T4}','${k1}','${k2}')) from settlement_items where settlement_id='${c9}'`), 'false/false/500');
  ok('行程付 1,000、日常付 210、補代購 210、再補 90：每次都只剩新的那一段', got, [0, 210, 0, 210, 0, 90]);
}

console.log('— 日常付過、行程重新結算之後才改回還沒：行程頁要講還差多少');
for (const [k, diff, want] of [[400, 0, 1000], [410, 210, 1210], [420, -1000, 0], [430, -600, 400]]) {
  const t = id(k), a = id(k + 1), b = id(k + 2), h = next(), note = () => JSON.parse(run(A, `select trip_household_paid('${t}')`)).map(x => [x.paid, Math.abs(x.left), x.undone]);
  run(A, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,kind) values ('${t}','${A}','ZZ大邱','KRW','2026-12-01','2026-12-05','active','trip') returning id`);
  run(A, `insert into trip_members(id,trip_id,name,sort_order,person_id) values ('${a}','${t}','甲',0,'${id(11)}'),('${b}','${t}','小美',1,'${id(12)}') returning id`);
  run(A, `update trips set owner_member_id='${a}' where id='${t}' returning id`);
  const go = (v, carries) => { const x = next(); sql(`update trips set status='active' where id='${t}'; insert into settlements(id,trip_id,created_by,created_at,carries) values ('${x}','${t}','${A}',clock_timestamp(),${carries});` + (v ? `insert into settlement_items(settlement_id,from_member_id,to_member_id,amount) values ('${x}','${v > 0 ? b : a}','${v > 0 ? a : b}',${Math.abs(v)});` : '')); run(A, `select confirm_settlement('${x}','${A}')`); };
  go(1000, false); run(A, viaHome(1000, 1000, h).replaceAll(T, t)); go(diff, true); ok(`差額 ${diff}：改回之前`, note(), [[1000, Math.abs(diff), false]]);
  run(A, `select undo_household_settlement('${h}')`); ok(`差額 ${diff}：改回之後行程頁說還差 ${want}`, note(), [[0, want, true]]);
  ok('外人看不到', run(D, `select trip_household_paid('${t}')`), '[]');
}

console.log('— 沒分攤、只有代購的人也算有份：日常要列「還沒結算」');
{
  const t = id(440), a = id(441), b = id(442), e = id(443), listed = () => JSON.parse(run(A, 'select household_trip_dues()')).some(d => d.trip_id === t && d.left === null);
  run(A, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,kind) values ('${t}','${A}','ZZ光州','KRW','2026-12-01','2026-12-05','active','trip') returning id`);
  run(A, `insert into trip_members(id,trip_id,name,sort_order,person_id) values ('${a}','${t}','甲',0,'${id(11)}'),('${b}','${t}','小美',1,'${id(12)}') returning id`);
  run(A, `update trips set owner_member_id='${a}' where id='${t}' returning id`);
  sql(`insert into expenses(id,trip_id,payer_member_id,individual_member_id,title,expense_date,twd_amount,twd_pending,payment_method,created_by) values ('${e}','${t}','${a}','${a}','ZZ','2026-12-02',900,false,'cash','${A}')`);
  ok('小美沒有份：不列', listed(), false);
  sql(`insert into expense_proxy_items(id,expense_id,buyer_member_id,outside,amount_twd) values ('${next()}','${e}','${b}',true,300)`); ok('小美幫人買了一件：列', listed(), true);
}

console.log('— 資料庫和前端算的一樣');
{
  let z = 11; const R = k => (z = (z * 1103515245 + 12345) % 2147483648, Math.floor(z / 65536) % k), js = [], ins = [];
  for (let i = 0; i < 400; i++) {
    const e = id(50000 + i), inTwd = !R(4), dec = R(3) ? 1 : 100, t = R(8) ? (100 + R(500000)) / (R(5) ? 1 : 10) : null, f = inTwd ? null : (100 * dec + R(90000)) / dec, base = inTwd ? t : f;
    let room = base ?? 0; if (inTwd && t == null) continue;
    const L = Array.from({ length: 1 + R(4) }, (_, x) => { let a = R(3) ? Math.floor(room * R(100)) / 100 : null; if (inTwd && a) a = Math.floor(a); if (!a) a = null; else room -= a;
      return { id: id(60000 + i * 10 + x), buyer_member_id: R(2) ? [m1, m2, m3][R(3)] : null, for_member_id: null, outside: false, amount_foreign: inTwd ? null : a, amount_twd: inTwd ? a : null, cash: false }; });
    ins.push(`insert into expenses(id,trip_id,payer_member_id,title,expense_date,twd_amount,twd_pending,foreign_amount,payment_method,created_by) values ('${e}','${T}','${m1}','ZZ','2026-12-02',${t},${t == null},${f},'cash','${A}');`,
      ...L.map(q => `insert into expense_proxy_items(id,expense_id,buyer_member_id,amount_foreign,amount_twd) values ('${q.id}','${e}',${q.buyer_member_id ? `'${q.buyer_member_id}'` : 'null'},${q.amount_foreign},${q.amount_twd});`));
    for (const r of splitProxies({ payer: m1, foreign: f, twd: t }, L).parts) js.push([r.item.id, r.unknown, r.twd, r.frn == null ? null : Math.round(r.frn * 100) / 100]);
  }
  sql(ins.join('\n'));
  const db = JSON.parse(sql(`select jsonb_agg(jsonb_build_array(s.item_id, s.unknown, s.twd, round(s.frn,2)) order by s.item_id) from expenses e cross join lateral proxy_shares(e.id) s where e.id >= '${id(50000)}' and e.id < '${id(60000)}'`));
  const J2 = new Map(js.map(x => [x[0], x])), diff = db.filter(x => { const y = J2.get(x[0]); return !y || y[1] !== x[1] || y[2] !== x[2] || Math.abs((y[3] ?? 0) - (x[3] ?? 0)) > 0.011; });
  ok(`隨機 ${js.length} 件逐件比：0 件不一樣`, [db.length, diff.slice(0, 3)], [js.length, []]);
}

console.log('— 混著來：行程標付清、日常付一部分、改回還沒、補代購');
{ /* 每一步都拿「應付總額－實際付過的」對日常說的金額。結算的金額用真的 usesCarry／paidBefore 算 */
  let z = 5; const R = k => (z = (z * 1103515245 + 12345) % 2147483648, Math.floor(z / 65536) % k); let wrong = [], steps = 0; const did = [0, 0, 0, 0];
  for (let g = 0; g < 14; g++) {
    const t = id(80000 + g * 10), a = id(80001 + g * 10), b = id(80002 + g * 10), hist = [];
    run(A, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,kind) values ('${t}','${A}','ZZ${g}','KRW','2026-12-01','2026-12-05','active','trip') returning id`);
    run(A, `insert into trip_members(id,trip_id,name,sort_order,person_id) values ('${a}','${t}','甲',0,'${id(11)}'),('${b}','${t}','小美',1,'${id(12)}') returning id`);
    run(A, `update trips set owner_member_id='${a}' where id='${t}' returning id`);
    let D0 = 0, paid = 0, cur = null, proxy = false, pays = [];
    for (let k = 0; k < 9; k++) {
      const past = JSON.parse(sql(`select coalesce(jsonb_agg(jsonb_build_object('created_at',s.created_at,'carries',s.carries,'settlement_items',(select coalesce(jsonb_agg(i),'[]') from settlement_items i where i.settlement_id=s.id))),'[]') from settlements s where s.trip_id='${t}' and s.status='confirmed'`));
      const op = !cur ? 0 : R(4);
      if (op === 0) {
        if (R(2) || past.length > 1) proxy = true; D0 = R(12) * 100;
        const carries = usesCarry(proxy, past), before = (carries ? paidBefore(past) : []).reduce((x, p) => x + (p.from === b ? p.amount : -p.amount), 0), v = D0 - before; cur = { id: next(), v, carries, full: D0 };
        sql(`update trips set status='active' where id='${t}'; insert into settlements(id,trip_id,created_by,created_at,carries) values ('${cur.id}','${t}','${A}',clock_timestamp(),${carries});` + (v ? `insert into settlement_items(settlement_id,from_member_id,to_member_id,amount) values ('${cur.id}','${v > 0 ? b : a}','${v > 0 ? a : b}',${Math.abs(v)});` : ''));
        run(A, `select confirm_settlement('${cur.id}','${A}')`); hist.push(`算${D0}${carries ? '差' : ''}${v}`);
      } else if (op === 1) {
        if (sql(`select count(*) from settlement_items where settlement_id='${cur.id}' and not is_cleared`) === '0') continue;
        clear(cur.id); paid = cur.carries ? paid + cur.v : cur.full; hist.push('標付清');
      } else if (op === 2) {
        const o = Number(sql(`select owed from household_trip_state('${t}','${a}','${b}')`)); if (!o) continue;
        const r = R(2) ? o : Math.sign(o) * 100, h = next(); run(A, viaHome(o, r, h).replaceAll(T, t)); paid += r; pays.push([h, r]); hist.push(`日常付${r}`);
      } else { if (!pays.length) continue; const [[h, r]] = pays.splice(R(pays.length), 1); run(A, `select undo_household_settlement('${h}')`); paid -= r; hist.push(`改回${r}`); }
      steps++; did[op]++; const o = Number(sql(`select owed from household_trip_state('${t}','${a}','${b}')`));
      if (proxy && cur.carries && o !== D0 - paid) { wrong.push(`${hist.join(' ')}　說${o} 應${D0 - paid}`); break; }
    }
  }
  ok(`${steps} 步，每一步金額都對`, wrong.slice(0, 4), []); ok(`四種操作都真的跑到（${did}）`, did.every(x => x >= 5));
}

{ /* 新開的行程沒標「哪一位是自己」：查不到要收回的錢。補標（前端 lib/self.ts 的同一句）之後就查得到 */
  const T5 = id(320), [q1, q2] = [id(321), id(322)], e5 = next(), D5 = () => raw(A).filter(d => d.trip_id === T5).map(d => d.left);
  run(A, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,kind) values ('${T5}','${A}','ZZ新開的','TWD','2026-12-01','2026-12-05','active','trip') returning id`);
  run(A, `insert into trip_members(id,trip_id,name,sort_order,person_id) values ('${q1}','${T5}','甲',0,'${id(11)}'),('${q2}','${T5}','小美',1,'${id(12)}') returning id`);
  run(A, save(A, e5, { payer: q1, f: 1000, t: 1000 }, [it({ buyer_member_id: q1, outside: true, amount_twd: 300, person_id: PAL, name: '甲的朋友' })], true).replaceAll(T, T5).replaceAll(m1, q1).replaceAll(m2, q2).replace(/,\{"member_id":"[^"]*0103"[^}]*\}/, ''));
  const before = D5(), mark = `update trips set owner_member_id='${q1}' where id='${T5}' and owner_member_id is null returning id`;
  const hit = run(A, mark), again = run(A, mark);
  ok('新開的行程：沒標查不到，補標之後查得到 300，標過的不會再改', [before, hit, again, D5()], [[], T5, '', [300]]);
  ok('別人補不了我的行程', run(B, mark.replace(' and owner_member_id is null', '')), '');
}

console.log('— 刪整趟');
run(A, `delete from settlements where trip_id='${T}' returning id`); run(A, `delete from trips where id='${T}' returning id`);
ok('有代購件的行程刪得掉，件也跟著消失', [sql(`select count(*) from trips where id='${T}'`), sql(`select count(*) from expense_proxy_items i join expenses e on e.id=i.expense_id where e.trip_id='${T}'`)], ['0', '0']);

console.log(`${n - bad}/${n} 通過`); process.exit(bad ? 1 : 0);
