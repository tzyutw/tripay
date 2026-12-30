/* C20　跳出來的框，全站同一種寬度。
 * 由來：2026-12-30 Rozi「新的彈跳視窗的寬度又變窄了」——登出、刪一筆、刪卡片、刪行程四個框縮成跟字一樣寬
 * （手機 390 時只有 153～267，標準是 354）。之前沒有一條檢查在看彈跳視窗的寬度。
 * 標準（照旅遊原型）：置中的框左右各留 18、最寬 394；底部面板跟手機同寬；左邊選單 min(304, 84%)。
 * 日常另外掛在自己的量測靶，由 日常_流程與版面.cjs 用同一個 measure 量。 */
const H = require('./lib/harness.cjs');

/* 在瀏覽器裡跑。照「長在哪裡」分類，不照 class：新做的框換了名字也量得到 */
function measure() {
  const W = document.documentElement.clientWidth, tall = innerHeight, out = [];
  /* 從鋪滿整個畫面的那一層往下找，第一個有底色、不是遮罩的就是框 */
  const full = r => r.width >= W - 1 && r.height >= tall - 1;
  const solid = e => { const c = getComputedStyle(e).backgroundColor.match(/[\d.]+/g).map(Number); return c.length < 4 || c[3] >= .99; };
  const down = e => {
    for (const c of e.children) {
      const r = c.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      if (!solid(c) || full(r) && c.children.length === 0) { down(c); continue; }
      const kind = r.bottom >= tall - 1 && r.left <= 1 && r.top <= 1 ? '左邊選單' : r.bottom >= tall - 1 ? '底部面板' : '彈跳視窗';
      const want = kind === '左邊選單' ? Math.min(304, W * .84) : kind === '底部面板' ? W : Math.min(394, W - 36);
      const gap = Math.abs(r.left - (W - r.right));
      out.push({ kind, name: (c.getAttribute('aria-label') || c.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 18), w: Math.round(r.width * 10) / 10, want: Math.round(want * 10) / 10,
        ok: Math.abs(r.width - want) <= 1 && (kind === '左邊選單' || gap <= 1) });
    }
  };
  const layers = [...document.querySelectorAll('body *')].filter(e => getComputedStyle(e).position === 'fixed' && full(e.getBoundingClientRect()));
  for (const l of layers) if (!layers.some(o => o !== l && o.contains(l))) down(l);
  return out;
}

const WIDTHS = [320, 390, 430];
module.exports = {
  id: 'C20', title: '彈跳視窗與面板寬度', measure,
  async run({ browser, base, scan = H.SCAN, inject }) {
    const rows = [], jobs = WIDTHS.flatMap(width => scan.filter(s => s.steps || /screen=s0[24]|expense=|view=report/.test(s.q)).map(sc => ({ width, sc })));
    await Promise.all([...Array(10)].map(async () => {
      const ctx = await browser.createBrowserContext(), page = await ctx.newPage();
      for (let j; (j = jobs.shift());) {
        await H.prepare(page, base, j.sc, { width: j.width, wait: 150 });
        await H.sleep(300);                           // 面板滑進來 250ms
        if (inject) await inject(page);
        for (const m of await page.evaluate(measure))
          rows.push({ where: `${j.sc.name}@${j.width}`, element: `${m.kind}「${m.name}」`, measured: `寬 ${m.w}`, limit: `${m.want}（差 ≤ 1）、左右對稱`, ok: m.ok });
      }
      await ctx.close();
    }));
    rows.sort((a, b) => a.where.localeCompare(b.where));
    /* 掃不到＝步驟沒點開，不是沒有問題 */
    if (scan === H.SCAN) for (const [kind, min] of [['彈跳視窗', 48], ['底部面板', 60], ['左邊選單', 6]]) {
      const n = rows.filter(r => r.element.startsWith(kind)).length;
      rows.push({ where: '全部', element: `掃到的${kind}`, measured: String(n), limit: `≥ ${min}`, ok: n >= min });
    }
    return { rows };
  },
};
