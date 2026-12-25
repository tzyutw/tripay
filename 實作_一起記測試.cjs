/* 多人一起記同一趟：兩個身分在真的瀏覽器裡從邀請走到付清，再加上容易出錯的幾個當下。
 *   npx vite build --mode harness && node 實作_一起記測試.cjs
 * 資料是量測靶的假資料；函式的權限和金額由 supabase/tests/040_042_邀請與權限.cjs 對真的 Postgres 驗。 */
const H = require('./常設檢查/lib/harness.cjs');
const OWNER = 'u1', MATE = 'u9';
let pass = 0; const bad = [];
const ok = (c, m, got) => { if (c) pass++; else { bad.push(m); console.log(`   [X] ${m}${got === undefined ? '' : `｜實際：${JSON.stringify(got).slice(0, 300)}`}`); } };
const squash = s => String(s).replace(/\s+/g, '');

async function start(q) {
  const b = await H.launch(), p = await b.newPage(), errors = [];
  p.on('pageerror', e => errors.push(String(e)));
  await H.open(p, start.base, q, { width: 390 });
  const s = {
    p, errors, close: () => b.close(),
    text: async (sel = 'body') => squash(await p.evaluate(x => [...document.querySelectorAll(x)].map(e => e.innerText).join('\n'), sel)),
    /** 等到畫面上有（或沒有）這串字。等不到回 false，由斷言去紅 */
    see: async (t, yes = true) => { try { await p.waitForFunction((t, yes) => document.body.innerText.replace(/\s+/g, '').includes(t) === yes, { timeout: 4000 }, squash(t), yes); return true; } catch { return false; } },
    /** 點最上層看得見的按鈕；文字要完全一樣，或用 has 找包含的 */
    tap: async (t, has = false) => {
      const at = await p.evaluate((t, has) => {
        const n = x => (x || '').replace(/\s+/g, ''), all = [...document.querySelectorAll('button,[role=checkbox]')].filter(e => e.getClientRects().length && !e.disabled);
        const e = all.reverse().find(e => has ? n(e.innerText).includes(t) : n(e.innerText) === t || n(e.getAttribute('aria-label')) === t);
        if (!e) return null;
        e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        return e.contains(document.elementFromPoint(x, y)) ? [x, y] : 'covered';
      }, squash(t), has);
      if (!Array.isArray(at)) { ok(false, `按得到「${t}」`, at); return false; }
      await p.mouse.click(...at); await H.sleep(260); return true;
    },
    type: async (sel, v) => { await p.focus(sel); await p.$eval(sel, e => e.select()); if (v) await p.keyboard.type(v); else await p.keyboard.press('Backspace'); },
    /** 換一個人拿起自己的手機 */
    as: async (uid, to) => { await p.evaluate((u, to) => { window.__AS__(u); window.__QC__.clear(); window.__GO__(to); }, uid, to); await H.sleep(500); },
    go: async to => { await p.evaluate(to => window.__GO__(to), to); await H.sleep(500); },
    route: () => p.evaluate(() => window.__ROUTE__),
    rows: () => p.evaluate(() => window.__HARNESS_FIXTURE__.expenses.filter(e => !e.deleted_at).length),
    row: t => p.evaluate(t => { const e = window.__HARNESS_FIXTURE__.expenses.find(e => e.title === t); return e ? { ...e } : null; }, t),
    other: (id, patch, by) => p.evaluate((a, b, c) => window.__OTHER__(a, b, c), id, patch, by),
  };
  return s;
}
const T = '/trips/t1';
const AMT = '#e-twd', TITLE = 'input[aria-label="花費"]';

