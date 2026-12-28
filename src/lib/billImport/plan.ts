/* 讀出來的明細要怎麼記：哪一段是誰的、哪些記過了、哪些旅遊已經算過。全部是純計算，寫入在 write.ts。 */
import { isBilled, primaryOf, ymOf, isClosed, type Statement } from '@/lib/cards';
import type { Card, Expense, Person, Trip, TripMember } from '@/types/database';
import { surelyDifferent } from '@/lib/household/ledger';
import { COUNTED } from '@/lib/statement';
import { fullDate, toSections, type BillMonth, type Ev, type RowEv, type Section } from './engine';

export interface ImportRow extends RowEv { id: number }
export interface ImportSection extends Omit<Section, 'rows'> {
  rows: ImportRow[];
  /** 這一段出現過的末四碼 */
  codes: string[];
  /** 通訊錄的人；`new:名字` ＝ 按下匯入時才加進通訊錄；空字串＝還不知道 */
  who: string;
  /** 這次要不要記 */
  on: boolean;
}
export const NEW = 'new:';
export const ymText = (b: BillMonth) => `${b.y}-${String(b.m).padStart(2, '0')}`;
export const bmOf = (ym: string): BillMonth => ({ y: +ym.slice(0, 4), m: +ym.slice(5, 7) });
export const sumOf = (s: { rows: { amt: number | null }[] }) => s.rows.reduce((a, r) => a + (r.amt ?? 0), 0);
/** 離小計還差多少；沒有小計回 null */
export const gapOf = (s: ImportSection) => s.sub === null ? null : Math.round(s.sub - sumOf(s));
/** 這一筆要請人看一下 */
export const needsLook = (s: ImportSection, r: ImportRow) =>
  r.amt === null || Boolean(r.badDate) || (Boolean(r.unsure) && (r.alt !== undefined || gapOf(s) !== 0));

/** 這份帳單是哪張主卡的。認得出末四碼就用它；認不出來回空字串，要問。
 *  只登記一張主卡也要問：家人的主卡帳單也會在這支手機上匯入，猜錯的話家人的附卡消費會變成要還你。
 *  問過一次、記進去之後附卡的末四碼就登記了，下個月認得就不再問；帳單上沒有末四碼的每次都要問 */
export function guessPrimary(ev: Ev[], cards: Card[], hint: string | null): string {
  const codes = ev.flatMap(e => e.t === 'row' && e.last4 ? [e.last4] : []);
  const hit = codes.map(c => cards.find(x => x.last4 === c)).find(Boolean);
  if (hit) return primaryOf(cards, hit).id;
  if (hint && cards.some(c => c.id === hint && !c.parent_card_id)) return hint;
  return '';
}

/** 切段、認人。貼上的文字可能沒有小計，好幾張卡混在一起，那就照卡分開 */
export function toImport(ev: Ev[], cards: Card[], primaryId: string, old: ImportSection[] = []): ImportSection[] {
  const primary = cards.find(c => c.id === primaryId);
  const fam = cards.filter(c => c.id === primaryId || c.parent_card_id === primaryId);
  const byCode = (code: string) => fam.find(c => c.last4 === code);
  let id = 0;
  return splitShared(toSections(ev).flatMap((s): Section[] => {
    if (s.kind) return [s];
    const g = new Map<string, RowEv[]>();
    for (const r of s.rows) { const c = byCode(r.last4), k = c ? (c.id === primaryId ? '正卡' : c.holder_person_id ?? '') : r.last4; g.set(k, [...g.get(k) ?? [], r]); }
    return [...g].map(([k, rows]) => ({ kind: k === '正卡' ? '正卡' : '附卡', holder: '', sub: null, rows }));
  }).filter(s => s.rows.length || s.sub).map(s => {
    const codes = [...new Set(s.rows.map(r => r.last4).filter(Boolean))];
    const subs = codes.map(byCode).filter(c => c && c.id !== primaryId), known = new Set(subs.map(c => c!.holder_person_id)).size > 1 ? undefined : subs[0];
    const main = s.kind === '正卡';
    const before = old.find(o => o.codes.some(c => codes.includes(c)));   // 補截圖後重算，前面答過的不再問
    return { ...s, holder: s.holder.replace(/[0Oo〇○]+/g, 'O'), codes, rows: s.rows.map(r => ({ ...r, id: id++ })), on: !main && (before?.on ?? true),
      sub: s.sub ?? before?.sub ?? null, who: main ? primary?.holder_person_id ?? '' : before?.who || known?.holder_person_id || '' };
  }), cards, primaryId);
}

