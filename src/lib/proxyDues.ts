/* 幫沒同行的人買的，還要跟誰收多少：一位、一筆消費一列（資料庫 `my_proxy_dues`，只有自己看得到） */
import { queryOptions } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';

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
