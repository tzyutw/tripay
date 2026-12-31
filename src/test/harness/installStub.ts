/* 實作-C-3　量測靶的 supabase 樁：量版面不連網路，回傳形狀與真實查詢一致。
   這個檔要在任何畫面模組 evaluate 之前跑完，所以獨立成一個 import。 */
import { myRpc } from './myCardsRows';
import { isTogether, makeTogether, nowUid, raceOnSettle, session, tgAny, tgOn } from './togetherStub';
import { settleTrip } from '@/lib/summary';
import { localToday } from '@/lib/tripDays';
import { trip, expenses, members, settlementItems, allSettlementItems, settlements,
         CONFIRMED_ID, noExpenses, tripMissing, membersHaveEmoji } from './fixtures';
import { p2Rows } from './phase2Rows';
import { isPc, pcOn, pcReads, pcRpc, pcSeed } from './primaryStub';
import { PX_RPC, pxPeople, pxRpc, pxSeed, savedItems } from './proxyStub';

/* 副卡記帳的假資料。沒帶 `?p2=` 就全是空的，旅遊畫面跟以前一模一樣 */
const MY_RPC = ['my_card_books', 'person_link_state', 'create_person_invite', 'unlink_person', 'accept_person_invite', 'peek_person_invite'];
const linkState = { linked: new URLSearchParams(location.search).get('linked') === '1' };
const P2 = p2Rows(new URLSearchParams(location.search).get('p2'), !membersHaveEmoji);

/* `?state=settled`：讓 S-05 走到「已結算、逐筆標記付清」那一態，
   才畫得出「查看計算依據」的逐人列。預設維持 active，不動既有版面基準。 */
const st = new URLSearchParams(location.search).get('state');
/* 🔴 實作-AC-6　`?state=stale` 也是**已結算**（只是凍結值與現在的帳對不上）。
   少了這一句，`?state=stale` 會停在未結算態，AC-4 那幾條就驗不到東西。 */
/* 🔴 收尾-AH-2　`?state=done`：已結算、而且 settlement_items **全部**付清——
   S-05「帳算清楚了」那一頁。`state=settled` 只有第一筆付清（partial 的樣本，不要動），
   所以 done 這一頁從上線到現在沒有任何機器掃過。 */
const done = st === 'done';
const settled = st === 'settled' || st === 'stale' || done;
const allCleared = <T extends { is_cleared: boolean }>(a: T[]) =>
  /* `?daily=even`：最後一筆跟日常剛好抵掉，沒有標付清、也不用轉（`togetherStub` 會回 left 0） */
  done ? a.map((i, k) => ({ ...i, is_cleared: !(k === a.length - 1 && new URLSearchParams(location.search).get('daily') === 'even') })) : a;
/* `?state=archived`：封存態的列**維持唯讀**（決策 B），但點下去要有話講。
   已結算與封存是**兩件事**，所以兩個狀態都要有假資料走過。 */
const archived = st === 'archived';
/* `?expenses=none` 由 fixtures 統一解析——同一個參數不要在兩個檔各判一次 */
const expenses2 = noExpenses ? [] : expenses;

/* 🔴 實作-掛-1　讓樁**能夠失敗**。常設 C12：使用者會撞到的失敗，畫面必須說出
   「發生什麼」＋「下一步能做什麼」。「寫入失敗」與「離線」這兩條路徑
   在量測靶上**根本走不到**，所以從來沒有人在守——功能有，但驗不到。

     `?fail=write`   寫入（insert／update／upsert／delete）失敗，select 不受影響
     `?fail=read`    select 與 rpc 失敗，寫入不受影響
     `?fail=offline` 全部失敗，訊息用 supabase-js **斷網時實際會丟的那一句**
                     （`Failed to fetch`）——不要自己編一個好看的，
                     文案層要處理的就是這種看不懂的原文。
   不帶參數時行為完全不變。 */
const OFFLINE_MSG = 'Failed to fetch';
/* 🔴 實作-掛-4　**每次呼叫時才讀**，不要在模組載入時定成常數。
   `?fail=offline` 是載入時決定的，所以「App 已經開著、然後網路斷了」——
   **真實世界唯一會發生的離線情境**——在量測靶上走不到
   （offline 連讀取都失敗 → 清單是空的 → 根本點不到任何一筆去編輯）。
   改成 `window.__FAIL__` 優先、網址參數次之，複驗就能在執行期切換。 */
const failNow = () =>
  (window as unknown as { __FAIL__?: string | null }).__FAIL__
  ?? new URLSearchParams(location.search).get('fail');
const isFailWrite = () => { const f = failNow(); return f === 'write' || f === 'offline'; };
const isFailRead  = () => { const f = failNow(); return f === 'read'  || f === 'offline'; };
/* 🔴 實作-AF-8 洞二　`?fail=hang`：**請求掛著不回應**。
   `?fail=offline` 是「立刻回一個錯誤」，但真機斷網（iOS 飛航模式）是
   **fetch 不 reject、就掛在那裡等**——所以 `onError` 永遠不會被呼叫，
   離線文案寫好了卻永遠觸發不到，按鈕停在「存檔中…」。
   要重現那個形狀，樁就得真的掛住。 */
