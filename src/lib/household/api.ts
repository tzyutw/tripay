/* 日常記帳的讀寫。帳一律走資料庫函式（一次交易，不會存到一半）；類別是自己的，直接寫表。 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { guardedWrite } from '@/lib/messages';
import { COUNTED } from '@/lib/statement';
import { tripSummary } from '@/lib/summary';
import { fetchSelfPerson } from '@/lib/self';
import type { DailyBook } from '@/lib/billImport/plan';
import { EXPENSE_ROW, type ExpenseWithSplits, type TripWithMembers } from '@/types/database';
import { proxyDues, proxyPast, type ProxyDue } from '@/lib/proxyDues';
import { afterSettle, dueKey, type ProxyPlan } from '@/lib/proxyLedger';
import type { Candidate, Draft, SettlePlan } from './ledger';
import { draftShares } from './ledger';
import type { HCategoryRow, HEntry, HMember, Household, HSettlement, TripDue } from './types';

const KEY = ['household'];
const PAGE = 1000;

/** 讀不到登入身分就當作讀取失敗，不可以回空的：空的畫面會說「還沒有記帳」 */
async function userId(): Promise<string> {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!session) throw new Error('沒有登入身分');
  return session.user.id;
}

/** 一次最多回 1000 列，記久了會超過，所以一頁一頁讀完 */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (;;) {
    const { data, error } = await page(out.length, out.length + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw error;
  return data as T;
}

export function useHousehold(enabled = true) {
  return useQuery<Household>({
    queryKey: KEY, enabled,
    queryFn: async ({ signal }) => {
      const uid = await userId();
      await rpc('ensure_household');
      const [members, entries, settlements, categories, homes, dues, proxies] = await Promise.all([
        readAll<HMember>((a, b) => supabase.from('household_members').select('id, name, emoji, user_id, sort_order, brought_by')
          .order('sort_order').order('id').range(a, b).abortSignal(signal)),
        readAll<HEntry>((a, b) => supabase.from('household_entries')
          .select('id, kind, entry_date, category, category_emoji, title, amount, payer_member_id, split_mode, created_by, source, created_at, updated_at, household_shares(member_id, amount, fixed, repaid, waived, scope)')
          .order('entry_date', { ascending: false }).order('id').range(a, b).abortSignal(signal)),
        readAll<HSettlement>((a, b) => supabase.from('household_settlements')
          .select('id, from_member_id, to_member_id, amount, settled_on, created_at, household_settlement_items(entry_id, member_id, repaid, waived), household_settlement_trips(trip_id, name, kind, on_date, dir, repaid, waived), proxy_settlements(user_id, amount, proxy_payments(title, expense_date, got, off, off_back))')
          .order('settled_on', { ascending: false }).order('id').range(a, b).abortSignal(signal)),
        readAll<HCategoryRow>((a, b) => supabase.from('household_categories').select('kind, name, emoji, scope, hidden')
          .order('created_at').order('name').range(a, b).abortSignal(signal)),
        readAll<{ owner_id: string | null }>((a, b) => supabase.from('households').select('owner_id').order('id').range(a, b).abortSignal(signal)),
        /* 旅遊讀不到，日常還是要能用；畫面會說讀不到，不會當成沒有 */
        rpc<TripDue[]>('household_trip_dues').catch(() => null),
        rpc<ProxyDue[]>('my_proxy_dues').catch(() => null),
      ]);
      const me = members.find(m => m.user_id === uid);
      if (!me) throw new Error('家裡找不到自己');
      const owner = homes[0]?.owner_id;
      return { me: me.id, owner: members.find(m => owner && m.user_id === owner)?.id ?? null, members, entries, settlements, categories, dues, proxies };
    },
  });
}

/* ── 旅遊和副卡帳單：列在下面，不加進總數；記一筆時用來提醒「可能記過了」 ── */

type ExpenseRow = ExpenseWithSplits & { trips: TripWithMembers & { kind: 'trip' | 'statement' } };
async function tripExpenses(from: string, to: string): Promise<ExpenseRow[]> {
  const uid = await userId();
  return readAll<ExpenseRow>((a, b) => supabase.from('expenses')
    .select(`${EXPENSE_ROW}, trips!expenses_trip_id_fkey!inner(*, trip_members!trip_members_trip_id_fkey(*))`)
    .eq('trips.owner_id', uid).is('deleted_at', null)
    .gte('expense_date', from).lte('expense_date', to).order('id').range(a, b));
}

export interface Elsewhere { id: string; name: string; note: string; amount: number }
export function groupElsewhere(rows: ExpenseRow[]): Elsewhere[] {
  const by = new Map<string, ExpenseRow[]>();
  for (const r of rows) by.set(r.trip_id, [...(by.get(r.trip_id) ?? []), r]);
  return [...by.values()].map(L => {
    const t = L[0].trips, S = tripSummary(t, L, 'active'), mine = t.kind === 'trip' && t.owner_member_id ? S.per[t.owner_member_id] : undefined;
    const n = S.unsettledList.length;
    /* 匯入時認過「旅遊或日常算過了」的，那邊已經列過一次 */
    const seen = t.kind !== 'statement' ? 0 : L.reduce((a, e) => a + (e.is_sponsor && Number(e.twd_amount) > 0 && COUNTED.test(e.note ?? '') ? Number(e.twd_amount) : 0), 0);
    return {
      id: t.id, name: t.name, amount: Math.round((mine ?? S.total) - seen),
      note: (t.kind === 'statement' ? `副卡帳單${seen ? '，扣掉別處算過的' : ''}` : mine != null ? '旅遊，你的那一份' : '旅遊，大家的總花費')
        + (n ? `，還有 ${n} 筆沒填完` : ''),
    };
  }).filter(x => x.amount || x.note.includes('沒填完'));
}
export function useElsewhere(ym: string) {
  return useQuery<Elsewhere[]>({
    queryKey: ['household-elsewhere', ym],
    queryFn: async () => groupElsewhere(await tripExpenses(`${ym}-01`, lastDay(ym))),
  });
}
const lastDay = (ym: string) => `${ym}-${new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate()}`;
const shift = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);

