/* 正卡：帳單上的每一筆該記在哪裡。純計算，不碰畫面和存檔。
   原則：錢只存一處。旅遊、日常、代購、副卡帳單已經記過的留在那邊，這裡只記「它在哪裡」。
   規格：/mnt/project-files/primary-card/規格_正卡紀錄.md */
import { bmOf, gapOf, sumOf, type ImportRow, type ImportSection } from '@/lib/billImport/plan';
import { fullDate } from '@/lib/billImport/engine';
import { isBilled, isClosed, type Statement } from '@/lib/cards';
import { categoriesOf, type Category } from '@/lib/household/categories';
import type { HCategoryRow, HEntry, Household, Scope } from '@/lib/household/types';
import { spaced } from '@/lib/household/ledger';
import { md } from '@/lib/format';
import type { ExpenseWithSplits, Trip, TripMember } from '@/types/database';

export type TripBook = Trip & { trip_members: TripMember[]; expenses: ExpenseWithSplits[] };
/** 這一筆最後在哪裡：記進日常／日常記過的／算在旅遊／算在副卡／不記／繳上期帳單（不是消費） */
export type RowKind = 'daily' | 'had' | 'trip' | 'bill' | 'skip' | 'pay';
/** 對照紀錄的一列（帳單上的一筆），對應 070 的 primary_card_rows */
export interface PrimaryRow {
  id: string; card_id: string; ym: string; pos: number;
  raw: string; title: string; bill_date: string;
  /** 記進日常時算哪一天（分期照入帳日） */
  book_date: string;
  /** 帳單上的入帳日。同一天同店同金額、入帳日不同的，是兩筆 */
  post_date: string;
  amount: number; frn: string | null;
  kind: RowKind; refs: string[]; trip_id: string | null; place: string; plan: string | null;
  /** 匯入時才補進行程的，不是本來就有的 */
  added: boolean;
  /** 行程那筆的台幣是匯入時補上的 */
  filled: boolean;
}

const DAY = 86_400_000, dayNo = (d: string) => Date.parse(d) / DAY;
const twd = (n: number) => `$ ${Math.round(n).toLocaleString('en-US')}`;

