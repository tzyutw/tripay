/* 常設 C18　黏在上緣／下緣的那一列，進場動畫播完之後不得還帶著位移
 *
 * 由來：Rozi 2026-12-24 手機錄影，首頁「Tripay」那一列邊滑邊抖（逐格量約 4px，漂走又彈回）。
 *   進場動畫寫了 `forwards`，播完仍留著 transform；Safari 核心在這種狀態下，
 *   黏住的那一列會先跟著內容漂走再被拉回。Chrome 沒有這個現象，量位置量不出來，
 *   所以這裡量「成因」：黏住的元素自己與它的每一層祖先都不得有 transform。
 * 掃哪些畫面：SCAN 全部狀態（後台除外，它沒有這個進場動畫），一律包進正式的 `.animate-slide-in`
 * 掃哪些元素：computed position 是 sticky／fixed 的每一個，連同全部祖先
 * 什麼時間點：載入後 650ms（動畫 200ms 已播完）
 * 門檻：帶 transform 的 0 個；全站至少要掃到 1 個黏住的元素（一個都沒掃到＝靶壞了）
 * 驗不到：手機上實際滑起來順不順，要在真機看
 */
const H = require('./lib/harness.cjs');

module.exports = {
  id: 'C18', title: '黏住的那一列不殘留位移',
  async run({ browser, base, scan, inject }) {
    const page = await browser.newPage(), rows = [];
    let total = 0;
    for (const sc of (scan || H.SCAN).filter(s => !s.q.startsWith('admin:'))) {
      await H.open(page, base, sc.q + '&anim=1', { width: 390, wait: 650 });
      if (inject) await inject(page, sc);
      const r = await page.evaluate(() => {
        const nm = e => `${e.tagName.toLowerCase()}.${String(e.getAttribute('class') || '').split(/\s+/).slice(0, 2).join('.')}`;
        const seen = [], bad = [];
        for (const e of document.querySelectorAll('body *')) {
          if (!/^(sticky|fixed)$/.test(getComputedStyle(e).position)) continue;
          seen.push(nm(e));
          for (let a = e; a && a !== document.body; a = a.parentElement) {
            const t = getComputedStyle(a).transform;
            if (t !== 'none') { bad.push(`${nm(e)} ← ${a === e ? '自己' : nm(a)} ${t}`); break; }
          }
        }
        return { seen, bad, wrapped: !!document.querySelector('.animate-slide-in') };
      });
      total += r.seen.length;
      rows.push({ where: sc.name, element: `黏住的 ×${r.seen.length} ${r.seen.join('、')}`,
        measured: !r.wrapped ? '沒有包進進場動畫，等於沒驗' : r.bad.join('；') || '都沒有位移', limit: '0 個',
        ok: r.wrapped && r.bad.length === 0 });
    }
    rows.push({ where: '全站', element: '黏住的元素總數', measured: total, limit: '≥ 1', ok: total >= 1 });
    await page.close();
    return { rows };
  },
};
