/* 日常記帳：每個流程真的按一遍，每個畫面量版面。
 *   node 常設檢查/日常_流程與版面.cjs [--w 320,390] [--only 結清] [--engine webkit]
 * webkit 要先裝 webkit2gtk-driver 和 xvfb，用 xvfb-run 執行（跟 iPhone 的 Safari 同核心）。
 * 驗不到：iPhone 的鍵盤會不會遮住名稱欄、日期欄的樣子，要在手機上看。 */
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const H = require('./lib/harness.cjs');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const FLOWS = fs.readFileSync(path.join(__dirname, 'lib', 'daily-flows.js'), 'utf8');
const WIDE = require('./C20_彈窗寬度.cjs').measure;
const SHOT = arg('shots', '');

async function chrome() {
  const b = await H.launch();
  return { async at(w, h, url) {
    const p = await b.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
    await p.goto(url, { waitUntil: 'networkidle0' }); await p.evaluate(() => localStorage.clear());
    return { run: s => p.evaluate(s), errs, shot: f => p.screenshot({ path: f }), close: () => p.close() };
  }, stop: () => b.close() };
}
/* WebKitGTK 走標準的 WebDriver 介面，不用另外裝套件 */
async function webkit() {
  const port = 4400 + Math.floor(Math.random() * 400), drv = spawn('WebKitWebDriver', ['--port=' + port], { stdio: 'ignore' });
  const call = async (m, u, b) => { const r = await fetch(`http://127.0.0.1:${port}${u}`, { method: m, body: b && JSON.stringify(b) }); const j = await r.json(); if (j.value?.error) throw new Error(j.value.message || j.value.error); return j.value; };
  for (let i = 0; i < 50; i++) { try { await call('GET', '/status'); break; } catch { await H.sleep(100); } }
  const { sessionId } = await call('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: process.env.MINIBROWSER || '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', args: ['--automation'] } } } }), S = '/session/' + sessionId;
  await call('POST', S + '/timeouts', { script: 120000 });
  const run = s => call('POST', S + '/execute/async', { script: `const cb=arguments[0];Promise.resolve((0,eval)(${JSON.stringify(s)})).then(v=>cb(v),e=>cb({err:String(e)}))`, args: [] });
  /* 這個瀏覽器的視窗最窄只能到 447，所以畫面放在指定大小的 iframe 裡，版面寬度就是真的 320／390 */
  await call('POST', S + '/window/rect', { width: 700, height: 1000 });
  const inside = s => run(`document.getElementById('phone').contentWindow.eval(${JSON.stringify(s)})`);
  return { async at(w, h, url) {
    await call('POST', S + '/url', { url: url.split('?')[0] }); await run('localStorage.clear()');
    await run(`new Promise(r=>{document.body.innerHTML='<iframe id="phone" style="border:0;width:${w}px;height:${h}px"></iframe>';const f=document.getElementById('phone');f.onload=()=>setTimeout(r,500);f.src=${JSON.stringify(url)}}).then(()=>1)`);
    const got = await inside('innerWidth'); if (got !== w) throw new Error(`寬度應該是 ${w}，實際 ${got}`);
    return { run: inside, errs: [], shot: async f => fs.writeFileSync(f, Buffer.from(await call('GET', S + '/screenshot'), 'base64')), close: async () => {} };
  }, stop: async () => { await call('DELETE', S).catch(() => {}); drv.kill(); } };
}

(async () => {
  const srv = await H.startAdminServer(), B = arg('engine', 'chrome') === 'webkit' ? await webkit() : await chrome();
  const base = srv.base + '/src/test/harness/household.html?', sizes = arg('w', '320,375,390,414').split(',').map(w => [+w, +w === 320 ? 568 : 844]);
  let bad = 0, n = 0;
  try {
    let t = await B.at(390, 844, base); await H.sleep(3000);   // 第一次開頁 vite 會重載
    await t.run(FLOWS + ';0'); const names = (await t.run('__DAILY__.names')).filter(x => !arg('only') || x.includes(arg('only'))); await t.close();
    if (!names.length) throw new Error('一個流程都沒掃到');
    for (const [w, h] of sizes) for (const name of names) {
      t = await B.at(w, h, base); await t.run(FLOWS + ';0'); const q = await t.run(`__DAILY__.q(${JSON.stringify(name)})`); await t.close();
      t = await B.at(w, h, base + q); await t.run(`window.__WIDE__=${WIDE};` + FLOWS + ';0');
      const R = await t.run(`__DAILY__.run(${JSON.stringify(name)})`); R.push(...t.errs.map(m => ({ ok: false, m: '程式錯誤：' + m })));
      if (SHOT) await t.shot(path.join(SHOT, `${w}_${name}.png`));
      await t.close(); n += R.length; const b = R.filter(r => !r.ok); bad += b.length;
      console.log(`${b.length ? '✗' : '✓'} ${w} ${name}（${R.length} 項）`); b.forEach(r => console.log('    ✗ ' + r.m));
    }
  } finally { await B.stop(); srv.stop(); }
  console.log(`共 ${n} 項，${bad} 項沒過`); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