/** 有的帳單好幾個人的附卡共用一個小計。整段對得上小計之後，照末四碼登記的持卡人拆開，才不會全算到第一個人頭上 */
export function splitShared(secs: ImportSection[], cards: Card[], primaryId: string): ImportSection[] {
  const ownerOf = (code: string) => { const c = cards.find(x => x.last4 === code && (x.id === primaryId || x.parent_card_id === primaryId)); return c?.id === primaryId ? '正卡' : c?.holder_person_id ?? ''; };
  return secs.flatMap(s => {
    if (s.kind === '正卡' || new Set(s.codes.map(ownerOf).filter(Boolean)).size < 2 || gapOf(s) !== 0 || s.rows.some(r => needsLook(s, r))) return [s];
    const g = new Map<string, ImportRow[]>();
    for (const r of s.rows) { const k = ownerOf(r.last4) || NEW + r.last4; g.set(k, [...g.get(k) ?? [], r]); }
    return [...g].map(([k, rows]): ImportSection => ({
      ...s, rows, holder: '', sub: sumOf({ rows }), codes: [...new Set(rows.map(r => r.last4).filter(Boolean))],
      kind: k === '正卡' ? '正卡' : '附卡', on: s.on && k !== '正卡',
      who: k === '正卡' ? cards.find(c => c.id === primaryId)?.holder_person_id ?? '' : k.startsWith(NEW) ? '' : k,
    }));
  });
}

/** 這一段的某一筆算在哪張副卡上。還沒登記過的回 null（按下匯入時會加一張） */
export function cardFor(s: Pick<ImportSection, 'who'>, last4: string, cards: Card[], primaryId: string): Card | null {
  const subs = cards.filter(c => c.parent_card_id === primaryId);
  if (last4) return subs.find(c => c.last4 === last4) ?? null;
  return subs.find(c => c.holder_person_id === s.who) ?? null;
}

export type Mark = { kind: 'dup'; ym: string; expenseId: string } | { kind: 'move'; expenseId: string };
/** 記過的：同一張卡（或同一個人的別張卡，手動記的人常選錯卡、沒填末四碼）、同一天、同金額算同一筆，一筆只抵一筆。
 *  記在別的月份的（手動記的照消費日放）要搬過來；那個月結算過就不動它，當成記過。
 *  別的月份已經跟帳單對過的不算：那是另一期帳單上的另一筆（例如分期每期都印原本的消費日），搬走會讓那個月少一筆。 */
export function markRows(secs: ImportSection[], ym: string, cards: Card[], primaryId: string, sts: Statement[]): Map<number, Mark> {
  const pool = sts.filter(s => s.card_id === primaryId)
    .sort((a, b) => Number(ymOf(b) === ym) - Number(ymOf(a) === ym))   // 先抵同一個月的
    .flatMap(s => s.expenses.map(e => ({ e, here: ymOf(s) === ym, closed: isClosed(s), ym: ymOf(s) })))
    .filter(p => p.here || !isBilled(p.e));
  const out = new Map<number, Mark>();
  const holder = (id: string | null) => cards.find(c => c.id === id)?.holder_person_id, last4 = (id: string | null) => cards.find(c => c.id === id)?.last4;
  for (const exact of [true, false]) for (const s of secs) if (s.on) for (const r of s.rows) {
    if (out.has(r.id)) continue;
    const c = cardFor(s, r.last4, cards, primaryId), date = fullDate(r.date, bmOf(ym));
    const i = pool.findIndex(p => (exact ? p.e.card_id === c?.id : p.e.card_id !== primaryId && holder(p.e.card_id) === s.who && (!isBilled(p.e) || !r.last4 || !last4(p.e.card_id))) && p.e.expense_date === date && Number(p.e.twd_amount) === r.amt);
    if (i < 0) continue;
    const [p] = pool.splice(i, 1);
    out.set(r.id, p.here || p.closed ? { kind: 'dup', ym: p.ym, expenseId: p.e.id } : { kind: 'move', expenseId: p.e.id });
  }
  return out;
}

