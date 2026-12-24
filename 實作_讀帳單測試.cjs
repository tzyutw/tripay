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
  await seen();
  if (WK) ok('讀檔工具有出現在載入紀錄裡（證明看得到請求）', tools.length > 0, true);
  ok('全程 0 個對外請求', [...out], []);
  await b.close(); srv.close();
  console.log(bad ? `\n${bad} 條沒過` : '\n全過');
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
