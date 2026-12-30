/* 070 的實跑測試：正卡一次寫完、重送不重複、認走的不能再認、補台幣、補進行程、說錯改回來、整期拿掉、只有本人看得到。
 * 用法：先開 /tmp/pg（埠 5544）跑過 過夜/工具/mkdb.sh，再 node supabase/tests/070_正卡紀錄.cjs
 * 從資料庫 t 複製一份 tz_primary 來用，不連任何正式或測試資料庫。
 * 甲＝主人；乙＝小美，有帳號、跟甲同一個家、同一趟、拿副卡；丁是外人。 */
const { spawnSync, spawn } = require('child_process');
const DB = 'tz_primary', PG = d => ['-h', '/tmp/pg', '-p', '5544', '-U', 'postgres', '-d', d, '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'];
const sql = (q, d = DB) => { const r = spawnSync('psql', PG(d), { input: q, encoding: 'utf8', maxBuffer: 1 << 26 }); if (r.status) throw new Error(r.stderr.trim().slice(0, 600)); return r.stdout.trim(); };
const as = (u, q) => `begin; set local role ${u ? 'authenticated' : 'anon'}; set local request.jwt.claims='${JSON.stringify(u ? { sub: u, role: 'authenticated' } : { role: 'anon' })}'; ${q}; commit;`;
const run = (u, q) => sql(as(u, q)).split('\n').pop(), get = (u, q) => JSON.parse(run(u, q) || 'null');
const err = (u, q) => { try { run(u, q); return ''; } catch (e) { return (e.message.match(/ERROR:\s+(\w{5})/) || [, e.message])[1]; } };
let bad = 0, n = 0;
const ok = (m, got, want = true) => { n++; const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) { bad++; console.log(`✗ ${m}　得到 ${g}　應為 ${w}`); } else console.log(`✓ ${m}`); };
const id = k => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`, J = x => `'${JSON.stringify(x).replace(/'/g, "''")}'::jsonb`;
const [A, B, D] = [1, 2, 4].map(id), [pA, pB, pX] = [11, 12, 13].map(id), [cA, cB, cA2] = [21, 22, 23].map(id), T = id(100), S = id(200); let seq = 7000; const next = () => id(++seq);
const [t1, t2, t3] = [101, 102, 103].map(id), [s1, s2] = [201, 202].map(id);

sql(`drop database if exists ${DB}`, 'postgres'); sql(`create database ${DB} template t`, 'postgres');
sql(`truncate auth.users, profiles, audit_log cascade; insert into auth.users(id,email) values ('${A}','a@x.test'),('${B}','b@x.test'),('${D}','d@x.test') on conflict do nothing;
     insert into profiles(id,display_name) values ('${A}','甲'),('${B}','小美'),('${D}','丁') on conflict (id) do update set display_name=excluded.display_name;
     insert into people(id,owner_id,name,emoji) values ('${pA}','${A}','甲',''),('${pB}','${A}','小美','🐰'),('${pX}','${A}','阿華👨‍👩‍👧','');
     insert into cards(id,owner_id,nickname,last4,is_primary,parent_card_id,holder_person_id) values ('${cA}','${A}','正卡','3821',true,null,'${pA}'),('${cB}','${A}','小美的副卡','5521',false,'${cA}','${pB}'),('${cA2}','${A}','另一張','9999',true,null,'${pA}');`);