// ── 讀懂帳單上的一筆 ──────────────────────────────────────────────────────────
/** 繳上期帳單。店名後面接「繳費」又是負的（電信繳費、停車繳費）是退錢，不是繳卡費 */
export const isPay = (r: { name: string; amt: number | null }) => {
  const n = r.name.normalize('NFKC');
  return (r.amt ?? 0) < 0 && !/退|回饋|折抵|折讓|減免|優惠|沖銷|取消|REFUND/i.test(n)
    && /繳款|扣繳|繳卡費|繳信用卡|自動轉帳|自動扣[款帳]|轉帳扣款|(感謝|謝謝).*付款|^付款|已付款|^(ATM|超商|網路|網銀|行動|語音|臨櫃|本行|信用卡|他行)?[^一-鿿]*繳費|PAYMENT.*(THANK|RECEIVED)|THANK.*PAYMENT|AUTO\s?PAY|^(上期)?已繳|^(ATM|超商|網路|網銀|行動|臨櫃)繳納|^(本行|他行|銀行)代繳|^跨行轉帳|^轉帳付款/i.test(n);
};
/** 店名後面印的外幣：DOTONBORI RAMEN JPY 8,400 */
export const foreignOf = (name: string): { cur: string; amt: number; text: string } | null => {
  const m = name.match(/\s([A-Z]{3})\s([\d,]+(?:\.\d+)?)$/), amt = m ? Number(m[2].replace(/,/g, '')) : 0;
  return m && amt > 0 ? { cur: m[1], amt, text: `${m[1] === 'JPY' ? '¥' : m[1]} ${m[2]}` } : null;
};
/** 分期第幾期：大象電器分期 03/12、大象電器分期第3期/共12期 */
export const partOf = (name: string): { name: string; n: number; of: number } | null => {
  const m = name.match(/^(.*?分期.*?)\s*[第(（]?\s*(\d{1,2})\s*期?\s*\/\s*共?\s*(\d{1,2})\s*期?[)）]?$/);
  return m && +m[2] >= 1 && +m[2] <= +m[3] ? { name: m[1].trim(), n: +m[2], of: +m[3] } : null;
};
/** 照字數截短，不會切到半個 emoji（切一半的字資料庫存不進去） */
export const cut = (s: string, n: number) => [...s].slice(0, n).join('');
export const titleOf = (name: string) => name.normalize('NFKC').replace(/\s[A-Z]{3}\s[\d,.]+$/, '').trim() || '沒讀到店名';
/** 帳單上的消費日。分期每期都印原本那天，超過一年的（18、24 期）要用第幾期推回是哪一年 */
export function billDate(r: Pick<ImportRow, 'date' | 'name'>, ym: string): string {
  const d = fullDate(r.date, bmOf(ym)), p = partOf(r.name);
  if (!p) return d;
  const { y, m } = bmOf(ym), first = y * 12 + m - p.n;                                  // 第 1 期大約在哪個月（從 0 算）
  const off = (v: number) => Math.abs(v * 12 + +d.slice(5, 7) - 1 - first);
  const best = [y - 3, y - 2, y - 1, y].reduce((a, v) => (off(v) <= off(a) ? v : a));
  return `${best}${d.slice(4)}`;
}
export const postDate = (r: Pick<ImportRow, 'post'>, ym: string) => fullDate(r.post, bmOf(ym));
/** 有的帳單只寫「分期」，沒印第幾期 */
const isPart = (name: string) => /分期(?!手續費)/.test(name);
/** 日常記在哪一天。分期要照入帳日，不然 12 期全擠在同一個月 */
export const bookDate = (r: ImportRow, ym: string) => isPart(r.name) ? postDate(r, ym) : billDate(r, ym);
/** 同一家店：分店、退款、第幾期不算不同 */
export const shopOf = (raw: string) => (partOf(raw)?.name ?? titleOf(raw)).replace(/[-－].*$/, '').replace(/退款$/, '').trim();

export const primarySection = (secs: ImportSection[]) => secs.find(s => s.kind === '正卡');
/** 繳上期帳單印在正卡那一段，不是消費，拿出來另外列。有的銀行小計連它一起算，那就把小計也換成只算消費的 */
export function peelPays(s: ImportSection): { sec: ImportSection; pays: ImportRow[] } {
  const pays = s.rows.filter(isPay);
  if (!pays.length) return { sec: s, pays };
  const sec = { ...s, rows: s.rows.filter(r => !isPay(r)) }, paid = sumOf({ rows: pays });
  return { sec: s.sub !== null && gapOf(s) === 0 && paid ? { ...sec, sub: s.sub - paid } : sec, pays };
}

// ── 類別：先看以前怎麼記同一家店，再看店名，猜不到就留白 ──────────────────────
const RULES: [RegExp, string][] = [[/早餐/, '早餐'], [/咖啡|茶飲|手搖/, '飲品'], [/牛肉麵|餐|食堂|小吃|RAMEN/i, '午餐'], [/加油|捷運|悠遊|停車|高鐵|計程|METRO/i, '交通'],
  [/超市|量販|百貨行/, '日用品'], [/水電|電費|水費|瓦斯|電信/, '水電雜費'], [/影音|音樂|月費|軟體/, '數位'], [/藥局|診所|醫院/, '醫療'], [/健身|運動/, '運動'],
  [/電影|遊戲|KTV/i, '娛樂'], [/購物|服飾|書局|家居|電器|GIFT|DRUG/i, '購物'], [/手續費/, '其他']];
