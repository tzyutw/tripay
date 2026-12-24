/* 錄下一段操作，給 Rozi 看。
 *   node 過夜/錄影.cjs <輸出.mp4> <劇本.json>
 * 劇本是一串步驟，照順序做：
 *   { "open": "screen=s03" } 或 { "open": "admin:/admin/trips/t1" } 或 { "open": "daily:as=mei" }　開畫面（同常設檢查的寫法）
 *   { "tap": "按鈕文字" }　{ "sel": "CSS" }　{ "fill": ["CSS", "內容"] }　{ "scroll": 600 }　{ "wait": 800 }
 *   { "file": ["檔案路徑"] }　選檔案　{ "until": "文字" }　等到這幾個字出現
 *   { "shot": "檔名.png" }　停在這裡另存一張截圖（放在影片旁邊）
 * 找不到要點的東西就直接失敗，不會錄出一段什麼都沒發生的影片。
 * 用現有的 dist-harness；要最新畫面先跑 npx vite build --mode harness。 */
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const H = require('../常設檢查/lib/harness.cjs');

(async () => {
  const [out, script] = process.argv.slice(2);
  const steps = JSON.parse(fs.readFileSync(script, 'utf8'));
  const KEYS = ['open', 'tap', 'sel', 'fill', 'file', 'scroll', 'wait', 'until', 'shot'];
  for (const s of steps) for (const k of Object.keys(s)) if (!KEYS.includes(k)) throw new Error(`劇本裡有不認得的步驟「${k}」`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tripay-rec-'));
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  const { srv, port } = await H.serve(path.join(H.ROOT, 'dist-harness'));
  const admin = steps.some(s => /^(admin|daily):/.test(s.open || '')) ? await H.startAdminServer() : null;
  const size = { width: 390, height: 844 };
  const b = await chromium.launch();
  try {
    const ctx = await b.newContext({ viewport: size, deviceScaleFactor: 2, hasTouch: true, isMobile: true,
      locale: 'zh-TW', timezoneId: 'Asia/Taipei', recordVideo: { dir, size } });
    const p = await ctx.newPage(); p.setDefaultTimeout(10000);
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    for (const s of steps) {
      if (s.open) {
        const a = s.open.startsWith('admin:');
        const day = s.open.startsWith('daily:');
        await p.goto(day ? `${admin.base}/src/test/harness/household.html?${s.open.slice(6)}` : a ? `${admin.base}/src/test/harness/admin.html?route=${encodeURIComponent(s.open.slice(6))}`
          : `http://127.0.0.1:${port}/harness.html?${s.open}`, { waitUntil: 'networkidle' });
        if (a) await p.waitForSelector('[data-admin]');
        await p.waitForFunction(() => document.body.innerText.trim().length > 0);
      }
      if (s.tap) await p.locator('button,a,label,[role=tab],[role=button]').filter({ hasText: s.tap }).first().tap();
      if (s.sel) await p.locator(s.sel).first().tap();
      if (s.fill) await p.locator(s.fill[0]).first().fill(s.fill[1]);
      if (s.file) await p.locator('input[type=file]').first().setInputFiles(s.file.map(f => ({ name: 'bill' + path.extname(f), mimeType: /pdf$/i.test(f) ? 'application/pdf' : 'image/jpeg', buffer: fs.readFileSync(f) })));   // 這裡的瀏覽器收不到中文檔名的路徑，改送內容
      if (s.until) await p.getByText(s.until).first().waitFor({ timeout: 60000 });
      if (s.scroll) await p.evaluate(y => { const e = [...document.querySelectorAll('*')].find(x => /auto|scroll/.test(getComputedStyle(x).overflowY) && x.scrollHeight > x.clientHeight + 40) || document.scrollingElement; e.scrollBy({ top: y, behavior: 'smooth' }); }, s.scroll);
      if (s.shot) await p.screenshot({ path: path.join(path.dirname(path.resolve(out)), s.shot) });
      await p.waitForTimeout(s.wait || 700);
    }
    if (errs.length) throw new Error('畫面有錯誤：' + errs.join('；'));
    const v = p.video(); await ctx.close();
    const webm = await v.path();
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', webm, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
    console.log('錄好了', out, fs.statSync(out).size);
  } finally { await b.close(); srv.close(); if (admin) admin.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch(e => { console.error('錄影失敗：' + e.message); process.exit(1); });
