/* 讀帳單：在真的瀏覽器裡讀編造的 PDF 和截圖，跟答案逐筆比。
 *   npx vite build --mode harness --logLevel error && node 實作_讀帳單測試.cjs [webkit]
 * webkit＝Ubuntu 的 WebKitGTK（跟 Safari 同核心），裝法見 過夜/工具/webkit.cjs。
 * 檔案都在 src/test/fixtures/bills，內容全部是編造的。 */
const PW = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const DIST = process.env.DIST || path.join(__dirname, 'dist-harness'), FX = path.join(__dirname, 'src/test/fixtures/bills');
const page0 = fs.readdirSync(DIST).find(f => f === 'harness.html') || 'index.html';
const srv = http.createServer((q, r) => {
  const f = path.join(DIST, decodeURIComponent(q.url.split('?')[0]) === '/' ? page0 : decodeURIComponent(q.url.split('?')[0]));
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.statusCode = 404; return r.end(); }
  r.setHeader('content-type', { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(f)] || 'application/octet-stream');
  fs.createReadStream(f).pipe(r);
});
let bad = 0;
const ok = (name, got, want) => { const y = JSON.stringify(got) === JSON.stringify(want); if (!y) bad++; console.log(`${y ? '✓' : '✗'} ${name}${y ? '' : `\n    量到 ${JSON.stringify(got)}\n    應為 ${JSON.stringify(want)}`}`); };
(async () => {
  await new Promise(r => srv.listen(0, r));
  const origin = `http://localhost:${srv.address().port}`;
  const WK = process.argv[2] === 'webkit';
  const b = WK ? await require('./過夜/工具/webkit.cjs').open() : await PW.chromium.launch(), p = WK ? b.page : await b.newPage();
  const out = new Set(), tools = [];
  /* WebKit 沒有監聽請求的管道，改看頁面自己的載入紀錄 */
  const seen = async () => { if (!WK) return; for (const u of await p.evaluate(() => performance.getEntriesByType('resource').map(e => e.name))) { if (/^https?:/.test(u) && !u.startsWith(origin)) out.add(u); if (u.includes('billreader')) tools.push(u); } };
  if (!WK) p.on('request', r => { const u = r.url(); if (/^https?:/.test(u) && !u.startsWith(origin)) out.add(u); if (u.includes('billreader')) tools.push(u); });
  if (!WK) p.on('pageerror', e => { bad++; console.log('✗ 頁面錯誤', e.message); });
  await p.goto(`${origin}/?screen=trips`); await p.waitForFunction(() => window.__bill);
  await seen();
  ok('還沒按匯入之前，讀檔工具一個都沒下載', tools.length, 0);
  const read = (files, pws = ['1234']) => p.evaluate(async ({ files, pws }) => {
    const B = await window.__bill(), asked = [], shots = [], blob = s => new Blob([Uint8Array.from(atob(s), c => c.charCodeAt(0))]);
    let ev, gaps = 0, looked = false;
    for (const f of files) {
      if (f.n.endsWith('.pdf')) { const r = await B.readPdf(blob(f.d), async w => { asked.push(w); return pws[asked.length - 1] ?? null; }, () => {}); if (!r) return { cancelled: true, asked }; ev = r.ev; looked = r.looked; }
      else shots.push(await B.readImage(blob(f.d), () => {}));
    }
    if (shots.length) { const m = B.mergeShots(shots); ev = m.ev; gaps = m.gaps; }
    await B.closeReader();
    return { asked, looked, gaps, secs: B.toSections(ev).map(s => ({ kind: s.kind, sub: s.sub, sum: s.rows.reduce((a, r) => a + (r.amt || 0), 0), n: s.rows.length, unsure: s.rows.filter(r => r.unsure).length, rows: s.rows.map(r => [r.date, r.post, r.amt, r.last4].join()), names: s.rows.map(r => r.name) })) };
  }, { files: files.map(n => ({ n, d: fs.readFileSync(path.join(FX, n)).toString('base64') })), pws });
  const brief = r => r.secs.map(s => [s.kind, s.n, s.sum, s.sub].join(' '));
  const ALL = ['正卡 7 5301 5301', '附卡 14 8518 8518', '附卡 5 2195 2195'];

  /* UI=1 只跑選檔頁那一段 */
  if (!process.env.UI) {
  const base = await read(['示範帳單_密碼1234.pdf'], ['0000', '1234']);
  ok('加密 PDF：26 筆，三段加總都等於小計', brief(base), ALL);
  ok('密碼打錯可以重來', base.asked, [false, true]);
  ok('不輸密碼就停下，不當成讀到 0 筆', (await read(['示範帳單_密碼1234.pdf'], [])).cancelled, true);
  const nums = r => r.secs.flatMap(s => s.rows), names = r => r.secs.flatMap(s => s.names);
  for (const f of ['中文亂碼_沒附對照表.pdf', '中文亂碼_對照表是錯的.pdf', '全部亂碼.pdf']) {
    const r = await read([f]);
    ok(`${f}：三段加總都等於小計`, brief(r), ALL);
    ok(`${f}：每一筆的日期、金額、末四碼都對`, nums(r).filter((x, i) => x !== nums(base)[i]), []);
    const diff = names(r).map((x, i) => x === names(base)[i] ? 0 : `${names(base)[i]}→${x}`).filter(Boolean);
    console.log(`    店名認得不一樣的 ${diff.length} 筆：${diff.slice(0, 6).join('、')}`);
  }
  const one = await read(['shot1.jpg']);
  console.log('    只給第一張：', brief(one));
  for (const o of [['shot1.jpg', 'shot2.jpg'], ['shot2.jpg', 'shot1.jpg']]) {
    const r = await read(o);
    ok(`截圖 ${o.join('＋')}：兩段都等於小計、重疊只留一份`, brief(r), ALL.slice(1));
    ok(`截圖 ${o.join('＋')}：每一筆都對`, nums(r).filter((x, i) => x !== nums(base)[i + 7]), []);
  }
  const photo = await read(['photo1.jpg']);
  ok('手機拍的紙本（編造的，微斜、光線不均）：兩段都等於小計', brief(photo), ALL.slice(1));

  }
  /* 選檔頁：手指按每一列，手機真的會開出對的選檔視窗；選了照片一路讀到核對頁 */
  if (!WK) {
    const c = await b.newContext({ viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true }), q = await c.newPage();
    q.on('request', r => { const u = r.url(); if (/^https?:/.test(u) && !u.startsWith(origin)) out.add(u); });
    await q.goto(`${origin}/?screen=import&p2=1&gm=1`);
    const press = async (t, scope = '') => { const [fc] = await Promise.all([q.waitForEvent('filechooser', { timeout: 5000 }), q.locator(`${scope}.filebtn`).filter({ hasText: t }).tap()]); return fc; };
    const box = async () => q.evaluate(() => [...document.querySelectorAll('.filebtn')].map(e => { const r = e.getBoundingClientRect(), h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return [e.innerText.split('\n')[0].trim(), r.height >= 44 && e.contains(h) && r.right <= innerWidth && e.scrollWidth <= e.clientWidth]; }));
    const wide = () => q.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    await q.locator('.filebtn').first().waitFor();
    ok('寬 320：一顆選檔鈕，按得到、不橫捲', [await box(), await wide()], [[['選照片或 PDF', true]], true]);
    ok('按下去開得出選檔視窗，可以一次選好幾張', (await press('選照片或 PDF')).isMultiple(), true);
    if (process.env.SHOTS) await q.screenshot({ path: path.join(process.env.SHOTS, '選檔.png') });
    /* 一張帳單拍成兩段，中間重疊幾列：上半沒有小計，補下半才對得上 */
    const cut = async (a, z) => ({ name: 'part.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await q.evaluate(async ([d, a, z]) => { const im = new Image(); im.src = `data:image/jpeg;base64,${d}`; await im.decode(); const k = document.createElement('canvas'); k.width = im.width; k.height = im.height * (z - a); k.getContext('2d').drawImage(im, 0, -im.height * a); return k.toDataURL('image/jpeg', .9).split(',')[1]; }, [fs.readFileSync(path.join(FX, 'shot1.jpg')).toString('base64'), a, z]), 'base64') });
    await (await press('選照片或 PDF')).setFiles(await cut(0, .47));
    await q.getByText('補一張照片').waitFor({ timeout: 30000 });
    ok('漏拍一段：補照片的按鈕按得到、不橫捲', [await box(), await wide()], [[['補一張照片', true]], true]);
    if (process.env.SHOTS) await q.screenshot({ path: path.join(process.env.SHOTS, '補照片.png') });
    await (await press('補一張照片')).setFiles([await cut(.28, 1)]);
    await q.getByText('這張附卡是誰在用？').waitFor({ timeout: 30000 });
    ok('補了照片就對得上，接著問是誰的卡', await q.locator('.filebtn').count(), 0);
    await c.close();
  }
  await seen();
  if (WK) ok('讀檔工具有出現在載入紀錄裡（證明看得到請求）', tools.length > 0, true);
  ok('全程 0 個對外請求', [...out], []);
  await b.close(); srv.close();
  console.log(bad ? `\n${bad} 條沒過` : '\n全過');
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