export function guess(raw: string, past: PrimaryRow[], entries: HEntry[], rows: HCategoryRow[], me: string): Category | null {
  const title = titleOf(raw), shop = shopOf(raw);
  const old = past.filter(p => p.kind === 'daily' && shopOf(p.raw) === shop).map(p => entries.find(e => e.id === p.refs[0]))
    .filter(e => e?.category).sort((a, b) => b!.entry_date.localeCompare(a!.entry_date))[0];
  if (old) return { name: old.category!, emoji: old.category_emoji, scope: old.household_shares.find(s => s.member_id === me)?.scope ?? 'personal' };
  const hit = RULES.find(([re]) => re.test(title));
  return hit ? categoriesOf(rows, 'out').find(c => c.name === hit[1]) ?? null : null;
}

// ── 是不是記過了 ──────────────────────────────────────────────────────────────
export interface PrimaryTwin {
  key: string; refs: string[]; 
  /** seen＝這張卡之前匯入過的那一筆。認同一筆就不用再存 */
  kind: 'had' | 'trip' | 'bill' | 'seen';
  /** 存下來的「算在哪裡」 */
  place: string;
  /** 問的時候那一行 */
  line: string;
  /** 同一天、同金額：先幫忙選好 */
  sure: boolean;
  /** 認同一筆之後會順便做的事 */
  extra?: string;
  /** 行程那筆還沒有台幣，補上這個數字 */
  fill?: number; trip_id?: string; plan?: string;
}
export interface PrimaryCtx {
  ym: string; cardId: string; H: Household; trips: TripBook[]; sts: Statement[]; past: PrimaryRow[];
  /** 這份帳單的附卡已經對走的（記過的副卡消費、認成同一筆的旅遊和日常），不能再給正卡用 */
  claimed: ReadonlySet<string>;
}

/** 之前匯入過、不必問的，一筆抵一筆：同一期、同一天、同金額、同店名；或月份選錯，連入帳日都一樣。
 *  只印一個日期的帳單，跨期看不出是不是同一筆（可能是另一期的分期），留給 findPrimaryTwins 去問。
 *  回傳帳單第幾筆 → 之前那一列的 id */
export function already(rows: ImportRow[], c: Pick<PrimaryCtx, 'ym' | 'cardId' | 'past'>): Map<number, string> {
  const pool = c.past.filter(p => p.card_id === c.cardId), out = new Map<number, string>();
  for (const cross of [false, true]) for (const r of rows) {
    if (out.has(r.id)) continue;
    const d = billDate(r, c.ym), post = postDate(r, c.ym);
    const i = pool.findIndex(p => p.bill_date === d && p.amount === r.amt && p.raw === cut(r.name, 300) && (cross ? p.post_date === post && post !== d : p.ym === c.ym));
    if (i >= 0) { out.set(r.id, pool[i].id); pool.splice(i, 1); }
  }
  return out;
}
/** 兩個店名有一半以上的字一樣：照片讀錯幾個字也認得 */
const alike = (a: string, b: string) => {
  const x = [...shopOf(a)], y = [...shopOf(b)], n = Math.max(x.length, y.length);
  return x.filter(ch => { const i = y.indexOf(ch); if (i >= 0) y.splice(i, 1); return i >= 0; }).length * 2 >= n;
};
const planKey = (r: ImportRow, ym: string) => { const p = partOf(r.name); return isPart(r.name) ? `${cut(p?.name ?? titleOf(r.name), 300)}|${p?.of ?? '?'}|${billDate(r, ym)}` : null; };
/** 沒印第幾期的，猜常見的期數 */
const TERMS = [3, 6, 9, 10, 12, 15, 18, 20, 24, 30, 36];
/** 還找得到的帳：日常我付的，和看得到的行程、帳單 */
const aliveIds = (c: PrimaryCtx) => new Set([...c.H.entries.filter(e => isMine(e, c.H)).map(e => e.id), ...[...c.trips, ...c.sts].flatMap(t => t.expenses.filter(e => !e.deleted_at).map(e => e.id))]);
/** 這一期跟「整筆分 n 期」差幾元，只用來比誰最接近。零頭可能整包在第一期或最後一期，那兩期連零頭一起算 */
const farOff = (w: number, n: number, amt: number, k?: number) => Math.min(...[w / n, ...(k === 1 || k === n ? [Math.floor(w / n), Math.round(w / n)].map(b => w - b * (n - 1)) : [])].map(x => Math.abs(x - amt)));
/** 每筆帳的整筆台幣。沒填台幣的不列 */
const wholes = (c: PrimaryCtx) => new Map<string, number>([...c.H.entries.map(e => [e.id, e.amount] as const), ...[...c.trips, ...c.sts].flatMap(t => t.expenses.filter(e => e.twd_amount !== null).map(e => [e.id, Number(e.twd_amount)] as const))]);
/** 我付的；匯入時記的那筆，後來改成別人付的也算（不然再匯一次又多一筆） */
const isMine = (e: HEntry, H: Household) => e.payer_member_id === H.me || e.source === 'card_import' && Boolean(e.created_by) && e.created_by === uidOf(H);
/** 之前認過「整台都記過了」的分期，這期不再問。那筆已經刪掉的話要重新問。
 *  一筆整台只抵帳單上的一筆：同一天買兩台、只記過一台，另一台還是要記。每期金額也要對得上，先配最接近的。
 *  接不接近看「整筆 ÷ 期數」，不看認過的那一期：那期可能剛好是有零頭的 */
