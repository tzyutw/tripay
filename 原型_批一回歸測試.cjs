/* 原型批一回歸測試（S-00 / S-01 / S-02 / S-02b）
 *
 * 用法：node 原型_批一回歸測試.cjs
 *   需要 jsdom：npm i jsdom --prefix /tmp/x && JSDOM_PATH=/tmp/x/node_modules/jsdom node ...
 * 版面（不得橫向捲動）另見 原型_版面回歸測試.cjs，那支用真實 Chrome 量測。
 */
const fs=require('fs');
let JSDOM, VirtualConsole;
try { ({JSDOM, VirtualConsole} = require('jsdom')); }
catch (e) {
  if (process.env.JSDOM_PATH) ({JSDOM, VirtualConsole} = require(process.env.JSDOM_PATH));
  else { console.error('需要 jsdom：npm i jsdom --prefix /tmp/x 後用 JSDOM_PATH 指過來'); process.exit(2); }
}
let pass=0,fail=0; const ok=(c,m)=>{c?pass++:(fail++,console.log('   ❌ '+m));};
const errs=[];
const dom=new JSDOM(fs.readFileSync('Tripay_原型.html','utf8'),{runScripts:'dangerously',
  virtualConsole:new VirtualConsole().on('jsdomError',e=>errs.push(e.message))});
const w=dom.window, d=w.document;
w.Element.prototype.scrollIntoView=function(){};
w.HTMLElement.prototype.scrollIntoView=function(){};

console.log('=== 載入 ===');
ok(errs.length===0,'載入有 JS 錯誤：'+errs.join(' | '));
console.log('   JS 錯誤：',errs.length);

console.log('\n=== 四個畫面都有渲染 ===');
['s00','s01','s02','s02b'].forEach(k=>{
  const n=d.querySelector('#scr-'+k);
  ok(n && n.innerHTML.trim().length>200, `#scr-${k} 沒渲染`);
  console.log(`   #scr-${k}: ${n?n.innerHTML.length:0} chars`);
});

console.log('\n=== 徽章 vs 編號清單（逐一觸發狀態後檢查）===');
const E=x=>w.eval(x);
const IDX=E('INDEX');
// 收集所有狀態下曾出現過的徽章
const seen=new Set();
const snap=()=>d.querySelectorAll('.bdg').forEach(x=>seen.add(x.dataset.copy));
snap();
E("store.s01='loading'; renderS01()"); snap();          // S-01-3
E("store.s01='empty';   renderS01()"); snap();          // S-01-4
E("store.s01='list';    renderS01()"); snap();
E("store.s01Tab='bill'; renderS01()"); snap();          // S-01-17（Phase 2 A 帳單分段）
E("store.s01Tab='trip'; renderS01()");
E("store.s01Menu=true; renderS01()"); snap();           // S-01-15／20
E("store.s01Menu=false; store.s01='pick'; renderS01()"); snap();   // S-01-19
E("store.s01='list'; renderS01()");
E("f=blankForm(store.trips[0].members); f.owner=0; renderS02()"); snap();   // S-02-11
E("f.showCur=true; renderS02()"); snap();               // S-02-8
E("f.adding=true; renderS02()"); snap();                // S-02-15
E("f.name='測試'; f.start=today(); f.end=''; f.dlg=true; renderS02()"); snap(); // S-02-20
E("fb=null; renderS02b(); fb.tonePick=true; renderS02b()"); snap();          // S-02b-10
E("fb.errs.members='測試訊息'; renderS02b()"); snap();   // S-02b-8
E("f=blankForm(); f.dlg=false; renderS02()"); E("fb=null; renderS02b()");

let missing=[],unexpected=[];
// 只檢查批一四頁；批二的編號由 原型_批二回歸測試.cjs 負責
['s00','s01','s02','s02b'].forEach(k=>IDX[k].forEach(([id,el,kind])=>{
  const has=seen.has(id);
// #34-6 hid＝暫時隱藏（程式碼還在、由開關關掉），與 del 一樣不該出現徽章
  if((kind==='op'||kind==='st')&&!has) missing.push(id);
  if((kind==='del'||kind==='inv')&&has) unexpected.push(id);
}));
console.log('   曾出現的徽章數：',seen.size);
console.log('   應有卻從未出現：',missing.length?missing.join(','):'（無）');
console.log('   不該有卻出現：',unexpected.length?unexpected.join(','):'（無）');
ok(missing.length===0,'有區塊缺徽章：'+missing.join(','));
ok(unexpected.length===0,'已移除／隱形項不該有徽章：'+unexpected.join(','));

