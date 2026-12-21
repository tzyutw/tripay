/* 原-12　結算頁「計算依據」：每人一張卡（同 SettleBreakdown.tsx），每一行點了展開明細。
 *
 * 用真實 Chrome 量。兩份示範資料都掃：濟州島（預設，有贊助）與長帳本（一起分 33 筆）。
 * 掃描一律先輸出「掃了幾個」，找不到目標時算失敗，不是跳過。
 *   node 原型_原12計算依據測試.cjs [檔案]
 */
const path = require('path');
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FILE = path.resolve(process.argv[2] || 'Tripay_原型.html');
const ORDER = ['他幫大家先付的', '一起分的', '各付各的', '贊助折抵', '代收要發出去', '差額', '自己買給自己的'];
const PENDING = { t1: '計程車', tlong: '國際通的計程車' };
const num = s => { const n = Number(String(s).replace(/[^\d]/g, '')); return /−|-/.test(s) ? -n : n; };

(async () => {
  let pass = 0, fail = 0;
  const ok = (c, m) => { c ? pass++ : fail++; console.log(`   [${c ? 'v' : 'X'}] ${m}`); };
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  const p = await browser.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 160)));
  const wait = (ms = 60) => new Promise(r => setTimeout(r, ms));

  /* 打開某份資料的 S-05 部分付清＋計算依據 */
  const openS05 = async (fx) => {
    await p.evaluate(fx => {
      document.querySelector(`#s05data button[data-f="${fx}"]`).click();
      document.querySelector('#s05rig button[data-p="partial"]').click();
      if (!document.querySelector('#scr-s05 [data-settle-row]')) document.querySelector('#s05detail').click();
    }, fx);
    await wait();
  };
  const cards = () => p.evaluate(() => [...document.querySelectorAll('#scr-s05 [data-settle-row]')].map(c => ({
    id: c.dataset.member,
    head: c.querySelector('.netrow .money').textContent.trim(),
    diff: Number(c.dataset.diff),
    rows: [...c.querySelectorAll('.detailparts > .partrow')].map(r => ({
      label: r.querySelector('span').textContent.trim(),
      n: r.querySelector('i')?.textContent.trim() || '',
      amt: r.querySelector('b.money').textContent.trim(),
      key: r.dataset.part || null, btn: r.tagName === 'BUTTON',
      svg: r.querySelectorAll('.chv svg').length, chvText: r.querySelector('.chv')?.textContent.trim() ?? null })),
  })));
  const clickRow = (mid, key) => p.evaluate((mid, key) => {
    const r = document.querySelector(`#scr-s05 [data-settle-row][data-member="${mid}"] .partrow[data-part="${key}"]`);
    if (!r) return false; r.click(); return true;
  }, mid, key).then(async x => { await wait(); return x; });
  const openLists = (mid) => p.evaluate(mid => {
    const c = document.querySelector(`#scr-s05 [data-settle-row][data-member="${mid}"]`);
    return [...c.querySelectorAll('.partlist')].map(l => ({
      key: l.dataset.partlist,
      prev: l.previousElementSibling?.dataset.part ?? null,
      items: [...l.querySelectorAll('.pl:not(.pltot)')].map(x => ({ t: x.querySelector('.pn').textContent, amt: x.querySelector('b').textContent.trim(), d: x.querySelector('.pd').textContent })),
      tot: l.querySelector('.pltot b')?.textContent.trim(), totLabel: l.querySelector('.pltot .pt')?.textContent.trim() }));
  }, mid);

  await p.setViewport({ width: 1280, height: 900 });
  await p.goto('file://' + FILE, { waitUntil: 'load' });
  await p.evaluate(() => document.querySelector('#modesw button[data-m="op"]').click());

  for (const fx of ['t1', 'tlong']) {
    console.log(`\n── 示範資料 ${fx} ──`);
    await openS05(fx);
    const cs = await cards();
    const nMem = await p.evaluate(() => document.querySelectorAll('#scr-s05 [data-settle-row]').length &&
      (typeof tripOf === 'function' ? tripOf(store.s03Trip).members.length : -1));
    /* 1 卡片數＝成員數、行名順序、舊行名 0 處 */
    ok(cs.length > 0 && cs.length === nMem, `1 卡片 ${cs.length} 張／成員 ${nMem} 位`);
    for (const c of cs) {
      const labels = c.rows.map(r => r.label);
      const expect = ORDER.filter(l => labels.includes(l));
      const must = ['他幫大家先付的', '一起分的', '各付各的', '差額', '自己買給自己的'].every(l => labels.includes(l));
      ok(must && JSON.stringify(labels) === JSON.stringify(expect), `1 ${c.id.slice(0, 6)} 行序 ${labels.join('、')}`);
      /* 差額 ＝ 卡片標題的淨額（三行真的加得起來） */
      const hv = c.head.startsWith('可以拿回') ? num(c.head) : c.head.startsWith('要給出') ? -num(c.head) : 0;
      const dRow = c.rows.find(r => r.label === '差額');
      ok(dRow && num(dRow.amt) === hv && c.diff === hv, `差額 ${dRow?.amt} ＝ 卡片標題 ${c.head}`);
      ok(!c.rows.some(r => /−\$ 0$/.test(r.amt)), `${c.id.slice(0, 6)} 沒有「−$ 0」`);
    }
    const old = await p.evaluate(() => ['指名算他的', '他先付出去的', '實際付出', '應分攤'].map(s => document.querySelector('#scr-s05').innerText.split(s).length - 1));
    ok(old.every(x => x === 0), `1 舊行名「指名算他的／他先付出去的／實際付出／應分攤」出現 ${old.join('/')} 處（反向）`);

    /* 2 全部成員×全部行：明細列數 ＝ N 筆、加起來 ＝ 那一行 */
    let scanned = 0, zeroRows = 0;
    const allTitles = [];
    for (const c of cs) for (const r of c.rows) {
      if (r.label === '差額') {
        ok(!r.btn && r.svg === 0, `差額不可點、沒有箭頭`); continue; }
      const n = Number(r.n.replace(/[^\d]/g, ''));
      if (n === 0) {
        zeroRows++;
        ok(!r.btn && r.svg === 0 && r.chvText === '', `3 ${c.id.slice(0, 6)}「${r.label}」0 筆：不可點、沒有箭頭`);
        await clickRow(c.id, r.key);
        ok((await openLists(c.id)).length === 0, `3 ${c.id.slice(0, 6)}「${r.label}」0 筆點了不出現明細（反向）`);
        continue;
      }
      ok(r.btn && r.svg === 1 && r.chvText === '', `5 ${r.label} 箭頭是 <svg>（不是文字）`);
      await clickRow(c.id, r.key);
      const ls = await openLists(c.id);
      const L = ls[0];
      scanned++;
      ok(ls.length === 1 && L.key === r.key && L.prev === r.key, `2 ${c.id.slice(0, 6)}「${r.label}」展開在那一行正下方（展開中 ${ls.length}）`);
      ok(L && L.items.length === n, `2 ${c.id.slice(0, 6)}「${r.label}」${n} 筆 → 明細 ${L?.items.length} 列`);
      ok(L && L.tot === r.amt && L.totLabel === `${n} 筆加起來`, `2 ${c.id.slice(0, 6)}「${r.label}」${L?.totLabel} ${L?.tot} ＝ ${r.amt}`);
      const sum = L ? L.items.reduce((a, x) => a + num(x.amt), 0) : NaN;
      ok(sum === num(r.amt), `2 ${c.id.slice(0, 6)}「${r.label}」逐列相加 ${sum} ＝ ${num(r.amt)}`);
      ok(L && L.items.every(x => /^\d{1,2}\/\d{1,2}$/.test(x.d)), `4 日期格式 M/D`);
      if (L) allTitles.push(...L.items.map(x => x.t));
      await clickRow(c.id, r.key);   // 收合
      ok((await openLists(c.id)).length === 0, `${r.label} 再點一次收合`);
    }
    console.log(`   掃了 ${cs.length} 張卡、${scanned} 個可展開的行、${zeroRows} 個 0 筆的行`);
    ok(scanned >= cs.length * 2, `2 掃到的可展開行 ${scanned} 個（目標存在）`);
    if (fx === 'tlong') ok(zeroRows >= 1, `0 筆的行存在（${zeroRows}）`);
    /* 6 待填那一筆在所有明細 0 次 */
    ok(allTitles.length > 0 && !allTitles.includes(PENDING[fx]), `6 待填「${PENDING[fx]}」在 ${allTitles.length} 列明細裡出現 ${allTitles.filter(x => x === PENDING[fx]).length} 次（反向）`);
    ok(!allTitles.includes(fx === 't1' ? '機場接送' : '當場清掉的咖啡'), `當場結清的那一筆不列`);

    /* 4 同一張卡 A 再 B → 1 個；再 B → 0 個；不同卡各自獨立 */
    const c0 = cs.find(c => c.rows.filter(r => r.btn).length >= 2);
    const [A, B] = c0.rows.filter(r => r.btn);
    await clickRow(c0.id, A.key); await clickRow(c0.id, B.key);
    let ls = await openLists(c0.id);
    ok(ls.length === 1 && ls[0].key === B.key, `4 點 ${A.label} 再點 ${B.label}：展開中 ${ls.length} 個（${ls[0]?.key}）`);
    const c1 = cs.find(c => c.id !== c0.id && c.rows.some(r => r.btn));
    await clickRow(c1.id, c1.rows.find(r => r.btn).key);
    ok((await openLists(c0.id)).length === 1 && (await openLists(c1.id)).length === 1, `4 不同人的卡各自獨立`);
    await clickRow(c1.id, c1.rows.find(r => r.btn).key);
    await clickRow(c0.id, B.key);
    ok((await openLists(c0.id)).length === 0, `4 再點 ${B.label}：展開中 0 個`);

    /* 5 chevron 20px、整列 ≥ 44、中心點落在自己；展開時轉朝上 */
    const geo = await p.evaluate(() => [...document.querySelectorAll('#scr-s05 button.partrow')].map(r => {
      const s = r.querySelector('.chv svg').getBoundingClientRect(), rr = r.getBoundingClientRect();
      r.scrollIntoView({ block: 'center' });
      const q = r.getBoundingClientRect(), el = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
      return { w: s.width, h: s.height, rh: rr.height, hit: !!el && (el === r || r.contains(el)), color: getComputedStyle(r.querySelector('.chv')).color };
    }));
    ok(geo.length > 0 && geo.every(g => Math.abs(g.w - 20) <= 1 && Math.abs(g.h - 20) <= 1), `5 chevron ${geo.length} 個，寬高 ${[...new Set(geo.map(g => g.w + '×' + g.h))].join(',')}`);
    ok(geo.every(g => g.rh >= 44), `5 可點列高度最小 ${Math.min(...geo.map(g => g.rh))}px`);
    ok(geo.every(g => g.hit), `5 列中心 elementFromPoint 回到列自己（${geo.filter(g => g.hit).length}/${geo.length}）`);
    const wColor = await p.evaluate(() => { const d = document.createElement('span'); d.style.color = 'var(--w)';
      document.querySelector('#scr-s05').appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; });
    ok(geo.every(g => g.color === wColor), `5 箭頭是工作色 ${wColor}`);
    await clickRow(c0.id, A.key);
    const rot = await p.evaluate((mid, k) => getComputedStyle(document.querySelector(`#scr-s05 [data-member="${mid}"] .partrow[data-part="${k}"] .chv svg`)).transform, c0.id, A.key);
    ok(/matrix\(-1, .*0, -1/.test(rot) || rot.startsWith('matrix(-1'), `5 展開時箭頭轉 180°（${rot}）`);
    await clickRow(c0.id, A.key);
  }

  /* 規則：別人付、只算一個人 → 各付各的，不是自己買給自己的 */
  await openS05('tlong');
  {
    const who = await p.evaluate(() => tripOf('tlong').members.find(m => m.name === '阿明').id);
    await clickRow(who, 'each');
    const ls = await openLists(who);
    ok(ls[0]?.items.some(x => x.t === '幫阿明買的暈車藥'), `「幫阿明買的暈車藥」落在阿明的各付各的`);
    const cs = await cards(); const am = cs.find(c => c.id === who);
    ok(am.rows.find(r => r.label === '自己買給自己的').n === '0 筆', `阿明「自己買給自己的」0 筆`);
    ok(am.rows.find(r => r.label === '他幫大家先付的').n === '0 筆', `阿明「他幫大家先付的」0 筆（0 筆的行存在）`);
    const alex = cs.find(c => c.id === (cs.find(x => x.head) && c.id) && false);
    void alex;
    const shared = cs.map(c => Number(c.rows.find(r => r.label === '一起分的').n.replace(/\D/g, '')));
    ok(Math.max(...shared) >= 30, `有人「一起分的」≥ 30 筆（${shared.join('/')}）`);
    const noEmoji = await p.evaluate(() => tripOf('tlong').members.filter(m => !m.emoji).length);
    ok(noEmoji >= 1, `沒有 emoji 的成員 ${noEmoji} 位`);
    await clickRow(who, 'each');
  }

  /* 7 展開最長那一行後，三種寬度不橫向捲動；長名稱那一列金額不折行 */
  for (const w of [320, 375, 414]) {
    await p.setViewport({ width: w, height: 800, isMobile: true, hasTouch: true });
    await p.goto('file://' + FILE, { waitUntil: 'load' });
    await wait(150);
    const dev = await p.evaluate(() => document.documentElement.classList.contains('dev'));
    ok(dev, `10 ${w}px 觸控＋窄螢幕自動進真機模式`);
    /* 10 真機模式：從切換器切到「結算・長帳本」，可以展開 */
    await p.evaluate(() => document.querySelector('#devbar [data-dev="s05long"]').click());
    await wait(150);
    const vis = await p.evaluate(() => { const s = document.querySelector('#s05'); return s.classList.contains('devon') && s.offsetHeight > 0
      && document.querySelectorAll('#scr-s05 [data-settle-row]').length; });
    ok(vis > 0, `10 ${w}px 真機模式切得到結算頁、看得到 ${vis} 張卡`);
    /* 找筆數最多的那一行 */
    const best = await p.evaluate(() => {
      let b = null;
      for (const r of document.querySelectorAll('#scr-s05 button.partrow')) {
        const n = Number(r.querySelector('i').textContent.replace(/\D/g, ''));
        if (!b || n > b.n) b = { n, mid: r.closest('[data-settle-row]').dataset.member, k: r.dataset.part };
      } return b; });
    await p.evaluate(b => document.querySelector(`#scr-s05 [data-member="${b.mid}"] .partrow[data-part="${b.k}"]`).click(), best);
    await wait(100);
    const m = await p.evaluate(() => {
      const de = document.documentElement, s = document.querySelector('#scr-s05');
      const long = [...document.querySelectorAll('#scr-s05 .partlist .pl')].find(x => x.querySelector('.pn')?.textContent.length >= 20);
      const bb = long?.querySelector('b'), lh = bb ? parseFloat(getComputedStyle(bb).lineHeight) : 0;
      const pn = long?.querySelector('.pn');
      const scrollers = [...document.querySelectorAll('#scr-s05, #scr-s05 *')].filter(e => {
        const o = getComputedStyle(e).overflowX; return o === 'auto' || o === 'scroll'; });
      return { de: [de.scrollWidth, de.clientWidth], s: [s.scrollWidth, s.clientWidth],
        sc: scrollers.map(e => [e.scrollWidth, e.clientWidth]),
        open: document.querySelectorAll('#scr-s05 .partlist .pl').length,
        long: !!long, bh: bb ? bb.getBoundingClientRect().height : 0, lh, pnLines: pn ? Math.round(pn.getBoundingClientRect().height / parseFloat(getComputedStyle(pn).lineHeight)) : 0 };
    });
    ok(m.open >= 30, `7 ${w}px 展開最長的一行（${best.n} 筆，畫面上 ${m.open} 列）`);
    ok(m.de[0] <= m.de[1] && m.s[0] <= m.s[1] && m.sc.every(([a, c]) => a <= c), `7 ${w}px 頁面 ${m.de.join('/')}、S-05 容器 ${m.s.join('/')}、捲動容器 ${m.sc.length} 個不橫向溢出`);
    ok(m.long && m.bh > 0 && m.bh <= m.lh * 1.3, `7 ${w}px 長名稱那一列金額單行（高 ${m.bh}／行高 ${m.lh}；名稱折成 ${m.pnLines} 行）`);
  }

  ok(errs.length === 0, `頁面錯誤 ${errs.length}：${errs.join(' | ')}`);
  console.log(`\n通過 ${pass}　失敗 ${fail}`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();