/* 甲：Rozi 傳連結 → 小美加入 → 記帳 → 改到同一筆 → 刪掉救回 → 結算 → 付清 → 移出 */
async function whole() {
  const s = await start('screen=tgtrip&tg=alone');
  await s.p.evaluate(() => { window.__COPIED__ = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__COPIED__.push(t); } } }); });
  await s.tap('更多'); await s.tap('找旅伴一起記');
  ok(await s.see('把連結傳到你們的群組'), '甲1 進得到找旅伴一起記');
  await s.tap('複製邀請連結');
  ok(await s.see('複製好了'), '甲2 按一下就說複製好了');
  const url = await s.p.evaluate(() => window.__COPIED__[0] ?? '');
  ok(/\/join\/demo-trip-code-1234567890/.test(url) && /openExternalBrowser=1/.test(url), '甲3 複製的是加入頁的連結，從 LINE 會開到瀏覽器', url);

  await s.as(MATE, '/join/demo-trip-code-1234567890');
  ok(await s.see('你是哪一位'), '甲4 旅伴點開看到名單');
  const mate = await s.p.evaluate(() => window.__HARNESS_FIXTURE__.members[1].name), owner = await s.p.evaluate(() => window.__HARNESS_FIXTURE__.members[0].name);
  ok(!(await s.text('main')).includes(owner), '甲5 名單裡沒有開行程的人自己', await s.text('main'));
  await s.tap(mate, true); await s.tap(`我是${mate}`);
  ok(await s.see('加入了，一起記吧') && await s.route() === T, '甲6 選好就進到這趟', await s.route());
  await s.go(`${T}/more`);
  const more = await s.text();
  ok(more.includes('退出這趟') && !/編輯行程|刪除行程|找旅伴/.test(more), '甲7 旅伴的更多只有自己能做的', more);
  await s.go(`${T}/edit`); ok(!/去哪|記下來|存起來/.test((await s.text()).replace(/記一筆/g, '')), '甲7b 直接打網址也打不開編輯行程', (await s.text()).slice(0, 80));
  await s.go(`${T}/delete`); ok(!/刪除行程|刪掉這趟/.test(await s.text()), '甲7c 直接打網址也打不開刪除');
  await s.go(`${T}/invite`); ok(!(await s.text()).includes('複製邀請連結'), '甲7d 旅伴進不了邀請頁');
  await s.go(T);

  const n0 = await s.rows();
  await s.tap('記一筆'); await s.type(TITLE, 'ZZ 小美買的水'); await s.type(AMT, '120'); await s.tap(mate, true); await s.tap('記下來');
  ok(await s.see('ZZ 小美買的水') && await s.rows() === n0 + 1, '甲8 旅伴記得進去，只多一筆', [n0, await s.rows()]);
  ok((await s.row('ZZ 小美買的水'))?.created_by === MATE, '甲9 記在旅伴名下');

  await s.as(OWNER, T); await s.tap('ZZ 小美買的水', true);
  ok(await s.see(`${mate}記的`), '甲10 Rozi 看得到是誰記的');
  const id = (await s.row('ZZ 小美買的水')).id;
  await s.type(AMT, '150'); await s.other(id, { twd_amount: 200 }, MATE); await s.tap('記下來');
  ok(await s.see(`${mate}剛剛也改了這一筆`), '甲11 兩個人改到同一筆會問');
  const box = await s.text('.dlg'); ok(/\$150/.test(box) && /\$200/.test(box), '甲12 兩個金額都列出來', box);
  ok(Number((await s.row('ZZ 小美買的水')).twd_amount) === 200, '甲13 還沒選之前不會蓋掉');
  await s.tap(`留${mate}的`); await H.sleep(300);
  ok(Number((await s.row('ZZ 小美買的水')).twd_amount) === 200, '甲14 留對方的，就是對方的金額');
  await s.tap('ZZ 小美買的水', true); await s.type(AMT, '150'); await s.other(id, { twd_amount: 210 }, MATE); await s.tap('記下來'); await s.other(id, { twd_amount: 220 }, MATE); await s.tap('留我的');
  ok(await s.see('$220') && Number((await s.row('ZZ 小美買的水')).twd_amount) === 220, '甲14b 比較的時候對方又改一次：再問一次，沒有蓋掉', await s.text('.dlg'));
  await s.tap('留我的'); await H.sleep(400);
  ok(Number((await s.row('ZZ 小美買的水')).twd_amount) === 150, '甲15 留我的，就是我的金額', (await s.row('ZZ 小美買的水')).twd_amount);

  await s.tap('ZZ 小美買的水', true); await s.tap('刪除這筆');
  ok(await s.see('最近的變動」還原'), '甲16 刪之前說得出去哪裡救');
  await s.tap('刪掉'); await H.sleep(300);
  ok(await s.rows() === n0, '甲17 刪掉了');
  await s.as(MATE, `${T}/log`);
  ok(await s.see('刪了「ZZ小美買的水」'), '甲18 旅伴看得到是誰刪的');
  await s.tap('還原'); await H.sleep(500);
  ok(await s.rows() === n0 + 1 && Number((await s.row('ZZ 小美買的水')).twd_amount) === 150, '甲19 旅伴救得回來，金額一樣');

  await s.go(`${T}/settlement`);
  ok(await s.see('等Rozi按結算') || await s.see('按結算，你這邊就看得到'), '甲20 旅伴沒有結算鍵，知道要等誰', await s.text());
  await s.as(OWNER, `${T}/settlement`);
  const first = await s.p.evaluate(() => [...document.querySelectorAll('.btn')].map(e => e.innerText.trim()));
  await s.tap(first.find(t => /結算/.test(t)) ?? '結算'); await H.sleep(400);
  if ((await s.text()).includes('就這樣結算')) await s.tap('就這樣結算');
  await H.sleep(500);
  ok(await s.see('筆已確認'), '甲21 Rozi 結得了', await s.text());
  const all = await s.p.evaluate(() => [...document.querySelectorAll('button')].filter(e => /付清/.test(e.innerText)).length);
  await s.as(MATE, `${T}/settlement`); await s.see('筆已確認');
  const own = await s.p.evaluate(() => [...document.querySelectorAll('button')].filter(e => /付清/.test(e.innerText)).length);
  ok(own < all && own <= 1, '甲22 旅伴只看得到自己收的那筆的付清鍵', [all, own]);
  if (own) { const b4 = await s.text('.main, main, body'); await s.p.evaluate(() => [...document.querySelectorAll('button')].find(e => /付清/.test(e.innerText)).click()); await H.sleep(500); ok(await s.see('1/'), '甲23 標得了付清', b4.slice(0, 60)); }
  await s.go(T); ok(!(await s.text('.btnrow')).includes('記一筆'), '甲24 結算後旅伴不能再記');
  await s.tap('ZZ 小美買的水', true); ok(await s.see('這趟已經結算了') && !(await s.text()).includes('記下來'), '甲25 點舊帳會說找誰');

  await s.as(OWNER, `${T}/invite`); await s.tap(`移出${mate}`); await s.tap('之前傳出去的連結也停用', true); await s.tap('移出');
  ok(await s.see('舊的連結已經不能用了'), '甲26 移出並停用連結');
  await s.as(MATE, T); ok(!(await s.text()).includes('ZZ小美買的水'), '甲27 移出後馬上看不到', (await s.text()).slice(0, 80));
  await s.go('/join/demo-trip-code-1234567890'); ok(await s.see('這條連結不能用了'), '甲28 舊連結加不回來');
  ok(!s.errors.length, '甲 沒有程式錯誤', s.errors); await s.close();
}