const isHang = () => failNow() === 'hang';
/** 永不 resolve——與真機斷網時的 fetch 同一個形狀 */
const hangForever = () => new Promise<never>(() => {});
const failMsg = (what: string) =>
  failNow() === 'offline' ? OFFLINE_MSG : `ZZ 樁：${what}失敗`;
/** supabase-js 的錯誤形狀：`{ data: null, error: { message } }` */
const failResult = (what: string) =>
  ({ data: null, error: { message: failMsg(what) }, count: null });
function recordRpc<T extends { data: { trip?: unknown } | null }>(r: T): T {
  (window as unknown as { __RPC_TRIP__: unknown }).__RPC_TRIP__ = r.data && r.data.trip;
  return r;
}

const rows = {
  /* `?trip=missing`：查不到任何列——`.maybeSingle()` 會回 null，畫面要走「找不到」 */
  trips: tripMissing ? [] : [settled ? { ...trip, status: 'settled' }
                           : archived ? { ...trip, status: 'archived' } : trip, ...P2.trips],
  expenses: tripMissing ? [] : [...expenses2, ...P2.expenses],
  trip_members: tripMissing ? [] : [...members, ...P2.trip_members],
  people: [...P2.people, ...pxPeople], cards: P2.cards,
  /* 與消費裡巢狀的那一份是**同一批物件**，改一邊兩邊都看得到 */
  expense_splits: P2.expenses.flatMap(e => e.expense_splits),
  /* 直接查表的路徑（S-05／ShareSheet）只會拿 confirmed 那一筆 */
  settlements: noExpenses ? [] : [{ id: CONFIRMED_ID, trip_id: 't1', status: 'confirmed',
                  created_at: '2026-03-20', settlement_items: allCleared(settlementItems) }],
};
/* `?daily=1`：日常裡已經有同一筆（小美的 3,000，今天和 03/14 各一筆），匯入帳單、記一筆都會先問 */
if (new URLSearchParams(location.search).get('daily')) Object.assign(rows, {
  household_members: [{ id: 'h-rozi', name: 'Rozi', user_id: 'u1', person_id: 'p-rozi' }, { id: 'h-mei', name: '小美', user_id: null, person_id: 'p-mei' }],
  household_entries: [localToday(), '2026-03-14'].map((entry_date, i) => ({ id: `d${i}`, kind: 'out', entry_date, title: '全家一起吃的海鮮餐廳', amount: 3000, payer_member_id: 'h-rozi',
    household_shares: ['h-rozi', 'h-mei'].map(member_id => ({ member_id, amount: 1500 })) })),
});
if (pcOn) pcSeed(rows as unknown as Record<string, Record<string, unknown>[]>);
/* 記下有沒有真的送出寫入。「必填沒填就不該送出」這種斷言，
   光看畫面沒變是不夠的——畫面沒變也可能是送出了但回來的資料一樣。 */
const writes: string[] = [];
(window as unknown as { __WRITES__: string[] }).__WRITES__ = writes;

let seqId = 9000;

/* `expenses.expense_splits` 是巢狀查出來的一份，寫入 `expense_splits` 時要同步維護，
   否則「存完再打開」看不到剛填的分帳（真實的 PostgREST 是即時 join 出來的）。 */
const expenseRows = () => (rows as unknown as
  Record<string, Record<string, unknown>[]>).expenses ?? [];
function attachSplit(r: Record<string, unknown>) {
  const e = expenseRows().find(x => x.id === r.expense_id);
  if (!e) return;
  if (!e.expense_splits) e.expense_splits = [];
  (e.expense_splits as Record<string, unknown>[]).push(r);
}
function detachSplit(r: Record<string, unknown>) {
  const e = expenseRows().find(x => x.id === r.expense_id);
  const arr = e && (e.expense_splits as Record<string, unknown>[] | undefined);
  if (!arr) return;
  const i = arr.indexOf(r);
  if (i >= 0) arr.splice(i, 1);
}

type Row = Record<string, unknown>;
type DbError = { code: string; message: string };
const all = (t: string) => ((rows as unknown as Record<string, Row[]>)[t] ??= []);

/* ── 副卡用到的那幾張表，樁要跟資料庫一樣嚴 ──────────────────────────────────
   樁比資料庫寬，畫面的錯就會在這裡假通過、上線才炸。規則出自 supabase/migrations：
   006（people）、007／019（cards、帳單）、001／012（消費與成員的外鍵）。 */

/** 欄位預設值——新增時前端沒給的，讀回來要有 */
const DEFAULTS: Record<string, Row> = {
  people: { emoji: '🙂' },
  cards: { last4: null, is_primary: false, parent_card_id: null, holder_person_id: null, sort_order: 0, statement_day: 31, card_issuer: null },
  trip_members: { emoji: '', sort_order: 0, person_id: null, user_id: null, linked_profile_id: null, role: null },
};
const EXPENSE_DEFAULTS: Row = { foreign_amount: null, twd_amount: null, exchange_rate: null, foreign_pending: false,
  twd_pending: false, expense_type: 'shared', card_id: null, deleted_at: null, settled_on_spot: false,
  is_sponsor: false, split_fill_currency: 'TWD', individual_member_id: null, payment_label: null, category_emoji_manual: false,
  updated_by: null, version: 1, twd_from_rate: false, note: null, category_emoji: '➕' };
