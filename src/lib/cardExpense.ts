/* 帳單的「記一筆」：選了哪張卡，就決定記進哪個月、誰付的（固定主卡人）、預設算誰（持卡人）。
   表單本身與旅遊共用 ExpenseFormSheet，這裡只放帳單不一樣的部分。 */
import type { FormState } from '@/components/ExpenseFormSheet';
import type { Card, ExpenseWithSplits, Person, Trip, TripMember, TripWithMembers } from '@/types/database';
import { BILLED, ensureMembers, isBilled, openStatement, primaryOf, subCardsOf, ymOf } from './cards';
import { periodFor } from './statement';

export interface CardBook { cards: Card[]; people: Person[] }

/** 從帳單列表記一筆時還沒有「哪一份帳單」，先用這個頂著，存檔時才照卡和日期決定 */
export const NO_BILL = 'bills';
export const noBill = (): TripWithMembers => ({ id: NO_BILL, kind: 'statement', card_id: null, name: '', currency: 'TWD', start_date: '', end_date: null, trip_members: [] } as unknown as TripWithMembers);

export const cardOf = (b: CardBook, id: string | null | undefined) => b.cards.find(c => c.id === id) ?? null;

/** 這張卡的帳可以算在誰身上：主卡人＋所有副卡持卡人。表單裡一律用通訊錄的編號，
 *  存檔時才換成那份帳單的成員：同一個人在每份帳單的編號不同，存到一半斷線、重開草稿都不能認錯人 */
export function membersFor(trip: TripWithMembers, b: CardBook, cardId: string | null | undefined): TripMember[] {
  const c = cardOf(b, cardId), primary = c ? primaryOf(b.cards, c) : cardOf(b, trip.card_id);
  const have = !primary || primary.id === trip.card_id ? [...trip.trip_members].sort((x, y) => x.sort_order - y.sort_order).map(m => ({ ...m, id: m.person_id ?? m.id })) : [];
  const ids = primary ? [primary, ...subCardsOf(b.cards, primary.id)].map(x => x.holder_person_id) : [];
  const add = [...new Set(ids)].filter(id => id && !have.some(m => m.person_id === id)).flatMap((id, i) => {
    const p = b.people.find(x => x.id === id);
    return p ? [{ id: p.id, trip_id: trip.id, name: p.name, emoji: p.emoji, person_id: p.id, sort_order: have.length + i, linked_profile_id: null, user_id: null, role: null, created_at: '' } as TripMember] : [];
  });
  return [...have, ...add];
}
/** 換到哪張卡都算得到的人，用來認草稿裡的人還在不在 */
export const everyone = (trip: TripWithMembers, b: CardBook) => [...new Set([null, ...b.cards.map(c => c.id)].flatMap(id => membersFor(trip, b, id).map(m => m.id)))];

const memberOf = (ms: TripMember[], person: string | null | undefined) => ms.find(m => person && m.person_id === person)?.id ?? null;

/** 選了一張卡：預設只算持卡人 */
export function pickCard(f: FormState, trip: TripWithMembers, b: CardBook, cardId: string | null): FormState {
  const c = cardOf(b, cardId), ms = membersFor(trip, b, cardId);
  return { ...f, cardId: c?.id ?? null, payer: c && memberOf(ms, primaryOf(b.cards, c).holder_person_id), kind: 'single',
    single: c && memberOf(ms, c.holder_person_id), parts: ms.map(m => m.id), indiv: {}, partsOpen: false, onSpot: false };
}

/** 存好的一筆，把帳單的成員編號換成通訊錄的編號 */
export function asPeople(e: ExpenseWithSplits, trip: TripWithMembers): ExpenseWithSplits {
  const p = (id: string) => trip.trip_members.find(m => m.id === id)?.person_id ?? id;
  return { ...e, payer_member_id: p(e.payer_member_id), individual_member_id: e.individual_member_id && p(e.individual_member_id), expense_splits: e.expense_splits.map(s => ({ ...s, member_id: p(s.member_id) })) };
}

