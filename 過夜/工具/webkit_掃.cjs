/* 用 WebKit 把畫面走一遍：開得起來、沒有左右滑、按鈕中心點得到自己、沒有程式錯誤。
 *   node 過夜/工具/webkit_掃.cjs [畫面名稱 regex]　先 npx vite build --mode harness
 * 除了常設清單，副卡的畫面再用很長的名字跑一次，旅遊用釜山、濟州島各跑一次。 */
const H = require('../../常設檢查/lib/harness.cjs'), W = require('./webkit.cjs');
(async () => {
  const re = new RegExp(process.argv[2] || '.');
  const own = H.SCAN.filter(s => !s.q.startsWith('admin:'));
  const more = [
    ...own.filter(s => /p2=1(&|$)/.test(s.q)).map(s => ({ ...s, q: s.q.replace(/p2=1(&|$)/, 'p2=long$1'), name: `${s.name}〔長名字〕`, soft: true })),
    ...['釜山慶生', '濟州島四寶團'].flatMap(t => own.filter(s => /^screen=(s01|s03|s05|s06)($|&)/.test(s.q) && !/p2=|tripname/.test(s.q)).map(s => ({ ...s, q: `${s.q}&tripname=${encodeURIComponent(t)}`, name: `${s.name}〔${t}〕` }))),
  ];
  const list = [...own, ...more].filter(s => re.test(s.name));
  const { srv, port } = await H.serve((process.env.DIST || H.ROOT + '/dist-harness')), base = `http://127.0.0.1:${port}`;
  let bad = 0, n = 0, btn = 0; const t0 = Date.now(), queue = list.slice();
  const one = async () => {
    const b = process.env.ENGINE === 'chromium' ? await H.launch().then(async x => ({ page: await x.newPage(), close: () => x.close() })) : await W.open();   // 有紅的時候換 chromium 比一次，看是不是 WebKit 才有
    for (let s; (s = queue.shift());) {
      const red = [];
      try {
        const st = await H.prepare(b.page, base, s, { width: 390 });
        if (!s.soft) for (const x of s.steps || []) for (const y of [x.sel, x.text]) if (y && !st.stepped.includes(y)) red.push(`步驟「${y}」沒點到`);
        const r = await b.page.evaluate(() => {
          const out = [], wide = e => e.scrollWidth > e.clientWidth + 1;
          if (innerWidth !== 390) out.push(`寬度是 ${innerWidth}`);
          if (wide(document.documentElement)) out.push(`整頁可以左右滑 ${document.documentElement.scrollWidth}`);
          for (const e of document.querySelectorAll('body *')) {
            const c = getComputedStyle(e);
            if (/auto|scroll/.test(c.overflowY) && /auto|scroll/.test(c.overflowX) && c.overflowX !== 'hidden' && e.clientHeight > 300 && wide(e)) out.push(`容器可以左右滑 ${e.className} ${e.scrollWidth}/${e.clientWidth}`);
          }
          const bs = [...document.querySelectorAll('button')].filter(e => e.getClientRects().length && !e.disabled);
          for (const e of bs) {
            e.scrollIntoView({ block: 'center' }); const q = e.getBoundingClientRect(), hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
            const top = hit && hit.closest('[role=dialog],[role=alertdialog],.dlgwrap,.fixed'); if (top && !top.contains(e)) continue;   // 被打開的確認框擋著是對的
            if (!hit || !(e.contains(hit) || hit.contains(e))) out.push(`按不到「${(e.innerText || e.getAttribute('aria-label') || '').trim().slice(0, 14)}」被 ${hit && (hit.className.baseVal ?? hit.className) || '無'} 蓋住`);
          }
          return { out, n: bs.length };
        });
        red.push(...r.out); btn += r.n;
      } catch (e) { red.push(String(e.message).slice(0, 200)); }
      n++; if (red.length) { bad++; console.log(`✗ ${s.name}｜${red.slice(0, 4).join('｜')}`); }
    }
    await b.close();
  };
  await Promise.all([one(), one(), one()]);
  srv.close(); console.log(`WebKit：${n} 個畫面、${btn} 顆按鈕，紅 ${bad}（${Math.round((Date.now() - t0) / 1000)} 秒）`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