console.log('\n=== 模式切換 ===');
ok(d.documentElement.classList.contains('anno'),'預設應為標註模式');
d.querySelector('#modesw button[data-m="op"]').click();
ok(!d.documentElement.classList.contains('anno'),'切到操作模式後 anno class 應移除');
d.querySelector('#modesw button[data-m="anno"]').click();
ok(d.documentElement.classList.contains('anno'),'切回標註模式失敗');

console.log('\n=== S-02 建立行程 → S-01 多一張卡 ===');
const before=E('store.trips.length');
const name=d.querySelector('#s02name'); name.value='2027 沖繩四人行';
name.dispatchEvent(new w.Event('input',{bubbles:true}));
ok(d.contains(name),'打字時 s02name 節點被重建（#13 的教訓）');
d.querySelector('#s02add').click();
const nn=d.querySelector('#s02newname'); nn.value='阿華'; nn.dispatchEvent(new w.Event('input',{bubbles:true}));
d.querySelector('#s02adddo').click();
ok(E('f.members.length')===1,'新增成員失敗，members='+E('f.members.length'));
d.querySelector('#s02go').click();
ok(!!d.querySelector('#s02dlgyes'),'回程留空應跳單日確認');
console.log('   單日確認對話框：',!!d.querySelector('#s02dlgyes'));
d.querySelector('#s02dlgyes').click();
console.log('   trips：',before,'→',E('store.trips.length'));
ok(E('store.trips.length')===before+1,'行程沒有被建立');
ok(d.querySelector('#scr-s01').innerHTML.includes('2027 沖繩四人行'),'S-01 沒出現新卡片');
const added=E('store.trips[store.trips.length-1]');
ok(added.end===added.start,'單日行程的回程應等於出發日');

console.log('\n=== 色調由行程名判定 ===');
const tone=(n,forced,seq)=>w.eval('toneFor('+JSON.stringify(n)+','+JSON.stringify(forced??null)+','+JSON.stringify(seq??0)+')');
ok(tone('2027 沖繩四人行')===E("TONES.find(x=>x.k==='沖繩').g"),'沖繩沒對到色調');
// #34-6 單一 fallback 色已廢除——那正是「認不出目的地的行程長得一模一樣」的原因。
// 改成依 TONES 的順序循環，序號在建立行程當下決定並存起來。
ok(tone('隨便亂打',null,0)===E('TONES[0].g'),'對不到關鍵字應依序取循環色，不再全部落回同一色');
ok(tone('隨便亂打',null,3)===E('TONES[3].g'),'循環色跟著存下來的序號走');
console.log('   沖繩 →',tone('2027 沖繩四人行').slice(0,34)+'…');

console.log('\n=== 成員識別三層 fallback ===');
ok(E("firstGrapheme('阿華')")==='阿','firstGrapheme 取字失敗');
ok(E("firstGrapheme('👨‍👩‍👧 一家')")==='👨‍👩‍👧','ZWJ 組合被切斷');
console.log('   ZWJ：',JSON.stringify(E("firstGrapheme('👨‍👩‍👧 一家')")));

console.log('\n=== S-02b 支付方式：已被使用的不可刪 ===');
E("editTripId='t1'; fb=null; renderS02b()");
const paysBefore=E('fb.pays.length');
d.querySelector('[data-rmpay="0"]').click();     // 現金：3 筆在用
ok(E('fb.pays.length')===paysBefore,'已被使用的支付方式竟然被刪掉了');
console.log('   刪「現金」後仍為',E('fb.pays.length'),'項；提示：',!!d.querySelector('#s02btoast .toast'));
ok(!!d.querySelector('#s02btoast .toast'),'應顯示不可刪的提示');
const np=d.querySelector('#s02bnewpay'); np.value='交通卡'; np.dispatchEvent(new w.Event('input',{bubbles:true}));
d.querySelector('#s02baddpay').click();
ok(E("fb.pays.includes('交通卡')"),'新增支付方式失敗');
d.querySelector('[data-rmpay="2"]').click();
ok(!E("fb.pays.includes('交通卡')"),'沒被使用的支付方式應可刪');
console.log('   新增後可刪：',!E("fb.pays.includes('交通卡')"));

console.log('\n=== S-02b 已有紀錄的成員不可移除 ===');
E('fb=null; renderS02b()');
const memBefore=E('fb.members.length');
d.querySelector('[data-rm="b:0"]').click();      // Rozi used=1
ok(E('fb.members.length')===memBefore,'已有紀錄的成員竟被移除');
ok(!!E('fb.errs.members'),'應出現不可移除的說明');
console.log('   訊息：',(E('fb.errs.members')||'').slice(0,28)+'…');

