/* C21　①換一頁要從最上面開始　②按了貼在下緣的按鈕，回的那句話看得到　③新行程的代購要提醒收錢
 * 由來：2026-12-30 用 Rozi 的真 iPhone 測到——行程頁往下捲再按「⋯」，返回鍵和標題不見；「複製好了」被按鈕蓋住，
 * 像沒反應；新開的行程記了代購，行程頁沒說要收回多少。
 * 手機上 100vh 比看得到的高，短的頁也捲得動；這裡把頁面撐高 60px 重現。 */
const H = require('./lib/harness.cjs');
const TALL = '.min-h-screen,.hhpage{min-height:calc(100vh + 60px)!important}';
const PAGES = ['screen=s01', 'screen=s01&p2=1&tab=bill', 'screen=s03&px=paid', 'screen=s03&onlyshared=1', 'screen=s03&state=settled', 'screen=s03more', 'screen=s05', 'screen=s06',
  'screen=s07', 'screen=owed&px=paid', 'screen=cards&p2=long', 'screen=bills&p2=long', 'screen=bill&p2=long', 'screen=mine&p2=1&mine=long', 'screen=tgmore&tg=1', 'screen=import&p2=1', 'screen=bill&p2=1&pc=done', 'screen=primary&p2=1&pc=done'];
/* 按鈕在下緣、回話在上面的。說的話、要先做的步驟 */
const SAYS = [
  { q: 'screen=tginvite&tg=1&members=long', press: '複製邀請連結', want: '複製好了' },
  { q: 'screen=tginvite&tg=1&members=long', press: '複製邀請連結', want: '長按下面這行', noClip: true },
  { q: 'screen=tginvite&tg=1&members=long', press: '停用連結', want: '舊的連結已經不能用了' },
  { q: 'screen=account&p2=long', press: '複製邀請連結', want: '複製好了' },
  { q: 'screen=import&p2=1', steps: [{ text: '貼上文字' }, { fill: ['#billtext', '今天天氣很好'] }], press: '讀這些明細', want: '找不到消費明細' },
  { q: 'screen=import&p2=long&fail=write', steps: H.SCAN.find(s => s.name === '匯入帳單（確認，長人名）').steps, press: '沒錯，記進', want: '沒有全部記進去' },
  { q: 'screen=import&p2=1&pc=1&fail=write', steps: H.SCAN.find(s => s.name === '匯入帳單（確認，正卡也記）').steps, press: '沒錯，記進去', want: '沒有全部記進去' },
];

const buttons = () => [...document.querySelectorAll('button,a')].filter(e => e.getClientRects().length && !e.disabled);
/* 畫面最上面那一列：是哪一頁、在不在畫面裡 */
const head = () => {
  const h = [...document.querySelectorAll('.bar,.covbar,.topbar,.pagebar')].find(e => e.getClientRects().length);
  return { page: `${window.__ROUTE__}|${h ? h.innerText.replace(/\s+/g, '').slice(0, 20) : ''}`, top: h ? Math.round(h.getBoundingClientRect().top) : null, y: Math.round(scrollY),
    over: !!document.querySelector('.dlgwrap,.animate-sheet-up,.homemenu,.hhsheet') };
};

