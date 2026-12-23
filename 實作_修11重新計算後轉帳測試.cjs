/* 修-11　重新計算之後，「給誰多少」要照現在的帳算（分享頁 s06、結算頁 s05）。
   需要 dist-harness（`npx vite build --mode harness`）。
   反向比對（已結算且帳沒變 → 逐字一樣）需要改動前的建置：`PRE=<dist-harness 路徑> node 本檔`。
   ⚠️ PRE 必須是「改動前的 SharePage／SettlementPage／format.ts ＋ **這一版的** fixtures.ts」建置的
      （舊 fixtures 沒有 `?reopen=`，兩邊會載入不同的假資料）。沒給 PRE → 那兩項算失敗，不是跳過。
   ⚠️ 結算頁 active 時本來就走即時的轉帳卡，分得出改前改後的是**成員卡**那幾條；
      對 PRE 跑本檔，成員卡與分享頁的轉帳列會紅（2026-12-20 實測 11 條紅）。 */
const fs = require('fs'), path = require('path'), http = require('http');
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = path.resolve('dist-harness');
const PRE = process.env.PRE ? path.resolve(process.env.PRE) : null;
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log(`   [${c ? 'v' : 'X'}] ${m}`); };
const MIME = { '.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2',
               '.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.json':'application/json','.png':'image/png' };
function serve(dir) {
  return new Promise(res => {
    const srv = http.createServer((q, r) => {
      const f = path.join(dir, decodeURIComponent(q.url.split('?')[0]));
      if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(r);
    });
    srv.listen(0, '127.0.0.1', () => res({ srv, port: srv.address().port }));
  });
}
const STALE = '這次結算之後帳有變動，數字跟現在的帳不一樣了';
const num = s => Number(String(s).replace(/[^\d.-]/g, ''));