/** 前後 3 天的旅遊和副卡消費，開表單時先讀好；讀不到就不提醒，不擋存檔 */
export const useNearby = (date: string, enabled: boolean) =>
  useQuery<Nearby>({ queryKey: ['household-nearby', date], enabled, staleTime: 0, queryFn: async () => {
    /* 對不出誰是誰就照樣問，不能因此整個不提醒 */
    const [rows, persons] = await Promise.all([tripExpenses(shift(date, -3), shift(date, 3)), householdPersons().catch(() => ({}))]);
    return { list: rows.filter(e => e.twd_amount != null && !e.is_sponsor).map(toCandidate), persons };
  } });
/** persons：日常的家人（編號）是我通訊錄的誰 */
interface Nearby { list: Candidate[]; persons: Record<string, string | null> }
async function householdPersons(): Promise<Nearby['persons']> {
  const [members, personOf] = await Promise.all([memberRows(), userId().then(personFinder)]);
  return Object.fromEntries(members.map(m => [m.id, personOf(m)]));
}
const toCandidate = (e: ExpenseRow): Candidate => {
  const p = e.trips.trip_members.find(m => m.id === e.payer_member_id);
  return { id: e.id, date: e.expense_date, twd: Number(e.twd_amount), foreign: e.foreign_amount != null, what: e.title,
    where: e.trips.kind === 'statement' ? e.trips.name : `旅遊「${e.trips.name}」`, by: p?.name ?? '', payer: p && { person: p.person_id, name: p.name, me: e.trips.owner_member_id ? p.id === e.trips.owner_member_id : undefined } };
};

/* ── 旅遊、帳單那邊要比對日常是不是記過同一筆 ──
   不呼叫 ensure_household：只是比對，不能順手幫人開一本日常的帳 */
type DailyRow = Pick<HEntry, 'id' | 'entry_date' | 'title' | 'amount' | 'payer_member_id'> & { household_shares: { member_id: string; amount: number }[] };
const memberRows = () => readAll<HMember & { person_id: string | null }>((a, b) =>
  supabase.from('household_members').select('id, name, emoji, user_id, sort_order, person_id').order('id').range(a, b));
