/* 讀出來的明細要怎麼記：哪一段是誰的、哪些記過了、哪些旅遊已經算過。全部是純計算，寫入在 write.ts。 */
import { primaryOf, ymOf, isClosed, type Statement } from '@/lib/cards';
import type { Card, Expense, Person, Trip, TripMember } from '@/types/database';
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

/** 這份帳單是哪張主卡的。認得出末四碼就用它；只有一張主卡就是那張；都不是回空字串，要問 */
export function guessPrimary(ev: Ev[], cards: Card[], hint: string | null): string {
  const codes = ev.flatMap(e => e.t === 'row' && e.last4 ? [e.last4] : []);
  const hit = codes.map(c => cards.find(x => x.last4 === c)).find(Boolean);
  if (hit) return primaryOf(cards, hit).id;
  if (hint && cards.some(c => c.id === hint && !c.parent_card_id)) return hint;
  const ps = cards.filter(c => !c.parent_card_id);
  return ps.length === 1 ? ps[0].id : '';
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

/** 匯入記的帳，id 是第 8 版的 uuid（一般手動記的是第 4 版），之後才分得出是帳單上來的還是手動記的 */
export const importId = () => { const u = crypto.randomUUID(); return `${u.slice(0, 14)}8${u.slice(15)}`; };
export const isImported = (id: string) => /^.{14}8/.test(id) && id.length === 36;

export type Mark = { kind: 'dup'; ym: string } | { kind: 'move'; expenseId: string };
/** 記過的：同一張卡（或同一個人的別張卡，手動記的人常選錯卡、沒填末四碼）、同一天、同金額算同一筆，一筆只抵一筆。
 *  記在別的月份的（手動記的照消費日放）要搬過來；那個月結算過就不動它，當成記過。
 *  別的月份的帳單匯入進來的不算：那是另一期帳單上的另一筆，搬走會讓那個月少一筆。 */
export function markRows(secs: ImportSection[], ym: string, cards: Card[], primaryId: string, sts: Statement[]): Map<number, Mark> {
  const pool = sts.filter(s => s.card_id === primaryId)
    .sort((a, b) => Number(ymOf(b) === ym) - Number(ymOf(a) === ym))   // 先抵同一個月的
    .flatMap(s => s.expenses.map(e => ({ e, here: ymOf(s) === ym, closed: isClosed(s), ym: ymOf(s) })))
    .filter(p => p.here || !isImported(p.e.id));
  const out = new Map<number, Mark>();
  const holder = (id: string | null) => cards.find(c => c.id === id)?.holder_person_id;
  for (const exact of [true, false]) for (const s of secs) if (s.on) for (const r of s.rows) {
    if (out.has(r.id)) continue;
    const c = cardFor(s, r.last4, cards, primaryId), date = fullDate(r.date, bmOf(ym));
    const i = pool.findIndex(p => (exact ? p.e.card_id === c?.id : p.e.card_id !== primaryId && holder(p.e.card_id) === s.who) && p.e.expense_date === date && Number(p.e.twd_amount) === r.amt);
    if (i < 0) continue;
    const [p] = pool.splice(i, 1);
    out.set(r.id, p.here || p.closed ? { kind: 'dup', ym: p.ym } : { kind: 'move', expenseId: p.e.id });
  }
  return out;
}

/** 跟別的月份匯入過的一模一樣的有幾筆（同一份帳單選錯月份再匯入一次時會很多）。照樣記，只提醒 */
export function importedElsewhere(secs: ImportSection[], ym: string, cards: Card[], primaryId: string, sts: Statement[]): { ym: string; n: number } | null {
  const rows = secs.flatMap(s => s.on ? s.rows.map(r => `${s.who}|${fullDate(r.date, bmOf(ym))}|${r.amt}`) : []);
  const best = sts.filter(s => s.card_id === primaryId && ymOf(s) !== ym).map(s => {
    const left = rows.slice();
    const n = s.expenses.filter(e => { if (!isImported(e.id)) return false; const i = left.indexOf(`${cards.find(c => c.id === e.card_id)?.holder_person_id}|${e.expense_date}|${Number(e.twd_amount)}`); if (i < 0) return false; left.splice(i, 1); return true; }).length;
    return { ym: ymOf(s), n };
  }).sort((a, b) => b.n - a.n)[0];
  return best?.n ? best : null;
}

// ── 旅遊已經記過的 ────────────────────────────────────────────────────────────
export type TripWithBook = Pick<Trip, 'id' | 'name' | 'owner_member_id' | 'cash_rate_twd' | 'cash_rate_foreign'> & { trip_members: TripMember[]; expenses: Expense[] };
export interface Twin { trip: string; title: string; date: string; payer: string }
export interface Twins {
  /** 旅遊記「你付的」：同一筆的話，家人已經在旅遊那邊還了，這裡再要就是多收一次 */
  ask: Map<number, Twin>;
  /** 旅遊記別人付的：照常匯入，提醒去看旅遊那筆 */
  other: Map<number, Twin>;
  /** 日期相近、但旅遊那筆算不出台幣，沒辦法比 */
  unknown: number;
}
const dayNo = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;

/** 附卡的消費，旅遊那邊是不是已經記過。日期差 3 天內、一對一；都是台幣要一樣，旅遊是外幣容許差 8% */
export function findTwins(secs: ImportSection[], ym: string, me: string, people: Person[], trips: TripWithBook[], skip: Map<number, Mark>): Twins {
  const out: Twins = { ask: new Map(), other: new Map(), unknown: 0 };
  const nameOf = (id: string) => id.startsWith(NEW) ? id.slice(NEW.length) : people.find(p => p.id === id)?.name ?? '';
  const isPerson = (t: TripWithBook, m: TripMember | undefined, id: string) => Boolean(m) && (m!.person_id ? m!.person_id === id
    : id === me && t.owner_member_id ? t.owner_member_id === m!.id : m!.name === nameOf(id));
  const book = trips.flatMap(t => t.expenses.filter(e => !e.deleted_at && !e.is_sponsor).map(e => {
    const rate = Number(t.cash_rate_twd) > 0 && Number(t.cash_rate_foreign) > 0 ? Number(t.cash_rate_twd) / Number(t.cash_rate_foreign) : null;
    const twd = e.twd_amount !== null ? Number(e.twd_amount) : e.foreign_amount !== null && rate !== null ? Number(e.foreign_amount) * rate : null;
    return { t, e, twd, foreign: e.foreign_amount !== null };
  }));
  const pairs: { r: ImportRow; who: string; k: number; far: number }[] = [], near = new Set<number>();
  for (const s of secs) if (s.on && s.who !== me) for (const r of s.rows) {
    if (skip.has(r.id) || r.amt === null || r.amt <= 0) continue;
    const day = dayNo(fullDate(r.date, bmOf(ym)));
    book.forEach((b, k) => {
      const days = Math.abs(dayNo(b.e.expense_date) - day);
      if (days > 3) return;
      if (b.twd === null) { near.add(k); return; }
      const off = Math.abs(b.twd - r.amt!) / r.amt!;
      if (b.foreign ? off <= 0.08 : Math.round(b.twd) === r.amt) pairs.push({ r, who: s.who, k, far: off * 100 + days });
    });
  }
  out.unknown = near.size;
  const used = new Set<number>(), done = new Set<number>();
  for (const { r, who, k } of pairs.sort((a, b) => a.far - b.far)) {
    if (used.has(k) || done.has(r.id)) continue;
    used.add(k); done.add(r.id);
    const { t, e } = book[k], payer = t.trip_members.find(m => m.id === e.payer_member_id);
    if (isPerson(t, payer, who)) continue;                       // 旅遊記的就是他自己付的：兩邊各算各的，剛好對
    const twin: Twin = { trip: t.name, title: e.title, date: e.expense_date, payer: payer?.name ?? '' };
    (isPerson(t, payer, me) ? out.ask : out.other).set(r.id, twin);
  }
  return out;
}