/* 乙：退出 */
async function leave() {
  const s = await start('screen=tgmore&as=xiaomei');
  await s.tap('退出這趟'); await s.tap('退出'); await H.sleep(400);
  ok(await s.route() === '/' && !(await s.text()).includes('Rozi開的'), '乙1 退出後回首頁，那趟不見了', await s.route());
  ok(!s.errors.length, '乙 沒有程式錯誤', s.errors); await s.close();
}

/* 丙：剛好撞在一起的幾個當下 */
async function clashes() {
  let s = await start('screen=tgtrip&tg=1&expense=e4&clash=same');
  await s.type(AMT, '2500'); await s.tap('記下來');
  ok(await s.see('編輯消費', false), '丙1 對方只改了看不到的欄位：不問，直接存好', (await s.text('.dlg')));
  await s.close();

  s = await start('screen=tgtrip&tg=1&expense=e4&clash=gone'); const n = await s.rows(), title = await s.p.$eval(TITLE, e => e.value);
  await s.type(AMT, '2600'); await s.tap('記下來'); await s.tap('重新記一筆'); await H.sleep(400);
  const r = await s.p.evaluate(t => window.__HARNESS_FIXTURE__.expenses.filter(e => e.title === t && !e.deleted_at).map(e => Number(e.twd_amount)), title);
  ok(r.length === 1 && r[0] === 2600 && await s.rows() === n, '丙2 要改的被刪掉了：重新記一筆，只有一筆、是我打的金額', [r, n, await s.rows()]);
  await s.close();

  s = await start('screen=tgtrip&tg=1&expense=e4');
  await s.type(AMT, '2700'); await s.other('e4', { twd_amount: 99, title: '別人改的' }, 'u2');
  await s.p.evaluate(() => window.__QC__.invalidateQueries()); await H.sleep(500);
  const v = await s.p.$eval(AMT, e => e.value);
  ok(squash(v).replace(',', '') === '2700', '丙3 我正在打字，背景重讀不會蓋掉', v);
  await s.tap('記下來'); ok(await s.see('剛剛也改了這一筆'), '丙4 背景重讀過了，存的時候照樣會問');
  await s.close();

  s = await start('screen=tgtrip&tg=1&expense=e4');
  await s.other('e4', { twd_amount: 88 }, 'u2'); await s.p.evaluate(() => window.__QC__.invalidateQueries()); await H.sleep(500);
  ok(await s.p.$eval(AMT, e => e.value) === '88', '丙5 還沒動手時，看到的是最新的', await s.p.$eval(AMT, e => e.value));
  await s.tap('記下來'); ok(await s.see('編輯消費', false) && Number((await s.p.evaluate(() => window.__HARNESS_FIXTURE__.expenses.find(e => e.id === 'e4').twd_amount))) === 88, '丙6 看到最新的再存，不會問也不會改回舊的');
  await s.close();

  s = await start('screen=tgtrip&tg=1&expense=e4&clash=edit'); const was = await s.p.$eval(AMT, e => e.value);
  await s.tap('記下來'); await s.see('剛剛也改了這一筆'); await H.sleep(500); await s.tap('留我的'); await H.sleep(400);
  const kept = await s.p.evaluate(() => Number(window.__HARNESS_FIXTURE__.expenses.find(e => e.id === 'e4').twd_amount));
  ok(kept === Number(was.replace(',', '')), '丙8 沒改就按記下來、選留我的：留的是框裡寫的那個金額', [was, kept]);
  await s.close();

  s = await start('screen=tgsettle&tg=1&race=1');
  const b = await s.p.evaluate(() => [...document.querySelectorAll('.btn')].map(e => e.innerText.trim()));
  await s.tap(b.find(t => /結算/.test(t)) ?? '結算'); if ((await s.text()).includes('就這樣結算')) await s.tap('就這樣結算'); ok(await s.see('過幾秒再按一次結算'), '丙7 結算時旅伴剛好在改：說得出怎麼辦', b);
  await s.close();
}