run(A, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,kind,card_id) values ('${T}','${A}','ZZ大阪','JPY','2026-10-21','2026-10-25','active','trip',null),('${S}','${A}','ZZ11 月帳單','TWD','2026-10-16','2026-11-15','active','statement','${cA}') returning id`);
run(A, `insert into trip_members(id,trip_id,name,emoji,sort_order,person_id) values ('${t1}','${T}','甲','',0,'${pA}'),('${t2}','${T}','小美','🐰',1,'${pB}'),('${t3}','${T}','阿明','',2,null),('${s1}','${S}','甲','',0,'${pA}'),('${s2}','${S}','小美','🐰',1,'${pB}') returning id`);
run(A, `update trips set owner_member_id=case id when '${T}' then '${t1}'::uuid else '${s1}'::uuid end returning id`);
sql(`update trip_members set user_id='${B}' where id='${t2}'`);
const hh = run(A, `select ensure_household()`), mA = sql(`select id from household_members where user_id='${A}'`), mB = sql(`select id from household_members where household_id='${hh}' and name='小美'`);
sql(`update household_members set user_id='${B}' where id='${mB}'`);
/* 手動記的：咖啡（自己）、超市（跟小美一起）、收納箱＋枕頭套（一張收據）、洗衣機（分期整筆） */
const [coffee, market, box, pillow, washer] = Array.from({ length: 5 }, next);
const manual = (e, d, t, amt, half) => run(A, `select save_household_entry(${J({ new_id: e, kind: 'out', entry_date: d, category: '其他', title: t, amount: amt, payer_member_id: mA, split_mode: half ? 'split' : 'self', scope: 'personal', shares: half ? [{ member_id: mA, amount: amt - half }, { member_id: mB, amount: half }] : [{ member_id: mA, amount: amt }] })})`);
manual(coffee, '2026-10-18', '咖啡', 165); manual(market, '2026-10-16', '超市買菜', 1286, 643); manual(box, '2026-11-05', '收納箱', 980); manual(pillow, '2026-11-05', '枕頭套', 600); manual(washer, '2026-09-10', '洗衣機', 18000);
/* 行程：藥妝還沒有台幣，裡面有幫阿華買的；帳單：小美的檯燈 */
const drug = next(), lamp = next(), item = next();
const exp = (u, e, trip, d, t, f, w, payer, who, extra = {}, px) => run(u, `select save_expense('${e}',${J({ trip_id: trip, payer_member_id: payer, title: t, category_emoji: '💊', category_emoji_manual: false, expense_date: d, foreign_amount: f, twd_amount: w, foreign_pending: f == null, twd_pending: w == null, twd_from_rate: false, payment_method: 'credit_card', expense_type: 'shared', split_fill_currency: 'TWD', settled_on_spot: false, is_sponsor: false, ...extra })},${J(who.map(m => ({ member_id: m, is_participating: true, split_pending: false })))},true,'${next()}',1${px ? `,p_proxies=>${J(px)}` : ''})`);
exp(A, drug, T, '2026-10-23', 'ZZ藥妝', 12600, null, t1, [t1, t2, t3], {}, [{ id: item, buyer_member_id: null, for_member_id: null, outside: true, person_id: pX, name: '阿華👨‍👩‍👧', emoji: '', amount_foreign: 6300, amount_twd: null, cash: false }]);
exp(A, lamp, S, '2026-11-06', 'ZZ檯燈', null, 650, s1, [s2], { individual_member_id: s2, card_id: cB });
ok('準備：代購那件存進去了，台幣是空的', get(A, `select my_proxy_dues()`).map(d => [d.name, d.left]), [['阿華👨‍👩‍👧', null]]);

const row = (pos, raw, date, amount, kind, x = {}) => ({ id: next(), pos, raw, title: raw, bill_date: date, book_date: date, post_date: date, amount, frn: null, kind, refs: [], trip_id: null, place: '', plan: null, fill: false, entry: null, add: null, ...x });
const daily = (pos, raw, date, amount, x = {}) => row(pos, raw, date, amount, 'daily', { ...x, entry: { id: next(), title: raw, category: '購物', emoji: '🛍️', scope: 'personal', ...(x.entry ?? {}) } });
const bill = (rows, seen = 0, x = {}) => ({ save_id: next(), card_id: cA, ym: '2026-11', seen, rows, ...x });
const save = p => `select save_primary_bill(${J(p)})`;
const count = () => sql(`select (select count(*) from household_entries where deleted_at is null)||'/'||(select count(*) from expenses where deleted_at is null)||'/'||(select count(*) from primary_card_rows)||'/'||(select count(*) from household_shares)`);
const paid = () => +run(A, `select coalesce(sum(amount),0) from household_entries where source='card_import'`);

const cloud = daily(0, 'ＭＯＯＮ線上購物', '2026-10-20', 2380), refund = daily(1, 'ＭＯＯＮ線上購物退款', '2026-10-28', -680), gym = daily(2, '星光健身年約分期 02/06', '2026-10-03', 1000, { book_date: '2026-11-12' });
const none = daily(3, 'ＹＵＮＧ ＳＨＥＮＧ', '2026-11-14', 880, { entry: { category: null, emoji: '' } });
const rows = [cloud, refund, gym, none,
  row(4, '雲朵咖啡', '2026-10-18', 165, 'had', { refs: [coffee], place: '日常「咖啡」' }), row(5, '晴天超市', '2026-10-16', 1286, 'had', { refs: [market], place: '日常「超市買菜」' }),
  row(6, '木木家居', '2026-11-05', 1580, 'had', { refs: [box, pillow], place: '日常「收納箱」「枕頭套」' }), row(7, '大象電器分期 03/12', '2026-09-10', 1500, 'had', { refs: [washer], plan: '大象電器分期|12|2026-09-10' }),
  row(8, 'SUN DRUG JPY 12,600', '2026-10-23', 2684, 'trip', { refs: [drug], trip_id: T, frn: '¥ 12,600', fill: true }),
  row(9, 'OSAKA METRO JPY 3,000', '2026-10-21', 640, 'trip', { trip_id: T, frn: '¥ 3,000', add: { id: next(), title: 'OSAKA METRO', emoji: '🚇', side: 'split', foreign: 3000 } }),
  row(10, 'AIRPORT GIFT JPY 5,400', '2026-10-24', 1150, 'trip', { trip_id: T, frn: '¥ 5,400', add: { id: next(), title: 'AIRPORT GIFT', emoji: '🎁', side: 'mine', foreign: 5400 } }),
  row(11, '暖暖燈具', '2026-11-06', 650, 'bill', { refs: [lamp], trip_id: S }), row(12, '悠遊卡自動加值', '2026-11-14', 500, 'skip'), row(13, '自動轉帳繳款', '2026-10-30', -9870, 'pay')];
const byB = next(); run(B, `select save_household_entry(${J({ new_id: byB, kind: 'out', entry_date: '2026-11-01', category: '晚餐', title: '小美付的', amount: 5, payer_member_id: mB, split_mode: 'split', scope: 'home', shares: [{ member_id: mB, amount: 3 }, { member_id: mA, amount: 2 }] })})`);
const manualHash = () => sql(`select count(*)||md5(string_agg(e::text||(select string_agg(s::text, ',' order by member_id) from household_shares s where s.entry_id=e.id), ',' order by id)) from household_entries e where source='manual'`), manual0 = manualHash();
const main = bill(rows), before = count();

console.log('\n誰能用');
ok('沒登入：不能存、不能讀', [err(null, save(main)), err(null, `select 1 from primary_card_rows`)], ['42501', '42501']);
ok('別人的卡、副卡、不存在的卡都擋', [err(D, save(main)), err(A, save({ ...main, card_id: cB })), err(A, save({ ...main, card_id: next() }))], ['42501', '42501', '42501']);
ok('資料表不能直接寫', [err(A, `insert into primary_card_rows(id,owner_id,card_id,ym,pos,save_id,raw,title,bill_date,book_date,post_date,amount,kind) values ('${next()}','${A}','${cA}','2026-11',0,'${next()}','x','x','2026-11-01','2026-11-01','2026-11-01',1,'skip')`), err(A, `update primary_card_rows set amount=1`), err(A, `delete from primary_card_rows`)], ['42501', '42501', '42501']);
ok('裡面用的兩支不能直接叫', [err(A, `select primary_card_gate('${cA}')`), err(A, `select primary_card_entry('${mA}','${next()}','2026-11-01',1,'{}')`)], ['42501', '42501']);

console.log('\n全部成功或全部不做');
const broke = (m, r, code) => ok(m, [err(A, save(bill([...rows.slice(0, 13), r]))), count()], [code, before]);
broke('最後一筆認的那筆不存在：前面 13 筆也都沒寫進去', row(13, 'x', '2026-11-01', 5, 'had', { refs: [next()] }), 'HH001');
broke('認了小美付的那筆日常', row(13, 'x', '2026-11-01', 5, 'had', { refs: [byB] }), 'HH001');
broke('旅遊那筆拿來當日常的', row(13, 'x', '2026-11-01', 5, 'had', { refs: [drug] }), 'HH001');
broke('同一筆日常被帳單上兩筆認走', row(13, 'x', '2026-10-18', 165, 'had', { refs: [coffee] }), 'HH001');
broke('旅遊那筆拿來當副卡帳單的', row(13, 'x', '2026-11-01', 5, 'bill', { refs: [drug] }), 'HH001');
broke('補台幣但那筆已經有台幣', row(13, 'x', '2026-11-01', 5, 'bill', { refs: [lamp], fill: true }), 'HH001');
broke('整筆記過的洗衣機，同一期抵兩次', row(13, '大象電器分期 03/12', '2026-09-10', 1500, 'had', { refs: [washer], plan: '大象電器分期|12|2026-09-10' }), 'HH001');
broke('不認得的種類', row(13, 'x', '2026-11-01', 5, 'zzz'), 'HH003');
broke('記進日常卻沒有內容', row(13, 'x', '2026-11-01', 5, 'daily'), 'HH003');
ok('台幣也沒被補上', sql(`select twd_amount is null from expenses where id='${drug}'`), 't');
ok('畫面看到的筆數跟現在不一樣就擋', err(A, save({ ...main, seen: 3 })), 'HH001');
ok('月份寫錯', err(A, save({ ...main, ym: '2026-13' })), '23514');

console.log('\n記進去');
ok('一次寫完，回報筆數', get(A, save(main)), { trip: 2, daily: 4, filled: 1, status: 'saved' });
ok('日常多的錢＝正卡小計 −（各處算過的＋補進行程的＋不記的）', paid(), rows.filter(r => r.kind !== 'pay').reduce((a, r) => a + r.amount, 0) - rows.filter(r => !['pay', 'daily'].includes(r.kind)).reduce((a, r) => a + r.amount, 0));
ok('對照 14 列，繳款也在但不是消費', get(A, `select jsonb_object_agg(kind, n) from (select kind, count(*) n from primary_card_rows group by 1) x`), { had: 4, pay: 1, bill: 1, skip: 1, trip: 3, daily: 4 });
ok('自己付、自己出，分攤＝金額', get(A, `select jsonb_agg(e.amount = s.amount and s.member_id='${mA}' and e.payer_member_id='${mA}' and e.split_mode='self') from household_entries e join household_shares s on s.entry_id=e.id where e.source='card_import'`), [true, true, true, true]);
ok('退款是負的', +run(A, `select amount from household_entries where title like '%退款'`), -680);
ok('分期記在入帳那天', run(A, `select entry_date from household_entries where title like '星光%'`), '2026-11-12');
ok('沒分類的留空', run(A, `select category is null from household_entries where title='ＹＵＮＧ ＳＨＥＮＧ'`), 't');
ok('手動記的一筆都沒動', manualHash(), manual0);
ok('藥妝補上台幣，不再是還沒填', sql(`select twd_amount::int||'|'||twd_pending||'|'||twd_from_rate from expenses where id='${drug}'`), '2684|false|false');
ok('代購跟著算得出來：一半是 1,342', get(A, `select my_proxy_dues()`).map(d => d.left), [1342]);
const adds = get(A, `select jsonb_agg(jsonb_build_object('t',e.title,'f',e.foreign_amount,'w',e.twd_amount,'n',(select count(*) from expense_splits s where s.expense_id=e.id and s.is_participating),'one',e.individual_member_id,'p',e.payer_member_id) order by e.title) from expenses e where trip_id='${T}' and id<>'${drug}'`);
ok('補進行程：一起分的 3 人，只算我的 1 人，都是我付的', adds.map(e => [e.t, +e.f, +e.w, e.n, e.one, e.p]), [['AIRPORT GIFT', 5400, 1150, 1, t1, t1], ['OSAKA METRO', 3000, 640, 3, null, t1]]);
ok('副卡帳單一筆都沒多、沒改', sql(`select count(*)||'|'||sum(twd_amount)::int||'|'||max(version) from expenses where trip_id='${S}'`), '1|650|1');
const after = count();
ok('同一次重送：說已經好了，什麼都沒多', [get(A, save(main)).status, count()], ['again', after]);
ok('另一支手機拿舊畫面再存：擋下', [err(A, save(bill(rows.map(r => ({ ...r, id: next() }))))), count()], ['HH001', after]);

console.log('\n下個月');
const dec = (x, seen = 14) => bill([row(0, '大象電器分期 04/12', '2026-09-10', 1500, 'had', { refs: [washer], plan: '大象電器分期|12|2026-09-10' }), ...x], seen, { ym: '2026-12' });
ok('分期第 4 期可以再認同一筆洗衣機', get(A, save(dec([daily(1, '雲朵咖啡', '2026-11-17', 165)]))).status, 'saved');
ok('之前認走的咖啡不能再認一次', err(A, save(bill([row(0, 'x', '2026-10-18', 165, 'had', { refs: [coffee] })], 16, { ym: '2026-12' }))), 'HH001');
ok('另一張卡的筆數分開算', get(A, save(bill([row(0, 'x', '2026-10-18', 1, 'skip')], 0, { card_id: cA2 }))).status, 'saved');

console.log('\n誰看得到');
ok('本人看得到對照', +run(A, `select count(*) from primary_card_rows`), 17);
ok('小美（同一個家、同一趟、拿副卡）看不到對照', +run(B, `select count(*) from primary_card_rows`), 0);
ok('小美看不到記進日常的正卡消費', +run(B, `select count(*) from household_entries where source='card_import'`), 0);
ok('小美的副卡頁沒有正卡的店名', /ＭＯＯＮ|健身|ＹＵＮＧ/.test(run(B, `select my_card_books()`)), false);
ok('外人什麼都沒有', +run(D, `select count(*) from primary_card_rows`), 0);
ok('後台的函式都沒有碰這張表', sql(`select count(*) from pg_proc where pronamespace='public'::regnamespace and proname like 'admin%' and prosrc like '%primary_card%'`), '0');
ok('分享頁沒有碰這張表', sql(`select count(*) from pg_proc where proname='get_shared_trip' and prosrc like '%primary_card%'`), '0');

console.log('\n說錯了，改記進日常');
const R = k => rows.find(r => r.pos === k).id, ent = (t = 'x') => ({ id: next(), title: t, category: null, emoji: '', scope: 'personal' });
const e1 = ent('雲朵咖啡'), sum0 = paid();
ok('咖啡不是同一筆：日常多一筆 165', [get(A, `select primary_row_to_daily('${R(4)}',${J(e1)})`).status, paid() - sum0], ['saved', 165]);
ok('再按一次不會多', [get(A, `select primary_row_to_daily('${R(4)}',${J(ent())})`).status, paid() - sum0], ['again', 165]);
ok('原本手動記的咖啡還在', sql(`select count(*) from household_entries where id='${coffee}' and deleted_at is null`), '1');
ok('不記的也可以改', get(A, `select primary_row_to_daily('${R(12)}',${J(ent('悠遊卡'))})`).status, 'saved');
/* 台幣拿不掉的時候整個擋下，不然同一筆錢行程一次、日常一次 */
const stuck = m => { const c = [count(), paid()]; ok(m, [err(A, `select primary_row_to_daily('${R(8)}',${J(ent())})`), [count(), paid()], sql(`select twd_amount::int||'|'||(select filled from primary_card_rows where id='${R(8)}') from expenses where id='${drug}'`)], ['HH005', c, '2684|true']); };
sql(`update trips set status='settled' where id='${T}'`); stuck('行程結算了：不能改，日常沒有多'); sql(`update trips set status='active' where id='${T}'`);
sql(`update expense_proxy_items set amount_foreign=null, amount_twd=1342 where id='${item}'`); stuck('代購改成照台幣算了：不能改'); sql(`update expense_proxy_items set amount_foreign=6300, amount_twd=null where id='${item}'`);
ok('藥妝不是同一筆：剛剛補的台幣要拿掉', [get(A, `select primary_row_to_daily('${R(8)}',${J(ent('SUN DRUG'))})`), sql(`select (twd_amount is null)||'|'||twd_pending from expenses where id='${drug}'`)], [{ status: 'saved', unfilled: 1 }, 'true|true']);
ok('補進行程的、繳款的不能改', [err(A, `select primary_row_to_daily('${R(9)}',${J(ent())})`), err(A, `select primary_row_to_daily('${R(13)}',${J(ent())})`)], ['HH003', 'HH003']);
ok('別人不能改我的', [err(B, `select primary_row_to_daily('${R(11)}',${J(ent())})`), err(null, `select primary_row_to_daily('${R(11)}',${J(ent())})`)], ['42501', '42501']);
run(A, `select delete_household_entry('${none.entry.id}')`);
ok('在日常刪掉的，可以再記回去', get(A, `select primary_row_to_daily('${none.id}',${J(ent('永盛'))})`).status, 'saved');

sql(`update expenses set deleted_at=now() where id='${rows[9].add.id}'`);
ok('補進行程的那筆在行程刪掉了：可以改記日常', get(A, `select primary_row_to_daily('${R(9)}',${J(ent('捷運'))})`).status, 'saved');

console.log('\n整期拿掉');
/* 健身那筆後來改成跟小美一起分，還沒還：也不能拿掉，不然小美欠的一起不見 */
run(A, `select save_household_entry(${J({ id: gym.entry.id, kind: 'out', entry_date: '2026-11-12', category: '運動', title: '健身', amount: 1000, payer_member_id: mA, split_mode: 'split', scope: 'personal', shares: [{ member_id: mA, amount: 500 }, { member_id: mB, amount: 500 }] })})`);
/* 購物那筆後來改成跟小美一起分，而且小美還了：不能拿掉 */
run(A, `select save_household_entry(${J({ id: cloud.entry.id, kind: 'out', entry_date: '2026-10-20', category: '購物', title: 'ＭＯＯＮ', amount: 2380, payer_member_id: mA, split_mode: 'split', scope: 'personal', shares: [{ member_id: mA, amount: 1190 }, { member_id: mB, amount: 1190 }] })})`);
run(A, `select settle_household('${mB}',1190,'2026-12-01',${J([{ entry_id: cloud.entry.id, left: 1190, repaid: 1190, waived: 0 }])})`);
const tripBefore = sql(`select count(*)||'|'||sum(twd_amount) from expenses where deleted_at is null`), manualBefore = sql(`select count(*) from household_entries where source='manual' and deleted_at is null`);
const mineNov = +sql(`select count(*) from primary_card_rows r join household_entries e on e.id=r.refs[1] where r.ym='2026-11' and r.card_id='${cA}' and r.kind='daily' and e.deleted_at is null`);
ok('別人不能拿', err(B, `select drop_primary_bill('${cA}','2026-11')`), '42501');
ok('拿掉匯入的；結清過的、跟小美分的留著，對照也留著', get(A, `select drop_primary_bill('${cA}','2026-11')`), { kept: 2, rows: 12, entries: mineNov - 2 });
ok('小美還欠的 500 還在', sql(`select s.amount from household_shares s join household_entries e on e.id=s.entry_id where e.id='${gym.entry.id}' and e.deleted_at is null and s.member_id='${mB}'`), '500');
ok('再按一次：沒有可以拿的，留著的還是留著', get(A, `select drop_primary_bill('${cA}','2026-11')`), { kept: 2, rows: 0, entries: 0 });
ok('結清過的還在、還過的錢沒變', sql(`select (deleted_at is null)||'|'||(select repaid from household_shares where entry_id=e.id and member_id='${mB}') from household_entries e where id='${cloud.entry.id}'`), 'true|1190');
ok('自己記的、行程和帳單都沒動', [sql(`select count(*) from household_entries where source='manual' and deleted_at is null`), sql(`select count(*)||'|'||sum(twd_amount) from expenses where deleted_at is null`)], [manualBefore, tripBefore]);
ok('12 月的、另一張卡的還在', +run(A, `select count(*) from primary_card_rows`), 5);
ok('拿掉之後可以再匯入', get(A, save(bill([daily(0, '森林書局', '2026-11-08', 560)], 4))).status, 'saved');

console.log('\n結算過的行程');
sql(`update trips set status='settled' where id='${T}'`);
ok('不能再補進去', err(A, save(bill([row(1, 'X JPY 100', '2026-10-22', 21, 'trip', { trip_id: T, add: { id: next(), title: 'X', emoji: '', side: 'split', foreign: 100 } })], 5))), 'HH001');
ok('不能補台幣', err(A, save(bill([row(1, 'X', '2026-10-23', 2684, 'trip', { refs: [drug], trip_id: T, fill: true })], 5))), 'HH001');
ok('只認同一筆可以', get(A, save(bill([row(1, 'X', '2026-10-23', 2684, 'trip', { refs: [drug], trip_id: T })], 5))).status, 'saved');

console.log('\n別人開的行程');
const T9 = id(300), h1 = id(301), h2 = id(302), dinner = next();
run(B, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,kind) values ('${T9}','${B}','ZZ花蓮','TWD','2026-11-01','2026-11-02','active','trip') returning id`);
run(B, `insert into trip_members(id,trip_id,name,sort_order) values ('${h1}','${T9}','小美',0),('${h2}','${T9}','甲',1) returning id`);
sql(`update trip_members set user_id='${A}' where id='${h2}'`);
exp(A, dinner, T9, '2026-11-01', 'ZZ晚餐', null, 1200, h2, [h1, h2]);
ok('我加入的行程裡、我付的那筆也認得', get(A, save(bill([row(2, '晚餐', '2026-11-01', 1200, 'trip', { refs: [dinner], trip_id: T9 })], 6))).status, 'saved');
ok('不能從這裡補進別人的行程', err(A, save(bill([row(3, 'Y JPY 1', '2026-11-01', 5, 'trip', { trip_id: T9, add: { id: next(), title: 'Y', emoji: '', side: 'split', foreign: 1 } })], 7))), 'HH001');
const TD = id(400), d1 = id(401), far = next();
run(D, `insert into trips(id,owner_id,name,currency,start_date,end_date,status,kind) values ('${TD}','${D}','ZZ外人','TWD','2026-11-01','2026-11-02','active','trip') returning id`);
run(D, `insert into trip_members(id,trip_id,name,sort_order) values ('${d1}','${TD}','丁',0) returning id`); exp(D, far, TD, '2026-11-01', 'ZZ外人的', null, 1200, d1, [d1]);
ok('看不到的行程不能認', err(A, save(bill([row(3, '晚餐', '2026-11-01', 1200, 'trip', { refs: [far], trip_id: TD })], 7))), 'HH001');