export function knownPlans(rows: ImportRow[], c: PrimaryCtx): Map<number, PrimaryRow> {
  const out = new Map<number, PrimaryRow>(), alive = aliveIds(c), gone = new Set(c.past.filter(p => p.plan && p.ym === c.ym).flatMap(p => p.refs));
  const all = wholes(c), far = (r: ImportRow, p: PrimaryRow) => {
    const w = all.get(p.refs[0]), n = partOf(r.name)?.of ?? (w ? TERMS.reduce((a, v) => (Math.abs(w / v - p.amount) < Math.abs(w / a - p.amount) ? v : a)) : 0), d = w ? farOff(w, n, r.amt!, partOf(r.name)?.n) : n + 1;
    return d <= n ? d : Math.abs(p.amount - r.amt!);
  };
  const pairs = rows.flatMap(r => { const k = planKey(r, c.ym), amt = r.amt ?? 0;
    return !k || amt <= 0 ? [] : c.past.filter(x => x.card_id === c.cardId && x.plan === k && x.amount > 0 && x.refs.every(id => alive.has(id) && !gone.has(id)))
      .filter(p => Math.abs(p.amount - amt) <= (partOf(r.name)?.of ?? TERMS[TERMS.length - 1])).map(p => ({ r, p, far: far(r, p) })); });      // 除不盡的零頭會擠在某一期，最多差「期數」那麼多元
  for (const { r, p } of pairs.sort((x, y) => x.far - y.far)) if (!out.has(r.id) && !p.refs.some(x => gone.has(x))) { out.set(r.id, p); p.refs.forEach(x => gone.add(x)); }
  return out;
}
/** 帳單上哪些帳已經確定是正卡刷的：副卡那邊不必再拿它們來問 */
export const takenByPrimary = (past: PrimaryRow[]) => new Set(past.flatMap(p => p.kind === 'bill' ? [] : p.refs));

/** 我在這一趟是哪一位。別人開的行程看我的帳號連到誰 */
const meIn = (t: TripBook, uid: string | null) => t.owner_id === uid ? t.owner_member_id : t.trip_members.find(m => m.user_id && m.user_id === uid)?.id ?? null;
/** 還能從這裡補帳的行程：我開的、知道我是哪一位、還沒結算 */
const canAdd = (t: TripBook, uid: string | null) => t.owner_id === uid && Boolean(t.owner_member_id) && !isClosed(t);
const uidOf = (H: Household) => H.members.find(m => m.id === H.me)?.user_id ?? null;

