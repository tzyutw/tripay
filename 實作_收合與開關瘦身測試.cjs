/* 實作-Z　收合條真的變藍（Z-1）＋不靠捲動驅動動畫、高度不隨安全區變（Z-2）＋開關瘦身移位（Z-3）。 */
const fs = require('fs'), path = require('path'), http = require('http');
const puppeteer = require('puppeteer-core');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = path.resolve('dist-harness');
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : (fail++, console.log('   [X] ' + m)); };
const MIME = { '.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2',
               '.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.json':'application/json','.png':'image/png' };
function serve(dir) {
  return new Promise(res => {
    const srv = http.createServer((q, r) => {
      const f = path.join(dir, decodeURIComponent(q.url.split('?')[0]));
      if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(r);
    });
    srv.listen(0, '127.0.0.1', () => res({ srv, port: srv.address().port }));
  });
}
/* 從截圖讀像素。⚠️ **不准用 background-color 判定**——那一層會被 background-image
   蓋住，Z-1 就是這樣被漏掉一整輪的（`verify_Y` 第 7 條驗的是看不見的那一層）。

   ⚠️ PNG **在 Node 裡自己解**，不要開第二個分頁用 canvas 讀：
   Chrome 會把**背景分頁**的 IntersectionObserver 與 rAF 節流掉，
   一開第二個分頁，被量的那一頁就變成背景，`is-compact` 永遠不會切——
   我第一版就是這樣，量到的「沒收合」是分頁被凍住，不是程式壞掉。 */