console.log('\n=== 幣別搜尋 ===');
E('f=blankForm(); renderS02()');
d.querySelector('[data-curtoggle="f"]').click();
ok(!!d.querySelector('[data-curq="f"]'),'幣別下拉沒展開');
const cq=d.querySelector('[data-curq="f"]'); cq.value='泰'; cq.dispatchEvent(new w.Event('input',{bubbles:true}));
ok(d.contains(cq),'搜尋框在輸入時被重建');
const opts=[...d.querySelectorAll('[data-cur]')].map(x=>x.dataset.cur);
console.log('   搜「泰」→',opts.join(','));
ok(opts.length===1&&opts[0]==='f:THB','泰銖沒被搜到，結果='+opts.join(','));

console.log('\n=== S-02b-12 現金匯率（單欄版）===');
/* 🔴 收尾-AJ-2　這一段原本在測**雙欄匯率**（#rate-twd／#rate-for、「1」擺哪一欄）。
   那個設計已經被收斂成**一個欄位、方向自動判斷**——出處
   `規格_金額未定案與幣別.md:158`「主要情況只填一個數字。」，
   原型現在只有一個 `#rate-one`。舊斷言查不到 `#rate-twd` 就 null.value 崩掉，
   整支從這裡以後全部沒跑到。**改斷言，不動原型。** */
const rateRows = () => [...d.querySelectorAll('#scr-s02b .raterow')]
  .map(r => ({ side:r.dataset.side, code:r.querySelector('.code').textContent, val:r.querySelector('input').value }));
const setCur = (tripId, code) => E(`editTripId='${tripId}'; store.trips.find(x=>x.id==='${tripId}').currency='${code}';
  store.trips.find(x=>x.id==='${tripId}').rateTwd=undefined; store.trips.find(x=>x.id==='${tripId}').rateFor=undefined;
  fb=null; renderS02b()`);
const typeRate = (v) => { const el = d.querySelector('#rate-one');
  if (!el) return null;
  el.value = v; el.dispatchEvent(new w.Event('input',{bubbles:true})); return el; };

setCur('t1','KRW');
let rows = rateRows();
console.log('   KRW：', rows.map(r => `${r.side}／${r.code}=${r.val||'(空)'}`).join(' / '));
ok(d.querySelectorAll('#scr-s02b .rateinput').length === 1,
   '只該有一個匯率輸入框，實際 ' + d.querySelectorAll('#scr-s02b .rateinput').length);
ok(rows.length === 1 && rows[0].side === 'one', '匯率列應只有一列且 data-side=one，實際 ' + JSON.stringify(rows));
ok(!d.querySelector('#rateDirect') && !d.querySelector('#rateNote'), '不該再有唯讀的匯率顯示列');
ok(!/≈/.test(d.querySelector('#scr-s02b').innerHTML), '不該再出現「≈」的唯讀算式');
console.log('   KRW 的「1」擺在', E("oneSideOf('KRW')"), '那一欄');

const keptEl = typeRate('45');
ok(keptEl !== null, '找不到 #rate-one——下面幾條等於沒驗');
ok(d.contains(keptEl), '匯率欄在輸入時被重建');
console.log('   KRW 填 45 → rateOf(fb) =', E('rateOf(fb)'));
ok(Math.abs(E('rateOf(fb)') - 45) < 1e-9, 'KRW 填 45 應得匯率 45，實際 ' + E('rateOf(fb)'));

setCur('t2','JPY');
console.log('   JPY 的「1」擺在', E("oneSideOf('JPY')"), '那一欄');
typeRate('0.22');
const twdPer = E('twdPerForeign(fb)');
console.log('   JPY 填 0.22 → 1 JPY =', twdPer, '台幣');
ok(Math.abs(twdPer - 0.22) < 1e-9, 'JPY 應等價於 1 JPY = 0.22 台幣，實際 ' + twdPer);
ok(d.querySelector('#rate-one').value === '0.22', '欄位應接受小數');

setCur('t3','THB');
console.log('   THB 的「1」擺在', E("oneSideOf('THB')"), '那一欄');

console.log('\n=== 單欄也要吃得下小數 ===');
setCur('t1','KRW');
typeRate('1.5');
console.log('   KRW 填 1.5 →', E('rateOf(fb)'));
ok(d.querySelector('#rate-one').value === '1.5', '小數被吃掉了');
/* 舊版是「台幣欄 1.5 ＋ 外幣欄 67.5 應等價於 45」，單欄之後填不出兩個數，
   剩下要守的是**小數不被截成整數**。 */