/** 跟別的月份匯入過的一模一樣的有幾筆（同一份帳單選錯月份再匯入一次時會很多）。照樣記，只提醒 */
export function importedElsewhere(secs: ImportSection[], ym: string, cards: Card[], primaryId: string, sts: Statement[]): { ym: string; n: number } | null {
  const rows = secs.flatMap(s => s.on ? s.rows.map(r => `${s.who}|${fullDate(r.date, bmOf(ym))}|${r.amt}`) : []);
  const best = sts.filter(s => s.card_id === primaryId && ymOf(s) !== ym).map(s => {
    const left = rows.slice();
    const n = s.expenses.filter(e => { if (!isBilled(e)) return false; const i = left.indexOf(`${cards.find(c => c.id === e.card_id)?.holder_person_id}|${e.expense_date}|${Number(e.twd_amount)}`); if (i < 0) return false; left.splice(i, 1); return true; }).length;
    return { ym: ymOf(s), n };
  }).sort((a, b) => b.n - a.n)[0];
  return best?.n ? best : null;
}

// ── 旅遊或日常已經記過的 ──────────────────────────────────────────────────────
export type TripWithBook = Pick<Trip, 'id' | 'name' | 'owner_member_id' | 'cash_rate_twd' | 'cash_rate_foreign'> & { trip_members: TripMember[]; expenses: Expense[] };
/** 日常那本帳。每筆都是台幣整數；shares＝每個人該出多少 */
export interface DailyBook {
  /** 我是哪一位 */
  me: string | null;
  members: { id: string; name: string; person_id: string | null }[];
  entries: { id: string; date: string; title: string; amount: number; payer: string; shares: Record<string, number> }[];
}
export const NO_DAILY: DailyBook = { me: null, members: [], entries: [] };
export type Place = '旅遊' | '日常';
export interface Twin {
  /** 那邊那一筆的編號 */
  id: string;
  place: Place;
  /** 在哪裡：「釜山」或 日常 */
  where: string;
  title: string; date: string; payer: string;
  /** 日常才有：那一筆要他出多少 */
  owes?: number;
  /** 認不出那邊付的人是不是主卡人（名字不同、又沒連到通訊錄） */
  unsure?: boolean;
}
/** 寫在帳單那一筆的備註，之後看得出為什麼不用還 */
export const countedNote = (t: Pick<Twin, 'place' | 'where'>) => `${t.place === '旅遊' ? t.place : ''}${t.where}${COUNTED}`;
export interface Twins {
  /** 那邊記的是持卡人（主卡）付的：同一筆的話，家人已經在那邊還了，這裡再要就是多收一次。
   *  認不出是不是他付的也放這裡問：漏問會跟家人要兩次錢，多問只是多按一下 */
  ask: Map<number, Twin>;
  /** 那邊確定是別人付的：照常匯入，提醒去看那筆 */
  other: Map<number, Twin>;
  /** 日期相近、但旅遊那筆算不出台幣，沒辦法比 */
  unknown: number;
}
/** 說過是不是同一筆：帳單第幾筆＋那邊哪一筆 */
export const pairKey = (row: number, twin: string) => `${row}|${twin}`;
const dayNo = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;

/** 附卡的消費，旅遊或日常是不是已經記過。日期差 3 天內、一對一；都是台幣要一樣，旅遊是外幣容許差 8%。
 *  me＝主卡持卡人（錢要還給誰），self＝登入的人（家人的主卡也會在這裡匯入，兩個可能不同人；還不知道就只認通訊錄和名字）
 *  said＝答過的：不是同一筆的換下一筆來問，是同一筆的不被別筆搶走 */