/* 丁：資料庫還沒更新、沒邀人的行程、換名字被搶走 */
async function off() {
  let s = await start('screen=tgmore&tgdb=off');
  ok(!/找旅伴|最近的變動/.test(await s.text()) && (await s.text()).includes('編輯行程'), '丁1 資料庫還沒有這些函式：入口不出現', await s.text());
  await s.close();
  s = await start('screen=tgtrip&tg=alone&expense=e4&clash=edit');
  ok(!(await s.text()).includes('記的'), '丁2 沒邀人的行程不標誰記的');
  await s.tap('記下來'); ok(await s.see('剛剛也改了這一筆'), '丁3 打開之後旅伴才加入、又改了同一筆：照樣會問');
  await s.close();
  s = await start('screen=tgtrip&tg=alone&expense=e4'); await s.type(AMT, '2700'); await s.other('e4', { twd_amount: 99 }, OWNER); await s.tap('記下來');
  ok(await s.see('編輯消費', false) && await s.p.evaluate(() => Number(window.__HARNESS_FIXTURE__.expenses.find(e => e.id === 'e4').twd_amount)) === 2700, '丁3b 沒邀人、自己另一支手機改的：照舊直接存');
  await s.close();
  s = await start('screen=tgtrip&tg=1&tgdb=fail&expense=e4'); await s.type(AMT, '2700'); await s.other('e4', { twd_amount: 99 }, 'u2'); await s.tap('記下來');
  ok(await s.see('剛剛也改了這一筆') && await s.p.evaluate(() => Number(window.__HARNESS_FIXTURE__.expenses.find(e => e.id === 'e4').twd_amount)) === 99, '丁3c 讀不到誰加入了：照樣會問，沒有蓋掉', await s.text('.dlg'));
  await s.close();
  s = await start('screen=join&join=taken');
  const name = await s.p.$eval('.rowb.pick', e => e.innerText.trim().split('\n').pop()); await s.tap(name, true); await s.tap(`我是${name}`);
  ok(await s.see('這個名字剛剛有人選了'), '丁4 名字被別人先選走會說');
  await s.close();
  s = await start('screen=join&join=known'); ok(await s.see('加入了') && await s.route() === T, '丁5 之前一起出去過、認得出來的，不用選就進去', await s.route());
  await s.close();
}