ok(Math.abs(E('rateOf(fb)') - 1.5) < 1e-9, '小數被截掉了，rateOf=' + E('rateOf(fb)'));

console.log('\n=== 匯率區塊的灰字只留兩句 ===');
setCur('t1','KRW');
const rateHtml = d.querySelector('#scr-s02b').innerHTML;
ok(rateHtml.includes('在當地換錢後填一次就好'), '缺少區塊副標');
ok(rateHtml.includes('刷卡不用這個匯率，直接填台幣'), '缺少底部說明');
ok(!rateHtml.includes('現金與儲值卡用它換算'), '舊的重複灰字沒清掉');
console.log('   副標與底部說明都在，舊句已清');

console.log('\n=== #19 「這是我」整組移除 ===');
E("f=blankForm(store.trips[0].members); renderS02()");
const s02html=d.querySelector('#scr-s02').innerHTML, s02bhtml=d.querySelector('#scr-s02b').innerHTML;
console.log('   S-02 出現「這是我」:',s02html.includes('這是我'),'｜S-02b:',s02bhtml.includes('這是我'));
ok(!s02html.includes('這是我') && !s02bhtml.includes('這是我'),'「這是我」標記應已整組移除');
ok(!d.querySelector('[data-me]'),'不該再有點列切換 owner 的互動');
const formKeys=E("Object.keys(f)");
console.log('   建立表單欄位:',formKeys.join(','));
ok(!formKeys.includes('owner'),'表單不得再有 owner 欄位');
const tripKeys=E("Object.keys(store.trips[0])");
ok(!tripKeys.includes('owner'),'行程資料不得再寫入 owner（寫入端也要清，不只顯示端）');
console.log('   行程資料欄位:',tripKeys.join(','));
E("f=blankForm(); f.members=[m('','阿華')]; renderS02()");
ok(d.querySelectorAll('#scr-s02 .selchip').length===0,'S-02 的成員列不該再有選取標記');
// 選取語彙本身仍在（S-04 用）
E("(function(){var t=tripOf('t1'),M=t.members.map(x=>x.id);g=exp({twdAmt:'4000',type:'shared',parts:M,payer:M[0]});renderS04();g._partsOpen=true;paintS04();})()");
// #34-2「要排除誰？」那一列是**複選**，圓形單選鈕的意思是「只能挑一個」，跟行為相反。
// 改用另一個 class（.chkchip，方框打勾）——形狀不同就是兩個元件，不共用。
ok(d.querySelectorAll('#scr-s04 .chkchip').length>0,'S-04 的選取語彙仍應存在（複選用方框打勾）');
ok(d.querySelectorAll('#scr-s04 .selchip').length===0,'複選不該用單選鈕的形狀');
console.log('   S-04 選取語彙仍在:',d.querySelectorAll('#scr-s04 .selchip').length,'個');

console.log('\n=== 砍掉的灰字不得再出現 ===');
const html=d.querySelector('#scr-s02').innerHTML+d.querySelector('#scr-s02b').innerHTML;
const gone=['封面會依行程名自動套','預設今天','最多 10 個字','色調＝目的地色系預設盤','最後一個是','統計卡的「我的花費」','長邊 1600px'];
gone.forEach(g=>ok(!html.includes(g),'灰字未清除：'+g));
console.log('   逐條確認已清除：',gone.length,'條');
// #29-2「可留空」是系統用語（講的是「你被允許不填」），改成「不填就是當天來回」。
// 這條測試守的是「回程可以不填」這件事有講出來，那件事沒變。
ok(d.querySelector('#scr-s02').innerHTML.includes('不填就是當天來回'),'回程可以不填這件事要講出來');
// #34-6 封面區整段暫時隱藏（封面上傳是 Phase 2 的功能），這句灰字隨之下架。
// 那句話描述的事情現在不成立——封面照片目前沒有任何畫面在顯示。
ok(!d.querySelector('#scr-s02b').innerHTML.includes('只有你和拿到分享連結的人看得到'),'封面區隱藏後這句不該還在');
ok(d.querySelector('#scr-s02b').innerHTML.includes('誰一起去？'),'S-02b 從「誰一起去？」開始');

console.log('\n════════════════════════════');
console.log(`通過 ${pass}　失敗 ${fail}`);
process.exit(fail?1:0);