(async () => {
  console.log('\n兩支手機同時按');
  const go = q => new Promise(done => { const p = spawn('psql', PG(DB)); let o = ''; p.stdout.on('data', d => { o += d; }); p.stderr.on('data', d => { o += d; }); p.on('close', () => done(o)); p.stdin.end(as(A, q)); });
  const seen = +run(A, `select count(*) from primary_card_rows where card_id='${cA}'`), c0 = paid();
  const two = await Promise.all([1, 2].map(k => go(save(bill([daily(50, '同時', '2026-12-05', 77, { entry: { title: `同時${k}` } })], seen, { ym: '2026-12' })))));
  ok('一次成功、一次擋下，只多一筆', [two.filter(o => o.includes('saved')).length, two.filter(o => o.includes('HH001')).length, paid() - c0], [1, 1, 77]);
  console.log('\n刪卡、刪帳號');
  const e0 = sql(`select count(*) from household_entries where deleted_at is null`);
  run(A, `delete from cards where id='${cA2}' returning id`);
  ok('刪掉那張卡：對照跟著走，日常的帳還在', [+run(A, `select count(*) from primary_card_rows where card_id='${cA2}'`), sql(`select count(*) from household_entries where deleted_at is null`)], [0, e0]);
  console.log(bad ? `\n${bad} 項沒過（共 ${n}）` : `\n${n} 項全過`); process.exit(bad ? 1 : 0);
})();