async function dailyRows(from?: string, to?: string): Promise<{ members: (HMember & { person_id: string | null })[]; entries: DailyRow[] }> {
  const [members, entries] = await Promise.all([
    memberRows(),
    readAll<DailyRow>((a, b) => {
      let q = supabase.from('household_entries').select('id, entry_date, title, amount, payer_member_id, household_shares(member_id, amount)').eq('kind', 'out');
      if (from && to) q = q.gte('entry_date', from).lte('entry_date', to);
      return q.order('id').range(a, b);
    }),
  ]);
  return { members, entries };
}
/** 日常的家人是我通訊錄的誰。加入別人開的家時，person_id 是對方的通訊錄，不是我的；改用帳號認 */
async function personFinder(uid: string) {
  const { data, error } = await supabase.from('people').select('id, account_id').eq('owner_id', uid);
  if (error) throw error;
  const people = data as unknown as { id: string; account_id: string | null }[];
  return (m: HMember & { person_id: string | null }) => people.find(x => x.id === m.person_id)?.id
    ?? (m.user_id ? people.find(x => x.account_id === m.user_id)?.id : undefined) ?? null;
}
/** 匯入帳單用：整本日常，成員對到我的通訊錄 */
export async function fetchDailyBook(): Promise<DailyBook> {
  const uid = await userId();
  const [{ members, entries }, personOf] = await Promise.all([dailyRows(), personFinder(uid)]);
  return {
    me: members.find(m => m.user_id === uid)?.id ?? null,
    members: members.map(m => ({ id: m.id, name: m.name, person_id: personOf(m) })),
    entries: entries.map(e => ({ id: e.id, date: e.entry_date, title: e.title, amount: e.amount, payer: e.payer_member_id,
      shares: Object.fromEntries(e.household_shares.map(s => [s.member_id, s.amount])) })),
  };
}
/** 記旅遊或帳單時，另外兩邊前後 3 天的帳。讀不到就不提醒，不擋存檔 */
export const useNearbyElsewhere = (date: string, kind: 'trip' | 'statement', enabled: boolean) =>
  useQuery<{ list: Candidate[]; /** 我是通訊錄的誰，確定才有 */ self: string | null }>({
    queryKey: ['nearby-elsewhere', kind, date], enabled: enabled && /^\d{4}-\d{2}-\d{2}$/.test(date), retry: false, staleTime: 0,
    queryFn: async () => {
      const uid = await userId(), [a, b] = [shift(date, -3), shift(date, 3)], [other, daily, personOf, self] = await Promise.all([tripExpenses(a, b), dailyRows(a, b), personFinder(uid), fetchSelfPerson()]);
      return { self, list: [
        ...other.filter(e => e.trips.kind !== kind && e.twd_amount != null && Number(e.twd_amount) > 0 && !e.is_sponsor).map(toCandidate),
        ...daily.entries.map((e): Candidate => {
          const m = daily.members.find(x => x.id === e.payer_member_id);
          return { id: e.id, date: e.entry_date, twd: e.amount, foreign: false, what: e.title, where: '日常', by: m?.name ?? '', payer: m && { person: personOf(m), name: m.name, me: m.user_id === uid } };
        }),
      ] };
    },
  });

/* ── 寫入 ── */

/** apply：存成功馬上改畫面上的資料，不等重讀，訊號慢也不會以為沒存到 */
function useWrite<A, R>(fn: (a: A) => Promise<R>, apply?: (H: Household, a: A, r: R) => Household, alsoStale: string[] = []) {
  const qc = useQueryClient();
  return useMutation<R, unknown, A>({
    mutationFn: guardedWrite(fn),
    /* 斷網時 React Query 預設會先收著、連線後偷偷送出；這裡要馬上說沒存成功 */
    networkMode: 'always',
    onSuccess: (r, a) => { if (apply) qc.setQueryData<Household>(KEY, H => H && apply(H, a, r)); },
    /* 失敗也重讀：可能是家人剛改過，或其實已經存進去只是沒等到回應 */
    onSettled: () => {
      for (const k of ['household', 'daily-book', 'nearby-elsewhere']) void qc.invalidateQueries({ queryKey: [k] });
      for (const k of alsoStale) void qc.invalidateQueries({ queryKey: [k] });
    },
  });
}

