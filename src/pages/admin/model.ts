/* 後台把快照整理成畫面要的形狀。旅遊、副卡帳單、日常在這裡就分開，
   之後的畫面各拿各的，不會混在同一個列表。 */
import { describeAudit, namesFromAudit, type AuditRow } from '@/lib/admin/audit';
import { bookKind, buildTrips, type BookKind, type ModelTrip } from '@/lib/admin/model';
import type { AdminTrip, AdminUser, DailyEntry, DeletedExpense, Extras, House, Snapshot } from './data';

export type Book = ModelTrip<AdminTrip>;

export interface Model {
  snap: Snapshot;
  /** 全部帳本，不分種類 */
  books: Book[];
  byKind: Record<BookKind, Book[]>;
  bookById: Map<string, Book>;
  deletedByBook: Map<string, DeletedExpense[]>;
  cardById: Map<string, Extras['cards'][number]>;
  userById: Map<string, AdminUser>;
  /** 日常。空的＝資料庫還沒更新 */
  houses: House[] | null;
  userName: (id: string | null | undefined) => string;
  knownUser: (id: string) => boolean;
}

export const kindOf = (b: Book) => bookKind(b.trip.kind);

export function buildModel(snap: Snapshot, extras?: Extras, houses: House[] | null = null): Model {
  const books = buildTrips<AdminTrip>(snap.trips ?? [], snap.expenses ?? [], snap.settlements ?? []);
  const byKind: Model['byKind'] = { trip: [], card: [], home: [] };
  for (const b of books) byKind[kindOf(b)].push(b);
  const deletedByBook = new Map<string, DeletedExpense[]>();
  for (const e of extras?.deleted_expenses ?? [])
    deletedByBook.set(e.trip_id, [...(deletedByBook.get(e.trip_id) ?? []), e]);
  const userById = new Map((snap.users ?? []).map(u => [u.id, u]));
  return {
    snap, books, byKind, deletedByBook, userById, houses,
    bookById: new Map(books.map(b => [b.trip.id, b])),
    cardById: new Map((extras?.cards ?? []).map(c => [c.id, c])),
    userName: id => {
      if (!id) return '系統';
      const u = userById.get(id);
      return u?.display_name || u?.email || '（不明帳號）';
    },
    knownUser: id => userById.has(id),
  };
}

/** 這個人的日常：只有跟他有關的（付的人、要分的人），跟他自己手機上看到的一樣；刪掉的另外放 */
export function dailyOf(model: Model, userId: string): { house: House; me: string; live: DailyEntry[]; gone: DailyEntry[] } | null {
  for (const house of model.houses ?? []) {
    const me = house.members.find(m => m.user_id === userId)?.id;
    if (!me) continue;
    const mine = house.entries.filter(e => e.household_shares.some(s => s.member_id === me));
    return { house, me, live: mine.filter(e => !e.deleted_at),
      gone: mine.filter(e => e.deleted_at).sort((a, b) => b.deleted_at!.localeCompare(a.deleted_at!)) };
  }
  return null;
}

/** 哪一本帳：旅遊寫「旅遊「名古屋」」，帳單與家用本來就叫「12 月帳單」 */
export function whereOf(model: Model, id: string | null, fallback?: string | null): string {
  if (!id) return '';
  const b = model.bookById.get(id);
  if (!b) return fallback ? `「${fallback}」（已刪除）` : '已刪除的行程';
  return kindOf(b) === 'trip' ? `旅遊「${b.trip.name}」` : b.trip.name;
}

export function auditEntries(model: Model, rows: AuditRow[] | undefined) {
  const extra = namesFromAudit(rows ?? []);
  const member = new Map<string, string>(), expense = new Map<string, string>();
  for (const b of model.books) for (const m of b.members) member.set(m.id, m.name);
  for (const e of model.snap.expenses ?? []) expense.set(e.id, e.title);
  for (const list of model.deletedByBook.values()) for (const e of list) expense.set(e.id, e.title);
  const tripName = (id: string) => model.bookById.get(id)?.trip.name ?? extra.trip.get(id) ?? null;
  return {
    tripName,
    entries: describeAudit(rows ?? [], {
      memberName: id => member.get(id) ?? extra.member.get(id) ?? '（已刪除的成員）',
      expenseTitle: id => expense.get(id) ?? extra.expense.get(id) ?? null,
      tripName,
      currencyOf: id => (id && model.bookById.get(id)?.trip.currency) || '外幣',
    }),
  };
}
