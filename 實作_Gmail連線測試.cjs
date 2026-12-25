/* 從 Gmail 找帳單，用**正式版的建置**從頭走一遍：去 Google → 回來 → 選帳單 → 打密碼 → 核對 → 記進去。
 *   node 實作_Gmail連線測試.cjs            只測
 *   VIDEO=輸出.mp4 node 實作_Gmail連線測試.cjs   順便放慢錄影，截圖存在影片旁邊
 * Google 和 Supabase 都由這支腳本假扮（一個真的都不連），信、帳單、通行證全部是編造的。
 * 量的是：通行證、信件、密碼有沒有留在手機上或送到別的地方；Tripay 自己的登入有沒有被動到。 */
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const VIDEO = process.env.VIDEO, TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tripay-gmail-')), DIST = path.join(TMP, 'dist');
const TOKEN = 'ya29.SECRET-GMAIL-TOKEN', PW = '1234', SUPA = 'https://stubproj.supabase.co', UID = '11111111-1111-4111-8111-111111111111';
const PDF = fs.readFileSync(path.join(__dirname, 'src/test/fixtures/bills/示範帳單_密碼1234.pdf')).toString('base64url');
let bad = 0, dbg;
const ok = (name, got, want) => { const y = JSON.stringify(got) === JSON.stringify(want); if (!y) bad++; console.log(`${y ? '✓' : '✗'} ${name}${y ? '' : `\n    量到 ${JSON.stringify(got)}\n    應為 ${JSON.stringify(want)}`}`); };

/* 夠用的假資料庫：eq／in 篩選、新增、修改 */
const db = { people: [{ id: 'p-me', owner_id: UID, name: '小安', emoji: '' }, { id: 'p-mei', owner_id: UID, name: '小美', emoji: '' }, { id: 'p-ming', owner_id: UID, name: '小明', emoji: '' }],
  cards: [{ id: 'c1', owner_id: UID, nickname: '晴天卡', last4: '3821', holder_person_id: 'p-me', is_primary: true, parent_card_id: null, statement_day: 15 },
    { id: 'c2', owner_id: UID, nickname: '小美的副卡', last4: '5521', holder_person_id: 'p-mei', is_primary: false, parent_card_id: 'c1' }],
  trips: [], trip_members: [], expenses: [], expense_splits: [], settlements: [], client_error_log: [] };