export interface SaveArgs { d: Draft; me: string; amount: number; title: string; emoji: string }
export const savePayload = ({ d, me, amount, title, emoji }: SaveArgs) => ({
  id: d.id ?? null, new_id: d.id ? null : d.newId, updated_at: d.updatedAt ?? null,
  kind: d.kind, entry_date: d.date, category: d.category || null, category_emoji: emoji, title, amount,
  payer_member_id: d.kind === 'in' ? me : d.payer, split_mode: d.kind === 'in' ? 'self' as const : d.mode,
  scope: d.scope, shares: draftShares(d, me, amount),
});
export interface Saved { id: string; updated_at: string }
export const useSaveEntry = () => useWrite((a: SaveArgs) => rpc<Saved>('save_household_entry', { p: savePayload(a) }), applySave);
export const useDeleteEntry = () => useWrite((id: string) => rpc<null>('delete_household_entry', { p_entry: id }),
  (H, id) => ({ ...H, entries: H.entries.filter(e => e.id !== id) }));
/** 一起結會改到行程和帳單的「付清了沒」 */
const TRIP_KEYS = ['settlement', 'statements', 'trip-household-paid', 'bill-left', 'my-cards'];
export interface SettleArgs { other: string; on: string; plan: SettlePlan; newId: string }
export const useSettle = () => useWrite((a: SettleArgs) =>
  rpc<string>('settle_household', { p_other: a.other, p_amount: a.plan.amount, p_on: a.on, p_items: a.plan.items, p_new_id: a.newId, p_trips: a.plan.trips,
    /* 沒有代購就不帶 */
    ...(a.plan.proxies.length ? { p_proxies: a.plan.proxies } : {}) }), applySettle, TRIP_KEYS);
export const useUndoSettle = () => useWrite((id: string) => rpc<null>('undo_household_settlement', { p_settlement: id }), applyUndo, TRIP_KEYS);
/** 跟沒同行的人結清，不用有日常帳本。同一個 newId 送兩次只算一次 */
export interface ProxySettleArgs { person: string; on: string; plan: ProxyPlan; newId: string }
export const useSettleProxy = () => {
  const qc = useQueryClient();
  return useWrite(async (a: ProxySettleArgs) => {
    const id = await rpc<string>('settle_proxy', { p_person: a.person, p_amount: a.plan.amount, p_on: a.on, p_items: a.plan.items, p_new_id: a.newId });
    qc.setQueryData(proxyDues().queryKey, L => L && afterSettle(L, a.plan.items));
    return id;
  });
};
export const useUndoProxy = () => {
  const qc = useQueryClient();
  return useWrite(async (id: string) => {
    await rpc<null>('undo_proxy_settlement', { p_settlement: id });
    /* 先把欠的讀回來再拿掉紀錄，不然這一位會有一瞬間什麼都沒有 */
    await qc.refetchQueries({ queryKey: proxyDues().queryKey });
    qc.setQueryData(proxyPast().queryKey, L => L?.filter(s => s.id !== id));
  });
};
export const useAddMember = () => useWrite((a: { name: string; emoji: string }) => rpc<string>('add_household_member', { p_name: a.name, p_emoji: a.emoji }),
  (H, a, id) => H.members.some(m => m.id === id) ? H
    : { ...H, members: [...H.members, { id, name: a.name.trim(), emoji: a.emoji, user_id: null, sort_order: 1e6 }] });
export const useRemoveMember = () => useWrite((id: string) => rpc<null>('remove_household_member', { p_member: id }),
  (H, id) => ({ ...H, members: H.members.filter(m => m.id !== id) }));
export const useSaveCategory = () => useWrite(async (row: HCategoryRow) => {
  const { error } = await supabase.from('household_categories').upsert({ ...row, user_id: await userId() } as never, { onConflict: 'user_id,kind,name' });
  if (error) throw error;
}, (H, row) => ({ ...H, categories: [...H.categories.filter(c => c.kind !== row.kind || c.name !== row.name), row] }));

