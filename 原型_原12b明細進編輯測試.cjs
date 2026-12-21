/* 原-12b　計算依據明細：點某一筆直接進那一筆的編輯（只改原型）。
 *
 * 真實 Chrome。長帳本示範資料。找不到目標一律算失敗，不是跳過。
 *   node 原型_原12b明細進編輯測試.cjs [檔案]
 */
const path = require('path');
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FILE = path.resolve(process.argv[2] || 'Tripay_原型.html');
const LABEL = { fronted: '他幫大家先付的', shared: '一起分的', each: '各付各的' };
const num = s => Number(String(s).replace(/[^\d]/g, ''));

(async () => {
  let pass = 0, fail = 0;
  const ok = (c, m) => { c ? pass++ : fail++; console.log(`   [${c ? 'v' : 'X'}] ${m}`); };
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const p = await browser.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 160)));
  const wait = (ms = 80) => new Promise(r => setTimeout(r, ms));

  await p.setViewport({ width: 1280, height: 900 });
  await p.goto('file://' + FILE, { waitUntil: 'load' });
  await p.evaluate(() => document.querySelector('#modesw button[data-m="op"]').click());

  const setStatus = ts => p.evaluate(ts => document.querySelector(`#s05st button[data-ts="${ts}"]`).click(), ts).then(() => wait());
  const openS05 = async () => {
    await p.evaluate(() => {
      document.querySelector('#s05data button[data-f="tlong"]').click();
      document.querySelector('#s05rig button[data-p="partial"]').click();
      if (!document.querySelector('#scr-s05 [data-settle-row]')) document.querySelector('#s05detail').click();
    });
    await wait();
  };
  const rozi = await (async () => { await openS05(); return p.evaluate(() => document.querySelector('#scr-s05 [data-settle-row]').dataset.member); })();
  const card = `#scr-s05 [data-settle-row][data-member="${rozi}"]`;
  /* 讓 Rozi 卡的 key 那一行展開（已展開就不動） */
  const expand = key => p.evaluate((card, key) => {
    const r = document.querySelector(`${card} .partrow[data-part="${key}"]`);
    if (!r) return false;
    if (r.getAttribute('aria-expanded') !== 'true') r.click();
    return true;
  }, card, key).then(async x => { await wait(); return x; });
  const list = key => p.evaluate((card, key) => {
    const l = document.querySelector(`${card} .partlist[data-partlist="${key}"]`);
    if (!l) return null;
    const row = document.querySelector(`${card} .partrow[data-part="${key}"]`);
    return { rowAmt: row.querySelector('b.money').textContent.trim(), n: row.querySelector('i')?.textContent.trim(),
      open: row.getAttribute('aria-expanded'),
      items: [...l.querySelectorAll('.pl:not(.pltot)')].map(x => ({ t: x.querySelector('.pn').textContent, amt: x.querySelector('b').textContent.trim(), tag: x.tagName })),
      tot: l.querySelector('.pltot b').textContent.trim(), html: l.closest('[data-settle-row]').innerText };
  }, card, key);
  const editor = () => p.evaluate(() => ({
    h: document.querySelector('#scr-s04 h3')?.textContent.trim(), title: document.querySelector('#e-title')?.value ?? null }));
  const clickItem = (key, i) => p.evaluate((card, key, i) => {
    const xs = [...document.querySelectorAll(`${card} .partlist[data-partlist="${key}"] .pl:not(.pltot)`)];
    const x = i < 0 ? xs[xs.length + i] : xs[i];
    if (!x) return null; const t = x.querySelector('.pn').textContent; x.click(); return t;
  }, card, key, i).then(async x => { await wait(); return x; });
  const closeEditor = () => p.evaluate(() => document.querySelector('#s04x').click()).then(() => wait());

  /* 1　一起分的：第 1、第 10、最後一筆 */
  ok(await expand('shared'), '1 Rozi 卡「一起分的」那一行找得到');
  const L0 = await list('shared');
  ok(L0 && L0.items.length >= 10, `1 一起分的明細 ${L0?.items.length} 筆（≥10）`);
  for (const [i, nm] of [[0, '第 1'], [9, '第 10'], [-1, '最後一']]) {
    const t = await clickItem('shared', i), e = await editor();
    ok(t && e.h === '編輯消費' && e.title === t, `1 點${nm}筆「${t}」→ 編輯畫面「${e.h}」名稱欄「${e.title}」`);
    await closeEditor();
    const L = await list('shared');
    ok(L && L.open === 'true', `1 關掉後回到結算頁，「一起分的」仍展開（${L?.open}）`);
  }
  /* 2　他幫大家先付的、各付各的 */
  for (const key of ['fronted', 'each']) {
    ok(await expand(key), `2 「${LABEL[key]}」那一行找得到`);
    const t = await clickItem(key, 0), e = await editor();
    ok(t && e.h === '編輯消費' && e.title === t, `2 「${LABEL[key]}」點「${t}」→ 名稱欄「${e.title}」`);
    await closeEditor();
  }

  /* 4　打開後直接關掉：同一行仍展開、數字逐字一樣 */
  await expand('shared');
  const before = await list('shared');
  await clickItem('shared', 3); await closeEditor();
  const after = await list('shared');
  ok(after && after.open === 'true' && after.html === before.html, `4 不存直接關：仍展開、整張卡逐字一樣（${before.html.length} 字）`);
  const back4 = await p.evaluate(() => [...document.querySelectorAll('#scr-s05 .partlist')].length);
  ok(back4 === 1 * (await p.evaluate(() => document.querySelectorAll('#scr-s05 .partrow[aria-expanded="true"]').length)) && back4 >= 1, `4 展開中的明細 ${back4} 個，跟展開中的行數相同`);

  /* 3　台幣 +400 → 儲存 */
  const b3 = await list('shared');
  const idx = 2, tgt = b3.items[idx];
  await clickItem('shared', idx);
  const old = await p.evaluate(() => document.querySelector('#e-twd').value);
  await p.evaluate(v => { const i = document.querySelector('#e-twd'); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); }, String(Number(old) + 400));
  await p.evaluate(() => document.querySelector('#s04save').click()); await wait();
  const a3 = await list('shared');
  ok(a3 && a3.open === 'true', `3 存檔後回到結算頁，「一起分的」仍展開（${a3?.open}）`);
  ok(a3 && a3.items.length === b3.items.length && a3.n === b3.n, `3 筆數不變（${b3.items.length} → ${a3?.items.length}；行上 ${b3.n} → ${a3?.n}）`);
  ok(a3 && num(a3.tot) === num(a3.rowAmt), `3 加總 ${a3?.tot} ＝ 那一行 ${a3?.rowAmt}`);
  ok(a3 && num(a3.rowAmt) - num(b3.rowAmt) === 100, `3 那一行 ${b3.rowAmt} → ${a3?.rowAmt}，差 ${num(a3?.rowAmt) - num(b3.rowAmt)}（4 人分 → 100）`);
  const it3 = a3 && a3.items.find(x => x.t === tgt.t);
  ok(it3 && num(it3.amt) - num(tgt.amt) === 100, `3 「${tgt.t}」Rozi 分到 ${tgt.amt} → ${it3?.amt}`);
  const ed3 = await editor();
  ok(ed3.h === '記一筆' && ed3.title === '', `3 存完編輯畫面回到空白（${ed3.h}）`);

  /* 7　列高、命中、加總列不可點 */
  await expand('shared');
  const geo = await p.evaluate(card => [...document.querySelectorAll(`${card} .partlist .pl:not(.pltot)`)].map(x => {
    x.scrollIntoView({ block: 'center' });
    const r = x.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { h: r.height, hit: !!hit && (hit === x || x.contains(hit)), tag: x.tagName };
  }), card);
  ok(geo.length >= 10, `7 量到 ${geo.length} 筆明細列`);
  ok(geo.every(x => x.h >= 44), `7 每一列 ≥ 44px（最矮 ${Math.min(...geo.map(x => x.h)).toFixed(1)}）`);
  ok(geo.every(x => x.hit), `7 列中心 elementFromPoint 都落在那一列（${geo.filter(x => x.hit).length}/${geo.length}）`);
  ok(geo.every(x => x.tag === 'BUTTON'), `7 每一列都是按鈕（${geo.filter(x => x.tag === 'BUTTON').length}/${geo.length}）`);
  const tot = await p.evaluate(card => { const x = document.querySelector(`${card} .partlist .pltot`);
    return x ? { tag: x.tagName, attr: x.hasAttribute('data-plexp') } : null; }, card);
  await p.evaluate(card => document.querySelector(`${card} .partlist .pltot`).click(), card); await wait();
  const e7 = await editor();
  ok(tot && tot.tag === 'DIV' && !tot.attr && e7.h === '記一筆', `7 「N 筆加起來」不是按鈕、點了沒打開編輯（${tot?.tag}、${e7.h}）`);

  /* 5　已封存：點了不打開、沒有可點的樣子 */
  await setStatus('archived');
  await expand('shared');
  const L5 = await list('shared');
  ok(L5 && L5.items.length >= 10 && L5.items.every(x => x.tag === 'DIV'), `5 已封存：明細 ${L5?.items.length} 筆全是 div（不是按鈕）`);
  const cur5 = await p.evaluate(card => getComputedStyle(document.querySelector(`${card} .partlist .pl`)).cursor, card);
  ok(cur5 !== 'pointer', `5 已封存：游標 ${cur5}（不是 pointer）`);
  const t5 = await clickItem('shared', 0), e5 = await editor();
  ok(t5 && e5.h === '記一筆' && e5.title === '', `5 已封存：點「${t5}」編輯沒有打開（${e5.h}）`);

  /* 6　已結算：點了打開 */
  await setStatus('settled');
  await expand('shared');
  const t6 = await clickItem('shared', 0), e6 = await editor();
  ok(t6 && e6.h === '編輯消費' && e6.title === t6, `6 已結算：點「${t6}」→ 編輯畫面名稱「${e6.title}」`);
  await closeEditor();
  await setStatus('planned');

  /* S-03 消費列仍走同一個開啟函式（反向：S-03 點一筆照樣打開編輯） */
  const s03 = await p.evaluate(() => { const r = document.querySelector('#scr-s03 [data-editexp]'); if (!r) return null;
    const t = r.querySelector('.t').textContent; r.click(); return t; });
  const e3 = await editor();
  ok(s03 && e3.h === '編輯消費' && e3.title === s03, `S-03 點「${s03}」照樣打開編輯（${e3.title}）`);
  await closeEditor();
  const e3b = await editor();
  ok(e3b.h === '記一筆', `S-03 打開後關掉：編輯清空（${e3b.h}），不會跳去結算頁`);

  /* 真機模式：點明細 → 切到記一筆畫面；關掉 → 回結算頁且仍展開 */
  const m = await browser.newPage();
  m.on('pageerror', e => errs.push(String(e).slice(0, 160)));
  await m.emulate({ viewport: { width: 375, height: 812, isMobile: true, hasTouch: true }, userAgent: 'Mozilla/5.0 (iPhone) Mobile' });
  await m.goto('file://' + FILE, { waitUntil: 'load' });
  await m.evaluate(() => document.querySelector('[data-dev="s05long"]').click()); await wait();
  const dev = () => m.evaluate(() => document.querySelector('.scr.devon')?.id);
  ok(await m.evaluate(() => document.documentElement.classList.contains('dev')), '真機 模式有開');
  await m.evaluate(() => { const c = document.querySelector('#scr-s05 [data-settle-row]');
    c.querySelector('.partrow[data-part="shared"]').click(); }); await wait();
  const mt = await m.evaluate(() => { const x = document.querySelector('#scr-s05 .partlist .pl:not(.pltot)'); const t = x.querySelector('.pn').textContent; x.click(); return t; });
  await wait();
  const md1 = await dev(), mt1 = await m.evaluate(() => document.querySelector('#e-title').value);
  ok(md1 === 's04' && mt1 === mt, `真機 點「${mt}」→ 切到 ${md1}、名稱「${mt1}」`);
  await m.evaluate(() => document.querySelector('#s04x').click()); await wait();
  const md2 = await dev(), mo = await m.evaluate(() => document.querySelector('#scr-s05 [data-settle-row] .partrow[data-part="shared"]').getAttribute('aria-expanded'));
  ok(md2 === 's05' && mo === 'true', `真機 關掉 → 回到 ${md2}、一起分的仍展開（${mo}）`);
  for (const w of [320, 375, 414]) {
    await m.setViewport({ width: w, height: 812, isMobile: true, hasTouch: true }); await wait();
    const ov = await m.evaluate(() => [document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ...[...document.querySelectorAll('#scr-s05 .partlist')].map(l => l.scrollWidth - l.clientWidth)]);
    ok(ov.every(x => x <= 0), `真機 ${w}px 沒有左右滑動（${ov.join('/')}）`);
  }

  ok(errs.length === 0, `頁面錯誤 ${errs.length}：${errs.join(' | ')}`);
  console.log(`\n原-12b：${pass} 過 / ${fail} 不過`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
