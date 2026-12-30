/* Phase 2 A：通訊錄（people）、卡片（cards）、帳單（kind='statement' 的 trips）的讀寫。
 *
 * 三個畫面（通訊錄／卡片管理／帳單）與記一筆共用這一份，不要在畫面裡各寫一套。
 * - 月份怎麼算在 `statement.ts`，這裡只管資料。
 * - 每個 DELETE 都比對實際影響列數（帳務鐵律）。
 * - 帳單的成員一定存 `person_id`：同一個人在每個月、每張卡之間靠它對得起來。
 */
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { deriveDisplayStatus } from './deriveStatus';
import { fetchSelfPerson } from './self';
import { settlementView } from './settlementView';
import { settleTrip, tripSummary } from './summary';
import { billName, periodFor, periodOfYm, ymOfStatementEnd } from './statement';
import type { Expense, Card, ExpenseWithSplits, Person, SettlementItem, Trip, TripMember } from '@/types/database';

type BillSettlement = { status: string; created_at: string; settlement_items: SettlementItem[] };
export type Statement = Trip & { trip_members: TripMember[]; expenses: ExpenseWithSplits[]; settlements?: BillSettlement[] };

const db = () => supabase;
const check = <T>(r: { data: T; error: unknown }): NonNullable<T> => {
  if (r.error) throw r.error;
  return r.data as NonNullable<T>;
};
/** 刪除一定要看影響列數：權限擋下來時，資料庫回的是「成功、0 列」 */
function expectRows(got: unknown[] | null, want: number, what: string) {
  if ((got ?? []).length !== want) throw new Error(`${what}沒有生效（影響 ${(got ?? []).length} 列，應該是 ${want}）`);
}
async function userId(): Promise<string> {
  const { data: { user } } = await db().auth.getUser();
  if (!user) throw new Error('未登入');
  return user.id;
}