export function findTwins(secs: ImportSection[], ym: string, me: string, people: Person[], trips: TripWithBook[], skip: Map<number, Mark>,
  daily: DailyBook = NO_DAILY, self: string | null = null, said: ReadonlyMap<string, boolean> = new Map()): Twins {
  const out: Twins = { ask: new Map(), other: new Map(), unknown: 0 };
  const nameOf = (id: string) => id.startsWith(NEW) ? id.slice(NEW.length) : people.find(p => p.id === id)?.name ?? '';
  type Who = { id: string; name: string; person_id: string | null };
  const isPerson = (mine: string | null, m: Who | undefined, id: string) => Boolean(m) && (m!.person_id ? m!.person_id === id
    : id === self && mine ? mine === m!.id : m!.name === nameOf(id));
  type Entry = { id: string; place: Place; where: string; mine: string | null; members: Who[]; title: string; date: string; payer: string | null; twd: number | null; foreign: boolean; shares?: Record<string, number> };
  const book: Entry[] = trips.flatMap(t => t.expenses.filter(e => !e.deleted_at && !e.is_sponsor).map((e): Entry => {
    const rate = Number(t.cash_rate_twd) > 0 && Number(t.cash_rate_foreign) > 0 ? Number(t.cash_rate_twd) / Number(t.cash_rate_foreign) : null;
    const twd = e.twd_amount !== null ? Number(e.twd_amount) : e.foreign_amount !== null && rate !== null ? Number(e.foreign_amount) * rate : null;
    return { id: e.id, place: '旅遊', where: `「${t.name}」`, mine: t.owner_member_id, members: t.trip_members, title: e.title, date: e.expense_date, payer: e.payer_member_id, twd, foreign: e.foreign_amount !== null };
  }));
  for (const e of daily.entries) book.push({ id: e.id, place: '日常', where: '日常', mine: daily.me, members: daily.members, title: e.title, date: e.date, payer: e.payer, twd: e.amount, foreign: false, shares: e.shares });
  const pairs: { r: ImportRow; who: string; k: number; first: number; far: number }[] = [], near = new Set<number>();
  const payerOf = (b: Entry) => b.members.find(m => m.id === b.payer);
  const byHolder = (b: Entry) => isPerson(b.mine, payerOf(b), me);
  const holder = { person: me, name: nameOf(me), me: self ? me === self : undefined };
  const maybeHolder = (b: Entry) => { const p = payerOf(b); return !p || !surelyDifferent({ person: p.person_id, name: p.name, me: b.mine ? p.id === b.mine : undefined }, holder); };
  for (const s of secs) if (s.on && s.who !== me) for (const r of s.rows) {
    if (skip.has(r.id) || r.amt === null || r.amt <= 0) continue;
    const day = dayNo(fullDate(r.date, bmOf(ym)));
    book.forEach((b, k) => {
      const days = Math.abs(dayNo(b.date) - day);
      if (days > 3) return;
      if (b.twd === null) { near.add(k); return; }
      const off = Math.abs(b.twd - r.amt!) / r.amt!;
      if (b.foreign ? off <= 0.08 : Math.round(b.twd) === r.amt) {
        const yes = said.get(pairKey(r.id, b.id));
        /* 主卡人付的先配：排在別人付的後面就不會問到，家人會被多要一次 */
        if (yes !== false) pairs.push({ r, who: s.who, k, first: yes ? 0 : byHolder(b) ? 1 : maybeHolder(b) ? 2 : 3, far: off * 100 + days });
      }
    });
  }
  out.unknown = near.size;
  const used = new Set<number>(), done = new Set<number>();
  for (const { r, who, k } of pairs.sort((a, b) => a.first - b.first || a.far - b.far)) {
    if (used.has(k) || done.has(r.id)) continue;
    used.add(k); done.add(r.id);
    const b = book[k], payer = payerOf(b);
    if (isPerson(b.mine, payer, who)) continue;                  // 那邊記的就是他自己付的：兩邊各算各的，剛好對
    const twin: Twin = { id: b.id, place: b.place, where: b.where, title: b.title, date: b.date, payer: payer?.name ?? '' };
    if (b.shares) twin.owes = b.shares[b.members.find(m => isPerson(b.mine, m, who))?.id ?? ''] ?? 0;
    const sure = byHolder(b);
    if (!sure && maybeHolder(b)) twin.unsure = true;
    (sure || twin.unsure ? out.ask : out.other).set(r.id, twin);
  }
  return out;
}
