/* 正式建置（含 service worker）走一遍「沒網路重開、慢網路重按、清晨、誤關、從 LINE 進來」。
 *
 * 單元測試量不到這些：憑證過期、離線暫存、請求慢了 17 秒才到，都要真的瀏覽器才會發生。
 * 後端是這支檔案裡的假資料，不連任何資料庫。
 *
 *   VITE_SUPABASE_URL=https://fakeref.supabase.co VITE_SUPABASE_ANON_KEY=anon npx vite build --outDir /tmp/dist-new
 *   DIST=/tmp/dist-new SHOTS=/tmp/shots node 實作_斷網與重送測試.cjs
 */
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const DIST = process.env.DIST || 'dist', SHOTS = process.env.SHOTS;
const API = 'https://fakeref.supabase.co', KEY = 'sb-fakeref-auth-token';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

const user = { id: 'u1', aud: 'authenticated', email: 'a@example.com', user_metadata: { full_name: '王小明' }, app_metadata: {} };
const session = exp => ({ access_token: 'x.y.z', refresh_token: 'r1', token_type: 'bearer', expires_in: 3600, expires_at: exp, user });
const M = ['m0', 'm1', 'm2'];
const members = [['小美', '🐱'], ['名字非常非常長的王小明同學', null], ['阿明', '🍋']].map(([name, emoji], i) => ({ id: M[i], trip_id: 't1', name, emoji, sort_order: i, person_id: null, user_id: null }));
const trip = o => ({ id: 't1', owner_id: 'u1', name: '釜山', emoji: '✈️', currency: 'KRW', kind: 'trip', status: 'active',
  start_date: '2026-03-14', end_date: '2026-03-18', share_token: 'tok', owner_member_id: null, card_id: null, cover_path: null,
  settlement_mode: 'direct', hub_member_id: null, payment_methods: ['現金'], cash_rate_twd: null, cash_rate_foreign: null,
  created_at: '2026-03-01T00:00:00Z', trip_members: members, ...o });
const exp = (id, twd, payer) => ({ id, trip_id: 't1', title: '晚餐', category_emoji: '🍜', category_emoji_manual: false, expense_date: '2026-03-14',
  foreign_amount: null, twd_amount: twd, foreign_pending: true, twd_pending: false, twd_from_rate: false, payment_method: 'cash', payment_label: '現金',
  expense_type: 'shared', individual_member_id: null, split_fill_currency: 'TWD', settled_on_spot: false, is_sponsor: false, payer_member_id: payer,
  deleted_at: null, created_at: '2026-03-14T10:00:00Z', note: null });
const splits = id => M.map(m => ({ id: `${id}${m}`, expense_id: id, member_id: m, is_participating: true, split_amount: null, split_amount_foreign: null, split_pending: false }));

