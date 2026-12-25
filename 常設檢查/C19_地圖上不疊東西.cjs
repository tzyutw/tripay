/* C19　文字、按鈕、牌子不得壓在地圖上（地圖本身的地名、圖釘除外）。
 * 由來：2026-12-24 行程頁標題牌、12-25 記一筆「記在」牌，Rozi 兩次回報「很雜亂」——
 * 目的地周圍是陸地時地圖也是白的，白牌子跟海岸線、圖釘全擠在一起。
 * 做法：掃 SCAN 全部（後台除外），目的地用「釜山慶生」（陸地）。有地圖的畫面，
 * 量地圖以外每個看得見的字／框／控制項，跟地圖矩形交疊超過 1×1px 就算沒過。
 * 有 sheet／遮罩蓋著時只量最上層那片。 */
const H = require('./lib/harness.cjs');

/* 在瀏覽器裡跑：回傳 { maps, hits } */
function measure() {
  const layers = [...document.body.querySelectorAll('*')].filter(e => {
    const s = getComputedStyle(e), r = e.getBoundingClientRect();
    return s.position === 'fixed' && r.width >= innerWidth - 1 && r.height >= innerHeight - 1;
  });
  const top = layers.length ? layers[layers.length - 1] : document.body;
  /* 地圖矩形先裁到每一層 overflow 非 visible 的祖先：畫不出來的部分不算 */
  const shown = m => {
    let { left, top: t, right, bottom } = m.getBoundingClientRect();
    for (let p = m.parentElement; p && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).overflow === 'visible') continue;
      const r = p.getBoundingClientRect();
      left = Math.max(left, r.left); t = Math.max(t, r.top); right = Math.min(right, r.right); bottom = Math.min(bottom, r.bottom);
    }
    return { left, top: t, right, bottom, width: right - left, height: bottom - t };
  };
  const maps = [...top.querySelectorAll('.mapsvg')].map(shown).filter(r => r.width > 0 && r.height > 0);
  const hits = [];
  const seen = r => r.width > 0 && r.height > 0;
  const cross = r => maps.some(m => Math.min(r.right, m.right) - Math.max(r.left, m.left) > 1
    && Math.min(r.bottom, m.bottom) - Math.max(r.top, m.top) > 1);
  for (const el of top.querySelectorAll('*')) {
    if (el.closest('.mapsvg')) continue;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || +s.opacity === 0) continue;
    const texts = [...el.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim());
    let rects = texts.flatMap(n => { const g = document.createRange(); g.selectNodeContents(n); return [...g.getClientRects()]; });
    const boxed = (s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.boxShadow !== 'none' || parseFloat(s.borderTopWidth) + parseFloat(s.borderBottomWidth) > 0);
    const control = el.matches('input:not([type=file]),select,textarea,svg');
    const r = el.getBoundingClientRect();
    /* 包著地圖的外框（自己有底色的容器）不算「壓在上面」 */
    if ((boxed || control) && !el.querySelector('.mapsvg')) rects.push(r);
    /* 只算真的畫在地圖上面的：sheet 的遮罩這種墊在下面的，交疊處點下去不會是它 */
    if (r.width >= innerWidth - 1 && r.height >= innerHeight - 1) continue;   /* 全螢幕遮罩 */
    rects = rects.filter(q => seen(q) && cross(q) && maps.some(m => {
      const x = (Math.max(q.left, m.left) + Math.min(q.right, m.right)) / 2;
      const y = (Math.max(q.top, m.top) + Math.min(q.bottom, m.bottom)) / 2;
      const hit = document.elementFromPoint(x, y);
      return !!hit && el.contains(hit);
    }));
    if (rects.length) hits.push(`${el.tagName.toLowerCase()}.${String(el.className.baseVal ?? el.className).split(' ')[0]} 「${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 16)}」`);
  }
  return { maps: maps.length, hits: [...new Set(hits)] };
}

module.exports = {
  id: 'C19', title: '地圖上不疊文字與框', measure,
  async run({ browser, base }) {
    const page = await browser.newPage(), rows = [];
    for (const sc of H.SCAN) {
      if (sc.admin) continue;
      const q = sc.q.includes('tripname=') ? sc.q : `${sc.q}&tripname=${encodeURIComponent('釜山慶生')}`;
      /* 矮手機（SE）也量：剩給地圖的高度最少 */
      for (const height of [844, 667]) {
        await H.prepare(page, base, { ...sc, q }, { height });
        const m = await page.evaluate(measure);
        if (m.maps) rows.push({ where: `${sc.name}@${height}`, element: `地圖 ×${m.maps}`,
          measured: m.hits.join('；') || '沒有東西壓在上面', limit: '0 個', ok: !m.hits.length });
      }
    }
    await page.close();
    /* 一張地圖都沒掃到＝靶壞了 */
    if (rows.length < 10) rows.push({ where: '全部', element: '掃到的地圖狀態', measured: String(rows.length), limit: '≥ 10', ok: false });
    return { rows };
  },
};