for (const r of [...db.people, ...db.cards]) Object.assign(r, { created_at: '2026-01-01T00:00:00Z', sort_order: 0 });
const full = t => ({ ...t, trip_members: db.trip_members.filter(m => m.trip_id === t.id), settlements: [], expenses: db.expenses.filter(e => e.trip_id === t.id && !e.deleted_at).map(e => ({ ...e, expense_splits: db.expense_splits.filter(s => s.expense_id === e.id) })) });
const rest = (req) => {
  const u = new URL(req.url()), t = u.pathname.split('/').pop(), all = db[t] ??= [], m = req.method();
  let hit = all.filter(r => [...u.searchParams].every(([k, v]) => k.includes('.') ? true : v.startsWith('eq.') ? String(r[k]) === v.slice(3) : v.startsWith('in.(') ? v.slice(4, -1).split(',').map(x => x.replace(/"/g, '')).includes(String(r[k])) : v === 'is.null' ? r[k] == null : true));
  if (m === 'POST') { hit = [].concat(JSON.parse(req.postData())).map(r => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), deleted_at: null, status: 'active', ...r })); all.push(...hit); }
  if (m === 'PATCH') hit.forEach(r => Object.assign(r, JSON.parse(req.postData())));
  const out = t === 'trips' ? hit.map(full) : hit;
  return (req.headers().accept || '').includes('pgrst.object') ? out[0] ?? null : out;
};

const NOW = Date.now(), MAIL = {
  m1: ['晴天銀行 <bill@sunny.example>', '晴天銀行信用卡電子帳單', 3, '信用卡帳單_11512.pdf'], m2: ['山海銀行 <estatement@hills.example>', '山海銀行信用卡對帳單', 6, 'bill.pdf'],
  m3: ['Harbor Bank <no-reply@harbor.example>', 'Your credit card statement is ready', 8, null], m4: ['遠方電信 <bill@tel.example>', '電信費帳單', 2, 'x.pdf'] };
const gmail = u => {
  const p = u.pathname.replace('/gmail/v1/users/me/', ''), id = p.split('/')[1];
  if (p === 'profile') return { emailAddress: 'demo@mail.example' };
  if (p === 'messages') return { messages: Object.keys(MAIL).map(id => ({ id })) };
  if (p.includes('/attachments/')) return { data: PDF };
  const [from, subject, ago, pdf] = MAIL[id];
  return { id, internalDate: String(NOW - ago * 864e5), payload: { mimeType: 'multipart/mixed', headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }], parts: pdf ? [{ filename: pdf, mimeType: 'application/pdf', body: { attachmentId: `att-${id}` } }] : [] } };
};
/* 影片裡的這一頁明寫是示範，不仿 Google 的樣子 */
const consent = q => `<meta charset=utf-8><meta name=viewport content="width=device-width"><body style="font:17px/1.6 sans-serif;padding:40px 24px;color:#333"><p style="background:#fff3c4;padding:8px 12px">示範用的替代頁，不是真的 Google 畫面</p><h2>這裡會是 Google 的同意畫面</h2><p>要求的權限只有一項：<br><b>${q.get('scope').split('/').pop() === 'gmail.readonly' ? '查看你的電子郵件（只能讀）' : q.get('scope')}</b></p>
<p><a id=yes style="display:block;padding:14px;border:1px solid #333;text-align:center" href="${q.get('redirect_uri')}#state=${q.get('state')}&access_token=${TOKEN}&token_type=Bearer&expires_in=3599&scope=${encodeURIComponent(q.get('scope'))}">同意</a></p><p><a id=no style="display:block;padding:14px;text-align:center" href="${q.get('redirect_uri')}#error=access_denied&state=${q.get('state')}">取消</a></p>`;