DEFAULTS.expenses = EXPENSE_DEFAULTS;
DEFAULTS.expense_splits = { is_participating: true, split_amount: null, split_amount_foreign: null, split_pending: false };
const STATEMENT_DEFAULTS: Row = { emoji: '✈️', currency: 'TWD', status: 'planned', owner_member_id: null, collab_enabled: false, cover_path: null, settlement_mode: 'direct',
  hub_member_id: null, payment_methods: null, cash_rate_twd: null, cash_rate_foreign: null, tone_seq: null };

/** 整張表照新內容檢查一次；有錯就回資料庫會回的那個錯 */
function violates(table: string, next: Row[]): DbError | null {
  const dup = (rs: Row[], keys: string[], name: string): DbError | null => {
    const seen = new Set<string>();
    for (const r of rs) {
      const k = JSON.stringify(keys.map(x => r[x]));
      if (seen.has(k)) return { code: '23505', message: `duplicate key value violates unique constraint "${name}"` };
      seen.add(k);
    }
    return null;
  };
  const bad = (name: string): DbError => ({ code: '23514', message: `violates check constraint "${name}"` });
  if (table === 'people') return dup(next, ['owner_id', 'name', 'emoji'], 'people_owner_name_emoji_uniq');
  if (table === 'cards') return next.some(c => !(Number(c.statement_day) >= 1 && Number(c.statement_day) <= 31)) ? bad('cards_statement_day_chk') : null;
  if (table === 'trips') {
    if (next.some(t => (t.kind === 'statement') !== (t.card_id != null))) return bad('trips_kind_card_chk');
    return dup(next.filter(t => t.kind === 'statement'), ['card_id', 'start_date'], 'trips_statement_card_start_uniq');
  }
  return null;
}
/** 還有消費指著他的成員刪不掉 */
function blocksDelete(table: string, hit: Row[]): DbError | null {
  if (table !== 'trip_members') return null;
  const ids = new Set(hit.map(m => m.id));
  return all('expenses').some(e => ids.has(e.payer_member_id) || ids.has(e.individual_member_id))
    ? { code: '23503', message: 'update or delete on table "trip_members" violates foreign key constraint' } : null;
}
/** 刪除的連帶：刪主卡會帶走副卡與帳單；刪帳單會帶走成員、消費、結算；刪副卡只清掉消費上的卡 */
function cascade(table: string, r: Row) {
  const kill = (t: string, hit: (x: Row) => boolean) => {
    const a = all(t);
    for (const g of a.filter(hit)) { a.splice(a.indexOf(g), 1); if (t === 'expense_splits') detachSplit(g); cascade(t, g); }
  };
  const clear = (t: string, col: string) => { for (const x of all(t)) if (x[col] === r.id) x[col] = null; };
  if (table === 'people') { clear('cards', 'holder_person_id'); clear('trip_members', 'person_id'); }
  if (table === 'cards') { kill('trips', x => x.card_id === r.id); kill('cards', x => x.parent_card_id === r.id); clear('expenses', 'card_id'); }
  if (table === 'trips') for (const t of ['expenses', 'trip_members', 'settlements']) kill(t, x => x.trip_id === r.id);
  if (table === 'expenses') kill('expense_splits', x => x.expense_id === r.id);
  if (table === 'trip_members') { kill('expense_splits', x => x.member_id === r.id); clear('trips', 'owner_member_id'); }
}

