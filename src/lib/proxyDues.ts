/* 幫沒同行的人買的，還要跟誰收多少：一位、一筆消費一列（資料庫 `my_proxy_dues`，只有自己看得到） */
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { calc } from '@/lib/summary';
import { EXPENSE_ROW, type ExpenseWithSplits, type TripWithMembers } from '@/types/database';

export interface ProxyDue {
  person_id: string; name: string; emoji: string;
  /** 這個人在「日常」裡是哪一位家人 */
  member_id: string | null;
  expense_id: string; trip_id: string; trip: string; title: string; date: string; currency: string; foreign: number | null;
  /** 已經收過的 */
  got: number;
  /** 還要收的；負的＝要退；空的＝台幣還沒填 */
  left: number | null;
  /** 這個人已經不在那一筆裡了 */
  gone: boolean;
}

/** 記一筆、改一筆、刪一筆之後：行程頁那一列就在表單底下，不重讀會停在舊的金額。還在路上的那次也不算數 */
export const refreshDues = (qc: QueryClient) => { void qc.cancelQueries({ queryKey: ['household'] }).then(() => qc.invalidateQueries({ queryKey: ['household'] })); };

/* 開頭用 household：存帳、結清之後跟日常一起重讀 */
export const proxyDues = () => queryOptions({
  queryKey: ['household', 'proxy-dues'], retry: false,
  queryFn: async () => {
    const { data, error } = await supabase.rpc('my_proxy_dues' as never);
    if (error) throw error;
    return (data ?? []) as ProxyDue[];
  },
});

/** 一個人一個人算：同一個人要收和要退的先互抵 */
export function duesSum(L: ProxyDue[]) {
  const by = new Map<string, number>();
  for (const d of L) if (d.left !== 0) by.set(d.person_id, (by.get(d.person_id) ?? 0) + (d.left ?? 0));
  const net = [...by.values()];
  return { people: by.size, due: net.reduce((a, x) => a + Math.max(0, x), 0), back: net.reduce((a, x) => a + Math.max(0, -x), 0), pending: L.filter(d => d.left == null).length };
}

/** 跟一位沒同行的人結過的一次 */
export interface ProxyPast {
  id: string; person_id: string; person_name: string; person_emoji: string; amount: number; settled_on: string; created_at: string;
  /** 跟日常一起結的，要從日常那邊改回還沒 */
  household_settlement_id: string | null;
  proxy_payments: { expense_id: string | null; got: number; off: number; off_back: number }[];
}
const myId = async () => {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!session) throw new Error('沒有登入身分');
  return session.user.id;
};
export const proxyPast = () => queryOptions({
  queryKey: ['household', 'proxy-past'], retry: false,
  queryFn: async () => {
    const { data, error } = await supabase.from('proxy_settlements' as never)
      .select('id, person_id, person_name, person_emoji, amount, settled_on, created_at, household_settlement_id, proxy_payments(expense_id, got, off, off_back)')
      .eq('user_id', await myId()).order('settled_on', { ascending: false }).order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as unknown as ProxyPast[];
  },
});

/** 還沒標「哪一位是自己」、裡面又有要跟沒同行的人收的錢：上面那支不會算進來，要說出來 */
export const unknownDues = (trips: string[]) => queryOptions({
  queryKey: ['household', 'proxy-unknown', ...trips], retry: false, enabled: trips.length > 0,
  queryFn: async () => {
    const { data, error } = await supabase.from('expenses')
      .select('trip_id, trips!expenses_trip_id_fkey!inner(name), px:expense_proxy_items!inner(outside, cash, expense_proxy_names!inner(item_id))' as '*')
      .is('deleted_at', null).in('trip_id', trips).eq('px.outside', true).eq('px.cash', false);
    if (error) throw error;
    return [...new Map((data as unknown as { trip_id: string; trips: { name: string } }[]).map(e => [e.trip_id, { id: e.trip_id, name: e.trips.name }])).values()];
  },
});

/** 幫同行的人買的，錢跟著那一趟結算：這裡只列出來，不重複收 */
export interface MateBuy { trip_id: string; trip: string; member: string; name: string; emoji: string; index: number; amount: number; pending: number }
type Row = ExpenseWithSplits & { trips: TripWithMembers };
export function mateBuys(rows: Row[], uid: string): MateBuy[] {
  const by = new Map<string, MateBuy>();
  for (const { trips: t, ...e } of rows) {
    const me = t.trip_members.find(m => m.user_id === uid)?.id ?? (t.owner_id === uid ? t.owner_member_id : null);
    if (!me || t.status === 'archived') continue;
    for (const p of calc(e, t, t.trip_members).proxy?.parts ?? []) {
      const to = p.item.for_member_id, index = t.trip_members.findIndex(m => m.id === to);
      if (p.buyer !== me || !to || to === me || p.item.cash || index < 0) continue;
      const k = `${t.id}|${to}`, m = t.trip_members[index];
      const b = by.get(k) ?? { trip_id: t.id, trip: t.name, member: to, name: m.name, emoji: m.emoji ?? '', index, amount: 0, pending: 0 };
      by.set(k, { ...b, amount: b.amount + (p.twd ?? 0), pending: b.pending + Number(p.twd == null) });
    }
  }
  return [...by.values()];
}
export const mateBuysQuery = () => queryOptions({
  queryKey: ['household', 'proxy-mates'], retry: false,
  queryFn: async () => {
    const uid = await myId();
    const { data, error } = await supabase.from('expenses')
      .select(`${EXPENSE_ROW}, px:expense_proxy_items!inner(for_member_id), trips!expenses_trip_id_fkey!inner(*, trip_members!trip_members_trip_id_fkey(*))` as '*')
      .is('deleted_at', null).not('px.for_member_id', 'is', null).order('expense_date', { ascending: false });
    if (error) throw error;
    return mateBuys((data ?? []) as unknown as Row[], uid);
  },
});
