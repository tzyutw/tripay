/* 實-12　結算頁「計算依據」每一行可展開明細、明細點一筆直接進編輯（S-05），分享頁只展開不可點（S-06）。
   需要 dist-harness（`npx vite build --mode harness`）。資料：量測靶長帳本 `?ledger=long`。
   找不到目標一律算失敗，不是跳過。
     node 實作_實12計算依據明細測試.cjs */
const fs = require('fs'), path = require('path'), http = require('http');
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = path.resolve(process.env.DIST || 'dist-harness');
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
const num = s => Number(String(s).replace(/[^\d]/g, ''));
const MSG_SETTLED_STALE = (fs.readFileSync('src/lib/messages.ts', 'utf8').match(/MSG_SETTLED_STALE = '([^']+)'/) || [])[1];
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
    await p.evaluate(() => { const t = document.querySelector('button.detailtoggle');
      if (t && !document.querySelector('[data-settle-row]')) t.click(); });
    await sleep(200);
  };
  const cardSel = i => `[data-settle-row]:nth-of-type(${i + 1})`;
  const sheetOpen = () => p.evaluate(() => {
    const h = [...document.querySelectorAll('h3')].find(x => x.textContent.trim() === '編輯消費');
    const t = document.querySelector('input[aria-label="花費"]');
    return { open: !!h, title: t ? t.value : null };
  });
  /* 把某張卡的某一行點開（已開就不動） */
  const expand = (ci, part) => p.evaluate((ci, part) => {
    const c = document.querySelectorAll('[data-settle-row]')[ci];
    const r = c && c.querySelector(`.partrow[data-part="${part}"]`);
    if (!r || r.tagName !== 'BUTTON') return false;
    if (r.getAttribute('aria-expanded') !== 'true') r.click();
    return true;
  }, ci, part).then(async x => { await sleep(150); return x; });
  const listOf = (ci, part) => p.evaluate((ci, part) => {
    const c = document.querySelectorAll('[data-settle-row]')[ci];
    const r = c.querySelector(`.partrow[data-part="${part}"]`), l = c.querySelector(`.partlist[data-partlist="${part}"]`);
    return { rowAmt: r.querySelector('b.money').textContent.trim(), n: Number(r.querySelector('i').textContent.replace(/[^\d]/g, '')),
      open: r.getAttribute('aria-expanded'), card: c.innerText,
      items: l ? [...l.querySelectorAll('.pl:not(.pltot)')].map(x => ({ t: x.querySelector('.pn').textContent, amt: x.querySelector('b').textContent.trim(), tag: x.tagName })) : null,
      tot: l ? l.querySelector('.pltot b').textContent.trim() : null, totTag: l ? l.querySelector('.pltot').tagName : null };
  }, ci, part);

  /* ── 條件 2／3：S-05 與 S-06 每張卡每一行 ── */
  for (const [scr, label] of [['s05', '結算頁'], ['s06', '分享頁']]) {
    await go(`screen=${scr}&ledger=long`);
    const nCards = await p.evaluate(() => document.querySelectorAll('[data-settle-row]').length);
    ok(nCards === 4, `${label} 量到 ${nCards} 張卡`);
    let rowsChecked = 0, zeroChecked = 0;
    for (let ci = 0; ci < nCards; ci++) {
      const rows = await p.evaluate(ci => [...document.querySelectorAll('[data-settle-row]')[ci].querySelectorAll('.detailparts > .partrow')]
        .map(r => ({ part: r.dataset.part || null, btn: r.tagName === 'BUTTON', n: r.querySelector('i')?.textContent.trim() || '', svg: r.querySelectorAll('svg').length, label: r.querySelector('span').textContent })), ci);
      for (const r of rows) {
        if (!r.part) { ok(!r.btn && r.svg === 0, `${label} 卡${ci} 差額不可點、沒有箭頭`); continue; }
        const n = Number(r.n.replace(/[^\d]/g, ''));
        if (n === 0) {
          const before = await p.evaluate(ci => document.querySelectorAll('[data-settle-row]')[ci].querySelectorAll('.partlist').length, ci);
          await p.evaluate((ci, part) => document.querySelectorAll('[data-settle-row]')[ci].querySelector(`.partrow[data-part="${part}"]`).click(), ci, r.part);
          await sleep(80);
          const after = await p.evaluate(ci => document.querySelectorAll('[data-settle-row]')[ci].querySelectorAll('.partlist').length, ci);
          ok(!r.btn && r.svg === 0 && before === after, `${label} 卡${ci}「${r.label}」0 筆：不是按鈕、沒有 svg、點了不展開`);
          zeroChecked++; continue;
        }
        ok(r.btn && r.svg === 1, `${label} 卡${ci}「${r.label}」${n} 筆：是按鈕、有 1 個 svg`);
        await expand(ci, r.part);
        const L = await listOf(ci, r.part);
        ok(L.items && L.items.length === n && num(L.tot) === num(L.rowAmt) && L.open === 'true',
          `${label} 卡${ci}「${r.label}」展開 ${L.items?.length} 列＝${n} 筆、加起來 ${L.tot}＝${L.rowAmt}`);
        const nOpen = await p.evaluate(ci => document.querySelectorAll('[data-settle-row]')[ci].querySelectorAll('.partlist').length, ci);
        ok(nOpen === 1, `${label} 卡${ci} 同卡只開 1 行（${nOpen}）`);
        rowsChecked++;
      }
    }
    ok(rowsChecked >= 10 && zeroChecked >= 1, `${label} 展開比對 ${rowsChecked} 行、0 筆的行 ${zeroChecked} 個`);

    /* 條件 3：chevron 20×20、行與明細每列 ≥ 44、中心命中 */
    await expand(0, 'shared');
    const geo = await p.evaluate(() => {
      const hit = el => { el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();
        const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { h: r.height, hit: !!h && (h === el || el.contains(h)) }; };
      const svgs = [...document.querySelectorAll('.partrow .chv svg')].map(s => s.getBoundingClientRect()).map(r => [r.width, r.height]);
      return { svgs, rows: [...document.querySelectorAll('button.partrow')].map(hit),
               items: [...document.querySelectorAll('.partlist .pl:not(.pltot)')].map(hit) };
    });
    ok(geo.svgs.length > 0 && geo.svgs.every(([w, h]) => Math.abs(w - 20) <= 1 && Math.abs(h - 20) <= 1), `${label} chevron ${geo.svgs.length} 個都是 20×20（${JSON.stringify(geo.svgs[0])}）`);
    ok(geo.rows.length > 0 && geo.rows.every(x => x.h >= 44 && x.hit), `${label} 可點的行 ${geo.rows.length} 個 ≥44 且命中（最矮 ${Math.min(...geo.rows.map(x => x.h))}）`);
    ok(geo.items.length >= 30 && geo.items.every(x => x.h >= 44 && x.hit), `${label} 明細 ${geo.items.length} 列 ≥44 且命中（最矮 ${Math.min(...geo.items.map(x => x.h))}）`);

    if (scr === 's06') {
      /* 條件 7：分享頁明細不是按鈕、點了不出現編輯 */
      const L = await listOf(0, 'shared');
      ok(L.items.length >= 30 && L.items.every(x => x.tag === 'DIV'), `分享頁 明細 ${L.items.length} 列全不是 button`);
      await p.evaluate(() => document.querySelector('.partlist .pl').click()); await sleep(300);
      const sh = await sheetOpen();
      ok(!sh.open && sh.title === null, `分享頁 點明細不出現編輯畫面（${sh.open}）`);
      const src = fs.readFileSync('src/pages/SharePage.tsx', 'utf8');
      ok(!/ExpenseFormSheet/.test(src), 'SharePage.tsx 沒有 import ExpenseFormSheet');
    }
  }

  /* ── 條件 4：點一起分的第 1 筆 → 編輯；關掉 → 仍展開、逐字一樣 ── */
  await go('screen=s05&ledger=long');
  await expand(0, 'shared');
  const b4 = await listOf(0, 'shared');
  ok(b4.items && b4.items[0].tag === 'BUTTON', `結算頁 明細是 button（${b4.items?.[0].tag}）；加總列是 ${b4.totTag}`);
  await p.evaluate(() => document.querySelector('[data-settle-row] .partlist button.pl').click()); await sleep(500);
  const s4 = await sheetOpen();
  ok(s4.open && s4.title === b4.items[0].t, `4 點「${b4.items[0].t}」→ 編輯消費打開、名稱「${s4.title}」`);
  await p.evaluate(() => document.querySelector('button.ic2[aria-label="關閉"]').click()); await sleep(400);
  const a4 = await listOf(0, 'shared'), s4b = await sheetOpen();
  ok(!s4b.open && a4.open === 'true' && a4.card === b4.card, `4 關掉：編輯關了、仍展開、卡片逐字一樣（${b4.card.length} 字）`);
  const route4 = await p.evaluate(() => window.__ROUTE__);
  ok(/\/settlement$/.test(route4), `4 仍在結算頁（${route4}）`);
  /* 「N 筆加起來」不可點 */
  await p.evaluate(() => document.querySelector('[data-settle-row] .partlist .pltot').click()); await sleep(300);
  ok(b4.totTag === 'DIV' && !(await sheetOpen()).open, `7 「N 筆加起來」不是按鈕、點了不打開編輯`);

  /* ── 條件 5：改第 1 筆台幣 +400 存檔 ── */
  await p.evaluate(() => document.querySelector('[data-settle-row] .partlist button.pl').click()); await sleep(500);
  const old = num(await p.$eval('#e-twd', e => e.value));
  /* 受控輸入框：用原生 setter ＋ input 事件換掉整個值（手機模擬下三連點選不到全部） */
  await p.evaluate(v => { const el = document.querySelector('#e-twd');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true })); }, String(old + 400));
  await sleep(150);
  ok(num(await p.$eval('#e-twd', e => e.value)) === old + 400, `5 台幣欄 ${old} → ${old + 400}`);
  await p.evaluate(() => [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '記下來').click());
  await sleep(900);
  const a5 = await listOf(0, 'shared'), s5 = await sheetOpen();
  const it5 = a5.items && a5.items.find(x => x.t === b4.items[0].t);
  ok(!s5.open && a5.open === 'true', `5 存檔後編輯關了、「一起分的」仍展開（${a5.open}）`);
  ok(a5.items && a5.items.length === b4.items.length && a5.n === b4.n, `5 筆數不變（${b4.n} → ${a5.n}）`);
  ok(num(a5.rowAmt) - num(b4.rowAmt) === 100 && it5 && num(it5.amt) - num(b4.items[0].amt) === 100,
    `5 那一行 ${b4.rowAmt} → ${a5.rowAmt}；那一筆 ${b4.items[0].amt} → ${it5?.amt}（差 100）`);
  ok(num(a5.tot) === num(a5.rowAmt), `5 加總 ${a5.tot} ＝ 那一行 ${a5.rowAmt}`);

  /* ── 條件 6：已封存不可點；已結算可點、存檔出 MSG_SETTLED_STALE ── */
  await go('screen=s05&ledger=long&state=archived');
  ok(await expand(0, 'shared'), '6 已封存：計算依據展得開');
  const L6 = await listOf(0, 'shared');
  ok(L6.items && L6.items.length >= 30 && L6.items.every(x => x.tag === 'DIV'), `6 已封存：明細 ${L6.items?.length} 列都不是 button`);
  await p.evaluate(() => document.querySelector('[data-settle-row] .partlist .pl').click()); await sleep(400);
  ok(!(await sheetOpen()).open, '6 已封存：點了不出現編輯（反向）');

  await go('screen=s05&ledger=long&state=settled');
  await expand(0, 'shared');
  const L6s = await listOf(0, 'shared');
  await p.evaluate(() => document.querySelector('[data-settle-row] .partlist button.pl').click()); await sleep(500);
  const s6 = await sheetOpen();
  ok(s6.open && s6.title === L6s.items[0].t, `6 已結算：點「${L6s.items[0].t}」→ 編輯打開（${s6.title}）`);
  await p.evaluate(() => [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '記下來').click());
  await sleep(700);
  const toast = await p.evaluate(m => document.body.innerText.includes(m), MSG_SETTLED_STALE);
  ok(!!MSG_SETTLED_STALE && toast, `6 已結算存檔後出現「${MSG_SETTLED_STALE}」`);

  /* ── 條件 8：320／375／414，S-05 與 S-06 展開最長那一行 ── */
  for (const scr of ['s05', 's06']) for (const w of [320, 375, 414]) {
    await go(`screen=${scr}&ledger=long`, w);
    await expand(0, 'shared');
    const m = await p.evaluate(() => {
      const de = document.documentElement;
      const sc = [...document.querySelectorAll('body *')].filter(e => { const cs = getComputedStyle(e); return /(auto|scroll)/.test(cs.overflowY) || /(auto|scroll)/.test(cs.overflowX); })
        .map(e => [e.scrollWidth, e.clientWidth]);
      const long = [...document.querySelectorAll('.partlist .pl')].find(x => (x.querySelector('.pn')?.textContent.length || 0) >= 20);
      const bb = long?.querySelector('b'); const lh = bb ? parseFloat(getComputedStyle(bb).lineHeight) : NaN;
      return { de: [de.scrollWidth, de.clientWidth], sc, long: !!long, bh: bb ? bb.getBoundingClientRect().height : 0, lh,
               open: document.querySelectorAll('.partlist .pl').length };
    });
    ok(m.open >= 30 && m.de[0] <= m.de[1] && m.sc.every(([a, c]) => a <= c + 1), `8 ${scr} ${w}px：展開 ${m.open} 列，文件 ${m.de.join('/')}、捲動容器 ${m.sc.length} 個不橫向溢出`);
    ok(m.long && Number.isFinite(m.lh) && m.bh > 0 && m.bh <= m.lh * 1.3, `8 ${scr} ${w}px：長名稱那一列金額單行（高 ${m.bh}／行高 ${m.lh}）`);
  }

  ok(errs.length === 0, `頁面錯誤 ${errs.length}：${errs.join(' | ')}`);
  console.log(`\n實-12：${pass} 過 / ${fail} 不過`);
  await b.close(); srv.close();
  process.exit(fail ? 1 : 0);
})();