(async () => {
  execFileSync(path.join(__dirname, 'node_modules/.bin/vite'), ['build', '--logLevel', 'error', '--outDir', DIST, '--emptyOutDir'], { cwd: __dirname, env: { ...process.env, VITE_SUPABASE_URL: SUPA, VITE_SUPABASE_ANON_KEY: 'stub', VITE_GMAIL_CLIENT_ID: 'demo.apps.googleusercontent.com' } });
  const srv = http.createServer((q, r) => {
    let f = path.join(DIST, decodeURIComponent(q.url.split('?')[0]).replace(/^\/tripay\//, '/'));
    if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, 'index.html');
    r.setHeader('content-type', { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(f)] || 'application/octet-stream'); fs.createReadStream(f).pipe(r);
  });
  await new Promise(r => srv.listen(0, r));
  const origin = `http://localhost:${srv.address().port}`, APP = `${origin}/tripay/`, size = { width: 390, height: 844 };
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: size, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-TW', timezoneId: 'Asia/Taipei', serviceWorkers: 'block', ...(VIDEO && { recordVideo: { dir: TMP, size } }) });
  const session = JSON.stringify({ access_token: 'supa-login-token', refresh_token: 'supa-refresh', token_type: 'bearer', expires_in: 36000, expires_at: Math.floor(NOW / 1000) + 36000, user: { id: UID, aud: 'authenticated', email: 'demo@mail.example', user_metadata: {}, app_metadata: {} } });
  await ctx.addInitScript(([k, v]) => { if (location.pathname.startsWith('/tripay/') && !localStorage.getItem(k)) localStorage.setItem(k, v); }, ['sb-stubproj-auth-token', session]);
  const out = []; let revoked = false;
  await ctx.route(u => u.origin !== origin, async r => {
    const q = r.request(), u = new URL(q.url()), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': q.headers()['access-control-request-headers'] ?? '*', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,HEAD' };
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    out.push({ host: u.host, u, method: q.method(), body: q.postData() ?? '', auth: q.headers().authorization ?? '', referer: q.headers().referer ?? '' });
    if (u.host === 'accounts.google.com') return r.fulfill({ contentType: 'text/html', body: consent(u.searchParams) });
    if (u.host === 'gmail.googleapis.com') return r.fulfill(revoked ? { status: 401, headers: cors, body: '{}' } : { json: gmail(u), headers: cors });
    if (u.origin === SUPA) return r.fulfill({ json: u.pathname.startsWith('/auth/v1/user') ? JSON.parse(session).user : rest(q), headers: cors });
    return r.abort();
  });
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  if (process.env.DEBUG) p.on('console', m => console.log('  ·', m.text())); p.on('pageerror', e => { bad++; console.log('✗ 頁面錯誤', e.message); });
  dbg = async () => `${p.url()}\n${await p.locator('body').innerText()}`;
  const slow = (n = 1200) => VIDEO ? p.waitForTimeout(n) : null;
  const shot = async n => { if (VIDEO) await p.screenshot({ path: path.join(path.dirname(path.resolve(VIDEO)), `${n}.png`) }); };
  const tap = async t => { await p.locator('button,a').filter({ hasText: t }).first().tap(); };
  const see = t => p.getByText(t).first().waitFor();
  /* 手機上留得住東西的每一個地方，加上網址和上一頁紀錄 */
  const kept = async () => (await p.evaluate(async () => JSON.stringify([location.href, document.referrer, document.cookie, history.state, { ...localStorage }, { ...sessionStorage },
    await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r => r.url))), await Promise.all((await indexedDB.databases()).map(d => d.name))]))) + JSON.stringify(await ctx.cookies());
  const login = () => p.evaluate(() => localStorage.getItem('sb-stubproj-auth-token'));

  await p.goto(`${APP}bills`); await see('匯入信用卡帳單'); await slow(); const before = await login();
  await tap('匯入信用卡帳單'); await see('從 Gmail 找'); await slow(); await shot('1_選檔案');
  await tap('從 Gmail 找'); await see('去 Google 同意'); await slow(2000); await shot('2_先說清楚');
  await tap('去 Google 同意'); await p.locator('#no').waitFor(); await slow(1500);
  await p.locator('#no').tap(); await see('你沒有同意'); await slow(1800); await shot('3_按了取消');
  ok('按取消：回到匯入頁，有自己選檔', [new URL(p.url()).pathname, await p.locator('.filebtn input').count()], ['/tripay/bills/import', 1]);
  await tap('再連一次'); await p.locator('#yes').waitFor(); await slow(); await p.locator('#yes').tap();
  await see('選一份帳單'); await slow(2000); await shot('4_找到的帳單');
  ok('回來後網址乾淨', p.url(), `${APP}bills/import`);
  ok('三家三列，電信帳單沒有列', await p.locator('.gmailrows .rowb').count(), 3);
  const asked = out.filter(o => o.host === 'accounts.google.com').map(o => o.u.searchParams);
  ok('每次只要一項權限：讀信', [...new Set(asked.map(a => a.get('scope')))], ['https://www.googleapis.com/auth/gmail.readonly']);
  ok('送回來的網址＝網站首頁', asked[0].get('redirect_uri'), APP);
  await tap('晴天銀行'); await see('這是你的銀行嗎？'); await slow(2000); await shot('5_問一次');
  const got = () => out.filter(o => o.u.pathname.includes('/attachments/')).map(o => o.u.pathname.split('/').pop());
  ok('還沒按「是」，附件下載 0 次', got(), []);
  await tap('是我的銀行'); await see('這份 PDF 有密碼'); await slow(); await p.locator('input.secret').fill(PW); await slow(); await shot('6_打密碼');
  await tap('打開'); await see('這張附卡是誰在用？'); await slow(1500); ok('只下載選到的那一封', got(), ['att-m1']);
  await tap('小明'); await see('要還小安');   // 假資料沒有行程，還不知道哪一位是你，所以寫名字
  await slow(2200); await shot('7_核對');
  ok('核對頁的金額', (await p.locator('.statcard .money').innerText()).replace(/\s/g, ''), '$10,713');
  await tap('沒錯，記進'); await see('記好了'); await slow(2200); await shot('8_記好了');
  ok('資料庫多了附卡 19 筆，加總 10,713', [db.expenses.length, db.expenses.reduce((a, e) => a + e.twd_amount, 0)], [19, 10713]);
  await tap('再匯入一份'); await see('匯入過了'); await slow(2000); await shot('9_下次就記得了');

  const k = await kept();
  for (const [n, s] of [['通行證', TOKEN], ['帳單密碼', `"${PW}"`], ['信件主旨', '信用卡電子帳單'], ['附件檔名', '11512']]) ok(`${n}沒有留在手機上`, k.includes(s), false);
  ok('（對照）手機上確實有東西，不是沒掃到', k.includes('bill@sunny.example') && k.includes('supa-login-token'), true);
  ok('Tripay 的登入資料一字不差', await login() === before, true);
  ok('對外只有 Google 和資料庫', [...new Set(out.map(o => o.host))].sort(), ['accounts.google.com', 'gmail.googleapis.com', 'stubproj.supabase.co']);
  const toDb = out.filter(o => o.host.includes('supabase')).map(o => [o.u.href, o.body, o.auth, o.referer].join(' ')).join('\n');
  ok('送去資料庫的沒有通行證、寄件地址、主旨、密碼', [TOKEN, 'sunny.example', '信用卡電子帳單', `"${PW}"`, 'att-m1'].filter(s => toDb.includes(s)), []);
  ok('通行證只出現在問 Gmail 的標頭，不在任何網址', [out.filter(o => o.host !== 'gmail.googleapis.com' && o.auth.includes(TOKEN)).length, out.filter(o => o.u.href.includes(TOKEN)).length, out.filter(o => o.host === 'gmail.googleapis.com' && o.auth === `Bearer ${TOKEN}`).length > 0], [0, 0, true]);
  ok('問 Gmail 的每一次都只有讀', [...new Set(out.filter(o => o.host === 'gmail.googleapis.com').map(o => o.method))], ['GET']);

  /* 用到一半失效 */
  revoked = true; await tap('山海銀行'); await tap('是我的銀行'); await see('連線到期了'); await slow(1800);
  ok('到期：有說明，也能自己選檔', await p.locator('.filebtn input').count(), 1);
  await p.reload(); await see('選這個月的信用卡帳單'); await tap('從 Gmail 找'); await see('去 Google 同意');
  ok('重新整理後要重新同意', await p.locator('.gmailrows').count(), 0);
  /* 別人做的網址：對照碼不對 */
  await p.goto(`${APP}?x=1#state=gm1.evil&access_token=EVIL&expires_in=3599&scope=https://www.googleapis.com/auth/gmail.readonly`); await see('沒有連上 Gmail');
  ok('偽造的回傳網址：不收、不留', [(await kept()).includes('EVIL'), out.some(o => o.auth.includes('EVIL'))], [false, false]);
  ok('登入資料還是一字不差', await login() === before, true);

  const v = p.video(); await ctx.close();
  if (VIDEO) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', await v.path(), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', VIDEO]);
  await b.close(); srv.close(); fs.rmSync(TMP, { recursive: true, force: true });
  console.log(bad ? `\n${bad} 條沒過` : '\n全過'); process.exit(bad ? 1 : 0);
})().catch(async e => { console.error(e); if (dbg) console.error(await dbg().catch(String)); process.exit(1); });