/* 戊：兩個人把同一筆各記了一次 */
const ASK = '已經記了一筆一樣的';
/** 草稿已經填好跟小美那筆同一天、同金額 */
async function twin(q = 'tg=1&twin=1') { const s = await start(`screen=tgtrip&${q}`); await s.tap('記一筆'); return s; }
const draft = s => s.p.evaluate(() => localStorage.getItem('tripay.draft.t1'));
const fail = (s, v) => s.p.evaluate(v => { window.__FAIL__ = v; }, v);
const shut = async s => ok(await s.see('編輯消費', false) && await s.see('記下來', false), '表單關掉了');
async function twins() {
  let s = await twin(), n = await s.rows();
  await s.tap('記下來');
  ok(await s.see(ASK) && await s.see('同一天、同樣的金額，是同一筆嗎？'), '戊1 別人記過一樣的會先問', await s.text('.dlg'));
  const box = await s.text('.dlg'), mate = await s.p.evaluate(() => window.__HARNESS_FIXTURE__.members[1].name);
  ok(box.includes(squash(mate) + ASK) && /黑豬肉晚餐/.test(box) && /3\/14·.+付的/.test(box) && /\$2,480/.test(box), '戊2 說得出誰記的、哪一筆、哪天、誰付、多少', box);
  ok(await s.rows() === n, '戊2b 還沒選之前沒有存', [n, await s.rows()]);
  await s.tap('是，不用記'); await shut(s);
  ok(await s.rows() === n && await draft(s) === null, '戊3 是同一筆：沒有多一筆，草稿也清掉', [n, await s.rows(), await draft(s)]);
  await s.tap('記一筆'); ok(await s.p.$eval(AMT, e => e.value) === '', '戊3b 再記下一筆是空白的');
  /* 自己連記兩筆一樣的 */
  for (const k of [1, 2]) { if (k > 1) await s.tap('記一筆'); await s.type(TITLE, `ZZ 自己記的 ${k}`); await s.type(AMT, '777'); await s.tap(mate, true); await s.tap('記下來'); await shut(s); }
  ok(await s.rows() === n + 2, '戊6 自己連記兩筆一樣的：不問', [n, await s.rows()]);
  /* 換小美：看到的是 Rozi 記的兩筆 */
  await s.as('u2', T); await s.tap('記一筆'); await s.type(TITLE, 'ZZ 小美也記'); await s.type(AMT, '777'); await s.tap(mate, true);
  await s.p.evaluate(d => { const e = document.querySelector('input[type=date][aria-label="記在"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, d); e.dispatchEvent(new Event('input', { bubbles: true })); }, (await s.row('ZZ 自己記的 1')).expense_date);
  await s.tap('記下來'); ok(await s.see('已經記了2筆一樣的') && await s.see('是其中一筆嗎'), '戊6b 旅伴那邊也會問，兩筆都列出來', await s.text('.dlg'));
  await s.tap('都不是，照記'); await shut(s); ok(await s.rows() === n + 3, '戊6c 都不是就照存');
  ok(!s.errors.length, '戊 沒有程式錯誤', s.errors); await s.close();

  s = await twin(); n = await s.rows(); await s.other('e4', { deleted_at: new Date().toISOString() }, 'u2'); n = await s.rows();
  await s.tap('記下來'); await shut(s); ok(await s.rows() === n + 1, '戊7 對方那筆已經刪掉：不問，直接存'); await s.close();

  s = await twin('tg=1&twin=for'); await s.other('e4', { twd_amount: null, twd_pending: true }, 'u2');
  await s.tap('記下來'); ok(await s.see(ASK) && /₩108,000/.test(await s.text('.dlg')), '戊8 外幣一樣、台幣還沒填也會問，列的是外幣', await s.text('.dlg')); await s.close();

  s = await twin(); await s.type(AMT, '2481'); n = await s.rows(); await s.tap('記下來'); await shut(s);
  ok(await s.rows() === n + 1, '戊8b 金額不同：不問'); await s.close();

  /* 打開表單之後小美才記 */
  s = await twin(); await s.type(AMT, '655'); await s.other('e4', { twd_amount: 655 }, 'u2'); await s.tap('記下來');
  ok(await s.see(ASK), '戊10 打開表單後別人才記的也抓得到'); await s.close();
}
async function apart() {
  let s = await twin(), n = await s.rows();
  await s.tap('記下來'); await s.see(ASK); await fail(s, 'write');
  await s.p.evaluate(() => { const c = window.__SUPABASE_STUB__, r = c.rpc.bind(c); window.__RPC0__ = r; c.rpc = (f, a) => f === 'save_expense' ? { abortSignal: async () => ({ data: null, error: { message: 'Failed to fetch' } }) } : r(f, a); });
  await s.tap('不是，照記'); await H.sleep(300);
  ok(await s.see('記下來') && !(await s.text()).includes(ASK) && await s.rows() === n, '戊5 選了不是、存失敗：表單還在', await s.rows());
  await s.tap('記下來'); await H.sleep(300); ok(!(await s.text()).includes(ASK), '戊5b 再按一次不會再問');
  await s.tap('關閉'); await s.tap('記一筆');
  await s.p.evaluate(() => { window.__SUPABASE_STUB__.rpc = window.__RPC0__; }); await fail(s, null);
  await s.tap('記下來'); await shut(s); ok(await s.rows() === n + 1, '戊4 關掉重開再按：不再問，照存一筆', [n, await s.rows()]);
  await s.close();

  /* 查不到別人的帳：看清單上那一份；清單也沒有就直接存，不能卡住 */
  s = await twin(); await fail(s, 'read'); await s.tap('記下來'); ok(await s.see(ASK), '戊11 查詢失敗：用清單上那一份照樣會問'); await s.close();
  s = await twin(); n = await s.rows(); await s.p.evaluate(() => window.__QC__.removeQueries({ queryKey: ['expenses'] })); await fail(s, 'read'); await s.tap('記下來'); await H.sleep(500);
  ok(await s.rows() === n + 1, '戊11b 清單也沒有：直接存，不卡住', [n, await s.rows()]); await s.close();

  s = await start('screen=tgtrip&tg=alone&twin=1'); n = await s.rows(); await s.tap('記一筆');
  await s.p.evaluate(() => { window.__HARNESS_FIXTURE__.expenses[1].created_by = 'u2'; const c = window.__SUPABASE_STUB__, f = c.from.bind(c); window.__ASKED__ = 0; c.from = t => { const q = f(t), e = q.eq; q.eq = (k, v) => { if (k === 'expense_date') window.__ASKED__++; return e(k, v); }; return q; }; });
  await s.tap('記下來'); await shut(s);
  ok(await s.rows() === n + 1 && await s.p.evaluate(() => window.__ASKED__) === 0, '戊12 沒邀人的行程：不問，也不多查一次'); await s.close();
}
/* 上一次其實存進去了，只是沒收到回應；重按時才發現別人也記了 */
async function landed() {
  const s = await twin(); const n = await s.rows();
  await s.other('e4', { twd_amount: 1 }, 'u2');
  await s.p.evaluate(() => { const c = window.__SUPABASE_STUB__, r = c.rpc.bind(c); let lost = false; c.rpc = (f, a) => { if (f !== 'save_expense' || lost) return r(f, a); lost = true; return { abortSignal: async x => { const q = r(f, a); await (q.abortSignal ? q.abortSignal(x) : q); return { data: null, error: { message: 'Failed to fetch' } }; } }; }; });
  await s.tap('記下來'); await H.sleep(400);
  ok(await s.rows() === n + 1 && await s.see('記下來'), '戊9 前提：存進去了，但畫面以為沒有', [n, await s.rows()]);
  await s.other('e4', { twd_amount: 2480 }, 'u2'); await s.tap('記下來'); ok(await s.see(ASK), '戊9b 重按時別人也記了：會問');
  await s.tap('是，不用記'); await shut(s);
  ok(await s.rows() === n && !(await s.p.evaluate(() => window.__HARNESS_FIXTURE__.expenses.find(e => e.title === '黑豬肉晚餐').deleted_at)), '戊9c 選「是」：自己先存進去的拿掉，只剩對方那筆', [n, await s.rows()]);
  await s.close();
}
/* 查別人的帳很慢的時候 */
const slow = (s, ms) => s.p.evaluate(ms => { const c = window.__SUPABASE_STUB__, f = c.from.bind(c); c.from = t => { const q = f(t), e = q.eq; q.eq = (k, v) => { const r = e(k, v); if (k === 'expense_date') { const then = r.then; r.then = (a, b) => new Promise(z => setTimeout(z, ms)).then(() => new Promise(z => then(z))).then(a, b); } return r; }; return q; }; }, ms);
async function slowLook() {
  let s = await twin(), n = await s.rows(); await slow(s, 1500);
  await s.tap('記下來');
  const shutBtns = () => s.p.evaluate(() => [...document.querySelectorAll('button')].filter(b => b.innerText.trim() === '取消' || b.getAttribute('aria-label') === '關閉').map(b => b.disabled));
  const off = await shutBtns(); ok(off.length === 2 && off.every(Boolean), '戊13 還在查的時候不能關', off);
  await s.p.mouse.click(195, 20); await H.sleep(200); ok(await s.see('存檔中'), '戊13b 點灰底也不會關掉');
  ok(await s.see(ASK) && await s.rows() === n, '戊13c 查完照樣會問'); await s.tap('不是，照記'); await H.sleep(2000);
  ok(await s.see('存檔中', false) && await s.rows() === n + 1, '戊13d 選了就存'); await s.close();

  s = await twin(); n = await s.rows(); await slow(s, 1500); await s.tap('記下來'); await s.p.evaluate(() => window.__GO__('/')); await H.sleep(2000);
  ok(await s.rows() === n + 1, '戊14 查到一半整頁離開：照存，不會悄悄不見', [n, await s.rows()]); await s.close();

  s = await twin(); n = await s.rows(); await s.p.evaluate(() => window.__QC__.removeQueries({ queryKey: ['expenses'] })); await slow(s, 60000); await s.tap('記下來'); await H.sleep(5000);
  ok(await s.rows() === n + 1 && await s.see('記下來', false), '戊15 一直查不到：4 秒後放行', [n, await s.rows()]); await s.close();
}

/* 查別人的那幾秒，離開再回來改打別的、或接著改內容（第二輪審查找到的） */
async function slowEdit() {
  const list = s => s.p.evaluate(() => window.__HARNESS_FIXTURE__.expenses.filter(e => !e.deleted_at && /^ZZ/.test(e.title)).map(e => `${e.title}:${e.twd_amount}`));
  const begin = async () => { const s = await start('screen=tgtrip&tg=1'); await slow(s, 2500); await s.tap('記一筆'); await s.type(TITLE, 'ZZ 甲'); await s.type(AMT, '901');
    await s.tap(await s.p.evaluate(() => window.__HARNESS_FIXTURE__.members[1].name), true); await s.tap('記下來'); return s; };
  await Promise.all([async () => {
    const s = await begin(); await s.go('/'); await s.go(T); await s.tap('記一筆');
    ok(await s.p.$eval(TITLE, e => e.value) === 'ZZ 甲', '戊16 前提：查到一半離開再回來，草稿還是甲');
    await s.type(TITLE, 'ZZ 乙'); await s.type(AMT, '902'); await H.sleep(3000); ok((await list(s)).join() === 'ZZ 甲:901', '戊16b 前提：甲存好了', await list(s));
    await s.tap('記下來'); await H.sleep(3000); ok((await list(s)).join() === 'ZZ 甲:901,ZZ 乙:902', '戊16c 改打的是另一筆：兩筆都在，甲沒有被蓋掉', await list(s)); await s.close();
  }, async () => {
    const s = await begin(); await s.type(AMT, '950'); await H.sleep(3500);
    ok((await list(s)).join() === 'ZZ 甲:901', '戊17 前提：存的是按下去那時的金額', await list(s));
    await s.tap('記一筆'); const v = await s.p.$eval(AMT, e => e.value); ok(v === '950', '戊17b 按下去之後改的內容還在草稿裡，沒有不見', v); await s.close();
  }].map(f => f()));
}

/* 己：刪除有旅伴的行程 */
async function tripDelete() {
  for (const [q, want] of [['tg=1', true], ['tg=alone', false]]) {
    const s = await start(`screen=tgmore&${q}`); await s.tap('刪除行程');
    ok(await s.see('請輸入「刪除」兩個字') && (await s.text('.dlg')).includes('旅伴也會看不到這趟') === want, want ? '己1 有旅伴：提醒旅伴也會看不到' : '己2 沒有旅伴：不提', await s.text('.dlg'));
    await s.close();
  }
}

(async () => {
  const { srv, port } = await H.serve(process.env.DIST || `${H.ROOT}/dist-harness`); start.base = `http://127.0.0.1:${port}`;
  const only = process.argv[2], jobs = { whole, leave, clashes, off, twins, apart, landed, slowLook, slowEdit, tripDelete };
  await Promise.all(Object.entries(jobs).filter(([k]) => !only || k === only).map(async ([k, f]) => { try { await f(); } catch (e) { ok(false, `${k} 走到一半壞了：${e.message.slice(0, 300)}`); } }));
  srv.close(); console.log(`一起記：${pass} 過、${bad.length} 沒過`); process.exit(bad.length ? 1 : 0);
})();
