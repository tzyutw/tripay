/* 常設檢查共用：建置量測靶、起本機 server、開瀏覽器、開畫面、展開條件式元素。
 *
 * 量測靶是 `harness.html`（`vite build --mode harness` → `dist-harness/`）：
 * 真實元件 ＋ 真實 CSS ＋ 假資料樁，正式 bundle 碰不到它。
 *
 * ⚠️ 不能用 file:// 開（ES module 被 CORS 擋，頁面靜靜地空白），所以一定起 http server。
 */
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');

/** Chrome 的位置：環境變數 → 雲端容器 → Mac */
function chromePath() {
  const cands = [process.env.CHROME_PATH, '/opt/pw-browsers/chromium',
    '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
  for (const c of cands) if (fs.existsSync(c)) return c;
  /* 找不到就讓 puppeteer 自己報錯，訊息比較清楚 */
  return cands[0];
}

/** 建置量測靶到 `dir`（預設 dist-harness）。`STANDING_SKIP_BUILD=1` 跳過（用既有的建置）。 */
function buildHarness(cwd = ROOT) {
  if (process.env.STANDING_SKIP_BUILD === '1' && fs.existsSync(path.join(cwd, 'dist-harness', 'harness.html'))) return;
  execSync('npx vite build --mode harness --logLevel error', { cwd, stdio: 'inherit' });
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css',
  '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png' };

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

async function launch() {
  const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer-core'));
  return puppeteer.launch({ executablePath: chromePath(), headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'] });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 開一個畫面。`q` 是 `screen=...&...` 的查詢字串。 */
async function open(page, base, q, { width = 390, height = 844, wait = 300, beforeLoad } = {}) {
  await page.setViewport({ width, height, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  if (beforeLoad) await beforeLoad(page);
  if (q.startsWith('admin:')) {
    /* 後台：另一個量測靶（src/test/harness/admin.html），只能從 vite 開發伺服器開 */
    if (!module.exports.adminBase) throw new Error('後台量測靶沒有起來（adminBase 未設定）');
    const [route, ...extra] = q.slice(6).split('&');
    await page.goto(`${module.exports.adminBase}/src/test/harness/admin.html?route=${encodeURIComponent(route)}${extra.length ? '&' + extra.join('&') : ''}`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('[data-admin], [data-admin-front]', { timeout: 15000 });
    await page.waitForFunction(() => !document.querySelector('.spin'), { timeout: 15000 });
  } else {
    await page.goto(`${base}/harness.html?${q}`, { waitUntil: 'networkidle0' });
  }
  await sleep(wait);
  /* 頁面整片空白＝靶壞了，不是「沒有問題」 */
  /* sheet 會 createPortal 到 body，所以數 body 底下、不只 #root */
  const n = await page.evaluate(() => ({ el: document.body.querySelectorAll('*').length, t: document.body.innerText.trim().length }));
  if (n.el < 3 || n.t === 0) throw new Error(`畫面 ${q} 掛不起來（body 底下 ${n.el} 個元素、${n.t} 個字）`);
}

/** 依文字點按鈕／分頁，回傳真的點到的清單（點不到的會在輸出裡少掉，看得出來）。 */
async function clickByText(page, labels, wait = 250) {
  const done = [];
  for (const t of labels) {
    const hit = await page.evaluate(t => {
      const norm = s => (s || '').replace(/\s+/g, '');
      const el = [...document.querySelectorAll('button,[role=tab],[role=button],summary,a,label')]
        .find(x => norm(x.textContent).includes(norm(t)) || norm(x.getAttribute('aria-label')).includes(norm(t)));
      if (!el) return false;
      el.scrollIntoView({ block: 'center' }); el.click(); return true;
    }, t);
    if (hit) { done.push(t); await sleep(wait); }
  }
  return done;
}

/** 依 CSS 選擇器點第一個符合的元素 */
async function clickSel(page, sel, wait = 250) {
  const hit = await page.evaluate(sel => {
    const el = document.querySelector(sel); if (!el) return false;
    el.scrollIntoView({ block: 'center' }); el.click(); return true;
  }, sel);
  if (hit) await sleep(wait);
  return hit;
}

/* ─────────────────────────────────────────────────────────────────────────
 * 常設掃描的畫面清單（C4／C5／C6／C2 共用）
 *
 * 「一個畫面有幾個狀態，掃描清單就要有幾個」（CLAUDE.md 2026-09-11）：
 * 每一列是一個狀態。`expand` 是量之前要先點開的條件式元素（點不到會印出來）。
 * `steps` 是更複雜的觸發（例如點下去才出現的就地編輯輸入框）。
 * 新增畫面或狀態時加在這裡，四條檢查會一起涵蓋。
 * ───────────────────────────────────────────────────────────────────────── */
/* 匯入帳單：用貼上文字走到後面幾頁（讀 PDF、截圖另外在 實作_讀帳單測試.cjs） */
const BILL_TXT = fs.readFileSync(path.join(__dirname, '../../src/test/fixtures/bills/示範帳單.txt'), 'utf8');
const TWIN_TXT = '03/14 03/16 海鮮餐廳 3,000 5521\n附卡本期消費 3,000';
const pasteBill = t => [{ text: '貼上文字' }, { fill: ['#billtext', t] }, { text: '讀這些明細' }];
/* 正卡紀錄（`&pc=`，假資料在 src/test/harness/primaryStub.ts） */
const MAIN_TXT = fs.readFileSync(path.join(__dirname, '../../src/test/fixtures/bills/正卡示範帳單.txt'), 'utf8');
const pcImport = [...pasteBill(MAIN_TXT), { text: '也要記' }];
/* 好像記過的都答「是」。同一天同金額的本來就選好，剩三筆 */
const pcSame = [...pcImport, ...[1, 2, 3].map(() => ({ sel: '.twin .chips:not(:has(.on)) .chip' })), { text: '選好了' }];
const pcReady = [...pcSame, ...[1, 2].map(() => ({ sel: '.twin .chips:not(:has(.on)) .chip' })), { text: '選好了' }];
const SCAN = [
  { q: 'screen=s00',                       name: 'S-00 登入' },
  { q: 'screen=s00&line=1',                name: 'S-00 登入（在 LINE 裡）' },
  { q: 'screen=s00&line=1&openExternalBrowser=1', name: 'S-00 登入（在 LINE 裡，沒跳過去）' },
  { q: 'screen=s08',                       name: 'S-08 隱私權' },
  { q: 'screen=s09',                       name: 'S-09 條款' },
  { q: 'screen=s01',                       name: 'S-01 行程列表' },
  { q: 'screen=home',                      name: '主功能選擇頁' },
  { q: 'screen=s01',                       name: '首頁選單（旅遊）', steps: [{ sel: '[aria-label="選單"]' }] },
  { q: 'screen=s01&p2=1&tab=bill',         name: '首頁選單（帳單）', steps: [{ sel: '[aria-label="選單"]' }] },
  { q: 'screen=s01&expenses=none',         name: 'S-01 行程列表（0 筆消費）' },
  { q: 'screen=s02',                       name: 'S-02 建立行程 sheet' },
  { q: 'screen=s02',                       name: 'S-02 建立行程（新增成員輸入中）', steps: [{ text: '新增成員' }] },
  { q: 'screen=s02',                       name: 'S-02 建立行程（幣別選單打開）', steps: [{ sel: '.fld button[aria-haspopup], .curbtn, button.cur' }, { text: 'JPY▾' }] },
  { q: 'screen=s02b',                      name: 'S-02b 編輯行程 sheet' },
  { q: 'screen=s02b',                      name: 'S-02b 成員 emoji 就地編輯中',
    steps: [{ sel: '.avatar.tap44' }] },
  { q: 'screen=s03',                       name: 'S-03 消費列表（展開）', expand: ['總花費'] },
  { q: 'screen=s03',                       name: 'S-03 點開一筆（編輯消費 sheet）', steps: [{ sel: 'button.exprow' }] },
  { q: 'screen=s03&unsettled=all',         name: 'S-03 還沒算清楚' },
  { q: 'screen=s03&member=0',              name: 'S-03 某人的帳' },
  { q: 'screen=s03&state=archived',        name: 'S-03 已封存' },
  { q: 'screen=s03&state=settled',         name: 'S-03 已結算' },
  { q: 'screen=s03more',                   name: 'S-03 更多' },
  { q: 'screen=s03&expenses=none',         name: 'S-03 空狀態' },
  { q: 'screen=s04&draft=1',               name: 'S-04 記一筆（上次記到一半）' },
  { q: 'screen=s04',                       name: 'S-04 記一筆（一起分＋排除）', expand: ['要排除誰？'] },
  { q: 'screen=s04',                       name: 'S-04 記一筆（各付各的）', expand: ['各付各的'] },
  { q: 'screen=s04',                       name: 'S-04 記一筆（只算一個人）', expand: ['只算一個人'] },
  { q: 'screen=s04',                       name: 'S-04 記一筆（類別 emoji 就地編輯中）',
    steps: [{ sel: '.fld .avatar.tap44, .catemoji, button[aria-label*="emoji"], button[aria-label*="類別"]' }] },
  { q: 'screen=s04&px=book',               name: 'S-04 記一筆代購（剛按下去）', steps: [{ text: '這筆是代購' }] },
  { q: 'screen=s04&px=long',               name: 'S-04 記一筆代購（人很多、名字長、別人幫的、加新名字）',
    steps: [{ text: '這筆是代購' }, { text: '還不知道幫誰' }, { text: '別人幫的' }, { text: '其他人' }] },
  { q: 'screen=s04&px=1&exp=e21',          name: 'S-04 編輯代購（兩件＋剩下的）' },
  { q: 'screen=s04&px=1&exp=e25',          name: 'S-04 編輯代購（別人幫的，金額還不知道）' },
  { q: 'screen=s03&px=1',                  name: 'S-03 有代購（缺資料、旅伴缺資料、要收回）' },
  { q: 'screen=s03&px=1&self=ask',         name: 'S-03 有代購，還不知道哪一位是你' },
  { q: 'screen=s03&px=1&self=ask&members=long', name: 'S-03 有代購，選哪一位是你（長名字）', steps: [{ text: '先選哪一位是你' }] },
  { q: 'screen=owed&px=1&self=ask&members=long', name: '還沒結的帳，還不知道哪一位是你（長名字）' },
  { q: 'screen=s03&px=long&members=long',  name: 'S-03 有代購（長名字）' },
  { q: 'screen=s03&px=1',                  name: 'S-03 代購，複製給旅伴的文字', steps: [{ sel: '.pxtodo .clearbtn' }] },
  { q: 'screen=s05&px=1',                  name: 'S-05 有代購，付清後的差額', expand: ['查看計算依據'] },
  { q: 'screen=s06&px=1',                  name: 'S-06 分享頁有代購', expand: ['查看計算依據'] },
  { q: 'screen=owed&px=paid',              name: '還沒結的帳（要收、要退、結清了、有同行）' },
  { q: 'screen=owed',                      name: '還沒結的帳（空的）' },
  { q: 'screen=owed&px=long&members=long', name: '還沒結的帳（長名字）' },
  { q: 'screen=owed&px=paid&who=p-ming',   name: '跟沒同行的人的帳（收了一部分、台幣還沒填、結過的）' },
  { q: 'screen=owed&px=long&who=p-ming',   name: '跟沒同行的人的帳（長名字）' },
  { q: 'screen=owed&px=paid&who=p-ming',   name: '跟沒同行的人的帳，複製明細', steps: [{ text: '複製明細' }] },
  { q: 'screen=owed&px=paid&who=p-ming',   name: '跟沒同行的人的帳，結清', steps: [{ text: '結清' }] },
  { q: 'screen=s05',                       name: 'S-05 結算（未結算）', expand: ['查看計算依據'] },
  { q: 'screen=s05&state=settled',         name: 'S-05 結算（已結算、部分付清）', expand: ['查看計算依據'] },
  { q: 'screen=s05&state=done',            name: 'S-05 帳算清楚了', expand: ['查看計算依據'] },
  { q: 'screen=s05&state=done&daily=undo&members=long', name: 'S-05 付清後，日常那次改回還沒（長名字）' },
  { q: 'screen=s05&state=done&daily=even&members=long', name: 'S-05 帳算清楚了，其中一筆跟日常剛好抵掉（長名字）' },
  { q: 'screen=s05&state=settled&daily=even', name: 'S-05 部分付清，另一筆跟日常剛好抵掉' },
  { q: 'screen=s05&state=stale',           name: 'S-05 已結算後又改帳', expand: ['查看計算依據'] },
  { q: 'screen=s05&state=done&stale=1',    name: 'S-05 全部付清後又改帳', expand: ['查看計算依據'] },
  { q: 'screen=s05&daily=1',               name: 'S-05 重新打開，之前在日常結過', expand: ['查看計算依據'] },
  { q: 'screen=s05&state=settled&daily=1&members=long', name: 'S-05 重新結算後，差額在日常（長名字）' },
  { q: 'screen=s05&settle=hub',            name: 'S-05 結算（中心人模式）', expand: ['查看計算依據'] },
  { q: 'screen=s06',                       name: 'S-06 分享頁', expand: ['總花費', '查看計算依據'] },
  { q: 'screen=s06&member=0',              name: 'S-06 分享頁・某人的帳' },
  /* 實-12　計算依據每一行可展開明細：展開狀態要被掃到（點開最長的「一起分的」33 筆） */
  { q: 'screen=s05&ledger=long',           name: 'S-05 計算依據展開某一行（長帳本）', expand: ['查看計算依據'],
    steps: [{ sel: '[data-settle-row] .partrow[data-part="shared"]' }] },
  { q: 'screen=s06&ledger=long',           name: 'S-06 計算依據展開某一行（長帳本）', expand: ['查看計算依據'],
    steps: [{ sel: '[data-settle-row] .partrow[data-part="shared"]' }] },
  { q: 'screen=s07',                       name: 'S-07 設定' },
  { q: 'screen=s07',                       name: 'S-07 登出確認', steps: [{ text: '登出' }] },
  { q: 'screen=s03',                       name: 'S-03 分享選單', steps: [{ sel: '[aria-label="更多"]' }, { text: '分享' }] },
  { q: 'screen=s03&expense=e4',            name: 'S-03 刪一筆（自己記的）', steps: [{ text: '刪除這筆' }] },
  { q: 'screen=owed&px=paid&who=p-ming',   name: '跟沒同行的人的帳，改回還沒結', steps: [{ text: '改回還沒' }] },
  /* ── 副卡記帳（2026-12-24）。資料要帶 p2＝；long 是人名、卡名都很長 ── */
  { q: 'screen=people&p2=1',               name: '通訊錄' },
  { q: 'screen=people&p2=long',            name: '通訊錄（長名字）' },
  { q: 'screen=people&p2=empty',           name: '通訊錄（沒有人）' },
  { q: 'screen=people&p2=1',               name: '通訊錄（加人，名字空白被擋）', steps: [{ sel: '[aria-label="加人"]' }, { text: '加進來' }] },
  { q: 'screen=people&p2=long',            name: '通訊錄（改名中）', steps: [{ sel: '.gap .rowb' }] },
  { q: 'screen=cards&p2=1',                name: '卡片管理' },
  { q: 'screen=cards&p2=long',             name: '卡片管理（長卡名、長人名）' },
  { q: 'screen=cards&p2=nocard',           name: '卡片管理（還沒有卡）' },
  { q: 'screen=cards&p2=long',             name: '卡片管理（加主卡，被擋）', steps: [{ sel: '[aria-label="加一張主卡"]' }, { text: '存起來' }] },
  { q: 'screen=cards&p2=long',             name: '卡片管理（加副卡）', steps: [{ sel: '.addsub' }] },
  { q: 'screen=cards&p2=empty',            name: '卡片管理（通訊錄沒有人時加卡）', steps: [{ sel: '[aria-label="加一張主卡"]' }] },
  { q: 'screen=cards&p2=long',             name: '卡片管理（刪主卡確認框）', steps: [{ sel: '.cardgrp > .rowb' }, { text: '刪除這張卡' }] },
  { q: 'screen=cards&p2=long',             name: '卡片管理（刪副卡確認框，長卡名）', steps: [{ sel: '.subs .rowb' }, { text: '刪除這張卡' }] },
  { q: 'screen=bills&p2=1',                name: '帳單列表' },
  { q: 'screen=bills&p2=long',             name: '帳單列表（長卡名、長人名）' },
  { q: 'screen=bills&p2=1&members=noemoji', name: '帳單列表（全員沒 emoji）' },
  { q: 'screen=bills&p2=nocard',           name: '帳單列表（還沒有卡）' },
  { q: 'screen=bills&p2=nobill',           name: '帳單列表（還沒有帳單）' },
  { q: 'screen=import&p2=1',               name: '匯入帳單（選檔案）' },
  { q: 'screen=import&p2=1&gm=1', name: '匯入帳單（選檔案，有 Gmail 入口）' },
  { q: 'screen=import&p2=1&gm=1', name: '匯入帳單（Gmail，還沒連）', steps: [{ text: '從 Gmail 找' }] },
  { q: 'screen=import&p2=1&gm=list', name: '匯入帳單（Gmail，三家新的）' },
  { q: 'screen=import&p2=1&gm=known', name: '匯入帳單（Gmail，記得的銀行，展開更早的）', steps: [{ text: '更早的' }] },
  { q: 'screen=import&p2=1&gm=long', name: '匯入帳單（Gmail，長名字）' },
  { q: 'screen=import&p2=1&gm=long', name: '匯入帳單（Gmail，這是你的銀行嗎，長名字）', steps: [{ sel: '.gmailrows .rowb' }] },
  { q: 'screen=import&p2=1&gm=long', name: '匯入帳單（Gmail，兩份 PDF 選一份，長檔名）', steps: [{ sel: '.gmailrows .rowb' }, { text: '是我的銀行' }] },
  { q: 'screen=import&p2=1&gm=list', name: '匯入帳單（Gmail，沒附 PDF）', steps: [{ text: 'Harbor' }, { text: '是我的銀行' }] },
  { q: 'screen=import&p2=1&gm=many', name: '匯入帳單（Gmail，可能是假的）', steps: [{ text: '可能是假的' }] },
  { q: 'screen=import&p2=1&gm=empty', name: '匯入帳單（Gmail，沒找到）' },
  { q: 'screen=import&p2=1&gm=denied', name: '匯入帳單（Gmail，按了取消）' },
  { q: 'screen=import&p2=1&gm=noscope', name: '匯入帳單（Gmail，沒勾讀信）' },
  { q: 'screen=import&p2=1&gm=failed', name: '匯入帳單（Gmail，沒連上）' },
  { q: 'screen=import&p2=1&gm=expired', name: '匯入帳單（Gmail，到期了）' },
  { q: 'screen=import&p2=1&gm=setup', name: '匯入帳單（Gmail，後台沒開好）' },
  { q: 'screen=import&p2=1&gm=net', name: '匯入帳單（Gmail，沒網路）' },
  { q: 'screen=import&p2=nocard',          name: '匯入帳單（還沒有卡）' },
  { q: 'screen=import&p2=1',               name: '匯入帳單（貼上，讀不到明細）', steps: [...pasteBill('今天天氣很好')] },
  { q: 'screen=import&p2=long',            name: '匯入帳單（少一筆，對不上）', steps: pasteBill(BILL_TXT.replace('1,620', '1,020')) },
  { q: 'screen=import&p2=long',            name: '匯入帳單（看明細，改一筆）', steps: [...pasteBill(BILL_TXT.replace('1,620', '1,020')), { sel: '.impmain .rowb' }, { sel: '.exprow' }] },
  { q: 'screen=import&p2=1',               name: '匯入帳單（沒有小計）', steps: pasteBill(BILL_TXT.replace(/附卡本期.*$/gm, '')) },
  { q: 'screen=import&p2=long',            name: '匯入帳單（末四碼不認得，問是哪張主卡）', steps: pasteBill(BILL_TXT.replace(/5521|3821|4417|4088/g, m => `9${m.slice(1)}`)) },
  { q: 'screen=import&p2=long',            name: '匯入帳單（這是誰的卡）', steps: pasteBill(BILL_TXT) },
  { q: 'screen=import&p2=1',               name: '匯入帳單（確認）', steps: [...pasteBill(BILL_TXT), { text: '小明' }] },
  { q: 'screen=import&p2=long',            name: '匯入帳單（確認，長人名）', steps: [...pasteBill(BILL_TXT), { text: '名字特別特別長' }] },
  /* 日常已經記過同一筆（2026-12-25） */
  { q: 'screen=import&p2=1&daily=1',       name: '匯入帳單（日常好像記過）', steps: pasteBill(TWIN_TXT) },
  { q: 'screen=import&p2=long&daily=1',    name: '匯入帳單（確認，日常算過的，長名字）', steps: [...pasteBill(TWIN_TXT), { text: '是同一筆' }, { text: '選好了' }] },
  { q: 'screen=import&p2=1',               name: '匯入帳單（記好了）', steps: [...pasteBill(BILL_TXT), { text: '小明' }, { text: '沒錯，記進' }] },
  { q: 'screen=import&p2=1&pc=1',          name: '匯入帳單（正卡預設不記）', steps: pasteBill(MAIN_TXT) },
  { q: 'screen=import&p2=1&pc=1',          name: '匯入帳單（正卡好像記過）', steps: pcImport },
  { q: 'screen=import&p2=1&pc=long',       name: '匯入帳單（正卡好像記過，長名字）', steps: pcImport },
  { q: 'screen=import&p2=1&pc=long',       name: '匯入帳單（正卡，行程沒記的，長名字）', steps: pcSame },
  { q: 'screen=import&p2=1&pc=1',          name: '匯入帳單（確認，正卡也記）', steps: pcReady },
  { q: 'screen=import&p2=1&pc=long',       name: '匯入帳單（正卡每一筆記在哪，長名字）', steps: [...pcReady, { text: '你自己的正卡' }] },
  { q: 'screen=import&p2=1&pc=1',          name: '匯入帳單（正卡改一筆）', steps: [...pcReady, { text: '你自己的正卡' }, { sel: '[data-g=daily] .exprow' }] },
  { q: 'screen=import&p2=1&pc=long',       name: '匯入帳單（記好了，正卡也記，長名字）', steps: [...pcReady, { text: '沒錯，記進' }] },
  { q: 'screen=import&p2=1&pc=none',       name: '匯入帳單（只有正卡）', steps: pasteBill(MAIN_TXT.slice(0, MAIN_TXT.indexOf('11/03 11/05'))) },
  { q: 'screen=import&p2=1&pc=1',          name: '匯入帳單（正卡少一筆，對不上）', steps: [...pasteBill(MAIN_TXT.replace('木木家居 1,580', '木木家居 1,080')), { text: '也要記' }] },
  { q: 'screen=bill&p2=1&pc=done',         name: '帳單明細（有你自己的正卡）' },
  { q: 'screen=primary&p2=1&pc=done',      name: '你自己的正卡' },
  { q: 'screen=primary&p2=1&pc=done',      name: '你自己的正卡，看日常記過的一筆', steps: [{ sel: '[data-g=had] .exprow' }] },
  { q: 'screen=primary&p2=1&pc=done',      name: '你自己的正卡，後來刪掉的一筆', steps: [{ sel: '[data-g=skip] .exprow' }] },
  { q: 'screen=primary&p2=1&pc=done',      name: '你自己的正卡，把這期從日常拿掉', steps: [{ text: '把這期從日常拿掉' }] },
  { q: 'screen=pcdaily&p2=1&pc=done&go=/daily/e/pc-back', name: '日常改一筆（正卡退款）' },
  { q: 'screen=bills&p2=1',                name: '帳單記一筆', steps: [{ sel: '.addrow' }] },
  { q: 'screen=bills&p2=long',             name: '帳單記一筆（長名字，一起分）', steps: [{ sel: '.addrow' }, { text: '一起分' }, { text: '要排除誰' }] },
  { q: 'screen=bills&p2=long',             name: '帳單記一筆（長名字，各付各的）', steps: [{ sel: '.addrow' }, { text: '各付各的' }] },
  { q: 'screen=bill&p2=1&expense=e-sb',    name: '帳單改一筆（不用還）' },
  { q: 'screen=bills&p2=1&daily=1',        name: '帳單記一筆（日常好像記過）', steps: [{ sel: '.addrow' }, { text: '5521' }, { fill: ['[aria-label="花費"]', '海鮮餐廳'] }, { fill: ['#e-twd', '3000'] }, { text: '記下來' }] },
  { q: 'screen=mine&p2=1&mine=1',               name: '我的副卡' },
  { q: 'screen=mine&p2=1&mine=two',             name: '我的副卡（跨兩年）' },
  { q: 'screen=mine&p2=1&mine=long',            name: '我的副卡（長名字）' },
  { q: 'screen=mine',                      name: '我的副卡（還沒連）' },
  { q: 'screen=mine&p2=1&mine=1',               name: '我的副卡（9 月，有不用還的）', steps: [{ text: '9 月帳單' }] },
  { q: 'screen=mine&p2=1&mine=long',            name: '我的副卡（11 月，有一起分的）', steps: [{ text: '11 月帳單' }] },
  { q: 'screen=s01&mine=1&tab=bill',       name: '首頁帳單（只有我的副卡）' },
  { q: 'screen=s01&p2=1&mine=1&tab=bill',  name: '首頁帳單（自己的卡和我的副卡都有）' },
  { q: 'screen=account&p2=1',              name: '讓小美自己看（還沒連）' },
  { q: 'screen=account&p2=long',           name: '讓小美自己看（換新連結）', steps: [{ text: '複製邀請連結' }] },
  { q: 'screen=account&p2=1&linked=1',     name: '小美的帳號（已連上）' },
  { q: 'screen=invite&p2=1&inv=anon',           name: '副卡邀請（還沒登入）' },
  { q: 'screen=invite&p2=1&inv=anon&line=1',    name: '副卡邀請（在 LINE 裡）' },
  { q: 'screen=invite&p2=1&inv=ok',             name: '副卡邀請（你是小美嗎）' },
  { q: 'screen=invite&p2=1&inv=ok',             name: '副卡邀請（不是我）', steps: [{ text: '不是我' }] },
  { q: 'screen=invite&p2=1&inv=bad',            name: '副卡邀請（失效）' },
  { q: 'screen=people&p2=1',               name: '通訊錄（改名，有副卡的人）', steps: [{ text: '小美' }] },
  { q: 'screen=s01&p2=1&tab=bill',         name: '首頁帳單' },
  /* ── 多人一起記（2026-12-25）。as=xiaomei 是小美的手機；members=long 名字很長、沒 emoji ── */
  { q: 'screen=tghome&as=xiaomei',                       name: '一起記・小美的首頁' },
  { q: 'screen=tghome&as=xiaomei&owner=long',            name: '一起記・小美的首頁（開的人名字很長）' },
  { q: 'screen=tgtrip&as=xiaomei',                       name: '一起記・小美看行程', expand: ['總花費'] },
  { q: 'screen=tgtrip&as=xiaomei&state=archived',        name: '一起記・小美看行程（封存）' },
  { q: 'screen=tgmore&tg=1',                             name: '一起記・更多（開的人）' },
  { q: 'screen=tgmore&as=xiaomei',                       name: '一起記・更多（小美）' },
  { q: 'screen=tgmore&as=xiaomei&owner=long',            name: '一起記・退出這趟', steps: [{ text: '退出這趟' }] },
  { q: 'screen=tginvite&tg=alone',                       name: '一起記・找旅伴（還沒有人）' },
  { q: 'screen=tginvite&tg=1&members=long',              name: '一起記・找旅伴（長名字、複製了）', steps: [{ text: '複製邀請連結' }] },
  { q: 'screen=tginvite&tg=1',                           name: '一起記・找旅伴（停用了）', steps: [{ text: '停用連結' }] },
  { q: 'screen=tginvite&tg=1&members=long',              name: '一起記・移出', steps: [{ text: '移出' }, { text: '之前傳出去的' }] },
  { q: 'screen=join&join=anon&tripname=名字很長很長很長的一趟濟州島四寶團員工旅遊', name: '一起記・點開邀請（還沒登入）' },
  { q: 'screen=join&join=anon&line=1',                   name: '一起記・點開邀請（在 LINE 裡）' },
  { q: 'screen=join&join=ok',                            name: '一起記・你是哪一位' },
  { q: 'screen=join&join=ok&members=long&owner=long',    name: '一起記・你是哪一位（選好、長名字）', steps: [{ text: 'Christophe' }] },
  { q: 'screen=join&join=ok&owner=long',                 name: '一起記・上面沒有我', steps: [{ text: '上面沒有我' }] },
  { q: 'screen=join&join=empty',                         name: '一起記・名單沒有人可選' },
  { q: 'screen=join&join=bad',                           name: '一起記・邀請失效' },
  { q: 'screen=tgtrip&tg=1&expense=e4',                  name: '一起記・改一筆（誰記的）' },
  { q: 'screen=tgtrip&as=xiaomei&expense=e6',            name: '一起記・小美改一筆（沒有匯率）' },
  { q: 'screen=tgtrip&as=xiaomei&expense=e4',            name: '一起記・刪一筆', steps: [{ text: '刪除這筆' }] },
  { q: 'screen=tgtrip&tg=1&expense=e4&clash=edit',       name: '一起記・兩個人改到同一筆', steps: [{ text: '記下來' }] },
  { q: 'screen=tgtrip&tg=1&expense=e5&clash=edit&members=long', name: '一起記・兩個人改到同一筆（長名字）', steps: [{ text: 'Linepay' }, { text: '一起分' }, { text: '記下來' }] },
  { q: 'screen=tgtrip&tg=1&expense=e4&clash=gone',       name: '一起記・要改的被刪掉了', steps: [{ text: '記下來' }] },
  { q: 'screen=tgtrip&tg=1&twin=1',                      name: '一起記・是同一筆嗎', steps: [{ text: '記一筆' }, { text: '記下來' }] },
  { q: 'screen=tgtrip&tg=1&twin=2&members=long',         name: '一起記・是其中一筆嗎（長名字）', steps: [{ text: '記一筆' }, { text: '記下來' }] },
  { q: 'screen=tgtrip&tg=1&twin=for&rate=none',          name: '一起記・是同一筆嗎（只有外幣）', steps: [{ text: '記一筆' }, { text: '記下來' }] },
  { q: 'screen=tgmore&tg=1',                             name: '一起記・刪除行程', steps: [{ text: '刪除行程' }] },
  { q: 'screen=tglog&tg=1&log=rate',                     name: '一起記・最近的變動' },
  { q: 'screen=tglog&tg=1&log=rate&members=long',        name: '一起記・最近的變動（長名字）' },
  { q: 'screen=tglog&tg=alone&log=none',                 name: '一起記・最近的變動（空的）' },
  { q: 'screen=tgsettle&as=xiaomei&owner=long',          name: '一起記・小美看結算（還沒結算）', expand: ['查看計算依據'] },
  { q: 'screen=tgsettle&as=xiaomei&state=settled',       name: '一起記・小美看結算（標記付清）' },
  { q: 'screen=tgsettle&as=xiaomei&state=done',          name: '一起記・小美看結算（算清楚了）' },
  { q: 'screen=s01&p2=nocard&tab=bill',    name: '首頁帳單（還沒有卡）' },
  { q: 'screen=bill&p2=1',                 name: '帳單明細' },
  { q: 'screen=bill&p2=long',              name: '帳單明細（長卡名、長人名，展開）', steps: [{ sel: '.statcard button' }] },
  { q: 'screen=bill&p2=1&members=noemoji', name: '帳單明細（全員沒 emoji）' },
  { q: 'screen=bill&p2=1&st=st-c-home-2026-03', name: '帳單明細（沒有消費）' },
  { q: 'screen=bill&p2=1',                 name: '帳單明細（結算分頁）', steps: [{ text: '結算' }] },
  { q: 'screen=bill&p2=long',              name: '帳單明細（結算後，等收錢）', steps: [{ text: '結算' }, { text: '結算這個月' }] },
  { q: 'screen=bill&p2=1',                 name: '帳單明細（全部付清）', steps: [{ text: '結算' }, { text: '結算這個月' }, { text: '標記付清' }, { text: '標記付清' }] },
  { q: 'screen=bill&p2=1',                 name: '帳單明細（分享選單）', steps: [{ sel: '[aria-label="分享"]' }] },
  { q: 'screen=s06&p2=1&token=tok-st-c-main-2026-09', name: '帳單分享頁' },
  { q: 'screen=s06&p2=long&token=tok-st-c-main-2026-09', name: '帳單分享頁（長人名，展開）', steps: [{ sel: '.statcard button' }] },
  /* ── C10 補上的三種假資料（2026-11-05）：長名字、組合字名字、沒有回程日 ── */
  { q: 'screen=s02b&members=long',         name: 'S-02b 編輯行程（10 字長名字）' },
  { q: 'screen=s03&members=long',          name: 'S-03 消費列表（10 字長名字，展開）', expand: ['總花費'] },
  { q: 'screen=s04&members=long',          name: 'S-04 各付各的（10 字長名字）', expand: ['各付各的'] },
  { q: 'screen=s05&state=settled&members=long', name: 'S-05 計算依據（10 字長名字）', expand: ['查看計算依據'] },
  { q: 'screen=s06&members=long',          name: 'S-06 分享頁（10 字長名字）', expand: ['總花費', '查看計算依據'] },
  { q: 'screen=s02b&members=zwj',          name: 'S-02b 編輯行程（組合字名字）' },
  { q: 'screen=s03&members=zwj',           name: 'S-03 消費列表（組合字名字，展開）', expand: ['總花費'] },
  { q: 'screen=s01&enddate=none',          name: 'S-01 行程列表（沒有回程日）' },
  { q: 'screen=s02b&enddate=none',         name: 'S-02b 編輯行程（沒有回程日）' },
  /* ── 後台（2026-11-05 納入）：只有管理者看得到，但一樣是畫面。路由對照 實作_後台版面測試.cjs ── */
  { q: 'admin:/admin',                     name: '後台 要處理的', admin: true },
  { q: 'admin:/admin&data=none',           name: '後台 要處理的（沒有事）', admin: true },
  { q: 'admin:/admin/done',                name: '後台 處理好了的', admin: true },
  { q: 'admin:/admin/case/report/r1',      name: '後台 一則回報', admin: true },
  { q: 'admin:/admin/trips',               name: '後台 行程列表', admin: true },
  { q: 'admin:/admin&view=crash',          name: '整頁壞掉', admin: true },
  { q: 'admin:/admin&view=report',         name: '回報問題 sheet', admin: true },
  { q: 'admin:/admin&view=settings',       name: 'S-07 設定（管理者，有紅點）', admin: true },
  { q: 'admin:/admin&view=readfail',       name: '讀不到（有回報問題）', admin: true },
  { q: 'admin:/admin/trips/t1',            name: '後台 B 行程詳情', admin: true },
  { q: 'admin:/admin/trips/t2',            name: '後台 B 已結算行程', admin: true },
  { q: 'admin:/admin/log',                 name: '後台 C 操作紀錄', admin: true },
  { q: 'admin:/admin/errors',              name: '後台 D 錯誤紀錄', admin: true },
  { q: 'admin:/admin/people',              name: '後台 E 用人查（未選）', admin: true },
  { q: 'admin:/admin/people/u2',           name: '後台 E 用人查（已選）', admin: true },
  { q: 'admin:/admin/people/u2?k=home',    name: '後台 E 日常（塞滿）', admin: true },
  { q: 'admin:/admin/people/u2?k=home&data=trips', name: '後台 E 日常（平常）', admin: true },
  { q: 'admin:/admin/people/u2?k=home&data=none', name: '後台 E 日常（沒記過）', admin: true },
  { q: 'admin:/admin/people/u2?k=home&data=old', name: '後台 E 日常（資料庫還沒更新）', admin: true },
];

/** 準備一個 SCAN 狀態：開頁 → 展開 → 跑 steps。回傳實際展開了什麼。 */
async function prepare(page, base, sc, opt = {}) {
  await open(page, base, sc.q, opt);
  const expanded = sc.expand ? await clickByText(page, sc.expand) : [];
  const stepped = [];
  for (const s of sc.steps || []) {
    if (s.sel && await clickSel(page, s.sel, 350)) stepped.push(s.sel);
    if (s.text) stepped.push(...await clickByText(page, [s.text], 350));
    if (s.fill) {                                   // { fill: [CSS, 內容] }：React 的輸入框要走原生 setter 才收得到
      await page.$eval(s.fill[0], (e, v) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, v); e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }, s.fill[1]);
      await sleep(200); stepped.push(s.fill[0]);
    }
  }
  return { expanded, stepped };
}

/** 後台量測靶要開 vite 開發伺服器（harness 模式）。回傳 { base, stop }。 */
function startAdminServer(cwd = ROOT) {
  const { spawn } = require('child_process');
  return new Promise((res, rej) => {
    const port = 5200 + Math.floor(Math.random() * 500);
    /* 每次起一份自己的打包快取，收掉時刪除：同時跑好幾份檢查才不會互相覆蓋、害頁面中途重新載入 */
    const cache = path.join(cwd, 'node_modules', `.vite-harness-${process.pid}-${port}`);
    const stop = () => { p.kill(); fs.rmSync(cache, { recursive: true, force: true }); };
    const p = spawn(path.join(cwd, 'node_modules', '.bin', 'vite'), ['--mode', 'harness', '--port', String(port), '--strictPort'],
      { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, VITE_SUPABASE_URL: 'http://stub', VITE_SUPABASE_ANON_KEY: 'stub', HARNESS_CACHE_DIR: cache } });
    const t = setTimeout(() => { stop(); rej(new Error('後台開發伺服器 30 秒沒起來')); }, 30000);
    p.stdout.on('data', d => { if (String(d).includes('Local')) { clearTimeout(t); res({ base: `http://localhost:${port}`, stop }); } });
  });
}

function outDir() {
  const d = process.env.STANDING_OUT || path.join(os.tmpdir(), 'tripay-standing');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

module.exports = { ROOT, chromePath, buildHarness, serve, launch, open, prepare, clickByText, clickSel,
                   sleep, SCAN, outDir, startAdminServer, adminBase: null };
