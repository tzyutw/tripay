/* 日常記帳的讀寫。帳一律走資料庫函式（一次交易，不會存到一半）；類別是自己的，直接寫表。 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { guardedWrite } from '@/lib/messages';
import { tripSummary } from '@/lib/summary';
import type { ExpenseWithSplits, TripWithMembers } from '@/types/database';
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

export function useHousehold() {
  return useQuery<Household>({
    queryKey: KEY,
    queryFn: async ({ signal }) => {
      const uid = await userId();
      await rpc('ensure_household');
      const [members, entries, settlements, categories, homes, dues] = await Promise.all([
        readAll<HMember>((a, b) => supabase.from('household_members').select('id, name, emoji, user_id, sort_order, brought_by')
          .order('sort_order').order('id').range(a, b).abortSignal(signal)),
        readAll<HEntry>((a, b) => supabase.from('household_entries')
          .select('id, kind, entry_date, category, category_emoji, title, amount, payer_member_id, split_mode, created_by, created_at, updated_at, household_shares(member_id, amount, fixed, repaid, waived, scope)')
          .order('entry_date', { ascending: false }).order('id').range(a, b).abortSignal(signal)),
        readAll<HSettlement>((a, b) => supabase.from('household_settlements')
          .select('id, from_member_id, to_member_id, amount, settled_on, created_at, household_settlement_items(entry_id, member_id, repaid, waived), household_settlement_trips(trip_id, name, kind, on_date, dir, repaid, waived)')
          .order('settled_on', { ascending: false }).order('id').range(a, b).abortSignal(signal)),
        readAll<HCategoryRow>((a, b) => supabase.from('household_categories').select('kind, name, emoji, scope, hidden')
          .order('created_at').order('name').range(a, b).abortSignal(signal)),
        readAll<{ owner_id: string | null }>((a, b) => supabase.from('households').select('owner_id').order('id').range(a, b).abortSignal(signal)),
        /* 旅遊讀不到，日常還是要能用；畫面會說讀不到，不會當成沒有 */
        rpc<TripDue[]>('household_trip_dues').catch(() => null),
      ]);
      const me = members.find(m => m.user_id === uid);
      if (!me) throw new Error('家裡找不到自己');
      const owner = homes[0]?.owner_id;
      return { me: me.id, owner: members.find(m => owner && m.user_id === owner)?.id ?? null, members, entries, settlements, categories, dues };
    },
  });
}

/* ── 旅遊和副卡帳單：列在下面，不加進總數；記一筆時用來提醒「可能記過了」 ── */

type ExpenseRow = ExpenseWithSplits & { trips: TripWithMembers & { kind: 'trip' | 'statement' } };
async function tripExpenses(from: string, to: string): Promise<ExpenseRow[]> {
  const uid = await userId();
  return readAll<ExpenseRow>((a, b) => supabase.from('expenses')
    .select('*, expense_splits(*), trips!expenses_trip_id_fkey!inner(*, trip_members!trip_members_trip_id_fkey(*))')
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
    return {
      id: t.id, name: t.name, amount: Math.round(mine ?? S.total),
      note: (t.kind === 'statement' ? '副卡帳單' : mine != null ? '旅遊，你的那一份' : '旅遊，大家的總花費')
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
  useQuery<Candidate[]>({ queryKey: ['household-nearby', date], enabled, queryFn: () => nearbyExpenses(date) });
async function nearbyExpenses(date: string): Promise<Candidate[]> {
  return (await tripExpenses(shift(date, -3), shift(date, 3))).filter(e => e.twd_amount != null && !e.is_sponsor).map(e => ({
    date: e.expense_date, twd: Number(e.twd_amount), foreign: e.foreign_amount != null, what: e.title,
    where: e.trips.kind === 'statement' ? e.trips.name : `旅遊「${e.trips.name}」`,
    by: e.trips.trip_members.find(m => m.id === e.payer_member_id)?.name ?? '',
  }));
}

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
      void qc.invalidateQueries({ queryKey: KEY });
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
const TRIP_KEYS = ['settlement', 'statements', 'trip-household-paid', 'my-cards'];
export interface SettleArgs { other: string; on: string; plan: SettlePlan; newId: string }
export const useSettle = () => useWrite((a: SettleArgs) =>
  rpc<string>('settle_household', { p_other: a.other, p_amount: a.plan.amount, p_on: a.on, p_items: a.plan.items, p_new_id: a.newId, p_trips: a.plan.trips }), applySettle, TRIP_KEYS);
export const useUndoSettle = () => useWrite((id: string) => rpc<null>('undo_household_settlement', { p_settlement: id }), applyUndo, TRIP_KEYS);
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
  return {
    ...H, dues, entries: repay(H, items, 1),
    settlements: [{ id, from_member_id: from, to_member_id: to, amount: Math.abs(a.plan.amount), settled_on: a.on,
      created_at: new Date().toISOString(), household_settlement_items: items,
      household_settlement_trips: a.plan.trips.map(p => {
        const d = all.find(x => x.trip_id === p.trip_id && x.member_id === a.other)!, s = p.left > 0 ? 1 : -1;
        return { trip_id: p.trip_id, name: d.name, kind: d.kind, on_date: d.date, dir: (p.left > 0) === (a.plan.amount >= 0) ? 1 as const : -1 as const, repaid: s * p.repaid, waived: s * p.waived };
      }) }, ...H.settlements],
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
