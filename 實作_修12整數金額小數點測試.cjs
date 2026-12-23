/* 修-12　整數金額欄打小數點：打字當下數字不准併進整數（1,505），離開欄位／存檔時四捨五入（151）。
   附帶：計算依據明細可點的列尾加 `›`（S-05 與原型 S-05 一致；已封存、分享頁、加總列沒有）。
   需要 dist-harness（`npx vite build --mode harness`）。找不到目標一律算失敗。
     node 實作_修12整數金額小數點測試.cjs */
const fs = require('fs'), path = require('path'), http = require('http');
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = path.resolve(process.env.DIST || 'dist-harness');
const PROTO = path.resolve('Tripay_原型.html');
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
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const { srv, port } = await serve(DIST);
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new' });
  const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 160)));
  const go = async (q, w = 390) => {
    await p.setViewport({ width: w, height: 844, isMobile: true, hasTouch: true });
    await p.goto(`http://127.0.0.1:${port}/harness.html?${q}`, { waitUntil: 'networkidle0' });
    await p.waitForFunction(() => !document.querySelector('.spin'), { timeout: 8000 }).catch(() => {});
    await sleep(200);
  };
  const val = sel => p.$eval(sel, e => e.value);
  /* 一個字一個字打（鍵盤事件），每打一個字讀一次 */
  const typeEach = async (sel, text) => {
    await p.focus(sel);
    await p.evaluate(s => { const el = document.querySelector(s); el.setSelectionRange(el.value.length, el.value.length); }, sel);
    const seen = [];
    for (const ch of text) { await p.keyboard.type(ch); await sleep(40); seen.push(await val(sel)); }
    return seen;
  };
  const blur = sel => p.evaluate(s => document.querySelector(s).blur(), sel).then(() => sleep(120));
  const clear = sel => p.evaluate(s => { const el = document.querySelector(s);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true })); }, sel).then(() => sleep(80));
  const typeCase = async (label, sel, text, bad, want) => {
    const found = await p.$(sel);
    ok(!!found, `${label}：欄位 ${sel} 找得到`);
    if (!found) return;
    await clear(sel);
    const seen = await typeEach(sel, text);
    ok(seen.length === text.length && !seen.includes(bad), `${label}：逐字打「${text}」過程 ${JSON.stringify(seen)}，沒出現 ${bad}`);
    await blur(sel);
    const v = await val(sel);
    ok(v === want, `${label}：離開欄位後＝「${v}」（要 ${want}）`);
  };

  /* 2　台幣欄 */
  await go('screen=s04');
  await typeCase('2 台幣欄', '#e-twd', '150.5', '1,505', '151');
  await typeCase('2 台幣欄 150.4', '#e-twd', '150.4', '1,504', '150');
  await typeCase('2 台幣欄 150.', '#e-twd', '150.', '__', '150');

  /* 3　日圓外幣欄 */
  await go('screen=s04&cur=JPY');
  await typeCase('3 日圓外幣欄', '#e-for', '150.5', '1,505', '151');
  /* 3　各自金額用台幣填的一格 */
  await go('screen=s04');
  await p.evaluate(() => [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '各付各的')?.click());
  await sleep(250);
  const indivSel = await p.evaluate(() => { const i = document.querySelector('input[id^="ei-"]'); return i ? `#${i.id}` : null; });
  const fillCur = await p.evaluate(() => document.querySelector('input[id^="ei-"]')?.classList.contains('forcur'));
  ok(indivSel && fillCur === false, `3 各自金額欄 ${indivSel}（用台幣填：${fillCur === false}）`);
  if (indivSel) await typeCase('3 各自金額（台幣）', indivSel, '150.5', '1,505', '151');

  /* 4　美元外幣欄（兩位小數）回歸 */
  await go('screen=s04&cur=USD');
  await typeCase('4 美元外幣欄', '#e-for', '12.34', '1,234', '12.34');

  /* 5　不離開欄位直接按存檔：送出去的台幣＝151 */
  await go('screen=s04');
  await p.evaluate(() => { const el = document.querySelector('input[aria-label="花費"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'ZZ 修12');
    el.dispatchEvent(new Event('input', { bubbles: true })); });
  /* 存檔必填：誰付的（選 Alex） */
  await p.evaluate(() => [...document.querySelectorAll('button')].find(x => x.textContent.trim().endsWith('Alex'))?.click());
  await sleep(150);
  await clear('#e-twd');
  await typeEach('#e-twd', '150.5');
  const focused = await p.evaluate(() => document.activeElement?.id);
  const n0 = await p.evaluate(() => window.__SERVED__.expenses.length);
  /* `.click()` 不移動焦點——等於游標還在欄位裡就按存檔 */
  await p.evaluate(() => [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '記下來').click());
  await sleep(600);
  const sent = await p.evaluate(n0 => { const e = window.__SERVED__.expenses; return e.length > n0 ? e[e.length - 1] : null; }, n0);
  ok(focused === 'e-twd' && sent && sent.title === 'ZZ 修12' && sent.twd_amount === 151,
    `5 游標在欄位（${focused}）直接存檔：送出 twd_amount＝${sent && sent.twd_amount}（要 151）`);

  /* 7　明細列尾 `›` */
  const chev = () => p.evaluate(() => {
    const items = [...document.querySelectorAll('[data-settle-row] .partlist .pl:not(.pltot)')];
    const tot = document.querySelector('[data-settle-row] .partlist .pltot');
    const sv = items.map(x => [...x.querySelectorAll('svg')].map(s => { const r = s.getBoundingClientRect(); return [r.width, r.height]; }));
    const card = items[0]?.closest('[data-settle-row]');
    const rowB = card?.querySelector('.partrow[aria-expanded="true"] b.money')?.getBoundingClientRect().right;
    const itB = items[0]?.querySelector('b')?.getBoundingClientRect().right;
    const totB = tot?.querySelector('b')?.getBoundingClientRect().right;
    const long = items.find(x => (x.querySelector('.pn')?.textContent.length || 0) >= 20);
    const lb = long?.querySelector('b'); const lh = lb ? parseFloat(getComputedStyle(lb).lineHeight) : NaN;
    return { n: items.length, sv, totSvg: tot ? tot.querySelectorAll('svg').length : -1, rowB, itB, totB,
             longOne: lb ? lb.getBoundingClientRect().height <= lh * 1.3 : false };
  });
  const openShared = async () => {
    await p.evaluate(() => { const t = document.querySelector('button.detailtoggle');
      if (t && !document.querySelector('[data-settle-row]')) t.click(); });
    await sleep(200);
    await p.evaluate(() => document.querySelector('[data-settle-row] .partrow[data-part="shared"]')?.click());
    await sleep(200);
  };
  await go('screen=s05&ledger=long', 320);
  await openShared();
  const c7 = await chev();
  ok(c7.n >= 30 && c7.sv.every(a => a.length === 1 && Math.abs(a[0][0] - 16) <= 1 && Math.abs(a[0][1] - 16) <= 1),
    `7 結算頁 ${c7.n} 筆可點明細各 1 個 16×16 svg（${JSON.stringify(c7.sv[0])}）`);
  ok(c7.totSvg === 0, `7 「N 筆加起來」沒有 svg（${c7.totSvg}）`);
  ok(c7.rowB != null && Math.abs(c7.itB - c7.rowB) <= 1 && Math.abs(c7.totB - c7.rowB) <= 1,
    `7 金額右緣：行 ${c7.rowB?.toFixed(1)}／明細 ${c7.itB?.toFixed(1)}／加總 ${c7.totB?.toFixed(1)}（差 ≤ 1）`);
  ok(c7.longOne, '7 320 寬長名稱那一列金額不折行');
  for (const [q, label] of [['screen=s05&ledger=long&state=archived', '已封存'], ['screen=s06&ledger=long', '分享頁']]) {
    await go(q, 320); await openShared();
    const c = await chev();
    ok(c.n >= 30 && c.sv.every(a => a.length === 0), `7 ${label}：明細 ${c.n} 列 svg 都是 0（反向）`);
    ok(Math.abs(c.itB - c.rowB) <= 1, `7 ${label}：金額右緣仍對齊（行 ${c.rowB?.toFixed(1)}／明細 ${c.itB?.toFixed(1)}）`);
  }

  /* 7　原型 S-05 同樣量一次 */
  const q = await b.newPage();
  q.on('pageerror', e => errs.push('原型 ' + String(e).slice(0, 140)));
  await q.setViewport({ width: 1280, height: 900 });
  await q.goto('file://' + PROTO, { waitUntil: 'load' });
  await q.evaluate(() => {
    document.querySelector('#modesw button[data-m="op"]').click();
    document.querySelector('#s05data button[data-f="tlong"]').click();
    document.querySelector('#s05rig button[data-p="partial"]').click();
    if (!document.querySelector('#scr-s05 [data-settle-row]')) document.querySelector('#s05detail').click();
    document.querySelector('#scr-s05 [data-settle-row] .partrow[data-part="shared"]').click();
  });
  await sleep(150);
  const pr = await q.evaluate(() => {
    const items = [...document.querySelectorAll('#scr-s05 [data-settle-row] .partlist .pl:not(.pltot)')];
    const tot = document.querySelector('#scr-s05 [data-settle-row] .partlist .pltot');
    const card = items[0].closest('[data-settle-row]');
    return { n: items.length, sv: items.map(x => [...x.querySelectorAll('svg')].map(s => { const r = s.getBoundingClientRect(); return [r.width, r.height]; })),
      totSvg: tot.querySelectorAll('svg').length,
      rowB: card.querySelector('.partrow[aria-expanded="true"] b.money').getBoundingClientRect().right,
      itB: items[0].querySelector('b').getBoundingClientRect().right };
  });
  ok(pr.n >= 30 && pr.sv.every(a => a.length === 1 && Math.abs(a[0][0] - 16) <= 1), `7 原型：${pr.n} 筆明細各 1 個 16px svg`);
  ok(pr.totSvg === 0 && Math.abs(pr.itB - pr.rowB) <= 1, `7 原型：加總列沒有 svg、明細金額右緣對齊行（差 ${Math.abs(pr.itB - pr.rowB).toFixed(1)}）`);
  await q.evaluate(() => { document.querySelector('#s05st button[data-ts="archived"]').click(); });
  await sleep(100);
  await q.evaluate(() => { const r = document.querySelector('#scr-s05 [data-settle-row] .partrow[data-part="shared"]');
    if (r.getAttribute('aria-expanded') !== 'true') r.click(); });
  await sleep(100);
  const pa = await q.evaluate(() => [...document.querySelectorAll('#scr-s05 .partlist .pl')].reduce((a, x) => a + x.querySelectorAll('svg').length, 0));
  ok(pa === 0, `7 原型已封存：明細 svg 共 ${pa} 個（反向）`);

  ok(errs.length === 0, `頁面錯誤 ${errs.length}：${errs.join(' | ')}`);
  console.log(`\n修-12：${pass} 過 / ${fail} 不過`);
  await b.close(); srv.close();
  process.exit(fail ? 1 : 0);
})();
