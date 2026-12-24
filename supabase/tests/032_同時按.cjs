/* 兩支手機同時按：一邊解除，另一邊正在存帳。單一連線的測試檔測不到，所以另外開一支。
 * 用法：先開 /tmp/pg（埠 5544）跑過 過夜/工具/mkdb.sh，再 node supabase/tests/032_同時按.cjs
 * 會從資料庫 t 複製一份 tz_race 來用，不連任何正式或測試資料庫。 */
const { spawnSync, spawn } = require('child_process');
const PG = d => ['-h', '/tmp/pg', '-p', '5544', '-U', 'postgres', '-d', d, '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'];
const sql = (q, d = 'tz_race') => { const r = spawnSync('psql', PG(d), { input: q, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr.slice(0, 600)); return r.stdout.trim(); };
const [A, B, D] = [1, 2, 3].map(n => `0000000${n}-0000-4000-8000-000000000000`);
const as = (u, q) => `begin; set local role authenticated; set local request.jwt.claims='{"sub":"${u}","role":"authenticated"}'; ${q}; commit;`;
const run = (u, q) => sql(as(u, q)).split('\n').pop();
const later = (u, q) => new Promise(r => { const p = spawn('psql', PG('tz_race')); let o = ''; p.stdout.on('data', x => { o += x; }); p.stderr.on('data', x => { o += x; }); p.on('close', c => r({ ok: c === 0, o: o.trim() })); p.stdin.end(as(u, q)); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const put = (title, amount, shares, id) => `select save_household_entry('${JSON.stringify({ id: id ?? null, kind: 'out', entry_date: '2026-12-05', category: '其他', title, amount, payer_member_id: shares[0], split_mode: shares.length > 1 ? 'split' : 'self', scope: 'personal', shares: shares.map((m, i) => ({ member_id: m, amount: i ? Math.floor(amount / shares.length) : amount - Math.floor(amount / shares.length) * (shares.length - 1) })) })}')->>'id'`;
let bad = 0; const ok = (c, m, x = '') => { if (!c) bad++; console.log(`${c ? '✓' : '✗'} ${m}${c ? '' : '　' + x}`); };
const CROSS = `select count(*) from household_shares s join household_entries e on e.id=s.entry_id join household_members m on m.id=s.member_id join household_members p on p.id=e.payer_member_id where m.household_id<>e.household_id or p.household_id<>e.household_id`;

(async () => {
  for (const [name, start] of [['新增一筆私人帳', 'new'], ['改一筆私人帳', 'edit'], ['把一起分的改成自己的', 'toself']]) {
    sql('drop database if exists tz_race', 'postgres'); sql('create database tz_race template t', 'postgres');
    sql(`insert into auth.users(id,email) values ('${A}','a@x'),('${B}','b@x'),('${D}','d@x') on conflict do nothing; insert into profiles(id,display_name) values ('${A}','甲'),('${B}','乙'),('${D}','丁') on conflict (id) do update set display_name=excluded.display_name;`);
    run(A, 'select ensure_household()'); const bm = run(A, `select add_household_member('小美')`), am = run(A, 'select my_household_member_id()');
    const invite = () => run(A, `select create_household_invite('${bm}')`);
    run(B, `select accept_household_invite('${invite()}')`);
    const own = run(B, put('舊私帳', 50, [bm])), both = run(B, put('一起分', 100, [bm, am]));
    let first, second;
    if (start === 'toself') {      // 對方先改、還沒存完，這邊按解除
      first = later(B, `${put('改成自己的', 100, [bm], both)}; select pg_sleep(1.2)`); await sleep(400); second = later(A, `select unlink_household_member('${bm}')`);
    } else {                       // 這邊先按解除、還沒做完，對方存檔
      first = later(A, `select unlink_household_member('${bm}'); select pg_sleep(1.2)`); await sleep(400);
      second = later(B, start === 'new' ? put('新的私帳', 999, [bm]) : put('改過的私帳', 77, [bm], own));
    }
    const R = await Promise.all([first, second]);
    ok(sql(CROSS) === '0', `${name}：沒有一筆帳的人在另一個家`, sql(CROSS));
    if (start !== 'toself') ok(!R[1].ok && R[1].o.includes('bad shares'), `${name}：對方那次會被擋下，不會假裝存好`, R[1].o);
    else ok(run(B, `select count(*) from household_entries where title='改成自己的'`) === '1', `${name}：跟著對方走`, JSON.stringify(R));
    run(D, `select accept_household_invite('${invite()}')`);
    const see = run(D, `select coalesce(string_agg(title, ','), '') from household_entries`);
    ok(!see.includes('私') && !see.includes('自己'), `${name}：之後連上的另一個帳號看不到私人帳`, see);
    ok(run(B, `select count(*) from household_entries where title='舊私帳'`) === '1', `${name}：對方自己的帳還在`);
  }
  console.log(bad ? `${bad} 項沒過` : '全部通過'); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