module.exports = {
  id: 'C21', title: '換頁從最上面開始、回話不被蓋住',
  /* quick／inject 給 C11 的金絲雀用：只量一頁、換頁前先弄壞 */
  async run({ browser, base, quick, inject }) {
    const rows = [], fn = `(${buttons})()`, jobs = [], page = await browser.newPage();
    for (const q of quick || PAGES) {
      await H.open(page, base, `${q}&anim=1`, { height: 600, wait: 60 });
      const n = {};
      (await page.evaluate(`${fn}.map(e => e.className)`)).forEach((c, i) => { if ((n[c] = (n[c] || 0) + 1) <= 3) jobs.push({ q, i }); });
    }
    let turned = 0;
    const work = async (list, f) => Promise.all([...Array(8)].map(async () => {
      const c = await browser.createBrowserContext(), p = await c.newPage();
      for (let j; (j = list.shift());) await f(p, j);
      await c.close();
    }));
    await work(jobs, async (p, { q, i }) => {
      await H.open(p, base, `${q}&anim=1`, { height: 600, wait: 60 }); await p.addStyleTag({ content: TALL });
      await p.evaluate(() => scrollTo(0, 1e6)); if (inject) await inject(p);
      const a = await p.evaluate(head), name = await p.evaluate(`(() => { const e = ${fn}[${i}]; if (!e) return ''; const t = (e.getAttribute('aria-label') || e.innerText).trim().replace(/\\s+/g, ' ').slice(0, 14); e.click(); return t; })()`);
      await H.sleep(350);
      const z = await p.evaluate(head);
      if (z.over || z.top === null || z.page === a.page || a.y < 1) return;
      turned++;
      if (z.top < -1) rows.push({ where: q, element: `按「${name}」打開的那一頁`, measured: `標題列在 ${z.top}`, limit: '≥ 0', ok: false });
    });
    rows.push({ where: '全部', element: '捲過之後換頁', measured: String(turned), limit: `≥ ${quick ? 1 : 25} 次`, ok: turned >= (quick ? 1 : 25) });
    if (quick) { await page.close(); return { rows }; }

    await work([...SAYS], async (p, s) => {
      const where = `${s.q}${s.noClip ? '（不給複製）' : ''}`;
      await H.prepare(p, base, s, { height: 600 }); await p.addStyleTag({ content: TALL });
      await p.evaluate(no => { scrollTo(0, 0); Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { if (no) throw new Error('no'); } } }); }, !!s.noClip);
      await H.clickByText(p, [s.press], 0); await p.evaluate(() => scrollTo(0, 0)); await H.sleep(500);
      const got = await p.evaluate(want => {
        const e = [...document.querySelectorAll('[role=status],[role=alert]')].find(x => x.innerText.replace(/\s+/g, '').includes(want.replace(/\s+/g, '')));
        if (!e) return '沒有出現這句話';
        const r = document.createRange(); r.selectNodeContents(e);
        const bad = [...r.getClientRects()].filter(q => !e.contains(document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)));
        return bad.length ? `有 ${bad.length} 行被蓋住或在畫面外` : '看得到';
      }, s.want);
      rows.push({ where, element: `按「${s.press}」之後的「${s.want}」`, measured: got, limit: '不用捲就看得到', ok: got === '看得到' });
    });

    /* 還沒標「哪一位是你」：推得出來就直接列出來，推不出來要問，選了就出現 */
    for (const [q, how] of [['screen=s03&px=1&self=fill', '推得出來'], ['screen=s03&px=1&self=ask', '要問的'], ['screen=owed&px=1&self=fill', '還沒結的帳']]) {
      await H.open(page, base, q, { wait: 700 });
      const txt = () => page.evaluate(() => [...document.querySelectorAll('.owerow,.hhpage .exprow,.hhpage button')].map(e => e.innerText.replace(/\s+/g, '')).join('／'));
      if (how === '要問的') {
        const first = await txt();
        rows.push({ where: q, element: '不知道哪一位是你', measured: first.slice(0, 60), limit: '有說要先選', ok: first.includes('先選哪一位是你') });
        await H.clickByText(page, ['先選哪一位是你'], 300);
        await page.evaluate(() => document.querySelector('.dlg .tapchip')?.click()); await H.sleep(700);
      }
      const t = await txt(), want = how === '還沒結的帳' ? '阿明' : '代購・要收回';
      rows.push({ where: q, element: `代購要收的錢（${how}）`, measured: t.slice(0, 60) || '沒有', limit: `有「${want}」和金額`, ok: t.includes(want) && /\$[\d,]*[1-9]/.test(t) });
    }
    await H.open(page, base, 'screen=owed&px=1&self=ask', { wait: 700 });
    const said = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ''));
    rows.push({ where: 'screen=owed&px=1&self=ask', element: '不知道哪一位是你（還沒結的帳）', measured: said.slice(0, 60), limit: '說哪一趟要先選，不說都結清了', ok: said.includes('先選哪一位是你') && !said.includes('都結清了') });
    await page.close();
    return { rows };
  },
};