/** said＝答過的：不是同一筆的換下一筆來問，是同一筆的不被別筆搶走 */
export function findPrimaryTwins(rows: ImportRow[], c: PrimaryCtx, said: ReadonlyMap<string, boolean>, spent: ReadonlySet<string> = new Set()): Map<number, PrimaryTwin> {
  const used = new Set([...c.past.flatMap(p => p.plan && p.ym !== c.ym ? [] : p.refs), ...c.claimed, ...spent]), pairs: { r: ImportRow; t: PrimaryTwin; far: number }[] = [];
  const live = aliveIds(c), me = c.H.me, uid = uidOf(c.H), mine = c.H.entries.filter(e => isMine(e, c.H) && !used.has(e.id));
  const withWho = (e: HEntry) => { const w = e.household_shares.filter(s => s.member_id !== me).map(s => c.H.members.find(m => m.id === s.member_id)?.name).filter(Boolean).join('、'); return w ? `，跟${spaced(w)}一起的` : ''; };
  for (const r of rows) {
    if (!r.amt) continue;
    const amt = r.amt, day = billDate(r, c.ym), post = postDate(r, c.ym), inst = isPart(r.name), book = inst ? post : day;
    const gap = (d: string) => Math.abs(dayNo(d) - dayNo(day)), gapB = (d: string) => Math.min(gap(d), Math.abs(dayNo(d) - dayNo(book)));     // 分期也可能是每期自己記在扣款那天
    /* 沒印第幾期的，可能是前三年同一天刷的：回傳差幾天、隔幾年 */
    const part = partOf(r.name), fx = foreignOf(r.name);
    const back = (d: string) => (inst && !part ? [0, 1, 2, 3] : [0]).map(y => ({ y, d: Math.round(Math.abs(dayNo(day) - dayNo(d) - y * 365.25)) })).reduce((a, x) => (x.d < a.d ? x : a));
    const when = (d: string) => `${back(d).y ? `${d.slice(0, 4)} 年 ` : ''}${md(d)}`, farW = (d: string) => back(d).d + back(d).y / 10;
    const add = (t: Omit<PrimaryTwin, 'key'>, far: number) => {
      const key = `${r.id}|${t.refs.join(',')}`, s = said.get(key);
      if (s !== false) pairs.push({ r, t: { ...t, key }, far: s ? -1 : far });
    };
    /* 這張卡之前匯入過很像的：店名讀得不一樣，或是跨期、帳單又只印一個日期 */
    for (const p of c.past) if (p.card_id === c.cardId && p.kind !== 'pay' && !spent.has(p.id) && p.bill_date === day && p.amount === amt && (p.ym === c.ym || p.post_date === post)) {
      if (partOf(p.raw) && part && partOf(p.raw)!.n !== part.n) continue;                       // 分期的下一期
      const like = alike(p.raw, r.name);
      add({ refs: [p.id], kind: 'seen', place: '', line: `${+p.ym.slice(5)} 月帳單匯入過「${p.title}」${twd(amt)}，也是 ${md(day)}`, sure: like && !(inst && p.ym !== c.ym) }, like ? -.5 : 4);
    }
    const near = mine.filter(e => gapB(e.entry_date) <= 3);
    /** 這一期跟「整筆 ÷ 期數」差幾元；對不上是 null。沒印期數就試常見的。
     *  除不盡的零頭整包擠在第一期或最後一期，那一期最多差「期數」那麼多元，其他期差不到 1 元 */
    const off = (w: number) => { const d = !inst ? [] : (part ? [part.of] : TERMS).filter(n => n > 1).filter(n => Math.abs(w / n - amt) <= (part && part.n > 1 && part.n < part.of ? 1 : n)).map(n => farOff(w, n, amt, part?.n)); return d.length ? Math.min(...d) : null; };
    const whole = (w: number) => off(w) !== null, near1 = (w: number) => (off(w) ?? 0) / 100;           // 同一天兩台都像，先問最接近的
    const wholeX = { sure: false, plan: planKey(r, c.ym) ?? undefined, extra: `這是${part ? `第 ${part.n} 期，共 ${part.of} 期` : '分期'}。是同一筆的話，後面幾期也不會再問。` };
    if (amt < 0) {                                   // 退款：日常可能記成收入，或之前匯入時記成負的
      for (const e of near) if (e.kind === 'out' && e.amount === amt)
        add({ refs: [e.id], kind: 'had', place: `日常「${e.title}」`, line: `日常 ${md(e.entry_date)} 記了退款「${e.title}」${twd(e.amount)}`, sure: gap(e.entry_date) === 0 }, gap(e.entry_date));
      for (const e of near) if (e.kind === 'in' && e.amount === -amt)
        add({ refs: [e.id], kind: 'had', place: `日常「${e.title}」`, line: `日常 ${md(e.entry_date)} 把「${e.title}」記成收入 ${twd(e.amount)}`, sure: false }, gap(e.entry_date));
      continue;
    }
    /* 沒印第幾期、又付過一年的：消費日會被當成今年，跟去年認過的對不上。問一次，之後照今年的認 */
    if (inst && !part) for (const p of c.past) if (p.card_id === c.cardId && p.plan && p.ym < c.ym && p.plan !== planKey(r, c.ym) && p.plan.slice(0, -10) === planKey(r, c.ym)!.slice(0, -10)
      && p.plan.slice(-5) === day.slice(5) && Math.abs(p.amount - amt) <= TERMS[TERMS.length - 1] && !p.refs.some(x => spent.has(x)) && p.refs.every(x => live.has(x)))
      add({ refs: p.refs, kind: p.kind as 'had', trip_id: p.trip_id ?? undefined, place: p.place, line: `${p.ym.slice(0, 4)} 年 ${+p.ym.slice(5)} 月帳單的同一筆分期，算在${spaced(p.place)}`, ...wholeX }, 2 + Math.abs(p.amount - amt) / 100);
    const out = near.filter(e => e.kind === 'out');
    for (const e of mine) if (e.kind === 'out' && e.amount !== amt && back(e.entry_date).d <= 3 && whole(e.amount))
      add({ refs: [e.id], kind: 'had', place: `日常「${e.title}」，整筆記過`, line: `日常 ${when(e.entry_date)} 記過整筆「${e.title}」${twd(e.amount)}`, ...wholeX }, farW(e.entry_date) + near1(e.amount));
    for (const e of out) {
      if (e.amount === amt)
        add({ refs: [e.id], kind: 'had', place: `日常「${e.title}」`, line: `日常 ${md(e.entry_date)} 記了「${e.title}」${withWho(e)}`, sure: gapB(e.entry_date) === 0 }, gapB(e.entry_date));
    }
    /* 一張收據手動拆成兩筆 */
    if (!inst) out.forEach((a, i) => out.slice(i + 1).forEach(b => {
      if (a.entry_date === b.entry_date && gap(a.entry_date) <= 1 && a.amount + b.amount === amt)
        add({ refs: [a.id, b.id], kind: 'had', place: `日常「${a.title}」「${b.title}」`, line: `日常 ${md(a.entry_date)} 記了「${a.title}」${twd(a.amount)} 和「${b.title}」${twd(b.amount)}，加起來一樣`, sure: false }, 5 + gap(a.entry_date));
    }));
    for (const t of c.trips) {
      const m = meIn(t, uid), rate = Number(t.cash_rate_twd) > 0 && Number(t.cash_rate_foreign) > 0 ? Number(t.cash_rate_twd) / Number(t.cash_rate_foreign) : null;
      for (const e of t.expenses) {
        if (e.deleted_at || e.is_sponsor || used.has(e.id) || Math.min(gapB(e.expense_date), back(e.expense_date).d) > 3 || m && e.payer_member_id !== m) continue;      // 別人付的，不是同一筆
        const f = e.foreign_amount === null ? null : Number(e.foreign_amount), w = e.twd_amount === null ? null : Number(e.twd_amount), est = w ?? (f !== null && rate ? f * rate : null);
        /* 先比外幣；帳單沒印外幣才比台幣，匯率不同容許差 8% */
        const same = gapB(e.expense_date) > 3 ? false : fx && f !== null && fx.cur === t.currency ? fx.amt === f : est !== null && (f !== null ? Math.abs(est - amt) / amt <= .08 : Math.round(est) === amt);
        if (!same) {
          /* 外幣記的，台幣常是匯率估的，跟實刷差 8% 內也問；沒印期數就每種常見期數都試 */
          const loose = inst && f !== null && est !== null && (part ? [part.of] : TERMS).some(n => Math.abs(est - amt * n) / (amt * n) <= .08);
          if (back(e.expense_date).d <= 3 && est !== null && (whole(est) || loose))
            add({ refs: [e.id], kind: 'trip', trip_id: t.id, place: `${t.name}「${e.title}」，整筆記過`, line: `旅遊「${t.name}」${when(e.expense_date)} 記過整筆「${e.title}」${w !== null ? twd(w) : ''}`, ...wholeX }, farW(e.expense_date) + near1(est) + (!part && !whole(est) ? .5 : 0));
          continue;
        }
        const px = [...new Set((e.expense_proxy_items ?? []).flatMap(i => i.expense_proxy_names ? [i.expense_proxy_names.name] : []))], exact = f === null || Boolean(fx);
        add({ refs: [e.id], kind: 'trip', trip_id: t.id, place: `${t.name}「${e.title}」`,
          line: `旅遊「${t.name}」${md(e.expense_date)} 記了「${e.title}」${fx && f !== null ? fx.text : w !== null ? twd(w) : ''}${px.length ? `，裡面有幫${spaced(px.join('、'))}代購的` : ''}`,
          sure: exact && gap(e.expense_date) === 0 && e.payment_method !== 'cash',
          ...(w === null && f !== null && f > 0 && canAdd(t, uid) ? { fill: amt, extra: `那筆還沒有台幣，是同一筆就補上 ${twd(amt)}。` } : {}) }, gap(e.expense_date));
      }
    }
    for (const s of c.sts) if (s.card_id === c.cardId) for (const e of s.expenses) {
      if (e.deleted_at || e.is_sponsor || isBilled(e) || used.has(e.id)) continue;
      const w = Number(e.twd_amount), all = w !== amt && back(e.expense_date).d <= 3 && whole(w);
      if (!all && (w !== amt || gapB(e.expense_date) > 3)) continue;
      const own = e.card_id === c.cardId, who = spaced(s.trip_members.find(x => x.id === e.individual_member_id)?.name ?? '家人');
      if (all) add({ refs: [e.id], kind: 'bill', trip_id: s.id, place: `${s.name}「${e.title}」，整筆記過`, line: `${s.name} ${when(e.expense_date)} 記過整筆「${e.title}」${twd(w)}${own ? '' : `，算${who}刷的`}`, ...wholeX }, farW(e.expense_date) + near1(w));
      else add({ refs: [e.id], kind: 'bill', trip_id: s.id, place: `${s.name}「${e.title}」`,
        ...(own ? { line: `${s.name} ${md(e.expense_date)} 記了「${e.title}」，也是正卡刷的`, sure: gap(e.expense_date) === 0 }
          : { line: `${s.name} ${md(e.expense_date)} 記了「${e.title}」，算${who}刷的`, sure: false, extra: `是同一筆的話，照帳單上那樣跟${who}要，不算你的。` }) }, gap(e.expense_date));
    }
  }
  const got = new Map<number, PrimaryTwin>(), taken = new Set<string>();
  for (const { r, t } of pairs.sort((a, b) => a.far - b.far)) {
    if (got.has(r.id) || t.refs.some(x => taken.has(x))) continue;
    got.set(r.id, t); t.refs.forEach(x => taken.add(x));
  }
  return got;
}