/** 打開既有的一筆。退款在資料庫是負數，畫面上用正數加一句「這是退款」 */
export function fromCardExpense(f: FormState, e: ExpenseWithSplits, trip: TripWithMembers, b: CardBook): FormState {
  const refund = e.is_sponsor && Number(e.twd_amount) < 0, free = e.is_sponsor && !refund;
  const out: FormState = { ...f, cardId: e.card_id, refund, sponsor: free, onSpot: false, twdAmt: f.twdAmt.replace('-', '') };
  const ms = membersFor(trip, b, e.card_id), holder = memberOf(ms, cardOf(b, e.card_id)?.holder_person_id);
  /* 不用還的，分帳存的是主卡人；之後取消「不用還」要回到算持卡人的 */
  if (free) return { ...out, kind: 'single', single: holder };
  if (refund && f.parts.length === 1) return { ...out, kind: 'single', single: f.parts[0] };
  return out;
}

/** 記進哪個月。改既有的一筆時，日期和主卡都沒動就留在原本那份；
 *  跟銀行帳單對過的照帳單的月份放，改日期也不搬走 */
export function billFor(f: FormState, trip: TripWithMembers, b: CardBook, old: ExpenseWithSplits | null): { primary: Card; ym: string; stay: boolean } | null {
  const c = cardOf(b, f.cardId);
  if (!c || !f.date) return null;
  const primary = primaryOf(b.cards, c), here = trip.id !== NO_BILL && trip.card_id === primary.id ? ymOf(trip) : null;
  const ymOfDay = (d: string) => periodFor(primary.statement_day, d).ym;
  if (here && old && (old.expense_date === f.date || isBilled(old) || ymOfDay(old.expense_date) !== here)) return { primary, ym: here, stay: true };
  const ym = ymOfDay(f.date);
  return { primary, ym, stay: ym === here };
}

/** buildRows() 的結果改成帳單的存法 */
export function toCardRows<R extends { row: Record<string, unknown>; splitRows: Record<string, unknown>[] }>(f: FormState, r: R, old: ExpenseWithSplits | null): R {
  const free = f.sponsor && !f.refund, extra = free || Boolean(f.refund), twd = r.row.twd_amount as number | null;
  return {
    ...r,
    row: {
      ...r.row, card_id: f.cardId, foreign_amount: null, foreign_pending: true, exchange_rate: null, twd_from_rate: false,
      twd_amount: twd === null ? null : f.refund ? -Math.abs(twd) : Math.abs(twd),
      payment_method: 'credit_card', payment_label: old && isBilled(old) ? BILLED : null, settled_on_spot: false, is_sponsor: extra, split_fill_currency: 'TWD',
      ...(extra ? { expense_type: 'shared', individual_member_id: null } : {}),
    },
    splitRows: free ? [{ member_id: f.payer, is_participating: true, split_amount: null, split_amount_foreign: null, split_pending: false }] : r.splitRows,
  };
}

/** 找到（或建好）那份帳單，把人換成那份帳單裡的編號 */
export async function placeRows<R extends { row: Record<string, unknown>; splitRows: Record<string, unknown>[] }>(
  r: R, f: FormState, trip: TripWithMembers, b: CardBook, old: ExpenseWithSplits | null,
): Promise<R> {
  const to = billFor(f, trip, b, old);
  if (!to) throw new Error('還沒選哪張卡');
  const st: Trip = to.stay ? trip : (await openStatement(to.primary, to.ym, b.cards, b.people)).st;
  const ms = membersFor(trip, b, f.cardId), personOf = (id: unknown) => ms.find(m => m.id === id)?.person_id ?? null;
  const used = [r.row.payer_member_id, r.row.individual_member_id, ...r.splitRows.map(s => s.member_id)].filter(Boolean);
  const map = await ensureMembers(st, used.map(personOf), b.people);
  const mid = (id: unknown) => {
    if (!id) return null;
    const p = personOf(id), m = p ? map.get(p) : to.stay ? id : null;
    if (!m) throw new Error('這筆帳有人不在通訊錄裡，沒有存');
    return m;
  };
  return {
    ...r,
    row: { ...r.row, ...(to.stay ? {} : { payment_label: null }), trip_id: st.id, payer_member_id: mid(r.row.payer_member_id), individual_member_id: mid(r.row.individual_member_id) },
    splitRows: r.splitRows.map(s => ({ ...s, member_id: mid(s.member_id) })),
  };
}
