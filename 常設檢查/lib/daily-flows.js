/* 日常記帳的流程與版面，整段在瀏覽器裡跑，所以 Chrome 和 WebKit 用同一份。
 * 每一段自己開一次量測靶（query），回傳 [{ ok, m }]。由 日常_流程與版面.cjs 載入。 */
(() => {
  const out = [], sleep = ms => new Promise(r => setTimeout(r, ms));
  const ok = (c, m) => out.push({ ok: !!c, m });
  const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}：${JSON.stringify(a)}${JSON.stringify(a) === JSON.stringify(b) ? '' : `，應該是 ${JSON.stringify(b)}`}`);
  const norm = s => (s || '').replace(/\s+/g, '');
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const until = async (f, what) => { for (let i = 0; i < 80; i++) { const v = f(); if (v) return v; await sleep(50); } throw new Error('等不到 ' + what); };
  const scopeEl = () => { const L = $$('.hhsheet,.hhdlg,.homemenu'); return L[L.length - 1] || document; };
  /* 找不到就丟錯：點不到不可以當成通過 */
  const click = async (t, r) => {
    const el = await until(() => t.startsWith('.') ? $(t, r || scopeEl()) : $$('button', r || scopeEl()).find(b => norm(b.textContent) === norm(t) || norm(b.getAttribute('aria-label')) === norm(t))
      || $$('button', r || scopeEl()).find(b => norm(b.textContent).includes(norm(t))), t);
    el.click(); await sleep(60); return el;
  };
  const type = async (label, v) => {
    const el = await until(() => $$('input', scopeEl()).find(i => i.getAttribute('aria-label') === label), '欄位 ' + label);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); await sleep(40); return el;
  };
  const keys = async s => { for (const k of s) await click({ '+': '加', '×': '乘', '−': '減', '÷': '除' }[k] || k, $('.keys')); };
  const num = s => +String(s).replace('−', '-').replace(/[^\d-]/g, '');
  const total = () => num($('.tot .money').textContent);
  const body = () => document.body.innerText;
  const has = t => norm(body()).includes(norm(t));
  const at = () => window.__AT__;
  const calls = fn => window.__CALLS__.filter(c => c.fn === fn);
  const home = () => until(() => at().startsWith('/daily') && !/new|\/e\//.test(at()) && $('.owerow, .empty, .rt-row'), '回到日常首頁');
  const owe = () => norm($('.owerow')?.textContent);
  /** 首頁：每一列加起來＝大數字；家用＋個人＝大數字；金額右緣對齊 */
  const sums = m => {
    const rows = $$('.rt-row .money:not(.inc)').map(e => num(e.textContent)), [h, p] = $$('.splitby .money').map(e => num(e.textContent));
    ok(rows.length > 0, `${m}：有 ${rows.length} 列`);
    eq(rows.reduce((a, b) => a + b, 0), total(), `${m}：每列加起來＝大數字`);
    eq(h + p, total(), `${m}：家用＋個人＝大數字`);
    /* 家用、個人並排一行：比最右邊那個 */
    const R = [...$$('.tot .money,.exprow .money'), $$('.splitby .money').pop()].map(e => e.getBoundingClientRect().right);
    ok(Math.max(...R) - Math.min(...R) <= 1, `${m}：${R.length} 個金額右緣對齊，差 ${(Math.max(...R) - Math.min(...R)).toFixed(1)}`);
  };
  /** 版面：不能左右滑、按得到、沒有被蓋住、輸入框字級 16 */
  const audit = async m => {
    await sleep(320);   // 面板進場動畫 0.25 秒
    const bad = [], W = document.documentElement.clientWidth, box = scopeEl();
    /* 跳出來的框跟旅遊同一種寬度（C20 同一把尺） */
    if (window.__WIDE__) for (const x of window.__WIDE__()) if (!x.ok) bad.push(`${x.kind}「${x.name}」寬 ${x.w}，應該是 ${x.want}`);
    if (document.documentElement.scrollWidth > W) bad.push(`整頁 ${document.documentElement.scrollWidth}＞${W}`);
    for (const x of $$('.cgwrap,.dock,.panelbody,.keys,.meta,.dlg,.hhpage,.cg')) if (x.scrollWidth > x.clientWidth + 1) bad.push(`${x.className} ${x.scrollWidth}＞${x.clientWidth}`);
    const L = $$('button,input,a,select,textarea,[role=button]', box).filter(e => e.offsetParent && !e.disabled);
    for (const e of L) {
      e.scrollIntoView({ block: 'center', inline: 'center' });
      const q = e.getBoundingClientRect(), t = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2);
      const nm = `${e.tagName}「${(e.getAttribute('aria-label') || e.textContent).slice(0, 14)}」`;
      let h = q.height, w = q.width;
      const a = getComputedStyle(e, '::after'), wrap = e.tagName === 'INPUT' && e.closest('.tap44,.fieldrow,.amtbar,.stamt,label');
      if (a.content !== 'none' && a.position === 'absolute') { h = Math.max(h, parseFloat(a.height) || 0); w = Math.max(w, parseFloat(a.width) || 0); }
      if (wrap) { const f = wrap.getBoundingClientRect(), p = getComputedStyle(wrap, '::after'); h = Math.max(h, f.height, wrap.matches('.tap44') ? parseFloat(p.height) || 0 : 0); w = Math.max(w, wrap.matches('.tap44') ? parseFloat(p.width) || 0 : 0); }
      if (!(h >= 44 || (h >= 34 && h * w >= 1600))) bad.push(`${nm} 太小 ${w.toFixed(0)}×${h.toFixed(0)}`);
      if (!t || !(e === t || e.contains(t) || (e.tagName === 'INPUT' && wrap && wrap.contains(t)))) bad.push(`${nm} 被蓋住：${t && t.className}`);
      if (e.tagName === 'INPUT' && e.type !== 'date' && parseFloat(getComputedStyle(e).fontSize) < 16) bad.push(`${nm} 字級不到 16`);
    }
    $$('.cgwrap,.panelbody,.recents').forEach(x => { x.scrollTop = 0; x.scrollLeft = 0; }); scrollTo(0, 0);
    ok(L.length > 0 && !bad.length, `版面 ${m}：掃 ${L.length} 個控制項${bad.length ? '，' + bad.join('；') : ''}`);
  };
  /* 個人又自己出的帳不問誰付：要改先點家用 */
  const openWh = async () => { if (!$('.meta .wh')) await click('家用', $('.scope')); await click('.meta .wh'); };
  const openNew = async () => { await home(); await click('記一筆'); await until(() => $('.keys'), '記一筆'); };
  const D = n => new Date(Date.parse(new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10)) - n * 864e5).toISOString().slice(0, 10);

  const F = {
    '首頁': { q: '', async run() {
      await home(); sums('這個月'); ok($$('.months button').length >= 3, `路線有 ${$$('.months button').length} 站`);
      ok(has('宜蘭兩天一夜') && has('旅遊，你的那一份'), '旅遊列在下面，寫明是你的那一份');
      await audit('首頁'); await click('.months button', document); await sleep(80); sums('換月份'); await audit('換月份');
      await click('.months button:last-child', document);
      await click('看各類花多少'); await until(() => has('各類花多少'), '各類花多少'); await audit('各類花多少');
      const g = $$('.scsec .money').map(e => num(e.textContent)); eq(g.reduce((a, b) => a + b, 0), total(), '各類：家用＋個人＝實際付了');
      await click('房租'); await sleep(60); ok($$('.exprow.sub').length === 1, '點一類看到是哪一筆'); await audit('各類展開');
      await click('收入'); await sleep(60); eq(total(), 45000, '收入分頁'); await click('回上一頁'); await home(); ok(true, '回得了首頁');
    } },
    '記一筆': { q: '', async run() {
      await home(); const before = total(); await openNew();
      ok($('.ok') && has('$ 0'), '表單打開'); await audit('記一筆');
      await click('記下來'); ok(has('先填金額'), '沒填金額會提醒'); eq(calls('save_household_entry').length, 0, '沒填金額不會送出');
      await keys('120+80'); ok(has('＝ $ 200'), '算式有答案'); await click('日用品');
      ok($('.scope .on').textContent === '家用', '日用品自動選家用'); await click('個人', $('.scope')); await click('娛樂'); await click('日用品');
      ok($('.scope .on').textContent === '個人', '自己選過後換類別不蓋掉'); await click('家用', $('.scope'));
      await click('記下來'); await home(); eq(total(), before + 200, '大數字多 200'); sums('記完一筆');
      const c = calls('save_household_entry').pop().args.p; eq([c.entry_date, c.title, c.scope, c.shares.length], [D(0), '日用品', 'home', 1], '存的內容');
      ok(at() === '/daily', '回到首頁');
    } },
    '不平分': { q: '', async run() {
      await openNew(); await keys('1500'); await openWh(); await audit('誰付的');
      await click('一起分'); await click('好了'); ok(has('選一下跟誰分'), '沒選人會提醒'); await click('.chips [aria-pressed="false"]', $$('.hhsheet .chips')[1]);
      await click('不是平分？填每個人出多少'); await type('小美出多少', '1700'); ok(has('多了 $ 200'), '超過總額會提醒'); await click('好了'); ok($('.hhsheet'), '超過就關不掉');
      await type('小美出多少', '300'); ok(has('你出 $ 1,200'), '沒填的人出剩下的'); await audit('不平分'); await click('好了'); await click('記下來'); await home();
      const c = calls('save_household_entry').pop().args.p; eq(c.shares, [{ member_id: 'me', amount: 1200, fixed: false }, { member_id: 'mei', amount: 300, fixed: true }], '每人的份');
      sums('不平分之後');
    } },
    '家人先付': { q: '', async run() {
      await home(); const before = total(), o = owe(); await openNew(); await keys('500'); await openWh(); await click('小美');
      ok(!$$('.hhsheet [role=tab]').some(b => b.textContent === '自己出'), '別人付就沒有自己出'); await click('幫我先付'); ok(has('給了才會算進'), '說清楚什麼時候算');
      await click('好了'); await click('記下來'); await home(); eq(total(), before, '還沒給之前不算進大數字'); ok(owe() !== o, '還沒結的帳有變：' + owe()); sums('家人先付之後');
    } },
    '結清': { q: 'route=/daily/family/mei', async run() {
      await until(() => $('.exprow.bill:not(.past)'), '明細'); const net = total(), n = $$('.exprow.bill:not(.past)').length; await audit('跟小美的帳');
      await click('先不算'); ok(total() !== net, '先不算就換一個數字'); await click('加回來'); eq(total(), net, '加回來就還原');
      await click('複製明細'); ok($('.billtx').textContent.split('\n').length === n + 2, '明細一行一筆，頭尾各一行'); ok($('.billtx').textContent.includes('扣 '), '反方向寫扣'); await audit('明細'); await click('好了');
      await click('結清'); await audit('結清'); await type('實際轉帳金額', String(net - 5)); ok(has('比算出來的少 $ 5') && $('.gapbox .on').textContent === '不用補了', '差 5 元預設不用補'); await audit('結清差 5 元');
      await click('結清', $('.hhsheet')); await until(() => has('都結清了'), '結清完成'); ok(has('結清了') && !$('.exprow.bill:not(.past)'), '全部結清'); ok(has('$ 5 不用補'), '紀錄寫著不用補'); await click('.exprow.past .bm'); ok(norm($('.billtx').textContent).includes('零頭$5不用補') && $('.billtx').textContent.includes('房租'), '結過的點開看得到是哪幾筆'); await audit('結過的明細'); await click('好了');
      await click('改回還沒'); await audit('改回還沒的詢問'); await click('改回還沒', $('.hhdlg')); await until(() => $$('.exprow.bill:not(.past)').length === n, '改回來'); eq(total(), net, '改回來跟原本一樣');
      await click('結清'); await type('實際轉帳金額', '3000'); ok($('.gapbox .on').textContent === '留到下次算', '差很多預設留到下次'); await click('結清', $('.hhsheet'));
      await until(() => total() === net - 3000, '還一部分'); ok(has('已經還'), '看得到已經還多少');
      await click('複製明細'); { const t = $('.billtx').textContent.split('\n').find(l => l.includes('還剩')) || '', m = t.match(/＝ \$([\d,]+)，已經還 \$([\d,]+)，還剩 \$([\d,]+)/); ok(m && num(m[1]) - num(m[2]) === num(m[3]), '貼到 LINE 的算式對得起來：' + t); } await click('好了');
      const left = total(); await click('先不算'); const less = total(); await click('結清'); await click('結清', $('.hhsheet')); await until(() => total() === left - less && $$('.exprow.bill:not(.past)').length === 1, '只剩先不算的那一筆');
      await click('.exprow.bill:not(.past) .bm'); await until(() => $('.keys'), '修改'); await click('關閉'); await until(() => $('.exprow.bill:not(.past)'), '回來'); eq(total(), left - less, '結清後先不算不會自己跑回來'); await click('回上一頁'); await home(); sums('還了一部分之後');
    } },
    '打到一半': { q: '', async run() {
      await openNew(); await keys('345'); await type('名稱', '雨傘'); await click('關閉'); await openNew();
      ok(has('上次打到一半') && has('$ 345') && $('.amtbar input').value === '雨傘', '離開再打開還在'); await audit('打到一半');
      await click('清掉重記'); ok(!has('上次打到一半') && !has('$ 345'), '可以清掉'); await click('關閉'); await openNew(); ok(!has('上次打到一半'), '清掉後不會再出現');
      await keys('99'); await click('記下來'); await home(); await openNew(); ok(!has('上次打到一半'), '存好之後不會再出現');
    } },
    '訊號慢': { q: 'fail=slow', async run() {
      await openNew(); await keys('777'); await click('記下來'); await until(() => has('不確定有沒有存到'), '提示'); ok($('.keys') && has('$ 777'), '內容還在'); await keys('1');
      await click('記下來'); await home(); const p = calls('save_household_entry').map(c => c.args.p.new_id); ok(p.length === 2 && p[0] === p[1], '兩次用同一個 id');
      eq($$('.rt-row .money').filter(e => [777, 7771].includes(num(e.textContent))).map(e => num(e.textContent)), [7771], '只有一筆，而且是後來改的金額');
    } },
    '其實存進去了': { q: 'fail=slow', async run() {
      await openNew(); await keys('246'); await click('記下來'); await until(() => has('不確定有沒有存到'), '提示'); await sleep(200); await click('關閉'); await openNew();
      ok(!has('上次打到一半') && !has('$ 246'), '已經存好的不會變成草稿'); await keys('88'); await click('記下來'); await home();
      const v = $$('.rt-row .money').map(e => num(e.textContent)); ok(v.includes(246) && v.includes(88), '兩筆都在，後一筆沒有蓋掉前一筆');
    } },
    '結清沒等到回應': { q: 'fail=slow&route=/daily/family/mei', async run() {
      await until(() => $('.exprow.bill:not(.past)'), '明細'); const net = total(); await click('結清'); await type('實際轉帳金額', '3000'); await click('結清', $('.hhsheet'));
      await until(() => !$('.hhsheet'), '面板收起來'); ok(has('其實記好了'), '說剛剛那次記好了'); eq(total(), net - 3000, '只扣一次'); eq(calls('settle_household').length, 1, '只送一次');
    } },
    '從連結打開': { q: 'direct=1&route=/daily/family/mei', async run() {
      await until(() => $('.exprow.bill:not(.past)'), '明細'); await click('回上一頁'); await until(() => at() === '/daily/family', '回到跟家人的帳'); ok(true, '沒有上一頁也回得去');
    } },
    '從連結打開類別': { q: 'direct=1&route=/daily/categories', async run() { await until(() => $('.scsec'), '類別'); await click('回上一頁'); await home(); ok(at() === '/daily', '回到首頁'); } },
    '上個月補記': { q: '', async run() {
      await home(); await click('.months button', document); await openNew(); const d = $('input[type=date]').value, m = new URLSearchParams(at().split('?')[1]).get('m');
      const n = new Date(Date.parse(d) + 864e5).toISOString().slice(8, 10); ok(d.startsWith(m) && n === '01', '預設那個月最後一天：' + d); await click('關閉'); await home();
      await click('.months button:last-child', document); ok(at() === '/daily', '點回這個月就跟著今天走');
    } },
    '小美不能亂改': { q: 'as=mei', async run() {
      await home(); await click('冬至吃湯圓'); await until(() => $('.keys'), '修改'); ok(!$$('button').some(b => b.textContent === '刪除這筆'), '別人付的不能刪');
      await openWh(); await click('小美', $$('.hhsheet .chips')[0]); await click('一起分'); await click('Rozi', $$('.hhsheet .chips')[1]).catch(() => 0); await click('好了');
      if ($('.hhsheet')) { await click('Rozi', $$('.hhsheet .chips')[1]); await click('好了'); }
      await click('記下來'); await until(() => has('要請付錢或記帳的人來改'), '提示'); ok(true, '不能改成自己付的'); await click('關閉'); await home();
      await click('.owerow'); await click('Rozi'); await until(() => $('.exprow.bill:not(.past)'), '明細'); await click('結清'); await type('實際轉帳金額', '3000'); ok(!has('不用補了') && has('留到下次算'), '欠錢的人不能自己說不用補');
    } },
    '存不了': { q: 'fail=write', async run() {
      await home(); const before = total(); await openNew(); await keys('66'); await click('記下來'); await until(() => has('不確定有沒有存到'), '提示'); ok($('.keys') && has('$ 66'), '留在表單，內容還在');
      await click('關閉'); await home(); eq(total(), before, '沒存成功就不會出現在清單');
    } },
    '讀不到': { q: 'fail=read', async run() {
      await until(() => has('現在讀不到你的日常記帳'), '讀不到的畫面'); ok(!has('還沒有') && !has('付了就記一筆') && !has('$ 0'), '不會說成沒有帳'); await audit('讀不到');
      window.__FAIL__(''); await click('重新整理'); await home(); ok(true, '重新整理就回來');
    } },
    '旅遊讀不到': { q: 'fail=nearby', async run() { await home(); await until(() => has('旅遊和副卡帳單現在讀不到'), '提示'); await openNew(); await keys('12'); await click('記下來'); await home(); ok(true, '照樣記得了'); } },
    '家人剛改過': { q: 'fail=changed', async run() {
      await home(); await click('冬至吃湯圓'); await until(() => $('.keys'), '修改'); await audit('修改一筆'); await type('名稱', '湯圓'); await click('記下來'); await until(() => has('家人剛改過這筆'), '提示'); ok($('.keys'), '留在表單');
      await click('記下來'); await home(); ok(has('湯圓') && !has('冬至吃湯圓'), '再按一次就存進去');
    } },
    '記過了': { q: '', async run() {
      await openNew(); await keys('1040'); await click('記下來'); await until(() => $('.hhdlg'), '詢問'); ok(has('拉麵') && has('宜蘭兩天一夜'), '國外的台幣差 8% 以內也問'); await audit('這筆好像記過了');
      await click('是另一筆'); await home(); await openNew(); await keys('1040'); await click('記下來'); await until(() => $('.hhdlg'), '詢問'); const n = calls('save_household_entry').length;
      await click('不用再記'); await home(); eq(calls('save_household_entry').length, n, '不用再記就沒有送出');
      await openNew(); await keys('1040'); await click('記下來'); await until(() => $('.hhdlg') && has('拉麵'), '先問旅遊那筆'); await click('是另一筆');
      await until(() => $('.hhdlg') && !has('拉麵') && has('日常裡有一筆'), '接著問日常那筆'); eq(calls('save_household_entry').length, n, '還沒問完不會先存');
      await click('是另一筆'); await home(); eq(calls('save_household_entry').length, n + 1, '都不是才存，只存一筆');
    } },
    '馬上存也會問': { q: 'fail=late', async run() {
      const n = calls('save_household_entry').length, saved = () => calls('save_household_entry').length;
      await openNew(); await keys('1040'); await click('記下來'); ok(has('存檔中…') && $('.hhpage.rec').hasAttribute('inert'), '還在讀別處的帳：先等，畫面鎖住'); eq(saved(), n, '等的時候沒有先存');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '9' })); await sleep(60); ok(norm($('.amtbar .x').textContent).includes('1,040'), '等的時候打字不會改到金額');
      await until(() => $('.hhdlg'), '詢問'); ok(has('拉麵'), '讀到了就問'); ok(!$('.hhpage.rec').hasAttribute('inert'), '問的時候畫面解開'); eq(saved(), n, '還沒回答不會存');
      await click('不用再記'); await home(); eq(saved(), n, '不用再記就沒有送出');
      await openNew(); await keys('777'); await click('前一天'); await click('記下來'); await home(); ok(!$('.hhdlg'), '沒有一樣的，等完直接存'); eq(saved(), n + 1, '只存一筆');
    } },
    '等的時候按手機返回': { q: 'fail=late&route=/daily', async run() {
      const n = calls('save_household_entry').length; await openNew(); await keys('1040'); await click('記下來'); ok(has('存檔中…'), '正在等'); window.__BACK__(); await home(); const k = window.__KEY__;
      await sleep(2200); eq(calls('save_household_entry').length, n + 1, '照存，只存一筆'); eq([window.__KEY__, !!$('.hhdlg')], [k, false], '沒有再多退一頁，也沒有跳出詢問'); ok($$('.rt-row .money').some(e => num(e.textContent) === 1040), '首頁看得到這筆');
      await openNew(); ok(!has('上次打到一半'), '存好了就不當成打到一半');
    } },
    '別處一直讀不完': { q: 'fail=stuck', async run() {
      const n = calls('save_household_entry').length; await openNew(); await keys('1040'); await click('記下來'); await sleep(3000); eq(calls('save_household_entry').length, n, '3 秒還在等');
      await sleep(1200); await home(); eq(calls('save_household_entry').length, n + 1, '4 秒後照存，不會卡住，只存一筆');
    } },
    '別人付的不問': { q: 'paidby=mei', async run() {
      const n = calls('save_household_entry').length;
      await openNew(); await keys('1040'); await click('記下來'); await home(); ok(!$('.hhdlg'), '旅遊那筆是小美付的，直接存'); eq(calls('save_household_entry').length, n + 1, '存了一筆');
    } },
    '家人付的不問，自己付的才問': { q: 'as=mei', async run() {
      const n = calls('save_household_entry').length;
      await openNew(); await keys('901'); await click('記下來'); await home(); ok(!$('.hhdlg'), '日常那筆是 Rozi 付的，直接存'); eq(calls('save_household_entry').length, n + 1, '存了一筆');
      await openNew(); await keys('250'); await click('記下來'); await until(() => $('.hhdlg'), '詢問'); ok(has('小美的游泳票'), '自己付過的照樣問'); await click('不用再記'); await home(); eq(calls('save_household_entry').length, n + 1, '沒有多一筆');
    } },
    '類別和家人': { q: '', async run() {
      await openNew(); await click('新增類別'); await audit('新增類別'); await click('加入'); ok(has('先填名字'), '沒填名字會提醒'); await type('類別名稱', '樂器'); await click('加入'); await until(() => $('.cg .on')?.textContent.includes('樂器'), '新類別選起來');
      await click('拿掉用不到的類別'); await audit('拿掉類別'); ok(!$$('.cg button').some(b => b.getAttribute('aria-label') === '拿掉其他'), '其他拿不掉'); await click('拿掉酒類'); await until(() => !has('酒類'), '酒類不見');
      await click('好了'); await click('新增類別'); await type('類別名稱', '酒類'); await click('加入'); await until(() => $('.cg .on')?.textContent.includes('酒類'), '打同名就回來'); ok($('.cg .on').textContent.includes('🍷'), '圖示也回來');
      await openWh(); await click('一起分'); await click('新增家人', $$('.hhsheet .chips')[1]); await audit('新增家人'); await type('家人的名字', '阿姨'); await click('加入'); await until(() => $$('.hhsheet .chip.on').some(b => b.textContent.includes('阿姨')), '新家人選起來');
      await click('阿姨', $$('.hhsheet .chips')[1]); await click('新增家人', $$('.hhsheet .chips')[1]); await click('拿掉阿姨'); await until(() => !$$('.hhsheet .chip').some(b => b.textContent.includes('阿姨')), '打錯可以拿掉'); ok(true, '家人可以拿掉');
    } },
    '收入和刪除': { q: '', async run() {
      await home(); const before = total(); await openNew(); await click('收入'); ok(!$('.scope') && !$('.wh'), '收入沒有家用個人、沒有誰付的'); await audit('記收入'); await keys('5000'); await click('獎金'); await click('記下來'); await home();
      eq(total(), before, '收入不改實際付了'); ok(norm($('.incline').textContent).includes('50,000'), '收入加上去了');
      await click('珍珠奶茶'); await until(() => $('.keys'), '修改'); await click('刪除這筆'); await audit('刪除詢問'); await click('刪掉'); await home(); ok(!has('珍珠奶茶'), '刪掉了'); eq(total(), before - 60, '數字跟著少');
      await click('.months button', document); await sleep(80); await click('房租'); await until(() => $('.keys'), '修改'); await click('刪除這筆'); await click('刪掉'); await until(() => has('這筆結清過了'), '提示'); ok($('.keys'), '結清過的刪不掉，會說怎麼辦');
    } },
    '個人和家用': { async run() {
      await home(); const all = total();
      await click('個人', $('.subseg')); await until(() => has('月個人實際付了'), '個人頁'); const me = total(); await audit('個人頁');
      ok(!$('.splitby') && !$('.incline') && !$('.owerow'), '個人頁不放兩行小計、收入、家人的帳');
      eq($$('.rt-row .money').reduce((a, e) => a + num(e.textContent), 0), me, '個人每列加起來＝大數字');
      await openNew(); ok(norm($('.scope .on').textContent) === '個人' && !$('.meta .wh'), '個人頁記一筆：選好個人、不問誰付'); await audit('個人記一筆');
      await click('房租'); ok(norm($('.scope .on').textContent) === '個人', '換類別不跳成家用'); await click('關閉'); await home();
      await click('家用', $('.subseg')); await until(() => has('月家用實際付了'), '家用頁'); eq(me + total(), all, '個人＋家用＝全部'); await audit('家用頁');
      const h = total(); await openNew(); ok(norm($('.scope .on').textContent) === '家用' && !!$('.meta .wh'), '家用頁記一筆：選好家用、有誰付');
      await click('個人', $('.scope')); await keys('50'); await click('記下來'); await until(() => has('月個人實際付了'), '記到另一邊就切過去'); eq(total(), me + 50, '個人多 50');
      await click('家用', $('.subseg')); await until(() => has('月家用實際付了'), '回家用'); eq(total(), h, '家用沒變');
      await click('看各類花多少'); await until(() => has('月家用各類花多少'), '家用類別'); ok(!has('收入'), '家用類別沒有收入'); await audit('家用類別');
    } },
    '新類別沒按加入就記': { async run() {
      await home(); await openNew(); await click('房租'); await click('新增類別'); await type('類別名稱', '管理費'); await keys('900'); await click('記下來'); await home();
      const a = calls('save_household_entry').at(-1); eq(JSON.stringify(a).match(/"scope":"(\w+)"/)?.[1], 'home', '從房租加的新類別，這筆存成家用');
    } },
    '空帳本停在個人': { q: 'data=empty&direct=1&route=' + encodeURIComponent('/daily?f=personal'), async run() { await until(() => $('.empty'), '空的'); ok(has('月實際付了') && !has('個人實際付了'), '沒有帳就一律看全部'); } },
    '空的': { q: 'data=empty', async run() { await until(() => $('.empty'), '空的'); ok(has('付了就記一筆') && !$('.months') && !$('.owerow'), '空的首頁'); await audit('空的首頁'); await openNew(); await keys('100'); await click('記下來'); await home(); eq(total(), 100, '第一筆'); } },
    '空的家人帳': { q: 'data=empty&route=/daily/family', async run() { await until(() => $('.empty'), '空的'); ok(has('還沒有跟家人分的帳'), '空的家人帳'); await audit('空的家人帳'); } },
    '長名字': { q: 'data=long', async run() { await home(); sums('長名字'); await audit('長名字首頁'); await openNew(); await keys('123456789'); await openWh(); await click('一起分'); for (const b of $$('.chip', $$('.hhsheet .chips')[1]).slice(0, 4)) { b.click(); await sleep(30); } await click('不是平分'); await audit('長名字分帳'); } },
    '長名字結清': { q: 'data=long&route=/daily/family/ama', async run() { await until(() => $('.exprow.bill:not(.past)'), '明細'); await audit('長名字的帳'); await click('結清'); await audit('長名字結清'); } },
    '一起結': { q: 'dues=1&route=/daily/family/mei', async run() {
      const row = t => $$('.exprow.bill:not(.past)').find(r => r.textContent.includes(t)), on = () => $$('.which .chip.on').map(b => b.textContent), money = t => num(row(t).querySelector('.money').textContent);
      await until(() => row('釜山'), '旅遊那一行'); const all = total(); await audit('一起結');
      eq(on(), ['全部一起結'], '預設全部一起結'); ok(row('12 月帳單').textContent.includes('還沒結算') && !row('12 月帳單').querySelector('.money'), '還沒結算的不寫金額'); ok(!row('福岡'), '以前的先收起來');
      eq(money('釜山') + money('11 月帳單') + money('九份'), 9758, '旅遊和副卡加起來');
      await click('只結日常'); const daily = total(); eq(on(), ['只結日常'], '只結日常有亮'); await click('只結旅遊和副卡'); eq(total(), 9758, '只結旅遊和副卡'); eq(daily + total(), all, '兩邊加起來＝一起結'); await audit('只結旅遊和副卡');
      await click('全部一起結'); eq(total(), all, '換回一起結'); await click('先不算', row('釜山')); eq(total(), all - 8949, '單獨一趟先不算'); eq(on(), [], '自己挑的時候三顆都不亮'); await click('加回來', row('釜山'));
      await click('看 1 筆'); eq(total(), all, '打開以前的不會變數字'); await click('加進來', row('福岡')); eq(total(), all + 32000, '加進來才算'); await audit('以前的旅遊'); await click('先不算', row('福岡'));
      await click('複製明細'); const t = $('.billtx').textContent; ok(t.includes('釜山慶生🎉（旅遊） $8,949') && t.includes('九份一日（旅遊） $51，之前付過 $400') && !t.includes('福岡') && !t.includes('12 月帳單'), '貼到 LINE：只有這次要結的'); await click('好了');
      await click('結清'); ok(has('釜山慶生🎉付清') && has('11月帳單付清'), '面板說哪一趟會付清'); await audit('一起結的面板'); await type('實際轉帳金額', String(all - 3)); await click('結清', $('.hhsheet'));
      await until(() => has('都結清了'), '結清'); const a = calls('settle_household').pop().args; eq([a.p_amount, a.p_trips.map(x => x.repaid)], [all - 3, [8949, 860, -51]], '一次轉帳，三筆旅遊和副卡全額，零頭在日常'); ok(row('12 月帳單') && row('福岡') && !row('釜山'), '還沒結算的、以前的還在'); ok(has('含旅遊或副卡'), '紀錄看得出有旅遊'); await audit('一起結清了');
      await click('.exprow.past .bm'); ok($('.billtx').textContent.includes('釜山慶生') && $('.billtx').textContent.includes('零頭 $3 不用補'), '紀錄點開看得到哪一趟'); await click('好了');
      await click('改回還沒'); await click('改回還沒', $('.hhdlg')); await until(() => row('釜山'), '改回來'); eq(total(), all, '改回來一樣'); row('釜山').querySelector('.bm').click(); await until(() => at() === '/trips/t1/settlement', '點那一趟到結算頁'); ok(true, '點那一趟到結算頁');
    } },
    '代購一起結': { q: 'dues=1&px=1&route=/daily/family/mei', async run() {
      const row = t => $$('.exprow.bill:not(.past)').find(r => r.textContent.includes(t));
      await until(() => row('百貨公司'), '代購那一行'); const all = total(); await audit('代購一起結');
      ok(row('超市零食').textContent.includes('台幣還沒填') && !row('超市零食').querySelector('.clearbtn'), '台幣還沒填的不寫金額、也不能先不算'); ok(!row('藥妝店'), '別人的代購不在這裡');
      let sum = 0; for (const t of ['日常', '旅遊和副卡', '代購']) { await click('只結' + t); sum += total(); if (t === '代購') eq(total(), 430, '只結代購'); } eq(sum, all, '三種分開加起來＝一起結'); await click('全部一起結');
      await click('複製明細'); const t = $('.billtx').textContent, S = t.split('\n').slice(1, -1).reduce((a, l) => a + (l.startsWith('扣 ') ? -1 : 1) * num((l.match(/，(?:多還|還剩) \$[\d,]+/) || l.match(/\$[\d,]+(?!.*＝)/))[0]), 0);
      eq(S, all, '明細每行加起來＝畫面金額'); ok(t.includes('百貨公司') && !t.includes('超市零食') && !t.includes('藥妝店'), '貼到 LINE 有代購、沒有還沒填的'); await click('好了');
      await click('結清'); ok(has('百貨公司（代購）付清'), '面板說哪一筆會付清'); await audit('代購一起結的面板'); await click('結清', $('.hhsheet')); await until(() => !row('百貨公司'), '結清');
      const a = calls('settle_household').pop().args; eq([a.p_amount, a.p_proxies.map(x => x.repaid)], [all, [630, -200]], '一次轉帳，代購兩筆全額'); ok(has('含代購') && row('超市零食'), '紀錄看得出有代購，沒填的還在');
      await click('改回還沒'); await click('改回還沒', $('.hhdlg')); await until(() => row('百貨公司'), '改回來'); eq(total(), all, '改回來一樣');
    } },
    '沒同行的代購': { q: 'data=empty&px=1', async run() {
      await until(() => $('.owerow'), '首頁有入口'); ok(owe().includes('要還你$850'), '首頁兩個人加起來：' + owe()); await audit('代購首頁'); await click('.owerow');
      await until(() => $$('.exprow').some(r => r.textContent.includes('小華')), '列得出小華'); await audit('代購家人帳'); await click('小華'); await until(() => at() === '/owed/p-hua', '不在家人裡的有自己的一頁'); ok(true, '不在家人裡的有自己的一頁');
    } },
    '只結旅遊': { q: 'dues=only&route=/daily/family', async run() {
      await until(() => $('.exprow .money'), '家人帳'); ok(has('3 筆還沒結'), '家人列表算進旅遊'); await click('.exprow'); await until(() => $('.exprow.bill'), '明細'); eq(total(), 9758, '只有旅遊和副卡'); ok(!$('.which'), '只有一邊就不用選');
      await click('結清'); await type('實際轉帳金額', '5000'); ok(has('還差 $ 4,758'), '面板說那一趟還差多少'); await audit('只結旅遊的面板'); await click('結清', $('.hhsheet')); await until(() => total() === 4758, '剩下的留著'); ok(has('已經付過'), '看得到付過多少'); await audit('還一部分的旅遊');
    } },
    '只有以前的旅遊': { q: 'data=empty&dues=old', async run() {
      await until(() => $('.owerow'), '首頁有入口'); ok(has('開始記日常之前還有 1 筆') && !$('.owerow').textContent.includes('$'), '首頁說還有，不說成欠錢'); await audit('只有以前的旅遊首頁');
      await click('.owerow'); await until(() => $('.exprow'), '家人帳'); ok(!has('還沒有跟家人分的帳') && !has('都結清了'), '列得出小美'); await audit('只有以前的旅遊家人帳'); await click('.exprow');
      await until(() => has('看 1 筆'), '明細'); ok(has('現在沒有要結的'), '不說成結清了'); await click('看 1 筆'); await click('加進來'); eq(total(), 32000, '加得進來'); await audit('只有以前的旅遊明細');
    } },
    '只有還沒結算的': { q: 'data=empty&dues=wait', async run() {
      await until(() => $('.owerow'), '首頁有入口'); ok(has('1 筆旅遊或副卡還沒結算'), '首頁說還沒結算'); await click('.owerow'); await until(() => $('.exprow'), '家人帳'); await click('.exprow'); await until(() => has('12 月帳單'), '明細'); ok(!$('.btnrow'), '沒有要結的就沒有結清鈕'); await audit('只有還沒結算的');
    } },
    '旅遊讀不到': { q: 'dues=down&route=/daily/family/mei', async run() {
      await until(() => $('.exprow.bill'), '明細'); ok(has('旅遊和副卡帳單現在讀不到'), '說讀不到，不當作沒有'); await audit('旅遊讀不到'); await click('結清'); await click('結清', $('.hhsheet')); await until(() => has('日常都結清了'), '日常照樣能結'); ok(true, '旅遊讀不到時只說日常結清了');
    } },
    '小美看一起結': { q: 'dues=1&as=mei&route=/daily/family/me', async run() {
      await until(() => $('.exprow.bill.trip'), '明細'); ok(has('你要給 Rozi'), '方向相反'); await audit('小美看一起結'); await click('只結旅遊和副卡'); eq(total(), 9758, '跟 Rozi 那邊同一個數字');
    } },
    '長名字一起結': { q: 'dues=1&data=long&route=/daily/family/mei', async run() {
      await until(() => $('.exprow.bill.trip'), '明細'); await audit('長名字一起結'); await click('結清'); await audit('長名字一起結的面板');
    } },
    '小美的畫面': { q: 'as=mei', async run() {
      await home(); ok(!has('薪水') && !has('收入') && !has('排骨便當') && !has('貓砂'), '看不到別人的收入和個人花費'); sums('小美'); ok(owe().includes('你要給'), '方向相反：' + owe()); await audit('小美首頁');
      await click('.owerow'); await click('Rozi'); await until(() => $('.exprow.bill:not(.past)'), '明細'); eq(total(), 21750, '跟 Rozi 那邊同一個數字'); ok(has('你要給 Rozi'), '說法');
    } },
    '哪一位是你': { q: 'who=ask', async run() {
      await until(() => has('哪一位是你'), '先問'); eq(calls('ensure_household').length, 0, '問完才開日常的帳'); ok(!has('讀不出來'), '沒有錯誤'); await audit('哪一位是你');
      await click('Rozi'); await home(); eq([calls('update trips').length, calls('update trips')[0].args.owner_member_id], [1, 'tm1'], '標上那一位'); ok(!has('哪一位是你'), '不再問'); eq(calls('ensure_household').length > 0, true, '接著打開日常');
    } },
    '都不是我': { q: 'who=ask', async run() {
      await until(() => has('哪一位是你'), '先問'); await click('都不是我'); await home(); eq(calls('update trips').length, 0, '沒有亂標'); localStorage.removeItem('tripay.self.none');
    } },
    '選單切換': { q: '', async run() {
      await home(); const where = () => $('.homebar .where')?.textContent, bar = () => { const r = $('.homebar').getBoundingClientRect(); return [Math.round(r.top), Math.round(r.left), Math.round(r.width), Math.round(r.height)]; };
      const go = async name => { await click('選單'); await until(() => document.querySelector('.drawer'), '選單'); await sleep(300); await audit('選單'); await click(name, document.querySelector('.drawer')); };
      eq(where(), '日常', '標題是日常'); eq($$('.homeseg').length, 0, '上面沒有分段了'); await sleep(350); const d = bar();
      await go('帳單'); await until(() => at() === '/?tab=bill', '帳單'); eq(where(), '帳單', '標題是帳單'); await sleep(350); eq(bar(), d, '頂部列的位置跟日常一樣'); await audit('首頁帳單');
      await go('旅遊'); await until(() => at() === '/', '旅遊'); await until(() => has('宜蘭兩天一夜'), '行程'); eq(where(), '旅遊', '標題是旅遊'); await sleep(350); eq(bar(), d, '頂部列的位置跟日常一樣');
      await go('日常'); await home(); eq(where(), '日常', '回到日常');
    } },
    '邀家人': { q: 'route=/daily/family&joined=0', async run() {
      await until(() => has('一起記的家人'), '清單'); ok(has('現在只有你在記'), '說現在只有你'); await click('邀家人一起記'); await audit('邀誰');
      await click('新增家人'); await audit('邀請頁新增家人'); await click('加入', $('.addrow')); ok(has('先填名字'), '沒填會提醒');
      await click('小美還沒加入'); await until(() => has('邀小美一起記'), '邀請'); await audit('邀請');
      await click('複製邀請連結'); const u = await until(() => $('.inviteurl')?.textContent, '網址'); ok(u.includes('/daily-invite/demo-') && u.endsWith('?openExternalBrowser=1'), '網址：' + u); await audit('有網址');
      await click('換一條新的連結'); await until(() => $('.inviteurl')?.textContent !== u, '換新的'); ok($('.inviteurl'), '換得到新的');
    } },
    '已經加入的': { q: 'route=/daily/family', async run() {
      await until(() => has('已經加入'), '清單'); await audit('已經加入'); await click('小美已經加入'); await until(() => has('mei@example.com'), '帳號'); await audit('看帳號');
      await click('解除連結'); await until(() => has('已經解除連結'), '解除'); await audit('解除之後'); ok($$('button').some(b => b.textContent === '複製邀請連結'), '可以再邀');
    } },
    '小美不能邀人': { q: 'as=mei&route=/daily/family/ming/account', async run() { await until(() => at() === '/daily/family' && $('.exprow'), '清單'); ok(!has('一起記的家人'), '只有開家的人看得到邀請'); } },
    '點開邀請': { q: 'as=mei&direct=1&route=/daily-invite/demo&inv=move', async run() {
      await until(() => has('你是小美嗎？'), '詢問'); ok(has('12 筆會一起搬過來') && has('其中 3 筆'), '說清楚會搬什麼'); ok(!has('$'), '沒有金額'); await audit('點開邀請');
      await click('我是小美'); await until(() => at() === '/daily', '進到日常'); eq(calls('accept_household_invite').map(c => c.args.p_code), ['demo'], '用對的代碼加入');
    } },
    '不是我': { q: 'as=mei&direct=1&route=/daily-invite/demo', async run() {
      await until(() => has('你是小美嗎？'), '詢問'); ok(!has('搬過來'), '沒記過帳就不提'); await click('不是我'); ok(has('沒有連上'), '沒有連上'); eq(calls('accept_household_invite').length, 0, '沒有送出'); await audit('不是我');
      await click('換一個帳號'); eq(localStorage.getItem('tripay.cardInvite'), 'daily-invite/demo', '記著是哪一條，等登入回來');
    } },
    '邀請用過了': { q: 'as=mei&direct=1&route=/daily-invite/demo&inv=late', async run() {
      await until(() => has('你是小美嗎？'), '詢問'); await click('我是小美'); await until(() => has('這條連結不能用了'), '不能用'); ok(at().startsWith('/daily-invite'), '留在原頁');
    } },
    '邀請狀態 bad': { q: 'as=mei&direct=1&route=/daily-invite/demo&inv=bad', async run() {
      await until(() => has('這條連結不能用了'), '這條連結不能用了'); ok(!has('$'), '沒有金額'); await audit('這條連結不能用了');
    } },
    '邀請狀態 joined': { q: 'as=mei&direct=1&route=/daily-invite/demo&inv=joined', async run() {
      await until(() => has('你已經加入了'), '你已經加入了'); ok(!has('$'), '沒有金額'); await audit('你已經加入了');
    } },
    '邀請狀態 self': { q: 'as=mei&direct=1&route=/daily-invite/demo&inv=self', async run() {
      await until(() => has('這條是給小美的'), '這條是給小美的'); ok(!has('$'), '沒有金額'); await audit('這條是給小美的');
    } },
    '邀請狀態 busy': { q: 'as=mei&direct=1&route=/daily-invite/demo&inv=busy', async run() {
      await until(() => has('你已經跟別的家人一起記了'), '你已經跟別的家人一起記了'); ok(!has('$'), '沒有金額'); await audit('你已經跟別的家人一起記了');
    } },
    '邀請狀態 anon': { q: 'as=mei&direct=1&route=/daily-invite/demo&inv=anon', async run() {
      await until(() => has('Rozi邀你一起記日常的帳'), 'Rozi邀你一起記日常的帳'); ok(!has('$'), '沒有金額'); 
    } },
    '跟家人的帳': { q: 'route=/daily/family', async run() { await until(() => $('.exprow'), '清單'); await audit('跟家人的帳'); await click('小美'); await until(() => $('.exprow.bill:not(.past)'), '明細'); eq(total(), 21750, 'Rozi 這邊的數字'); } },
  };
  window.__DAILY__ = { names: Object.keys(F), q: n => F[n].q, async run(n) { out.length = 0; try { await F[n].run(); } catch (e) { ok(false, `走到一半停住：${e.message}（${at()}）`); } return out.slice(); } };
})();
