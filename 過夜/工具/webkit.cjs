/* 用 WebKit（跟 iPhone 的 Safari 同核心）開量測靶。這台沒有 Playwright 的 WebKit，改用 Ubuntu 的 WebKitGTK：
 *   apt-get update && apt-get install -y --no-install-recommends webkit2gtk-driver xvfb
 * 給出來的 page 跟 puppeteer 的用法一樣，只做了常設檢查用得到的那幾個。 */
const { spawn } = require('child_process'), http = require('http'), fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let next = 0;
async function open() {
  const k = process.pid % 400 + next++, port = 5000 + k, disp = `:${100 + k}`;
  const x = spawn('Xvfb', [disp, '-screen', '0', '1400x1600x24'], { stdio: 'ignore' }); await sleep(700);
  const d = spawn('WebKitWebDriver', [`--port=${port}`], { stdio: 'ignore', env: { ...process.env, DISPLAY: disp, no_proxy: '*', NO_PROXY: '*', http_proxy: '', https_proxy: '', HTTP_PROXY: '', HTTPS_PROXY: '', WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS: '1' } });
  const call = (method, url, body) => new Promise((ok, no) => {
    const b = body === undefined ? '' : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(b) } }, s => {
      let t = ''; s.on('data', c => t += c); s.on('end', () => { const v = JSON.parse(t || '{}').value; v && v.error ? no(new Error(`${v.error} ${v.message}`)) : ok(v); });
    });
    r.on('error', no); r.end(b);
  });
  for (let i = 0; ; i++) { try { await call('GET', '/status'); break; } catch (e) { if (i > 30) throw e; await sleep(150); } }
  const s = `/session/${(await call('POST', '/session', { capabilities: { alwaysMatch: {
    'webkitgtk:browserOptions': { binary: '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', args: ['--automation'] } } } })).sessionId}`;
  await call('POST', `${s}/timeouts`, { script: 600000, pageLoad: 60000 });
  const run = async (fn, args) => {
    const r = await call('POST', `${s}/execute/async`, { args, script:
      `const done = arguments[arguments.length-1], a = [].slice.call(arguments, 0, -1); (async () => (${fn}).apply(null, a))().then(v => done({ v: v === undefined ? null : v }), e => done({ e: String(e && e.stack || e) }));` });
    if (r.e) throw new Error(r.e);
    return r.v;
  };
  let size = { width: 390, height: 844 };
  await call('POST', `${s}/window/rect`, { width: 900, height: 1300 });
  const page = {
    evaluate: (fn, ...a) => run(String(fn), a),
    $eval: (sel, fn, ...a) => run(`function(sel, ...a){ const e = document.querySelector(sel); if(!e) throw new Error('找不到 '+sel); return (${fn})(e, ...a); }`, [sel, ...a]),
    /* 視窗最窄只能到 447，所以把畫面放進手機大小的框裡（框內的寬度、媒體查詢都照框算） */
    goto: async url => {
      await call('POST', `${s}/frame`, { id: null });
      await call('POST', `${s}/url`, { url: new URL('/__blank', url).href });
      await run(`function(u, w, h){ document.body.innerHTML = ''; document.body.style.margin = 0; const f = document.createElement('iframe'); f.style.cssText = 'border:0;display:block;width:' + w + 'px;height:' + h + 'px'; return new Promise(r => { f.onload = r; f.src = u; document.body.append(f); }).then(() => true); }`, [url, size.width, size.height]);
      await call('POST', `${s}/frame`, { id: 0 }); await sleep(250);
    },
    waitForFunction: async (fn, o) => { const end = Date.now() + (o && o.timeout || 15000); while (!await run(`function(){ return Boolean((${fn})()); }`, [])) { if (Date.now() > end) throw new Error('等不到'); await sleep(100); } },
    setViewport: async v => { size = v; },
    screenshot: async ({ path }) => fs.writeFileSync(path, Buffer.from(await call('GET', `${s}/screenshot`), 'base64')),
  };
  return { page, close: async () => { try { await call('DELETE', s); } catch { /* 已經關了 */ } d.kill(); x.kill(); } };
}
module.exports = { open };