(async () => {
  const { srv, port } = await serve(DIST);
  const pre = PRE ? await serve(PRE) : null;
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new' });
  const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 140)));
  const go = async (q, port0 = port) => {
    await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await p.goto(`http://127.0.0.1:${port0}/harness.html?${q}`, { waitUntil: 'networkidle0' });
    await p.waitForFunction(() => !document.querySelector('.spin'), { timeout: 8000 }).catch(() => {});
    await new Promise(r => setTimeout(r, 250));
  };
  const openDetails = () => p.evaluate(() => {
    const bt = [...document.querySelectorAll('button.detailtoggle')][0];
    if (bt && !document.querySelector('[data-settle-row]')) bt.click();
  }).then(() => new Promise(r => setTimeout(r, 200)));
  /* 轉帳列（TransferView 的 .txrow 或分享頁箭頭列 .rowb 含 →）的金額 */
  const txAmounts = () => p.evaluate(() => {
    const rows = [...document.querySelectorAll('.txrow'), ...[...document.querySelectorAll('.rowb')].filter(r => r.textContent.includes('→'))];
    return rows.map(r => r.querySelector('.money')?.textContent.trim() ?? '');
  });
  /* 每張卡：右上角金額 vs 給誰／誰給你各列加總 */
  const cards = () => p.evaluate(() => [...document.querySelectorAll('[data-settle-row]')].map(c => {
    const head = c.querySelector('.netrow .money').textContent.trim();
    const sign = head.startsWith('可以拿回') ? 1 : head.startsWith('要給出') ? -1 : head === '剛好打平' ? 0 : NaN;
    const v = sign * Number(head.replace(/[^\d]/g, '') || 0);
    const lines = [...c.querySelectorAll('.netwho > div')].map(d => {
      const amt = Number(d.querySelector('.money').textContent.replace(/[^\d]/g, ''));
      return d.textContent.trim().startsWith('給 ') ? -amt : amt;
    });
    return { name: c.querySelector('.netrow .flex-1').textContent.trim(), v, sum: lines.reduce((a, x) => a + x, 0), n: lines.length };
  }));
  const count = (t) => p.evaluate(t => document.body.innerText.split(t).length - 1, t);

  for (const [scr, label] of [['s06', '分享頁'], ['s05', '結算頁']]) {
    await go(`screen=${scr}&reopen=1`);
    const amts = await txAmounts();
    ok(amts.filter(a => num(a) === 200).length === 2, `${label} 轉帳列 200 出現 ${amts.filter(a => num(a) === 200).length} 處（${amts.join(' / ')}）`);
    ok(amts.filter(a => num(a) === 100).length === 0, `${label} 轉帳列 100 出現 ${amts.filter(a => num(a) === 100).length} 處（反向）`);
    await openDetails();
    const cs = await cards();
    const nMem = await p.evaluate(() => window.__HARNESS_FIXTURE__.members.length);
    ok(cs.length === nMem, `${label} 量到 ${cs.length} 張成員卡（成員 ${nMem} 位）`);
    ok(cs.filter(c => c.v !== 0).length >= 3, `${label} 非打平的卡 ${cs.filter(c => c.v !== 0).length} 張（目標存在）`);
    for (const c of cs) ok(Number.isFinite(c.v) && (c.v === 0 || c.n >= 1) && Math.abs(c.v - c.sum) <= 1,
      `${label} ${c.name}：右上角 ${c.v}、各列加總 ${c.sum}（${c.n} 列）`);
    const gv = await p.evaluate(() => [...document.querySelectorAll('.netwho > div')].map(d => d.textContent.trim()));
    ok(gv.some(x => /給 .* \$ 200/.test(x)) && !gv.some(x => /\$ 100$/.test(x)), `${label} 卡內「給 C」= 200（${gv.join(' | ')}）`);
    ok((await count(STALE)) === 0, `${label} active 時不出現「帳有變動」（反向）`);
  }

  /* 6　settled、凍結 100、即時 200 → 兩頁各 1 處提示；分享頁按鈕數跟改動前一樣 */
  for (const [scr, label] of [['s06', '分享頁'], ['s05', '結算頁']]) {
    await go(`screen=${scr}&reopen=1&state=settled`);
    ok((await count(STALE)) === 1, `${label} settled＋帳改過 →「帳有變動」${await count(STALE)} 處`);
    const amts = await txAmounts();
    ok(amts.filter(a => num(a) === 100).length >= 2, `${label} settled 仍顯示凍結值 100（${amts.join(' / ')}）`);
    if (scr === 's06') {
      const nNow = await p.evaluate(() => document.querySelectorAll('button').length);
      if (pre) {
        await go(`screen=${scr}&reopen=1&state=settled`, pre.port);
        const nPre = await p.evaluate(() => document.querySelectorAll('button').length);
        ok(nNow === nPre, `分享頁按鈕數 改前 ${nPre} / 改後 ${nNow}`);
      } else ok(false, '沒給 PRE，分享頁按鈕數沒有比對（不算通過）');
    }
  }

  /* 5　反向：settled 且帳沒變 → 兩頁跟改動前逐字一樣（另外加原本的 settled／done／stale／archived 樣本） */
  if (pre) {
    const qs = ['reopen=0&state=settled', 'state=settled', 'state=done', 'state=stale', 'state=archived'];
    for (const scr of ['s05', 's06']) for (const q of qs) {
      const grab = async (pt) => { await go(`screen=${scr}&${q}`, pt); await openDetails(); return p.evaluate(() => document.body.innerText); };
      /* 唯一允許的差異是本節第 3 項：負零「$ -0」改顯示「$ 0」。先數出幾處再正規化，其餘必須逐字相同 */
      const a0 = await grab(pre.port), z0 = await grab(port);
      /* 分享頁 `state=stale`（已結算但帳改過）是第 2 項要新增提示的那一態：只准多那一行 */
      const addStale = scr === 's06' && q === 'state=stale';
      /* 新提示是一個段落，前後會多出空行——比對時兩邊都不看空行 */
      const noBlank = t => t.split('\n').filter(l => l.trim() !== '').join('\n');
      const z = noBlank(addStale ? z0.split('\n').filter(l => l.trim() !== STALE).join('\n') : z0);
      if (addStale) ok(z0.split('\n').filter(l => l.trim() === STALE).length === 1, `s06&state=stale 新增「帳有變動」恰好 1 行`);
      const negZero = (a0.match(/\$ -0(?![\d,])/g) || []).length;
      const a = noBlank(a0.replace(/\$ -0(?![\d,])/g, '$ 0'));
      ok(a === z && a.length > 50, `${scr}&${q} 改前改後 innerText 逐字相同（${a.length} 字；其中負零 ${negZero} 處改為 $ 0）`);
    }
  } else ok(false, '沒給 PRE，已結算畫面的逐字比對沒有執行（不算通過）');

  ok(errs.length === 0, `頁面錯誤 ${errs.length}：${errs.join(' | ')}`);
  console.log(`\n修-11：${pass} 過 / ${fail} 不過`);
  await b.close(); srv.close(); pre?.srv.close();
  process.exit(fail ? 1 : 0);
})();