/* 記憶體裡的後端：expenses／expense_splits 真的會動；主鍵重複就擋 */
function backend(o = {}) {
  const db = { trip: trip(o.trip), expenses: o.expenses ?? [], splits: (o.expenses ?? []).flatMap(e => splits(e.id)), settlement: o.settlement ?? null, posts: 0, slowFirstPost: 0, down: false, hook: null, deleted: [] };
  db.handle = async route => {
    const q = route.request(), u = new URL(q.url()), m = q.method();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (db.down) return route.abort('internetdisconnected');
    /* 個別情境插進來的慢、斷、拒絕 */
    const h = db.hook && m !== 'OPTIONS' && await db.hook({ q, u, m });
    if (h === 'abort') return route.abort('connectionfailed').catch(() => {});
    if (h) return route.fulfill({ status: h.status, headers: cors, contentType: 'application/json', body: JSON.stringify(h.body) }).catch(() => {});
    if (m === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    const one = (q.headers().accept || '').includes('vnd.pgrst.object');
    const send = (rows, status = 200) => route.fulfill({ status, headers: cors, contentType: 'application/json',
      body: JSON.stringify(one && Array.isArray(rows) ? rows[0] ?? null : rows) }).catch(() => {});
    const eq = k => (u.searchParams.get(k) || '').replace(/^eq\./, '');
    if (u.pathname === '/auth/v1/user') return send(user);
    if (u.pathname === '/auth/v1/token') return send(session(Math.floor(Date.now() / 1000) + 3600));
    const t = u.pathname.replace('/rest/v1/', '');
    if (t === 'trips') return send([db.trip]);
    if (t === 'rpc/get_shared_trip') return send({ trip: db.trip, members, expenses: db.expenses, splits: db.splits, settlements: [], settlement_items: [] });
    if (t === 'trip_members' && m === 'GET') return send(members);
    if (t === 'settlements') return send(db.settlement ? [db.settlement] : []);
    if (t === 'trip_members' && m === 'DELETE') { db.deleted = members.filter(x => u.search.includes(x.id)); return send(db.deleted); }
    if (t === 'expenses' && m === 'PATCH') { const r = db.expenses.find(e => e.id === eq('id')); Object.assign(r, q.postDataJSON()); return send([r]); }
    if (t === 'expenses' && m === 'GET') return send(db.expenses.filter(e => !e.deleted_at && (!eq('id') || eq('id') === e.id)).map(e => ({ ...e, expense_splits: db.splits.filter(s => s.expense_id === e.id) })));
    if (t === 'expenses' && m === 'POST') {
      const n = ++db.posts;
      if (n === 1 && db.slowFirstPost) await sleep(db.slowFirstPost);
      const row = { created_at: new Date().toISOString(), deleted_at: null, ...q.postDataJSON() };
      row.id ??= `srv${n}`;
      const old = db.expenses.findIndex(e => e.id === row.id);
      if (old >= 0 && !(q.headers().prefer || '').includes('merge-duplicates')) return send({ code: '23505', message: 'duplicate key' }, 409);
      if (old >= 0) db.expenses[old] = row; else db.expenses.push(row);
      return send([row], 201);
    }
    if (t === 'expense_splits' && m === 'DELETE') { const d = db.splits.filter(s => s.expense_id === eq('expense_id')); db.splits = db.splits.filter(s => !d.includes(s)); return send(d); }
    if (t === 'expense_splits' && m === 'GET') return send(db.splits);
    if (t === 'expense_splits' && m === 'POST') {
      const rows = q.postDataJSON(), clash = rows.some(r => db.splits.some(s => s.id === r.id));
      if (clash && !(q.headers().prefer || '').includes('merge-duplicates')) return send({ code: '23505', message: 'duplicate key' }, 409);
      db.splits = db.splits.filter(s => !rows.some(r => r.id === s.id)).concat(rows);
      return send([], 201);
    }
    return send([]);
  };
  return db;
}

const results = [];
const check = (name, ok, got) => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}　→ ${got}`); };

(async () => {
  const srv = http.createServer((q, r) => {
    let f = path.join(DIST, decodeURIComponent(q.url.split('?')[0]).replace('/tripay/', '/'));
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, 'index.html');
    r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'text/plain' }); fs.createReadStream(f).pipe(r);
  });
  await new Promise(r => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}/tripay/`;
  const browser = await chromium.launch();

  async function fresh(o = {}) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
      timezoneId: o.tz ?? 'Asia/Taipei', userAgent: o.ua, serviceWorkers: o.sw ? 'allow' : 'block', permissions: ['clipboard-read', 'clipboard-write'] });
    const db = backend(o);
    await ctx.route(`${API}/**`, db.handle);
    const page = await ctx.newPage();
    if (o.at) await page.clock.setFixedTime(new Date(o.at));
    if (o.login !== false) {
      await page.addInitScript(([k, s]) => { if (!localStorage.getItem(k) && !sessionStorage.getItem('seeded')) { localStorage.setItem(k, s); sessionStorage.setItem('seeded', '1'); } },
        [KEY, JSON.stringify(session(Math.floor((o.at ? Date.parse(o.at) : Date.now()) / 1000) + 3600))]);
    }
    return { ctx, page, db };
  }
  const text = p => p.evaluate(() => document.body.innerText);
  const shot = (p, n) => SHOTS && p.screenshot({ path: path.join(SHOTS, `${n}.png`) });
  const newExpense = async (page, title = '拉麵') => {
    await page.getByText('記一筆', { exact: false }).last().click();
    await page.getByLabel('花費', { exact: true }).fill(title);
    await page.locator('#e-twd').fill('900');
    await page.locator('.fld', { hasText: '誰付的？' }).locator('.chip', { hasText: '小美' }).click();
  };

  const saveBtn = p => p.locator('.btnrow .btn').last();
  const val = async p => [await p.getByLabel('花費', { exact: true }).inputValue(), await p.locator('#e-twd').inputValue()].join('／');

  const has = db => db.expenses.filter(e => !e.deleted_at).map(e => `${e.title}${e.twd_amount}`).sort().join('、');

  const jobs = {
    async 沒網路重開() {
      for (const mode of ['裝置離線', '有訊號但連不上']) {
        const { ctx, page, db } = await fresh({ sw: true });
        await page.goto(base); await page.getByText('釜山').last().waitFor();
        await page.evaluate(() => navigator.serviceWorker.ready); await sleep(500);
        await page.reload(); await page.getByText('釜山').last().waitFor(); await sleep(500);
        await page.evaluate(([k, s]) => localStorage.setItem(k, s), [KEY, JSON.stringify(session(Math.floor(Date.now() / 1000) - 60))]);
        db.down = true; if (mode === '裝置離線') await ctx.setOffline(true);
        const limit = mode === '裝置離線' ? 3000 : 9000;
        const t0 = Date.now(); page.goto(base).catch(() => {});
        await sleep(300);
        const ok = await page.locator('.tcard').first().waitFor({ timeout: limit }).then(() => true, () => false);
        await shot(page, `1_${mode}`);
        check(`① ${mode}、憑證過期，${limit / 1000} 秒內看得到上次的行程`, ok, `${Date.now() - t0}ms ${page.url().replace(base, '/')}`);
        await sleep(Math.max(0, 34000 - (Date.now() - t0)));
        check(`① ${mode}，過了 34 秒沒有被送去登入頁`, !page.url().includes('login'), page.url().replace(base, '/'));
        await ctx.close();
      }
    },
    async 沒有登入() {
      const { ctx, page } = await fresh({ login: false });
      await page.goto(base); await page.getByText('用 Google 繼續').waitFor({ timeout: 5000 });
      check('① 真的沒登入，照樣去登入頁', page.url().endsWith('/login'), page.url().replace(base, '/'));
      await ctx.close();
    },
    async 憑證被伺服器拒絕() {
      const { ctx, page } = await fresh();
      await ctx.route(`${API}/auth/v1/token**`, r => r.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, contentType: 'application/json', body: '{"code":"refresh_token_not_found","message":"Invalid Refresh Token"}' }));
      await page.goto(base); await page.evaluate(([k, s]) => localStorage.setItem(k, s), [KEY, JSON.stringify(session(Math.floor(Date.now() / 1000) - 60))]);
      await page.reload();
      const ok = await page.getByText('用 Google 繼續').waitFor({ timeout: 6000 }).then(() => true, () => false);
      check('① 帳號被伺服器拒絕，會回登入頁', ok, page.url().replace(base, '/'));
      await ctx.close();
    },
    async 沒暫存() {
      for (const later of [false, true]) {
        const { ctx, page, db } = await fresh();
        if (later) {   /* App 開著時才斷線，再切到沒看過的頁 */
          await page.goto(base + 'settings'); await page.getByText('設定').first().waitFor();
          await ctx.setOffline(true); db.down = true; await sleep(200);
          await page.evaluate(() => { history.pushState({}, '', '/tripay/'); dispatchEvent(new PopStateEvent('popstate')); });
        } else { db.down = true; await page.goto(base); }
        await sleep(3500); const t = await text(page);
        await shot(page, `2_沒暫存${later ? '_開著才斷線' : ''}`);
        check(`② 沒有暫存${later ? '（開著才斷線）' : ''}：說「現在讀不到你的行程」`, t.includes('現在讀不到你的行程') && !t.includes('還沒有行程'),
          t.includes('還沒有行程') ? '還沒有行程' : t.includes('現在讀不到') ? '現在讀不到你的行程' : t.slice(0, 60));
        await ctx.close();
      }
    },
    async 慢網路重按() {
      const { ctx, page, db } = await fresh();
      db.slowFirstPost = 17000;
      await page.goto(base + 'trips/t1'); await newExpense(page);
      const save = page.locator('.btnrow .btn').last();
      await save.click(); await page.getByText('現在連不上網路').waitFor({ timeout: 17000 });
      await save.click(); await sleep(5000);
      check('③ 17 秒才到＋再按一次，資料庫只有 1 筆', db.expenses.length === 1, `${db.posts} 次新增、${db.expenses.length} 筆`);
      const n = db.expenses.map(e => db.splits.filter(s => s.expense_id === e.id).length);
      check('③ 分帳每人一份', n.length === 1 && n[0] === 3, n.join('、'));
      await page.getByText('記一筆', { exact: false }).last().click();
      check('③ 存成功後再開是空白的', await page.getByLabel('花費', { exact: true }).inputValue() === '', JSON.stringify(await page.getByLabel('花費', { exact: true }).inputValue()));
      await ctx.close();
    },
    async 分帳那一步慢() {
      const { ctx, page, db } = await fresh(); let n = 0;
      db.hook = async ({ u, m }) => { if (u.pathname.endsWith('/expense_splits') && m === 'POST' && ++n === 1) await sleep(17500); };
      await page.goto(base + 'trips/t1'); await newExpense(page);
      await saveBtn(page).click(); await page.getByText('現在連不上網路').waitFor({ timeout: 17000 });
      await saveBtn(page).click(); await sleep(6000);
      check('③ 分帳那一步慢＋重按，還是 1 筆 3 份', db.expenses.length === 1 && db.splits.length === 3, `送 ${n} 次、${db.expenses.length} 筆 ${db.splits.length} 份`);
      await ctx.close();
    },
    async 第二次失敗第一次慢到() {
      const { ctx, page, db } = await fresh(); let n = 0;
      db.hook = async ({ u, m }) => { if (u.pathname.endsWith('/expenses') && m === 'POST') { if (++n === 1) await sleep(17500); else return 'abort'; } };
      await page.goto(base + 'trips/t1'); await newExpense(page);
      await saveBtn(page).click(); await page.getByText('現在連不上網路').waitFor({ timeout: 17000 });
      await saveBtn(page).click(); await sleep(5000);
      check('③ 第二次失敗、第一次慢到，分帳有寫齊', db.expenses.length === 1 && db.splits.length === 3, `${db.expenses.length} 筆 ${db.splits.length} 份`);
      const closed = !await page.locator('#e-twd').isVisible();   /* 重按的那次等到前一次存好，就當作存好關掉 */
      if (closed) await page.getByText('記一筆', { exact: false }).last().click();
      check('③ 慢慢存好之後表單清空，不會再記一次', await val(page) === '／', `${closed ? '自己關掉、' : ''}${await val(page)}`);
      await ctx.close();
    },
    async 編輯舊帳重按() {
      const { ctx, page, db } = await fresh({ expenses: [exp('e1', 900, 'm0')] }); let n = 0;
      db.hook = async ({ u, m }) => { if (u.pathname.endsWith('/expense_splits') && m === 'POST' && ++n === 1) await sleep(17500); };
      await page.goto(base + 'trips/t1?expense=e1'); await page.locator('#e-twd').waitFor(); await sleep(800);
      await saveBtn(page).click(); await page.getByText('現在連不上網路').waitFor({ timeout: 17000 });
      await saveBtn(page).click(); await sleep(5000);
      check('③ 改舊帳時重按，分帳還是 3 份', n >= 1 && db.splits.length === 3, `送 ${n} 次、${db.splits.length} 份`);
      await ctx.close();
    },
    async 說連不上之後又改() {
      const start = async () => {
        const x = await fresh(); x.db.slowFirstPost = 17500;
        await x.page.goto(base + 'trips/t1'); await newExpense(x.page);
        await saveBtn(x.page).click(); await x.page.getByText('現在連不上網路').waitFor({ timeout: 17000 });
        return x;
      };
      const reopen = async p => { await p.mouse.click(195, 12); await sleep(500); await p.getByText('記一筆', { exact: false }).last().click(); await sleep(400); };
      await Promise.all([
        (async () => {
          const { ctx, page, db } = await start();
          await page.locator('#e-twd').fill('950'); await sleep(4500); await reopen(page);
          check('⑥ 改成 950 沒再按就關掉，重開還在', await val(page) === '拉麵／950', await val(page));
          await saveBtn(page).click(); await sleep(1500);
          check('③ 再存是改同一筆，不是多一筆', has(db) === '拉麵950' && db.splits.length === 3, `${has(db)}、${db.splits.length} 份`);
          await ctx.close();
        })(),
        (async () => {
          const { ctx, page, db } = await start(); await reopen(page); await sleep(4000);
          check('③ 重開後那筆慢慢存好了，表單清空', await val(page) === '／', await val(page));
          await page.getByLabel('花費', { exact: true }).fill('咖啡'); await page.locator('#e-twd').fill('120');
          await page.locator('.fld', { hasText: '誰付的？' }).locator('.chip', { hasText: '小美' }).click();
          await saveBtn(page).click(); await sleep(1500);
          check('③ 接著記別的，前一筆不會被蓋掉', has(db) === '咖啡120、拉麵900', has(db));
          await ctx.close();
        })(),
        (async () => {
          const { ctx, page, db } = await start(); await reopen(page);
          await page.getByLabel('花費', { exact: true }).fill('咖啡'); await page.locator('#e-twd').fill('120'); await sleep(4000);
          await saveBtn(page).click(); await sleep(1500);
          check('③ 還沒存好就改記別的，兩筆都在', has(db) === '咖啡120、拉麵900' && db.splits.length === 6, `${has(db)}、${db.splits.length} 份`);
          await ctx.close();
        })(),
      ]);
    },
    /* 按了幾次、中間改過內容，較早的那次比較晚到 */
    async 先按的比較晚到() {
      const offline = p => p.getByText('現在連不上網路').first().waitFor({ timeout: 17000 });
      const add = (when) => ({ db }) => { let n = 0; db.hook = ({ u, m }) => u.pathname.endsWith('/expenses') && m === 'POST' ? when(++n) : null; };
      const run = async (o, setup, go) => { const x = await fresh(o); setup(x); await go(x); await x.ctx.close(); };
      const slow = ms => sleep(ms).then(() => null);
      await Promise.all([
        run({}, add(n => n === 1 ? slow(17500) : n === 2 ? 'abort' : null), async ({ page, db }) => {
          await page.goto(base + 'trips/t1'); await newExpense(page); await saveBtn(page).click(); await offline(page);
          await page.locator('#e-twd').fill('950'); await saveBtn(page).click(); await sleep(5000);
          const said = (await text(page)).includes('剛剛那筆存好了');
          check('③ 改成 950 沒存進去、900 才到：950 留在表單上', await val(page) === '拉麵／950' && !said, `${await val(page)}、資料庫 ${has(db)}`);
          await page.reload(); await page.getByText('記一筆', { exact: false }).last().click(); await sleep(500);
          check('③ 關掉 App 重開，950 也還在', await val(page) === '拉麵／950', await val(page));
        }),
        run({}, add(n => n === 1 ? slow(17500) : n === 2 ? 'abort' : null), async ({ page, db }) => {
          await page.goto(base + 'trips/t1'); await newExpense(page); await saveBtn(page).click(); await offline(page);
          await page.locator('#e-twd').fill('950'); await saveBtn(page).click(); await sleep(7000);
          await saveBtn(page).click(); await sleep(2500);
          check('③ 900 才到、950 失敗後再按一次，是 950', has(db) === '拉麵950' && db.splits.length === 3, `${has(db)}、${db.splits.length} 份`);
        }),
        run({}, ({ db }) => { let n = 0; db.hook = ({ u, m }) => u.pathname.endsWith('/expense_splits') && m === 'POST' ? (++n === 1 ? slow(20000) : 'abort') : null; }, async ({ page, db }) => {
          await page.goto(base + 'trips/t1'); await newExpense(page); await saveBtn(page).click(); await offline(page);
          await saveBtn(page).click(); await sleep(8000);
          check('③ 沒改內容又按一次，前一次已存好就不動它，分帳不會變 0', has(db) === '拉麵900' && db.splits.length === 3, `${has(db)}、${db.splits.length} 份`);
        }),
        run({}, add(n => n === 1 ? 'abort' : n === 2 ? slow(18000) : null), async ({ page, db }) => {
          await page.goto(base + 'trips/t1'); await newExpense(page); await saveBtn(page).click(); await offline(page); await sleep(4000);
          await saveBtn(page).click(); await offline(page); await page.locator('#e-twd').fill('950'); await saveBtn(page).click(); await sleep(6000);
          check('③ 900 慢慢送到、後按的 950 為準', has(db) === '拉麵950' && db.splits.length === 3, `${has(db)}、${db.splits.length} 份`);
        }),
        run({ expenses: [exp('e1', 800, 'm0')] }, ({ db }) => { let n = 0; db.hook = ({ u, m }) => u.pathname.endsWith('/expenses') && m === 'PATCH' && ++n === 1 ? slow(17500) : null; }, async ({ page, db }) => {
          await page.goto(base + 'trips/t1?expense=e1'); await page.locator('#e-twd').waitFor(); await sleep(800);
          await page.locator('#e-twd').fill('900'); await saveBtn(page).click(); await offline(page);
          await page.locator('#e-twd').fill('950'); await saveBtn(page).click(); await sleep(5500);
          check('③ 改舊帳也一樣，950 為準', has(db) === '晚餐950' && db.splits.length === 3, `${has(db)}、${db.splits.length} 份`);
        }),
        run({}, ({ db }) => { let n = 0; db.hook = ({ u, m }) => u.pathname.endsWith('/expense_splits') && m === 'POST' && ++n === 1 ? slow(17500) : null; }, async ({ page, db }) => {
          await page.goto(base + 'trips/t1'); await newExpense(page); await page.getByText('只算一個人').click(); await sleep(300);
          const pick = w => page.locator('.chip:visible', { hasText: w }).last().click();
          await pick('阿明'); await saveBtn(page).click(); await offline(page); await pick('王小明'); await saveBtn(page).click(); await sleep(5000);
          const who = db.splits.map(s => s.member_id).join('、');
          check('③ 只算阿明改成只算王小明，分帳只剩王小明', db.expenses.length === 1 && who === 'm1' && db.expenses[0].individual_member_id === 'm1', who);
        }),
        run({}, ({ db }) => { db.slowFirstPost = 17500; }, async ({ page, db }) => {
          await page.goto(base + 'trips/t1'); await newExpense(page, ''); await saveBtn(page).click(); await offline(page);
          await page.mouse.click(195, 12); await sleep(500); await page.getByText('記一筆', { exact: false }).last().click(); await sleep(400);
          await page.locator('#e-twd').fill('120'); await sleep(4000); await saveBtn(page).click(); await sleep(1500);
          check('③ 沒寫品名、金額換了，當成另一筆', has(db) === '120、900', has(db));
        }),
      ]);
    },
    async 記完帳馬上移除成員() {
      const { ctx, page, db } = await fresh();
      const nav = p => page.evaluate(x => { history.pushState({}, '', x); dispatchEvent(new PopStateEvent('popstate')); }, '/tripay/' + p);
      const row = page.locator('.rowb', { hasText: '阿明' }).first();
      await page.goto(base + 'trips/t1/edit'); await row.waitFor(); await sleep(800);
      await row.locator('button').last().click(); await sleep(300);   /* 這時還沒有帳，拿得掉 */
      const could = !await row.isVisible();
      db.expenses.push(exp('e9', 900, 'm0')); db.splits.push(...splits('e9'));   /* 還沒按儲存，帳就進來了 */
      await page.getByRole('button', { name: '儲存' }).click(); await sleep(1500);
      check('按儲存時才發現有帳：擋下來並說原因', could && !db.deleted.length && (await text(page)).includes('不能移除'), `刪了 ${db.deleted.length} 位`);
      await page.goto(base + 'trips/t1/edit'); await row.waitFor(); await sleep(800);
      db.expenses = []; db.splits = []; await page.reload(); await row.waitFor(); await sleep(800);
      await nav('trips/t1'); await sleep(600); await newExpense(page); await saveBtn(page).click(); await sleep(1200);
      await nav('trips/t1/edit'); await row.waitFor(); await sleep(800);
      await row.locator('button').last().click({ force: true }); await sleep(300);
      check('剛記完帳馬上去移除成員，移除不掉', await row.isVisible() && db.splits.length === 3, `${db.splits.length} 份分帳`);
      await ctx.close();
    },
    async 換憑證很慢() {
      const { ctx, page, db } = await fresh({ expenses: [exp('e1', 900, 'm0')] });
      await page.goto(base); await page.getByText('釜山').last().waitFor();
      await page.evaluate(([k, s]) => localStorage.setItem(k, s), [KEY, JSON.stringify({ ...session(Math.floor(Date.now() / 1000) - 60), access_token: 'OLD.y.z' })]);
      let denied = 0;
      db.hook = async ({ q, u }) => { if (u.pathname === '/auth/v1/token') await sleep(8000); else if ((q.headers().authorization || '').includes('OLD')) { denied++; return { status: 401, body: { code: 'PGRST303', message: 'JWT expired' } }; } };
      let said = false; const t0 = Date.now(); await page.goto(base);
      while (Date.now() - t0 < 12000) { const t = await text(page); said ||= t.includes('讀不到'); if (t.includes('釜山')) break; await sleep(200); }
      check('① 換憑證要 8 秒，換好就看得到行程，不說讀不到', denied > 0 && !said && (await text(page)).includes('釜山'), `${Date.now() - t0}ms、被擋 ${denied} 次、${said ? '說了讀不到' : '沒說讀不到'}`);
      await ctx.close();
    },
    async 看到一半斷線切回來() {
      for (const [name, path, word, o] of [['分享頁', 'share/tok', '消費明細', { login: false }], ['設定頁', 'settings', '王小明', {}]]) {
        const { ctx, page, db } = await fresh({ ...o, expenses: [exp('e1', 900, 'm0')] });
        await page.goto(base + path); await page.getByText(word).first().waitFor({ timeout: 5000 });
        await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 90000; });
        await ctx.setOffline(true); db.down = true; await sleep(300);
        await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange'))); await sleep(9000);
        check(`② ${name}看到一半斷線、切出去再回來，內容還在`, (await text(page)).includes(word), (await text(page)).replace(/\n+/g, ' ').slice(0, 50));
        await ctx.close();
      }
    },
    async 移除成員時讀不到紀錄() {
      const { ctx, page, db } = await fresh({ expenses: [exp('e1', 900, 'm0')] });
      let cut = true; const deleted = [];
      db.hook = async ({ u, m }) => { if (m === 'DELETE') deleted.push(u.pathname); if (cut && m === 'GET' && (u.searchParams.get('select') || '').startsWith('id,payer')) return 'abort'; };
      await page.goto(base + 'trips/t1/edit'); const row = page.locator('.rowb', { hasText: '阿明' }).first(); await row.waitFor(); await sleep(1000);
      await row.locator('button').last().click(); await sleep(300);
      check('讀不到有沒有紀錄時，不准移除成員', await row.isVisible() && (await text(page)).includes('先不能移除') && !deleted.length, await row.isVisible() ? '擋下來了' : '被移除了');
      await ctx.close();
    },
    async 開著才斷線按存檔() {
      const { ctx, page, db } = await fresh();
      await page.goto(base + 'trips/t1'); await newExpense(page);
      await ctx.setOffline(true); db.down = true; await sleep(300);
      await page.locator('.btnrow .btn').last().click();
      const said = await page.getByText('現在連不上網路').waitFor({ timeout: 2000 }).then(() => true, () => false);
      check('③ 開著才斷線，按存檔 2 秒內說連不上', said, await page.locator('.btnrow .btn').last().innerText());
      await ctx.setOffline(false); db.down = false; await sleep(2500);
      check('③ 網路回來不會自己偷偷存進去', db.expenses.length === 0, `${db.expenses.length} 筆`);
      await page.locator('.btnrow .btn').last().click(); await sleep(1500);
      check('③ 再按一次就存進去 1 筆', db.expenses.length === 1, `${db.expenses.length} 筆`);
      await ctx.close();
    },
    async 清晨日期() {
      for (const [tz, off] of [['Asia/Taipei', '+08:00'], ['Asia/Tokyo', '+09:00']]) for (const hm of ['00:10', '07:20', '08:10', '23:50']) {
        const { ctx, page } = await fresh({ tz, at: `2026-03-14T${hm}:00${off}` });
        await page.goto(base); const st = await page.locator('.tcard .stamp').first().innerText();
        await page.goto(base + 'trips/t1'); await page.getByText('記一筆', { exact: false }).last().click();
        const d = await page.locator('.datefield input').inputValue();
        if (tz === 'Asia/Taipei' && hm === '07:20') await shot(page, '4_清晨');
        check(`④ ${tz} 出發日 ${hm}`, d === '2026-03-14' && st === '旅途中', `${d}、${st}`);
        await ctx.close();
      }
    },
    async 文字摘要() {
      const now = [exp('e1', 3000, 'm0'), exp('e2', 600, 'm2')];
      const frozen = { id: 's1', trip_id: 't1', status: 'confirmed', created_at: '2026-03-20', settlement_items: [{ id: 'i1', from_member_id: 'm1', to_member_id: 'm0', amount: 1000 }, { id: 'i2', from_member_id: 'm2', to_member_id: 'm0', amount: 1000 }] };
      for (const [name, o, need, not] of [
        ['沒結算過', { expenses: now }, ['還沒結算，目前是', '$ 1,200', '$ 600'], []],
        ['結算後按了重新計算', { expenses: now, settlement: frozen }, ['還沒結算，目前是', '$ 1,200', '$ 600'], ['$ 1,000']],
        ['已結算、帳又改過', { expenses: now, settlement: frozen, trip: { status: 'settled' } }, ['$ 1,000', '帳有變動'], ['還沒結算']],
      ]) {
        const { ctx, page } = await fresh(o);
        await page.goto(base + 'trips/t1/share'); await page.getByText('複製文字摘要').waitFor(); await sleep(800);
        await page.getByText('複製文字摘要').click(); await sleep(400);
        const c = await page.evaluate(() => navigator.clipboard.readText());
        check(`⑤ ${name}`, need.every(x => c.includes(x)) && !not.some(x => c.includes(x)) && !/null|undefined/.test(c), c.replace(/\n/g, ' ／ '));
        await ctx.close();
      }
    },
    async 誤關表單() {
      const { ctx, page, db } = await fresh();
      await page.goto(base + 'trips/t1'); await newExpense(page);
      await shot(page, '6a_打到一半');
      const val = async () => [await page.getByLabel('花費', { exact: true }).inputValue(), await page.locator('#e-twd').inputValue()].join('／');
      await page.mouse.click(195, 12); await sleep(400);
      await page.getByText('記一筆', { exact: false }).last().click(); await sleep(400);
      await shot(page, '6b_重開還在');
      check('⑥ 點灰底關掉，重開內容還在', await val() === '拉麵／900', await val());
      await page.reload(); await page.getByText('記一筆', { exact: false }).last().click();
      check('⑥ App 整個關掉重開也在', await val() === '拉麵／900', await val());
      const clear = page.getByText('清掉重記');
      const can = await clear.isVisible();
      if (can) { await clear.click(); await sleep(200); }
      check('⑥ 可以清掉', can && await val() === '／', can ? await val() : '沒有清掉的按鈕');
      const w = await page.evaluate(() => { const b = document.querySelector('.sheetbody'); return [b.scrollWidth, b.clientWidth]; });
      check('⑥ 表單不會左右滑', w[0] <= w[1], w.join('/'));
      check('⑥ 全程沒有寫進資料庫', db.posts === 0, `${db.posts} 次`);
      await ctx.close();
    },
    async 從LINE進來() {
      const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.19.0';
      const { ctx, page } = await fresh({ ua, login: false });
      await page.goto(base); await page.locator('.gbtn').waitFor();
      const href = await page.locator('.gbtn').getAttribute('href');
      await shot(page, '7_LINE');
      check('⑦ LINE 裡的按鈕改開手機瀏覽器', (href || '').endsWith('/tripay/?openExternalBrowser=1'), href);
      await page.goto(base + '?openExternalBrowser=1'); await page.locator('.gbtn').waitFor();
      const t = await text(page); await shot(page, '7_LINE_沒跳過去');
      check('⑦ 沒跳過去時教手動的方法', t.includes('用預設瀏覽器開啟'), t.replace(/\n+/g, ' ').slice(0, 90));
      await ctx.close();
      const s = await fresh({ login: false }); await s.page.goto(base + '?openExternalBrowser=1');
      await s.page.getByText('用 Google 繼續').waitFor();
      check('⑦ 一般瀏覽器照舊是 Google 登入', !(await text(s.page)).includes('LINE'), '用 Google 繼續');
      await s.ctx.close();
    },
  };
  const only = process.env.ONLY?.split(',');
  await Promise.all(Object.entries(jobs).filter(([k]) => !only || only.includes(k)).map(([k, f]) => f().catch(e => check(k, false, `走不下去：${e.message.split('\n')[0]}`))));
  await browser.close(); srv.close();
  const bad = results.filter(x => !x).length;
  console.log(`\n${results.length} 項，${bad} 項沒過`); process.exit(bad || !results.length ? 1 : 0);
})();