/** 刷卡那天正在旅遊、又是那裡的錢，但行程沒有這一筆 */
export function missedOnTrip(rows: ImportRow[], c: PrimaryCtx, skip: ReadonlySet<number>): Map<number, TripBook> {
  const out = new Map<number, TripBook>(), uid = uidOf(c.H);
  for (const r of rows) {
    const fx = foreignOf(r.name), day = billDate(r, c.ym);
    if (skip.has(r.id) || !fx || !r.amt || r.amt < 0) continue;
    const t = c.trips.find(x => canAdd(x, uid) && x.currency === fx.cur && x.start_date <= day && day <= (x.end_date || x.start_date));
    if (t) out.set(r.id, t);
  }
  return out;
}

// ── 每一筆決定好之後 ──────────────────────────────────────────────────────────
/** split 大家一起分／mine 只算我的／no 記進日常 */
export type TripSide = 'split' | 'mine' | 'no';
export interface RowPick { title: string; category: string | null; emoji: string; scope: Scope; off: boolean }
export interface Decided { r: ImportRow; kind: RowKind; twin?: PrimaryTwin; plan?: PrimaryRow; trip?: TripBook; side?: TripSide; pick: RowPick }
/** 使用者這一輪答過的 */
export interface Answers { said: ReadonlyMap<string, boolean>; side: Readonly<Record<number, TripSide>>; picks: Readonly<Record<number, RowPick>> }