// ── 讀 ────────────────────────────────────────────────────────────────────────
export async function fetchPeople(): Promise<Person[]> {
  const rows = check(await db().from('people').select('*')) as Person[];
  /* 順序固定：沒有 emoji 的人用「第幾位」決定底色，順序會變的話顏色就會跳 */
  return [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}
export async function fetchCards(): Promise<Card[]> {
  const rows = check(await db().from('cards').select('*')) as Card[];
  return [...rows].sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}
export async function fetchStatements(cardId?: string): Promise<Statement[]> {
  const uid = await userId();
  let q = db().from('trips')
    .select('*, trip_members!trip_members_trip_id_fkey(*), expenses(*, expense_splits(*)), settlements(status, created_at, settlement_items(*))')
    .eq('kind', 'statement').eq('owner_id', uid)
    .is('expenses.deleted_at', null);
  if (cardId) q = q.eq('card_id', cardId);
  const rows = check(await q) as Statement[];
  return [...rows].sort((a, b) => b.end_date.localeCompare(a.end_date));
}

export const usePeople = () => useQuery({ queryKey: ['people'], queryFn: fetchPeople });
export const useCards = () => useQuery({ queryKey: ['cards'], queryFn: fetchCards });
export const useStatements = (enabled = true) => useQuery({ queryKey: ['statements'], queryFn: () => fetchStatements(), enabled });
/** 每一期帳單在「還沒結的帳」那邊還差多少：in＝還要收、out＝多收了要退。逐人分開算，一個欠一個多付不能互抵成還清。
 *  帳單標過付清、重算後差額歸日常管，只看帳單會以為還清了。這支只讀，不會替人建立日常的帳本 */
export interface BillLeft { in: number; out: number }
export const useBillLeft = () => useQuery({
  queryKey: ['bill-left'],
  queryFn: async (): Promise<Record<string, BillLeft>> => {
    const { data, error } = await supabase.rpc('household_trip_dues' as never), by: Record<string, BillLeft> = {};
    if (error) throw error;
    for (const d of (Array.isArray(data) ? data : []) as { trip_id: string; left: number | null }[]) {
      if (!d.left) continue;
      const x = by[d.trip_id] ??= { in: 0, out: 0 };
      if (d.left > 0) x.in += d.left; else x.out -= d.left;
    }
    return by;
  },
});
/** 通訊錄副標「N 趟旅遊」用。只要人，不要帳 */
export const useTripPeople = () => useQuery({
  queryKey: ['trip-people'],
  queryFn: async () => check(await db().from('trips')
    .select('id, trip_members!trip_members_trip_id_fkey(person_id, name)')
    .eq('kind', 'trip').eq('owner_id', await userId())) as unknown as
    { id: string; trip_members: { person_id: string | null; name: string }[] }[],
});

/** 匯入時比對「旅遊是不是已經記過這一筆」用 */
export async function fetchTripBooks(): Promise<(Trip & { trip_members: TripMember[]; expenses: ExpenseWithSplits[] })[]> {
  return check(await db().from('trips')
    .select('*, trip_members!trip_members_trip_id_fkey(*), expenses(*)')
    .eq('kind', 'trip').eq('owner_id', await userId()).is('expenses.deleted_at', null)) as (Trip & { trip_members: TripMember[]; expenses: ExpenseWithSplits[] })[];
}

/* 帳單從兩個地方點得進去（設定的「帳單」、首頁的「帳單」分段），記下從哪來，返回才回得到原處。
   不能用瀏覽器的上一頁：分享、記一筆都會在中間多一層。 */
const BACK = 'tripay:bills-from';
export const markBillsFrom = (path: '/bills' | '/?tab=bill') => { try { sessionStorage.setItem(BACK, path); } catch { /* 存不了就回首頁 */ } };
export const billsBack = () => { try { return sessionStorage.getItem(BACK) ?? '/?tab=bill'; } catch { return '/?tab=bill'; } };

/** 改了卡片或帳單之後要重讀的東西 */
export function refreshCards(qc: QueryClient) {
  for (const k of ['cards', 'statements', 'people', 'trip', 'expenses', 'expense', 'trip-books']) qc.invalidateQueries({ queryKey: [k] });
}

// ── 純計算 ────────────────────────────────────────────────────────────────────
export const primaryCards = (cards: Card[]) => cards.filter(c => !c.parent_card_id);
export const subCardsOf = (cards: Card[], id: string) => cards.filter(c => c.parent_card_id === id);
export const primaryOf = (cards: Card[], c: Card): Card => cards.find(x => x.id === c.parent_card_id) ?? c;
/** 結算過（含封存）的月份，錢可能已經收了，不自動改它 */
export const isClosed = (s: Pick<Trip, 'status'>) => s.status === 'settled' || s.status === 'archived';
/** 跟銀行帳單對過的帳（匯入的，或手動記過、匯入時對上的）。它留在那一期帳單，不再依消費日搬動。
 *  記在 payment_label：帳單的帳不選支付方式，這欄本來就空著 */
export const BILLED = '帳單';
export const isBilled = (e: Pick<Expense, 'payment_label'>) => e.payment_label === BILLED;
export const ymOf = (s: Pick<Trip, 'end_date'>) => ymOfStatementEnd(s.end_date);

/** 帳單列表的一列：這個月總共多少、誰還要還多少。
 *  淨額原封不動用結算那一支；結算過的照結算時存下來的金額，已經收到的那幾筆不再列。 */
export function billRow(st: Statement) {
  const S = tripSummary(st, st.expenses, deriveDisplayStatus(st));
  const done = [...st.settlements ?? []].filter(x => x.status === 'confirmed')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const view = settlementView(st.status, done?.settlement_items, settleTrip(S, st.expenses, st), st.trip_members.map(m => m.id));
  const owe = { ...view.net };
  if (view.frozen) for (const i of done.settlement_items) if (i.is_cleared) owe[i.from_member_id] += i.amount;
  const owes = [...st.trip_members].sort((a, b) => a.sort_order - b.sort_order)
    .filter(m => Math.round(owe[m.id]) < 0).map(m => ({ member: m, amount: -owe[m.id] }));
  return { count: st.expenses.length, total: S.total, pending: S.unsettledList.length, owes,
    /* 結算之後帳又變了，付過的就不等於現在該付的，不能說還清了 */
    changed: view.frozen && !owes.length && view.stale, cleared: view.frozen && !owes.length && !view.stale };
}

/** 刪除框要講清楚會少掉什麼 */
export function cardDeleteStats(c: Card, cards: Card[], sts: Statement[]) {
  if (!c.parent_card_id) {
    const mine = sts.filter(s => s.card_id === c.id);
    return { months: mine.length, count: mine.reduce((a, s) => a + s.expenses.length, 0), subs: subCardsOf(cards, c.id).length };
  }
  const per = sts.map(s => s.expenses.filter(e => e.card_id === c.id).length).filter(n => n > 0);
  return { months: per.length, count: per.reduce((a, n) => a + n, 0), subs: 0 };
}

export interface CardForm { nickname: string; holderId: string | null; day: string; last4: string }
/** 卡片表單的檢查。回第一個要改的地方；沒問題回空字串 */
export function cardFormError(f: CardForm, isSub: boolean): string {
  const day = f.day.trim(), l4 = f.last4.trim();
  if (!f.nickname.trim()) return '幫這張卡取個名字';
  if (!f.holderId) return '選一下這是誰的卡';
  if (!isSub && day && !(/^\d{1,2}$/.test(day) && +day >= 1 && +day <= 31)) return '結帳日要在 1 到 31 號之間';
  if (l4 && !/^\d{4}$/.test(l4)) return '末四碼要是 4 個數字';
  return '';
}

// ── 寫：人、卡 ────────────────────────────────────────────────────────────────
export async function savePerson(id: string | null, name: string): Promise<void> {
  if (id) {
    expectRows(check(await db().from('people').update({ name }).eq('id', id).select()) as unknown[], 1, '改名');
  } else {
    /* emoji 要明確給空字串：資料庫的預設是 🙂，那會讓「沒有 emoji 顯示第一個字」失效 */
    check(await db().from('people').insert({ owner_id: await userId(), name, emoji: '' }).select());
  }
}

export async function saveCard(old: Card | null, parentId: string | null, f: CardForm): Promise<void> {
  const isSub = Boolean(old ? old.parent_card_id : parentId);
  const day = f.day.trim() ? +f.day.trim() : 31;
  const row = {
    nickname: f.nickname.trim(), last4: f.last4.trim() || null, holder_person_id: f.holderId,
    ...(isSub ? {} : { statement_day: day }),
  };
  if (!old) {
    check(await db().from('cards').insert({
      ...row, owner_id: await userId(), is_primary: !isSub, parent_card_id: parentId,
    }).select());
    return;
  }
  /* 先搬帳、最後才改卡上的結帳日：中途斷線時卡還是舊的結帳日，再按一次就會接著搬完 */
  const move = !isSub && (old.statement_day !== day || rehomeUnfinished(old.id));
  if (move) await rehome({ ...old, statement_day: day });
  expectRows(check(await db().from('cards').update(row).eq('id', old.id).select()) as unknown[], 1, '存卡片');
  if (move) setRehome(old.id, null);
}

export async function deleteCard(c: Card): Promise<void> {
  if (c.parent_card_id) {
    /* 資料庫刪副卡時只會把消費上的卡清空、消費還在；確認框寫的是一起刪掉，所以先刪消費 */
    const live = check(await db().from('expenses').select('id').eq('card_id', c.id)) as { id: string }[];
    if (live.length) {
      const gone = check(await db().from('expenses').delete().eq('card_id', c.id).select()) as { id: string }[];
      if (gone.length < live.length) throw new Error(`刪消費沒有全部生效（${gone.length}／${live.length}）`);
    }
  }
  /* 主卡：副卡、帳單、消費由資料庫連帶刪掉 */
  expectRows(check(await db().from('cards').delete().eq('id', c.id).select()) as unknown[], 1, '刪除卡片');
}

// ── 寫：帳單 ──────────────────────────────────────────────────────────────────
/** 把這些人補進帳單，回「人 → 成員 id」 */
export async function ensureMembers(st: Pick<Trip, 'id'>, ids: (string | null)[], people: Person[]): Promise<Map<string, string>> {
  const now = check(await db().from('trip_members').select('*').eq('trip_id', st.id)) as TripMember[];
  const map = new Map<string, string>();
  for (const m of now) if (m.person_id) map.set(m.person_id, m.id);
  const add = [...new Set(ids)].filter((p): p is string => Boolean(p) && !map.has(p as string));
  if (add.length) {
    const rows = add.map((pid, i) => {
      const p = people.find(x => x.id === pid);
      if (!p) throw new Error('通訊錄裡找不到這個人');
      return { trip_id: st.id, name: p.name, emoji: p.emoji, sort_order: now.length + i, person_id: pid };
    });
    const made = check(await db().from('trip_members').insert(rows).select()) as TripMember[];
    for (const m of made) map.set(m.person_id as string, m.id);
  }
  return map;
}

/** 找某張主卡某個月的帳單；沒有就建一份，成員先帶主卡人和所有副卡持卡人。
 *  owner_member_id 是「登入的這個人在這份帳單裡是誰」，不是主卡人：家人的主卡也會在這裡記，
 *  標成主卡人的話，日常會把該還給那位家人的錢算成還你 */
export async function openStatement(primary: Card, ym: string, cards: Card[], people: Person[]): Promise<{ st: Trip; made: boolean }> {
  const find = async () => (check(await db().from('trips').select('*')
    .eq('kind', 'statement').eq('card_id', primary.id)) as Trip[]).find(s => ymOf(s) === ym);
  /* 帳單和裡面的人分兩次寫，上次可能只做到一半，所以找到現成的也要把人補齊 */
  const fill = async (st: Trip): Promise<Trip> => {
    if (st.owner_member_id) return st;
    const m = await ensureMembers(st, [primary.holder_person_id, ...subCardsOf(cards, primary.id).map(c => c.holder_person_id)], people);
    const self = await fetchSelfPerson(), me = self && m.get(self);
    if (!me) return st;                              // 還不知道、或這張卡沒有我的份：留空，之後 useSelf 會補
    expectRows(check(await db().from('trips').update({ owner_member_id: me }).eq('id', st.id).select()) as unknown[], 1, '記下哪一位是自己');
    return { ...st, owner_member_id: me };
  };
  const had = await find();
  if (had) return { st: await fill(had), made: false };
  const per = periodOfYm(primary.statement_day, ym);
  const { data, error } = await db().from('trips').insert({
    owner_id: await userId(), name: billName(ym), emoji: '💳', currency: 'TWD',
    start_date: per.start, end_date: per.end, status: 'active',
    share_token: crypto.randomUUID(), kind: 'statement', card_id: primary.id,
  }).select().single();
  if (error) {
    /* 另一支手機剛好也建了同一個月：資料庫擋下重複的，拿它那一份來用 */
    if ((error as { code?: string }).code === '23505') { const other = await find(); if (other) return { st: await fill(other), made: false }; }
    throw error;
  }
  return { st: await fill(data as Trip), made: true };
}

/** 一批消費換到另一份帳單。成員 id 每份帳單都不同，靠人對過去 */
export async function moveExpenses(list: ExpenseWithSplits[], st: Trip, personOf: Map<string, string | null>, people: Person[]) {
  const idsOf = (e: ExpenseWithSplits) =>
    [e.payer_member_id, e.individual_member_id, ...e.expense_splits.map(s => s.member_id)].filter((x): x is string => Boolean(x));
  const persons = list.flatMap(idsOf).map(id => {
    const p = personOf.get(id);
    if (!p) throw new Error('這筆帳有人不在通訊錄裡，沒有搬');
    return p;
  });
  const to = await ensureMembers(st, persons, people);
  const mid = (id: string) => to.get(personOf.get(id) as string) as string;
  const move = async (e: ExpenseWithSplits) => {
    /* 先改分給誰，最後才搬這一筆。中途斷線時它還留在原本的月份，再存一次會接著做完 */
    for (const s of e.expense_splits) {
      if (mid(s.member_id) === s.member_id) continue;
      expectRows(check(await db().from('expense_splits').update({ member_id: mid(s.member_id) }).eq('id', s.id).select()) as unknown[], 1, '搬分帳');
    }
    expectRows(check(await db().from('expenses').update({
      trip_id: st.id, payer_member_id: mid(e.payer_member_id),
      individual_member_id: e.individual_member_id ? mid(e.individual_member_id) : null,
    }).eq('id', e.id).select()) as unknown[], 1, '搬消費');
  };
  for (let i = 0; i < list.length; i += 6) await Promise.all(list.slice(i, i + 6).map(move));
}

/* 改結帳日要分很多次寫入，中途可能斷線。帳搬到一半時，光看資料分不出「這筆是照銀行帳單放的」
   還是「剛剛才搬過來的」，所以動手前先記下來，再存一次時照這份接著做，填別的日子也對。 */
interface Rehome { placed: string[]; empty: string[] }
const rehomeKey = (cardId: string) => `tripay:rehome:${cardId}`;
function readRehome(cardId: string): Rehome | null {
  try { return JSON.parse(localStorage.getItem(rehomeKey(cardId)) ?? 'null') as Rehome | null; } catch { return null; }
}
/** 上次改結帳日只做到一半 */
export const rehomeUnfinished = (cardId: string) => readRehome(cardId) !== null;
const setRehome = (cardId: string, v: Rehome | null) => {
  try { if (v) localStorage.setItem(rehomeKey(cardId), JSON.stringify(v)); else localStorage.removeItem(rehomeKey(cardId)); } catch { /* 無痕模式存不了：照樣做，只是斷線後要靠資料猜 */ }
};

/** 改了主卡的結帳日：這張卡底下的每一筆照新的結帳日重新落到月份（D4／D5）。
 *  - 消費日不在自己那一期裡的，是照銀行帳單放進來的，留在原本的月份。
 *  - 結算過的月份整個不動：不搬出（錢可能已經收了）、也不搬進（會沒人去收）。 */
export async function rehome(primary: Card): Promise<void> {
  const [sts, people, cards] = await Promise.all([fetchStatements(primary.id), fetchPeople(), fetchCards()]);
  const members = sts.flatMap(s => s.trip_members);
  const personOf = new Map(members.map(m => [m.id, m.person_id] as [string, string | null]));
  const open = sts.filter(s => !isClosed(s));
  const fixed = new Set(sts.filter(isClosed).map(ymOf));
  const plan = readRehome(primary.id) ?? {
    placed: open.flatMap(s => s.expenses.filter(e => e.expense_date < s.start_date || e.expense_date > s.end_date).map(e => e.id)),
    empty: open.filter(s => !s.expenses.length).map(s => s.id),
  };
  const placed = new Set(plan.placed);

  const moves = new Map<string, ExpenseWithSplits[]>();        // 月份 → 要搬過去的
  const count = new Map(open.map(s => [ymOf(s), s.expenses.length]));
  for (const s of open) {
    const ym = ymOf(s), own = new Set(s.trip_members.map(m => m.id));
    for (const e of s.expenses) {
      const want = placed.has(e.id) ? ym : periodFor(primary.statement_day, e.expense_date).ym;
      const to = fixed.has(want) ? ym : want;
      /* 上次搬到一半的：帳還在這個月，人卻已經換成別個月的，也要換回來 */
      const torn = [e.payer_member_id, e.individual_member_id, ...e.expense_splits.map(x => x.member_id)].some(id => id && !own.has(id));
      if (to === ym && !torn) continue;
      moves.set(to, [...(moves.get(to) ?? []), e]);
      count.set(ym, (count.get(ym) ?? 0) - 1);
      count.set(to, (count.get(to) ?? 0) + 1);
    }
  }
  /* 有人不在通訊錄裡就搬不了，要在動手之前擋下來 */
  if (members.some(m => !m.person_id)) throw new Error('帳單裡有人不在通訊錄，沒有搬');
  setRehome(primary.id, plan);

  for (const [ym, list] of moves) {
    const { st } = await openStatement(primary, ym, cards, people);
    await moveExpenses(list, st, personOf, people);
  }
  const keep = new Set(plan.empty);
  for (const s of open) {
    const ym = ymOf(s);
    if (count.get(ym) === 0 && !keep.has(s.id)) {              // 搬空的月份收掉；本來就是空的留著
      expectRows(check(await db().from('trips').delete().eq('id', s.id).select()) as unknown[], 1, '收掉空的月份');
      continue;
    }
    const per = periodOfYm(primary.statement_day, ym);
    if (per.start === s.start_date && per.end === s.end_date) continue;
    expectRows(check(await db().from('trips').update({ start_date: per.start, end_date: per.end }).eq('id', s.id).select()) as unknown[], 1, '改帳單起訖');
  }
}