export function applySave(H: Household, a: SaveArgs, { id, updated_at }: Saved): Household {
  const { shares, id: _id, new_id: _new, updated_at: _at, scope, ...e } = savePayload(a), old = H.entries.find(x => x.id === id);
  const next: HEntry = {
    ...e, id, updated_at, created_at: old?.created_at ?? updated_at,
    created_by: old ? old.created_by : H.members.find(m => m.id === H.me)?.user_id ?? null,
    household_shares: shares.map(s => {
      const o = old?.household_shares.find(x => x.member_id === s.member_id);
      return { ...s, repaid: o?.repaid ?? 0, waived: o?.waived ?? 0, scope: o && s.member_id !== H.me ? o.scope : scope };
    }),
  };
  return { ...H, entries: [next, ...H.entries.filter(x => x.id !== id)] };
}
/** 把還的錢加到（或從結清紀錄退回）每一筆欠錢的那個人身上 */
function repay(H: Household, items: { entry_id: string; member_id: string; repaid: number; waived: number }[], sign: 1 | -1): HEntry[] {
  return H.entries.map(e => {
    const i = items.find(x => x.entry_id === e.id);
    return !i ? e : { ...e, household_shares: e.household_shares.map(s => s.member_id !== i.member_id ? s
      : { ...s, repaid: s.repaid + sign * i.repaid, waived: s.waived + sign * i.waived }) };
  });
}
export function applySettle(H: Household, a: SettleArgs, id: string): Household {
  if (H.settlements.some(s => s.id === id)) return H;
  const items = a.plan.items.map(i => ({
    entry_id: i.entry_id, repaid: i.repaid, waived: i.waived,
    member_id: H.entries.find(e => e.id === i.entry_id)?.payer_member_id === H.me ? a.other : H.me,
  }));
  const [from, to] = a.plan.amount >= 0 ? [a.other, H.me] : [H.me, a.other];
  /* 行程那邊剩多少重讀才知道；付掉的先從畫面拿掉，還一部分的先扣 */
  const paid = new Map(a.plan.trips.map(t => [t.trip_id, t])), all = H.dues ?? [];
  const dues = H.dues && all.map(d => {
    const p = d.member_id === a.other ? paid.get(d.trip_id) : undefined;
    return p ? { ...d, left: (d.left ?? 0) - p.repaid - p.waived, paid: d.paid + p.repaid + p.waived, old: false } : d;
  }).filter(d => d.left !== 0);
  const gone = (H.proxies ?? []).filter(d => d.member_id === a.other), took = a.plan.proxies.map(i => ({ i, d: gone.find(d => dueKey(d) === dueKey(i)) }));
  return {
    ...H, dues, proxies: H.proxies && afterSettle(H.proxies, a.plan.proxies), entries: repay(H, items, 1),
    settlements: [{ id, from_member_id: from, to_member_id: to, amount: Math.abs(a.plan.amount), settled_on: a.on,
      created_at: new Date().toISOString(), household_settlement_items: items,
      household_settlement_trips: a.plan.trips.map(p => {
        const d = all.find(x => x.trip_id === p.trip_id && x.member_id === a.other)!, s = p.left > 0 ? 1 : -1;
        return { trip_id: p.trip_id, name: d.name, kind: d.kind, on_date: d.date, dir: (p.left > 0) === (a.plan.amount >= 0) ? 1 as const : -1 as const, repaid: s * p.repaid, waived: s * p.waived };
      }),
      proxy_settlements: took.length ? [{ user_id: H.members.find(m => m.id === H.me)?.user_id ?? '', amount: took.reduce((x, { i }) => x + i.repaid, 0),
        proxy_payments: took.map(({ i, d }) => ({ title: d?.title ?? '', expense_date: d?.date ?? a.on, got: i.repaid, off: Math.max(0, i.waived), off_back: Math.max(0, -i.waived) })) }] : [],
      }, ...H.settlements],
  };
}
export function applyUndo(H: Household, id: string): Household {
  const s = H.settlements.find(x => x.id === id);
  return s ? { ...H, entries: repay(H, s.household_settlement_items, -1), settlements: H.settlements.filter(x => x.id !== id) } : H;
}

/* ── 打到一半的那一筆：離開、App 被手機關掉再回來都還在，存成功才清掉 ── */
const DRAFT = 'tripay.daily.draft.v1';
export function readDraft(me: string): Draft | null {
  try {
    const v = JSON.parse(localStorage.getItem(DRAFT) ?? 'null') as { me: string; d: Draft } | null;
    return v?.me === me && v.d?.newId ? v.d : null;
  } catch { return null; }
}
export function keepDraft(me: string, d: Draft | null) {
  try {
    if (d) localStorage.setItem(DRAFT, JSON.stringify({ me, d })); else localStorage.removeItem(DRAFT);
  } catch { /* 無痕模式：不留 */ }
}