const zlib = require('zlib');
function decodePng(buf) {
  let i = 8, w = 0, h = 0, bd = 0, ct = 0;
  const idat = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i), type = buf.toString('ascii', i + 4, i + 8);
    const data = buf.slice(i + 8, i + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bd = data[8]; ct = data[9]; }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    i += 12 + len;
  }
  if (bd !== 8 || (ct !== 6 && ct !== 2)) throw new Error(`只支援 8-bit RGB/RGBA，拿到 bd=${bd} ct=${ct}`);
  const ch = ct === 6 ? 4 : 3, stride = w * ch;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(h * stride);
  let pos = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[pos++];
    const line = raw.slice(pos, pos + stride); pos += stride;
    const cur = out.slice(y * stride, (y + 1) * stride);
    const prev = y ? out.slice((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? cur[x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0, v = line[x];
      let r;
      if (f === 0) r = v;
      else if (f === 1) r = v + a;
      else if (f === 2) r = v + b;
      else if (f === 3) r = v + ((a + b) >> 1);
      else {                                   // Paeth
        const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        r = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      cur[x] = r & 0xff;
    }
  }
  return { w, h, ch, px: out };
}
function at(img, x, y) {
  const X = Math.max(0, Math.min(img.w - 1, Math.round(x))), Y = Math.max(0, Math.min(img.h - 1, Math.round(y)));
  const o = Y * img.w * img.ch + X * img.ch;
  return [img.px[o], img.px[o + 1], img.px[o + 2]];
}

(async () => {
  const { srv, port } = await serve(DIST);
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new' });
  const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 140)));
  await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  const go = async q => { await p.goto(`http://127.0.0.1:${port}/harness.html?${q}`, { waitUntil: 'networkidle0' });
                          await new Promise(r => setTimeout(r, 340)); };
  console.log('\n=== 批 Z　收合條／抖動／開關瘦身 ===\n');

  /* 1　Z-1 收合條畫出來真的是藍的（讀像素，不讀 background-color） */
  await go('screen=s03');
  await p.evaluate(() => window.scrollTo(0, 400));
  await new Promise(r => setTimeout(r, 500));
  const bar = await p.evaluate(() => {
    const el = document.querySelector('.covbar');
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height,
             compact: window.scrollY > 300 && Math.abs(r.top) < 1,
             bgImg: getComputedStyle(el).backgroundImage,
             inline: el.getAttribute('style') || '' };
  });
  console.log(`   收合條 ${Math.round(bar.w)}×${Math.round(bar.h)}｜留在上緣 ${bar.compact}｜` +
              `background-image ${bar.bgImg.slice(0, 24)}｜inline「${bar.inline.slice(0, 40)}」`);
  ok(bar.compact, '捲了 400px 標題列沒有留在上緣，下面全部沒有意義');
  /* ⚠️ `clip` 用的是**文件座標**，`getBoundingClientRect()` 給的是**視窗座標**——
     捲動之後兩者差一個 scrollY。sticky 元素的 rect.y 是 0，clip y=0 卻會拍到
     文件最上面（早就捲過去了），量到的是頁面底色。整張視窗拍下來再取點，
     座標系就只有一套。 */
  const img = decodePng(await p.screenshot());
  ok(img.h === 844 && img.w === 390, `截圖不是視窗大小（${img.w}×${img.h}），取點座標會錯`);
  /* ⚠️ 指令寫「垂直取該條中線」，但**中線正好穿過置中的行程名**——量到的是
     白字的抗鋸齒，不是底色。取樣改到 navrow 底下那幾列（底色一定露出來的地方），
     並且**另外量整條有多少比例是這個藍**，兩種一起看才分得出
     「底色錯了」與「剛好打到字」。 */
  const TARGET = [255, 255, 255];   // 換裝後收合列是白底（2026-12-23）
  const near = c => c.every((v, k) => Math.abs(v - TARGET[k]) <= 6);
  const mid = Math.round(bar.y + bar.h - 4);
  const got = [0.25, 0.5, 0.75].map(f => at(img, img.w * f, mid));
  console.log(`   收合條像素（左1/4・中・右1/4 @ y=${mid}）：${got.map(c => c.join(',')).join('　')}　目標 255,255,255`);
  for (const [i, c] of got.entries())
    ok(near(c), `第 ${i + 1} 個取樣點是 rgb(${c.join(',')})，離白色太遠——地圖還蓋在上面`);
  /* 整條掃一遍，但**把控制項的矩形挖掉**（兩顆 .ic2 與行程名本來就不是底色）。
     挖掉之後剩下的每一個像素都必須是工作色——用固定百分比當門檻是猜的，
     控制項多一顆就會誤判。 */
  const boxes = await p.evaluate(() =>
    [...document.querySelectorAll('.covbar .ic2, .covbar .covttl')]
      .map(el => { const r = el.getBoundingClientRect();
                   return [r.left - 2, r.top - 2, r.right + 2, r.bottom + 2]; }));
  const inBox = (x, y) => boxes.some(([l, t, r2, b2]) => x >= l && x <= r2 && y >= t && y <= b2);
  let bad = 0, tot = 0, sample = null;
  /* 最底下 2px 是分隔線，不算底色 */
  for (let y = Math.round(bar.y); y < Math.round(bar.y + bar.h) - 2; y += 2)
    for (let x = 0; x < img.w; x += 2) {
      if (inBox(x, y)) continue;
      tot++;
      if (!near(at(img, x, y))) { bad++; if (!sample) sample = `(${x},${y})=rgb(${at(img, x, y).join(',')})`; }
    }
  console.log(`   收合條扣掉 ${boxes.length} 個控制項之後，${tot} 個取樣點裡有 ${bad} 個不是白色` +
              (sample ? `（例：${sample}）` : ''));
  ok(boxes.length >= 3, `只找到 ${boxes.length} 個控制項——挖掉的範圍不對，這條可能在放水`);
  ok(tot > 500, `只掃到 ${tot} 個點，樣本太少`);
  ok(bad === 0, `有 ${bad} 個像素不是白色${sample ? '，例如 ' + sample : ''}`);

  /* 2　Z-1 反向：展開態仍是漸層 */
  await go('screen=s03');
  const open = await p.evaluate(() => {
    const el = document.querySelector('.herowrap'); const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const img0 = decodePng(await p.screenshot());
  const g0 = [0.25, 0.5, 0.75].map(f => at(img0, img0.w * f, open.y + open.h / 2));
  const allSame = g0.every(c => c.join() === g0[0].join());
  console.log(`   展開態 高 ${Math.round(open.h)}｜像素 ${g0.map(c => c.join(',')).join('　')}`);
  ok(!allSame, '展開態變成純色了——行程色漸層被改掉（這一節明文不准動）');
  ok(open.h >= 120, `展開態只有 ${Math.round(open.h)}px`);

  /* 2b　Rozi 2026-12-24：標題列收起來時不准跳。
     來回捲過門檻，每一步都量「清單標題在文件裡的位置」與「整頁高度」，一點都不能變 */
  const jump = await p.evaluate(async () => {
    const seen = new Set(), bar = new Set();
    for (const y of [0, 30, 50, 60, 70, 90, 120, 140, 150, 200, 300, 150, 140, 100, 70, 60, 40, 0]) {
      window.scrollTo(0, y);
      for (let i = 0; i < 4; i++) {
        await new Promise(r => requestAnimationFrame(r));
        const top = document.querySelector('.listhd').getBoundingClientRect().top + window.scrollY;
        seen.add(`${Math.round(top * 10) / 10}/${document.documentElement.scrollHeight}`);
        const c = document.querySelector('.covbar'), r = c.getBoundingClientRect();
        bar.add(`${r.top}/${r.height}/${getComputedStyle(c).opacity}/${c.textContent}`);
      }
    }
    return { seen: [...seen], bar: [...bar], y: window.scrollY };
  });
  console.log(`   來回捲動：清單位置／頁高 ${jump.seen.join('、')}`);
  /* 標題列從頭到尾是同一條：位置、高度、透明度、文字都只有一種 */
  ok(jump.bar.length === 1, `標題列在捲動時變了：${jump.bar.join('、')}`);
  ok(jump.seen.length === 1, `收合條出現時底下的內容跳了：${jump.seen.join('、')}`);

  /* 2c　Rozi 2026-12-24：「釜山慶生的標題怎麼變這樣，看起來很雜亂」。
     標題、日期、兩顆鈕一個都不准壓在地圖上；目的地周圍是陸地的（釜山）最容易看出來，
     原本的假資料只有濟州島（四周是海），所以沒被看見。 */
  for (const [sc, w] of [['s03', 320], ['s03', 390], ['s06', 390]]) {
    for (const nm of ['釜山慶生🎉', '跟爸媽弟弟妹妹一起去釜山慶生吃海鮮看煙火七天六夜']) {
      await p.setViewport({ width: w, height: 844, isMobile: true, hasTouch: true });
      await go(`screen=${sc}&tripname=${encodeURIComponent(nm)}`);
      const c = await p.evaluate(() => {
        const R = q => [...document.querySelectorAll(q)].map(e => e.getBoundingClientRect());
        const map = R('.tripmap')[0], on = R('.covbar .tt, .covbar .dt, .covbar .ic2, .covbar .stamp');
        const hw = R('.herowrap')[0], bar = R('.covbar')[0], tt = document.querySelector('.covttl .tt');
        return { map: map && map.height, n: on.length, hit: map ? on.filter(r => r.bottom > map.top + .5).length : -1,
                 total: bar.height + hw.height, sw: document.documentElement.scrollWidth,
                 lines: Math.round(tt.getBoundingClientRect().height / parseFloat(getComputedStyle(tt).lineHeight)) };
      });
      console.log(`   ${sc} @${w}「${nm.slice(0, 6)}」地圖 ${c.map}｜標題列 ${c.n} 個元素，壓到地圖 ${c.hit}｜封皮共 ${Math.round(c.total)}｜${c.lines} 行`);
      ok(c.map >= 80 && c.map <= 100, `${sc} 地圖高 ${c.map}，應 80～100`);
      ok(c.n >= 3 && c.hit === 0, `${sc} 有 ${c.hit}／${c.n} 個標題列元素壓在地圖上`);
      ok(c.lines <= 2 && c.sw <= w, `${sc} 長名字 ${c.lines} 行、頁寬 ${c.sw}`);
      if (nm.length < 10) ok(c.total <= 205, `${sc} 封皮 ${c.total}px，比定案的比例高`);
    }
  }
  /* 2c-2　有瀏海、從主畫面開啟（sat=59）：安全區只能留一次，標題列底下直接接地圖或路線。
     只在 sat=0 量會漏掉（2026-12-24 獨立審查抓到多一塊 59px 空白） */
  await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  for (const sc of ['s03', 's06']) for (const nm of ['釜山慶生🎉', '家族聚餐']) {
    await go(`screen=${sc}&sat=59&cur=none&tripname=${encodeURIComponent(nm)}`);
    const g = await p.evaluate(() => { const n = document.querySelector('.tripmap') || document.querySelector('.hero .pv-strip');
      return { q: n && n.className, gap: n ? n.getBoundingClientRect().top - document.querySelector('.covbar').getBoundingClientRect().bottom : null }; });
    console.log(`   ${sc} sat=59「${nm}」${g.q} 離標題列 ${g.gap}px`);
    ok(g.gap !== null && Math.abs(g.gap) <= 1, `${sc} 標題列底下多了 ${g.gap}px 空白`);
  }
  /* 2c-3　點路線跳到某一天：行程名一行或兩行，日期列都不能被標題列蓋住 */
  for (const nm of ['釜山慶生🎉', '跟爸媽弟弟妹妹一起去釜山慶生吃海鮮看煙火七天六夜']) for (const sat of [0, 59]) {
    await go(`screen=s03&sat=${sat}&tripname=${encodeURIComponent(nm)}`);
    /* 點倒數第二天（清單由新到舊，太早的日期頁面捲到底就停，量不出來） */
    const at = await p.evaluate(() => { const r = document.querySelector('.hero .pv-strip').getBoundingClientRect(); return [r.x + r.width * .74, r.y + r.height / 2]; });
    await p.mouse.click(...at); await new Promise(r => setTimeout(r, 900));
    const g = await p.evaluate(() => {
      const bar = document.querySelector('.covbar').getBoundingClientRect().bottom;
      return { y: window.scrollY, d: document.querySelector('[data-day="2026-03-17"]').getBoundingClientRect().top - bar };
    });
    console.log(`   點路線 sat=${sat}「${nm.slice(0, 6)}」捲到 ${Math.round(g.y)}，日期列在標題列下方 ${g.d.toFixed(1)}px`);
    ok(g.y > 50, '點了路線沒有捲動，這條等於沒驗');
    ok(g.d >= 0 && g.d <= 12, `日期列離標題列 ${g.d}px（負的就是被蓋住）`);
  }
  /* 2d　還沒認出類別的，任何清單都不准印出 ➕ 字元（清單那邊漏改過一次） */
  await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  for (const q of ['screen=s03', 'screen=s03&member=m1', 'screen=s06', 'screen=s04&exp=e1']) {
    await go(q + '&cat=none&rate=full');
    const c = await p.evaluate(() => ({ raw: (document.body.textContent.match(/➕/g) || []).length,
      svg: document.querySelectorAll('.exprow .ic svg, .catico svg').length }));
    console.log(`   ${q}：➕ 字元 ${c.raw}、線條圖示 ${c.svg}`);
    ok(c.raw === 0, `${q} 還有 ${c.raw} 個 ➕ 字元`); ok(c.svg >= 1, `${q} 一個線條圖示都沒有，等於沒驗`);
  }

  /* 3　Z-2 收合後行程名看得到 */
  await go('screen=s03');
  await p.evaluate(() => window.scrollTo(0, 400));
  await new Promise(r => setTimeout(r, 500));
  const ttl = await p.evaluate(() => {
    const el = document.querySelector('.covttl .tt'); if (!el) return null;
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
    return { op: Number(getComputedStyle(el).opacity), w: r.width, h: r.height,
             txt: el.textContent.trim(), self: !!hit && (hit === el || el.contains(hit) || (getComputedStyle(el).pointerEvents === 'none' && hit.contains(el))) };
  });
  console.log(`   收合後行程名「${ttl && ttl.txt}」opacity ${ttl && ttl.op}｜` +
              `${ttl && Math.round(ttl.w)}×${Math.round(ttl.h)}｜中心命中自己 ${ttl && ttl.self}`);
  ok(ttl !== null, '找不到 .covttl .tt，這條等於沒驗');
  ok(ttl.op >= 0.95, `行程名 opacity 只有 ${ttl.op}——停在淡出到一半`);
  ok(ttl.h >= 14 && ttl.w >= 40, `行程名被縮掉了（${Math.round(ttl.w)}×${Math.round(ttl.h)}）`);
  ok(ttl.self, '行程名被別的東西蓋住');

  /* 4　Z-2 反向：不准再用捲動驅動動畫 */
  const css = fs.readFileSync('src/index.css', 'utf8');
  const nAt = (css.match(/animation-timeline/g) || []).length;
  console.log(`   index.css 的 animation-timeline：${nAt} 處`);
  ok(nAt === 0, `還有 ${nAt} 處 animation-timeline——捲動驅動動畫沒拿掉`);

  /* 5　Z-2 高度不隨安全區變 */
  console.log('');
  for (const [sc, sel] of [['s01', '.topbar'], ['s03', '.covttl']]) {
    await go(`screen=${sc}&sat=59`);
    const hs = await p.evaluate(async q => {
      window.scrollTo(0, 300); await new Promise(r => setTimeout(r, 400));
      const H = () => { const el = document.querySelector(q); return el ? el.getBoundingClientRect().height : null; };
      const a = H();
      document.documentElement.style.setProperty('--sat', '0px'); await new Promise(r => setTimeout(r, 250));
      const b = H();
      document.documentElement.style.setProperty('--sat', '59px'); await new Promise(r => setTimeout(r, 250));
      const c = H();
      return [a, b, c];
    }, sel);
    console.log(`   ${sc}　${sel}：--sat 59→0→59 三次高度 ${hs.join(' / ')}`);
    ok(hs.every(x => x !== null), `${sc} 找不到 ${sel}，這條等於沒驗`);
    ok(hs[0] === hs[1] && hs[1] === hs[2],
      `${sc} 的 ${sel} 高度隨安全區變了（${hs.join('/')}）——iOS 網址列一伸縮就會抖`);
  }

  /* 6　Z-2 安全區仍然被填滿（比像素，不比元素——色塊可能是獨立元素）
        ⚠️ 取樣走**最左邊那一欄**（x=4），不是指令寫的畫面中央——中央會打到
        置中的行程名，白字造成 153 的色差，那不是接縫。
        ⚠️ 指令寫「兩點顏色相同」，但**展開態的 hero 是 160deg 漸層**，
        y=4 與 y=79 本來就不會一模一樣。真正要驗的是「**沒有接縫**」：
        整條由上到下相鄰列的色差都很小（漸層），而不是某一列突然跳掉（分兩塊）。
        收合態則要求那兩點**真的相等**——那裡是純色，一有接縫就是分兩塊。 */
  console.log('');
  for (const sc of ['s01', 's03']) {
    for (const scrolled of [false, true]) {
      await go(`screen=${sc}&sat=59`);
      if (scrolled) { await p.evaluate(() => window.scrollTo(0, 400)); await new Promise(r => setTimeout(r, 500)); }
      const strip = decodePng(await p.screenshot());
      let worst = 0, worstY = 0;
      for (let y = 1; y < 100; y++) {
        const a1 = at(strip, 4, y - 1), b1 = at(strip, 4, y);
        const d = Math.max(...a1.map((v, k) => Math.abs(v - b1[k])));
        if (d > worst) { worst = d; worstY = y; }
      }
      const p4 = at(strip, 4, 4), p79 = at(strip, 4, 79);
      const label = `${sc}${scrolled ? '（收合）' : '（展開）'}`;
      console.log(`   ${label.padEnd(12)} (4,4) ${p4.join(',')}｜(4,79) ${p79.join(',')}｜` +
                  `相鄰列最大色差 ${worst}（在 y=${worstY}）`);
      ok(worst <= 6, `${label} 在 y=${worstY} 有明顯接縫（色差 ${worst}）——就是 Rozi 說的「分兩塊」`);
      if (scrolled)
        ok(p4.every((v, k) => Math.abs(v - p79[k]) <= 6),
          `${label} 的安全區與收合條不同色（${p4.join(',')} vs ${p79.join(',')}）`);
    }
  }

  /* 7／8／9／10／11　Z-3 */
  console.log('');
  await go('screen=s03');
  const z3 = await p.evaluate(() => {
    const sw = document.querySelector('.swchip'), hd = document.querySelector('.listhd span');
    const row = document.querySelector('.swrow');
    if (!sw || !hd) return null;
    const a = sw.getBoundingClientRect(), h = hd.getBoundingClientRect();
    const cs = getComputedStyle(sw), hs = getComputedStyle(hd);
    const af = getComputedStyle(sw, '::after');
    const hit = document.elementFromPoint(Math.round(a.left + a.width / 2), Math.round(a.top + a.height / 2));
    return { swrow: !!row, top: a.top, hdTop: h.top,
             fs: cs.fontSize, hdFs: hs.fontSize, fw: Number(cs.fontWeight), hdFw: Number(hs.fontWeight),
             bg: cs.backgroundColor, color: cs.color,
             hitH: Math.max(a.height, parseFloat(af.height) || 0),
             hitW: Math.max(a.width, parseFloat(af.width) || 0),
             self: !!hit && (hit === sw || sw.contains(hit) || hit.parentElement === sw),
             scrollH: document.documentElement.scrollHeight };
  });
  console.log(`   開關：.swrow 存在 ${z3 && z3.swrow}｜top ${z3 && Math.round(z3.top)}（標頭 ${z3 && Math.round(z3.hdTop)}）` +
              `｜${z3 && z3.fs}/${z3 && z3.fw}（標頭 ${z3 && z3.hdFs}/${z3 && z3.hdFw}）｜底 ${z3 && z3.bg}` +
              `｜色 ${z3 && z3.color}｜可點區 ${z3 && Math.round(z3.hitW)}×${Math.round(z3.hitH)}｜頁高 ${z3 && z3.scrollH}`);
  ok(z3 !== null, '找不到 .swchip 或 .listhd，Z-3 全部等於沒驗');
  ok(!z3.swrow, '.swrow 那一列還在');
  ok(Math.abs(z3.top - z3.hdTop) <= 8, `開關沒有跟「消費紀錄」同一行（差 ${Math.round(Math.abs(z3.top - z3.hdTop))}px）`);
  ok(z3.fs === z3.hdFs, `字級不同：開關 ${z3.fs}／標頭 ${z3.hdFs}`);
  ok(z3.fw <= z3.hdFw, `開關比標頭還粗（${z3.fw} > ${z3.hdFw}）`);
  ok(z3.hitH >= 44, `可點區高只有 ${Math.round(z3.hitH)}`);
  ok(z3.self, '開關中心點被蓋住');
  const H_OFF = z3.scrollH;

  await go('screen=s03&onlyshared=1');
  const on = await p.evaluate(() => {
    const sw = document.querySelector('.swchip'); const cs = getComputedStyle(sw);
    const m = cs.backgroundColor.match(/rgba?\(([^)]+)\)/);
    const parts = m ? m[1].split(',').map(Number) : [0, 0, 0, 0];
    return { color: cs.color, alpha: parts.length > 3 ? parts[3] : (cs.backgroundColor === 'transparent' ? 0 : 1),
             bg: cs.backgroundColor };
  });
  console.log(`   開啟時：色 ${on.color}｜底 ${on.bg}（alpha ${on.alpha}）`);
  ok(on.alpha <= 0.15, `開啟時整塊填色了（alpha ${on.alpha}）`);
  ok(on.color === 'rgb(15, 106, 80)', `開啟時文字色是 ${on.color}，不是工作色 #0F6A50`);
  ok(z3.color !== on.color, `關閉時文字色也是工作色（${z3.color}）——看不出開沒開`);

  /* 7 續　頁面因此變矮 60～70px：跟上一節的基準比 */
  const BASE_BEFORE = 1697;   // 實作-X 之後、Z 之前量到的 s03 scrollHeight
  console.log(`   s03 頁高 ${H_OFF}（Z 之前 ${BASE_BEFORE}，差 ${BASE_BEFORE - H_OFF}）`);
  /* 換裝後整頁更矮（1519），這裡只守「開關沒有又長回一整列」 */
  ok(BASE_BEFORE - H_OFF >= 55, `頁面比移除 .swrow 之後還高，少了 ${BASE_BEFORE - H_OFF}`);

  console.log(`\n   pageerror：${errs.length ? errs.join(' | ') : '無'}`);
  ok(errs.length === 0, `有 ${errs.length} 個 pageerror`);

  console.log('\n============================');
  console.log(`通過 ${pass}　失敗 ${fail}`);
  await b.close(); srv.close();
  process.exit(fail ? 1 : 0);
})();