export interface PrimaryPlan {
  /** 之前記過、這次不用再記的（含剛剛認出來的） */
  before: Set<number>;
  twins: Map<number, PrimaryTwin>;
  missed: Map<number, TripBook>;
  /** 還沒回答是不是同一筆的 */
  ask: ImportRow[];
  /** 這次要存的每一筆（不含繳款） */
  decided: Decided[];
}
export function planPrimary(rows: ImportRow[], c: PrimaryCtx, a: Answers): PrimaryPlan {
  const old = already(rows, c), rest = rows.filter(r => !old.has(r.id)), plans = knownPlans(rest, c);
  const spent = new Set([...old.values(), ...[...plans.values()].flatMap(p => p.refs)]);
  const twins = findPrimaryTwins(rest.filter(r => !plans.has(r.id)), c, a.said, spent);
  const ask = rest.filter(r => twins.has(r.id) && !a.said.has(twins.get(r.id)!.key));
  const seen = (r: ImportRow) => twins.get(r.id)?.kind === 'seen', before = new Set([...old.keys(), ...rest.filter(seen).map(r => r.id)]), fresh = rest.filter(r => !seen(r));
  const missed = missedOnTrip(fresh, c, new Set([...twins.keys(), ...plans.keys()]));
  const decided = fresh.map((r): Decided => {
    const plan = plans.get(r.id), twin = twins.get(r.id), trip = missed.get(r.id), side = a.side[r.id], g = guess(r.name, c.past, c.H.entries, c.H.categories, c.H.me);
    const pick = a.picks[r.id] ?? { title: cut(titleOf(r.name), 100), category: g?.name ?? null, emoji: g?.emoji ?? '', scope: g?.scope ?? 'personal', off: false };
    if (plan) return { r, kind: plan.kind, plan, pick };
    if (twin) return { r, kind: twin.kind as RowKind, twin, pick };
    if (trip && side && side !== 'no') return { r, kind: 'trip', trip, side, pick };
    return { r, kind: pick.off || !r.amt ? 'skip' : 'daily', pick };                  // 0 元的不記
  });
  return { before, twins, missed, ask, decided };
}

/** 幣號和數字不拆成兩行（窄螢幕會把「$」留在行尾） */
export const glue = (s: string) => s.replace(/([$¥₩€£]) (?=\d)/g, '$1\u00a0');