function chain(table: string) {
  if (table === 'proxy_settlements') pxSeed(all);
  /* ⚠️ `rows[table]` 會被寫入改動，所以**每次取用都要重讀**，
     不能在函式開頭抓一份快照——抓了快照就等於寫進去也讀不到。 */
  const R = rows as unknown as Record<string, Record<string, unknown>[]>;
  const list = () => (R[table] ??= []);
  /* `.eq('id', …)` 要真的過濾——不然「編輯第 N 筆」永遠拿到第一筆，
     所有「載入既有消費」的斷言都會在錯的資料上跑（U-1-b 就是這樣差點驗不出來）。 */
  /* `.eq()` 要真的過濾——不然「編輯第 N 筆」永遠拿到第一筆（U-1-b 差點驗在錯的資料上），
     而 `delete().eq('expense_id', …)` 會把整張表清掉。所以記下**每一個**條件，不只 id。 */
  const conds: [string, unknown][] = [];
  /* `.in()`／`.neq()`／`.is(欄, null)` 也要真的過濾 */
  const tests: ((x: Record<string, unknown>) => boolean)[] = [];
  const sorts: [string, boolean][] = [];
  /* `px.欄`：裡面有一件代購每個條件都符合，而且看得到名字 */
  const pxHit = (x: Record<string, unknown>) => { const w = conds.filter(([k]) => k.startsWith('px.')); return !w.length
    || ((x.expense_proxy_items ?? []) as Row[]).some(i => i.expense_proxy_names && w.every(([k, v]) => String(i[k.slice(3)]) === String(v))); };
  const hits = () => {
    const a = list().filter(x => (table !== 'trips' || TG.sees(x)) &&
      conds.every(([k, v]) => k.startsWith('px.') || String(x[k]) === String(v)) && pxHit(x) && tests.every(t => t(x)));
    return sorts.length ? a.sort((x, y) => {
      for (const [k, up] of sorts) {
        const p = x[k] as string | number, q = y[k] as string | number;
        if (p == null || q == null || p === q) continue;
        return (p < q ? -1 : 1) * (up ? 1 : -1);
      }
      return 0;
    }) : a;
  };
  const one = () => hits()[0] ?? null;
  /* 🔴 讀出去要**複製一份**。回傳同一個陣列／物件參考的話，
     react-query 的 structural sharing 會判定「沒變」→ 畫面不重繪，
     於是「改了資料但清單沒更新」看起來像快取沒清（V-1 的斷言就這樣卡住過）。
     真實的網路回應本來就是新物件。 */
  const copy = (a: Record<string, unknown>[]) => a.map(embed);
  /* 帳單的成員與消費**有在 select 裡要才給**，刪掉的消費也**有篩才會少**——
     跟真的查詢一樣，漏寫就會在這裡看出來。旅遊那一趟沿用 fixtures 自己帶的成員 */
  let cols = '';
  let liveOnly = false;
  const embed = (x: Row): Row => {
    const o = { ...x };
    if (table === 'expenses' && !/\bexpense_splits\b/.test(cols)) delete o.expense_splits;
    if (table === 'expenses' && !/\bexpense_proxy_items\b/.test(cols)) delete o.expense_proxy_items;
    if (table === 'expenses' && /\btrips!/.test(cols)) {
      const t = all('trips').find(y => y.id === x.trip_id);
      o.trips = t && { ...t, trip_members: t.trip_members ?? all('trip_members').filter(m => m.trip_id === t.id) };
    }
    if (table === 'settlements' && !x.settlement_items && /\bsettlement_items\b/.test(cols))
      o.settlement_items = all('settlement_items').filter(i => i.settlement_id === x.id).map(i => ({ ...i }));
    if (table !== 'trips' || (x.kind !== 'statement' && !/\bexpenses\(\*/.test(cols))) return o;
    if (x.kind === 'statement' && /\btrip_members\b/.test(cols)) o.trip_members = all('trip_members').filter(m => m.trip_id === x.id).map(m => ({ ...m }));
    if (/\bexpenses\(/.test(cols)) o.expenses = all('expenses').filter(e => e.trip_id === x.id && (!liveOnly || e.deleted_at == null))
      .map(e => { const { expense_splits: sp, ...rest } = e;
        return /\bexpense_splits\b/.test(cols) ? { ...rest, expense_splits: ((sp ?? []) as Row[]).map(s => ({ ...s })) } : rest; });
    if (/\bsettlements\(/.test(cols)) o.settlements = all('settlements').filter(s => s.trip_id === x.id)
      .map(s => ({ ...s, settlement_items: all('settlement_items').filter(i => i.settlement_id === s.id).map(i => ({ ...i })) }));
    return o;
  };
  const res = () => {
    if (isFailRead()) return failResult('讀取') as unknown as { data: Record<string, unknown>[]; error: null; count: number };
    const d = copy(hits()); return { data: d, error: null, count: d.length };
  };
  /* 寫入之後 `.select()` 要回傳被動到的那幾列（PostgREST 的行為，
     而且「斷言影響列數」那條帳務鐵律靠它） */
  let affected: Record<string, unknown>[] | null = null;
  let pending: null | (() => Record<string, unknown>[]) = null;
  /** 這一條 chain 上有沒有寫入動作（有的話 `fail=write` 要擋） */
  let isWrite = false;
  /** 資料庫自己擋下來的錯誤（唯一索引、檢查條件、外鍵） */
  let dbError: DbError | null = null;
  const flush = () => {
    /* 失敗時**不要真的改資料**——不然「存不起來」卻已經寫進去了，
       比不擋更糟（使用者按第二次會變成兩筆）。 */
    if (isWrite && isFailWrite()) { pending = null; return; }
    if (pending) { affected = pending(); pending = null; }
  };
  const out = () => {
    if (isWrite && isFailWrite()) return failResult('寫入') as unknown as
      { data: Record<string, unknown>[]; error: null; count: number };
    if (dbError) return { data: null, error: dbError, count: null } as unknown as
      { data: Record<string, unknown>[]; error: null; count: number };
    return affected ? { data: copy(affected), error: null, count: affected.length } : res();
  };

  /* 🔴 實作-AF-8 洞一　`single()`／`maybeSingle()` **原本完全沒看 `isFailRead()`**，
     直接回 `error: null`。所以任何走 `.maybeSingle()` 的查詢（行程詳情頁的 trip query
     就是）在測試環境裡**永遠不會失敗**——C12 在 s03 上看起來是綠的，
     量的卻是一條不可能出錯的路。與 `res()` 對齊。 */
  const single = () => {
    if (isHang()) return hangForever();
    if (isFailRead()) return Promise.resolve(failResult('讀取') as unknown as
      { data: Record<string, unknown> | null; error: null });
    flush();
    if (dbError) return Promise.resolve({ data: null, error: dbError });
    const d = affected ? affected[0] : one();
    return Promise.resolve({ data: d ? embed(d) : null, error: null });
  };
  const c: Record<string, unknown> = {
    then: (r: (v: ReturnType<typeof res>) => unknown) => {
      if (isHang()) return hangForever();
      flush(); return Promise.resolve(out()).then(r);
    },
    single,
    maybeSingle: single,
  };
  c.select = (q?: string) => { cols = q ?? ''; return c; };
  c.order = (k: string, o?: { ascending?: boolean }) => { sorts.push([k, o?.ascending !== false]); return c; };
  c.neq = (k: string, v: unknown) => { tests.push(x => x[k] != null && String(x[k]) !== String(v)); return c; };
  for (const m of ['not', 'limit', 'range',
                   'filter', 'gte', 'lte', 'match', 'or', 'returns', 'abortSignal', 'retry'])
    c[m] = () => c;
  const tripOf = (x: Row) => all('trips').find(t => t.id === x.trip_id);
  c.eq = (col: string, v: unknown) => {
    if (table === 'expenses' && col.startsWith('trips.')) tests.push(x => String(tripOf(x)?.[col.slice(6)]) === String(v));
    else conds.push([col, v]);
    return c;
  };
  c.in = (col: string, vs: unknown[]) => { tests.push(x => vs.map(String).includes(String(x[col]))); return c; };
  c.is = (col: string, v: unknown) => {
    if (col === 'expenses.deleted_at') liveOnly = v === null;
    else if (v === null) tests.push(x => x[col] == null);
    return c;
  };

  /* 🔴 實作-V-0　寫入要**真的改動假資料**。
     改之前這裡只把動作記進 `__WRITES__`、完全不動 `rows`，
     所以在量測靶上「改標題 → 存 → 重開」永遠讀到同一份原始假資料
     ——**修好與沒修好量起來一模一樣**，V-1 的正反兩條停止條件都是假的。
     `__WRITES__` 的記錄照舊，既有斷言在用它。

     ⚠️ **寫入必須延後到真的 await 才執行**：PostgREST 的寫法是
     `.update(row).eq('id', x)`，`.eq()` 在 `.update()` **之後**才被呼叫。
     一收到 `.update()` 就動手的話 `byId` 還是 null，會把整張表都改掉。 */

  c.insert = (payload: unknown) => {
    writes.push(`insert:${table}`);
    isWrite = true;
    pending = () => {
      const arr = (Array.isArray(payload) ? payload : [payload]) as Record<string, unknown>[];
      const added: Record<string, unknown>[] = arr.map(r => ({
        id: `x${++seqId}`, created_at: new Date().toISOString(), ...(DEFAULTS[table] ?? {}),
        ...(table === 'trips' ? { kind: 'trip', card_id: null, ...(r.kind === 'statement' ? { ...STATEMENT_DEFAULTS, share_token: crypto.randomUUID() } : {}) } : {}), ...r }));
      dbError = violates(table, [...list(), ...added]);
      if (dbError) return [];
      list().push(...added);
      /* 🔴 H-1　真實的 PostgREST 對 `select('*, expense_splits(*)')` **一定回一個陣列**，
         空的就是 `[]`。新列少了這個欄位的話，`e.expense_splits.filter(...)` 會拿到
         undefined → 整個 app 白屏，而那是**量測靶造出來的假故障**。
         ⚠️ 不要跑去產品那一行加 `?? []` 繞過——那等於把量測靶的問題藏起來。 */
      if (table === 'expenses') for (const r of added) (r as Record<string, unknown>).expense_splits ??= [];
      /* 分帳列要掛回它所屬的那一筆消費，不然存完再打開會看不到自己剛填的分帳 */
      if (table === 'expense_splits') for (const r of added) attachSplit(r);
      return added;
    };
    return c;
  };
  c.update = (patch: unknown) => {
    writes.push(`update:${table}`);
    isWrite = true;
    pending = () => {
      const hit = hits();
      dbError = violates(table, list().map(r => (hit.includes(r) ? { ...r, ...(patch as Row) } : r)));
      if (dbError) return [];
      for (const r of hit) Object.assign(r, patch as Record<string, unknown>);
      return hit;
    };
    return c;
  };
  c.upsert = (payload: unknown) => {
    writes.push(`upsert:${table}`);
    isWrite = true;
    pending = () => {
      const arr = (Array.isArray(payload) ? payload : [payload]) as Record<string, unknown>[];
      dbError = violates(table, [...list().map(x => ({ ...x, ...arr.find(r => r.id === x.id) })),
        ...arr.filter(r => !list().some(x => x.id === r.id))]);
      if (dbError) return [];
      return arr.map(r => {
        const cur = list().find(x => x.id === r.id);
        if (cur) { Object.assign(cur, r); return cur; }
        const add = { id: `x${++seqId}`, ...r }; list().push(add); return add;
      });
    };
    return c;
  };
  c.delete = () => {
    writes.push(`delete:${table}`);
    isWrite = true;
    pending = () => {
      const arr = list();
      const hit = hits();
      dbError = blocksDelete(table, hit);
      if (dbError) return [];
      for (const r of hit) arr.splice(arr.indexOf(r), 1);
      for (const r of hit) cascade(table, r);
      /* 巢狀的那一份也要清掉，不然「改分帳方式」會愈存愈多 */
      if (table === 'expense_splits') for (const r of hit) detachSplit(r);
      return hit;
    };
    return c;
  };
  return c;
}
/** 帳單的分享頁：欄位照 013 的 get_shared_trip()——**沒有卡片**，也沒有擁有者 */
function sharedBill(token?: string) {
  const t = all('trips').find(x => x.kind === 'statement' && x.share_token === token);
  if (!t) return null;
  const pick = (r: Row, k: string) => Object.fromEntries(k.split(' ').map(c => [c, r[c]]));
  const exps = all('expenses').filter(e => e.trip_id === t.id && e.deleted_at == null);
  const sets = all('settlements').filter(x => x.trip_id === t.id);
  return {
    trip: pick(t, 'id name currency start_date end_date status kind settlement_mode hub_member_id tone_seq payment_methods cash_rate_twd cash_rate_foreign'),
    members: all('trip_members').filter(m => m.trip_id === t.id).map(m => pick(m, 'id trip_id name emoji sort_order')),
    expenses: exps.map(e => pick(e, 'id trip_id payer_member_id title category_emoji category_emoji_manual expense_date foreign_amount twd_amount exchange_rate foreign_pending twd_pending payment_method payment_label expense_type settled_on_spot is_sponsor individual_member_id split_fill_currency created_at')),
    splits: exps.flatMap(e => e.expense_splits as Row[]).map(x => pick(x, 'id expense_id member_id is_participating split_amount split_amount_foreign split_pending')),
    settlements: sets.map(x => pick(x, 'id trip_id status settled_at')),
    settlement_items: all('settlement_items').filter(i => sets.some(x => x.id === i.settlement_id)),
  };
}
/** 後端三支結算函式在帳單上的效果。旅遊那一趟照舊什麼都不做 */
function billFunction(name: string, body: Row) {
  const t = all('trips').find(x => x.id === body.trip_id && (tgAny || x.kind === 'statement'));
  if (name === 'calculate-settlement' && t) {
    const trip = { ...t, trip_members: all('trip_members').filter(m => m.trip_id === t.id) } as never;
    const exps = all('expenses').filter(e => e.trip_id === t.id && e.deleted_at == null) as never;
    const id = crypto.randomUUID();
    all('settlements').push({ id, trip_id: t.id, status: 'draft', created_at: new Date().toISOString(), settled_at: null });
    for (const x of settleTrip(null as never, exps, trip).tx) all('settlement_items').push({
      id: crypto.randomUUID(), settlement_id: id, from_member_id: x.from, to_member_id: x.to, amount: x.amount, is_cleared: false, cleared_at: null });
    return { settlement_id: id };
  }
  if (name === 'confirm-settlement') {
    const s = all('settlements').find(x => x.id === body.settlement_id);
    const trip = s && all('trips').find(x => x.id === s.trip_id);
    if (!s || !trip) return null;
    for (const x of all('settlements')) if (x.trip_id === s.trip_id && x.status === 'confirmed') x.status = 'superseded';
    s.status = 'confirmed'; s.settled_at = new Date().toISOString(); trip.status = 'settled';
  }
  if (name === 'reopen-settlement' && t) t.status = body.mode === 'unarchive' ? 'settled' : 'active';
  return null;
}
/* 存、刪、補算匯率的資料庫函式（024）。跟資料庫一樣：全部成功或全部不做、人要屬於這一趟、沒有人分的不收 */
type WriteArgs = { p_id: string; p_row: Row; p_splits: Row[]; p_create: boolean; p_trip: string; p_rows: Row[]; p_version?: number; p_writer?: string; p_proxies?: Row[] };
const TG = makeTogether(all);
const dbErr = (code: string, message: string) => ({ data: null, error: { code, message } });
/** save_expense 收的欄位，跟 024 的 c_cols 同一份（phase2Stub.test.ts 會比對）；多送一欄資料庫會整次拒絕 */
const SAVE_COLS = ['trip_id', 'payer_member_id', 'title', 'category_emoji', 'category_emoji_manual', 'expense_date',
  'foreign_amount', 'twd_amount', 'foreign_pending', 'twd_pending', 'twd_from_rate', 'exchange_rate', 'payment_method', 'payment_label',
  'expense_type', 'individual_member_id', 'split_fill_currency', 'settled_on_spot', 'is_sponsor', 'note', 'card_id'];
(window as unknown as { __SAVE_COLS__: string[] }).__SAVE_COLS__ = SAVE_COLS;
const WRITE_RPC: Record<string, (a: WriteArgs) => { data: unknown; error: DbError | null }> = {
  save_expense: ({ p_id, p_row, p_splits, p_create, p_version, p_writer, p_proxies }) => {
    TG.beforeSave(p_id);
    const cur = all('expenses').find(e => e.id === p_id), was = cur ? TG.copy(cur) : null;
    if (!cur && !p_create) return dbErr('P0002', 'expense_not_found');
    if (TG.locked()) return dbErr('42501', 'trip_locked');
    /* 現在這一版就是同一支手機剛存的（上次其實存好了，只是沒收到回應）：不算衝突，跟 expense_gate 一樣 */
    if (cur && p_version != null && p_version !== cur.version && !(TG.lastSave.get(p_id) === `${p_writer}:${nowUid()}:${cur.version}`))
      return { data: { status: cur.deleted_at ? 'deleted' : 'conflict', version: cur.version, current: TG.copy(cur) }, error: null };
    if (cur?.deleted_at && !p_create) return { data: { status: 'deleted' }, error: null };
    const bad = Object.keys(p_row).find(k => !SAVE_COLS.includes(k));
    if (bad) return dbErr('22023', `unknown_field ${bad}`);
    const next: Row = { ...cur, ...p_row };
    if (next.expense_type !== 'personal' && !p_splits.some(x => x.is_participating)) return dbErr('22023', 'no_splits');
    const mine = new Set(all('trip_members').filter(m => m.trip_id === next.trip_id).map(m => m.id));
    if ([next.payer_member_id, next.individual_member_id, ...p_splits.map(x => x.member_id)].some(x => x != null && !mine.has(x)))
      return dbErr('22023', 'member_not_in_trip');
    const at = new Date().toISOString(), splits = p_splits.map(x => ({ created_at: at, ...DEFAULTS.expense_splits, ...x, expense_id: p_id }));
    /* 跟 060 的 write_proxy_items 一樣會擋下來的三種 */
    for (const x of p_proxies ?? []) {
      const of = all('expenses').find(e => ((e.expense_proxy_items ?? []) as Row[]).some(i => i.id === x.id)), was = ((of?.expense_proxy_items ?? []) as Row[]).find(i => i.id === x.id);
      if (of && of.id !== p_id) return dbErr('22023', 'bad_proxies');
      if (x.outside && !x.person_id && !was?.outside) return dbErr('22023', 'proxy_name');
      if (x.person_id && !all('people').some(p => p.id === x.person_id) && (was?.expense_proxy_names as Row | null)?.person_id !== x.person_id) return dbErr('22023', 'proxy_person');
    }
    const px = p_proxies ? { expense_proxy_items: savedItems(p_id, p_proxies, all('people'), (cur?.expense_proxy_items ?? []) as Row[]) } : {};
    const list = all('expense_splits');
    for (const g of list.filter(x => x.expense_id === p_id)) list.splice(list.indexOf(g), 1);
    list.push(...splits);
    if (cur) Object.assign(cur, p_row, px, { deleted_at: null, expense_splits: [...splits], updated_at: at, updated_by: nowUid(), version: Number(cur.version ?? 1) + 1 });
    else all('expenses').push({ ...EXPENSE_DEFAULTS, expense_proxy_items: [], ...p_row, ...px, id: p_id, created_by: nowUid(), created_at: at, updated_at: at, expense_splits: [...splits] });
    const done = all('expenses').find(e => e.id === p_id)!;
    TG.track(was, TG.copy(done)); TG.lastSave.set(p_id, `${p_writer}:${nowUid()}:${done.version}`);
    return { data: { status: 'saved' }, error: null };
  },
  delete_expense: ({ p_id }) => {
    const cur = all('expenses').find(e => e.id === p_id);
    if (!cur) return dbErr('P0002', 'expense_not_found');
    if (TG.locked()) return dbErr('42501', 'trip_locked');
    const was = TG.copy(cur);
    cur.deleted_at ??= new Date().toISOString();
    TG.track(was, TG.copy(cur));
    return { data: { status: 'saved' }, error: null };
  },
  apply_trip_rate: ({ p_trip, p_rows }) => {
    const hit = p_rows.map(r => ({ r, e: all('expenses').find(e => e.id === r.id && e.trip_id === p_trip && e.deleted_at == null
      && e.foreign_amount === r.foreign_amount && (e.twd_amount == null || e.twd_from_rate)) })).filter(x => x.e);
    for (const { r, e } of hit) Object.assign(e as Row, { twd_amount: r.twd_amount, exchange_rate: r.exchange_rate, twd_pending: false, twd_from_rate: true });
    return { data: hit.length, error: null };
  },
};
/** 真的 rpc() 回的東西可以接 `.abortSignal()`；而且要等到有人 await 才送出 */
function writeRpc(fn: string, args: WriteArgs) {
  const q = {
    abortSignal: () => q,
    then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => {
      writes.push(`rpc:${fn}`);
      if (isHang()) return hangForever();
      return Promise.resolve(isFailWrite() ? failResult('寫入') : WRITE_RPC[fn](args)).then(ok, no);
    },
  };
  return q;
}
/** 正卡、日常的函式。`fail=lost`：其實寫進去了，只是沒等到回應 */
function pcCall(fn: string, a: Row) {
  if (!pcReads(fn)) writes.push(`rpc:${fn}`);
  if (isHang()) return hangForever();
  if (pcReads(fn) ? isFailRead() : isFailWrite()) return Promise.resolve(failResult('寫入'));
  const r = pcRpc(fn, a);
  return Promise.resolve(failNow() === 'lost' && !pcReads(fn) ? { data: null, error: { message: OFFLINE_MSG } } : r);
}
const stub = {
  from: (t: string) => chain(t),
  /* 實作-W-1b　**把 rpc 真正端出去的那一份露出來**。
     原本斷言讀的是 `__HARNESS_FIXTURE__.trip`（＝`rows.trips[0]`，一律套用過
     `?state=`），所以 rpc 回原始 `trip` 的時候它照樣是 settled——
     那條斷言在量「別人」，不是在量分享頁拿到什麼。 */
  rpc: (fn: string, args?: { p_token?: string }) => isPc(fn) ? pcCall(fn, (args ?? {}) as Row) as never : isTogether(fn) ? Promise.resolve(isFailRead() || isFailWrite() && !/^(trip_|peek)/.test(fn) ? failResult('讀取') : TG.rpc(fn, (args ?? {}) as Row)) as never : fn in WRITE_RPC ? writeRpc(fn, args as never) : MY_RPC.includes(fn) ? Promise.resolve(isFailRead() ? failResult('讀取') : recordRpc({ data: myRpc(fn, new URLSearchParams(location.search), linkState, !membersHaveEmoji) as never, error: null })) : isHang() ? hangForever() : PX_RPC.includes(fn) && !(fn === 'my_proxy_dues' ? isFailRead() : isFailWrite()) ? Promise.resolve(pxRpc(fn, (args ?? {}) as Row, all)) as never : isFailRead()
    ? Promise.resolve(failResult('讀取') as unknown as { data: unknown; error: null })
    : Promise.resolve(recordRpc({
    /* 分享頁的 RPC 查不到 token 時回 null（get_shared_trip 的實際行為） */
    data: tripMissing ? null : sharedBill(args?.p_token) ?? {
      /* 🔴 實作-W-1b　**要端出套用過 `?state=` 的那一份**（`rows.trips[0]`），
         不是 fixtures 匯入的原始 `trip`——原本分享頁永遠看到 `status:'active'`，
         於是「已結算的行程在分享頁不標約」這件事在量測靶上**根本量不到**。 */
      trip: rows.trips[0], members,
      expenses: expenses2.map(({ expense_splits: _s, expense_proxy_items: _p, ...e }) => e),
      proxies: expenses2.flatMap(e => (e.expense_proxy_items ?? []).map(({ expense_proxy_names: _n, ...i }) => i)),
      splits: expenses2.flatMap(e => e.expense_splits),
      /* RPC 回的是這趟**所有**結算與**所有** items——分享頁自己挑 */
      settlements: noExpenses ? [] : settlements,
      settlement_items: noExpenses ? [] : allCleared(allSettlementItems),
    },
    error: null,
  })),
  auth: {
    getUser: () => Promise.resolve({ data: { user: {
      id: 'u1', email: 'msziyu@gmail.com', user_metadata: { full_name: 'Rozi' },
    } }, error: null }),
    getSession: () => Promise.resolve({ data: { session: new URLSearchParams(location.search).get('inv') === 'anon' ? null : nowUid() === 'u1' && !tgOn ? { user: { id: 'u1', email: 'mei@example.com' } } : session() }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    signOut: () => Promise.resolve({ error: null }),
    signInWithOAuth: () => Promise.resolve({ error: null }),
  },
  functions: { invoke: (name: string, o?: { body?: Row }) => Promise.resolve(isFailWrite() ? failResult('寫入') : raceOnSettle && name === 'confirm-settlement'
    ? { data: null, error: { message: 'Edge Function returned a non-2xx status code', context: new Response(JSON.stringify({ error: 'settlement_superseded' }), { status: 409 }) } }
    : { data: billFunction(name, o?.body ?? {}), error: null }) },
  storage: { from: () => ({ createSignedUrl: () => Promise.resolve({ data: { signedUrl: '' }, error: null }) }) },
  channel: () => ({ on: () => ({ subscribe: () => {} }), subscribe: () => {} }),
  removeChannel: () => {},
};
(window as unknown as { __SUPABASE_STUB__: unknown }).__SUPABASE_STUB__ = stub;
/* 把這一趟的 trip 掛出來給量測腳本查——只在量測靶裡，production bundle 碰不到 */
(window as unknown as { __TRIP__: unknown }).__TRIP__ = rows.trips[0];
/* **真正被端出去的那一份**（已套用 `?expenses=none`／`?trip=missing` 等開關）。
   `__HARNESS_FIXTURE__` 要照這一份掛，不能直接掛 fixtures 的原始清單——
   兩者不同時，「參數有沒有作用」的反向斷言會拿對照組當通過。 */
all('settlement_items');            // 測試要能直接塞，先讓這張表存在
/* `?self=`：這趟還沒標「哪一位是你」（新開的行程就是這樣）。fill＝日常知道是誰，推得出來；ask＝推不出來，要問 */
type Rows2 = Record<string, Row[]>;
const selfMode = new URLSearchParams(location.search).get('self');
if (selfMode) {
  for (const t of all('trips')) t.owner_member_id = null;
  if (selfMode === 'fill') {
    const m = all('trip_members').find(x => x.trip_id === all('trips')[0].id)!;
    all('people').push({ id: 'p-me', owner_id: 'u1', name: m.name, emoji: m.emoji, sort_order: 99 });
    m.person_id = 'p-me';
    (rows as unknown as Rows2).household_members = [{ id: 'h-me', name: m.name, emoji: '', user_id: 'u1', person_id: 'p-me' }];
  }
}
(window as unknown as { __ROWS__: unknown }).__ROWS__ = rows;
(window as unknown as { __SERVED__: unknown }).__SERVED__ = {
  trip: rows.trips[0], expenses: rows.expenses, members: rows.trip_members,
};

