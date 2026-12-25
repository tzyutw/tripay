/* 代購打的新名字：存這一筆的時候才加進自己的通訊錄（沒網路時也能先打好） */
import type { QueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { newId } from '@/lib/expenseDraft';
import type { FormState } from '@/components/ExpenseFormSheet';
import type { ProxyWho } from '@/lib/proxyForm';
import type { ExpenseProxyItem } from '@/types/database';

type Person = Extract<ProxyWho, { kind: 'person' }>;

/** 件裡的人都對到自己通訊錄的人，沒有的就加進去。跟資料庫裡現在那一件（`there`）同一位的不動，那可能是別人的通訊錄。
 *  通訊錄還沒讀到時打的名字可能早就有了，照名字找；再送一次找到的是同一位，不會多一位 */
export async function settlePeople(f: FormState, qc: QueryClient, there: ExpenseProxyItem[]): Promise<FormState> {
  const px = f.px, ask = new Map<string, Person>();
  const same = (id: string, p: Person) => there.some(t => t.id === id && t.outside && t.expense_proxy_names?.person_id === p.id);
  for (const i of px?.on ? px.items : []) if (i.who?.kind === 'person' && !same(i.id, i.who)) ask.set(i.who.id, i.who);
  if (!px || !ask.size) return f;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('未登入');
  const owner_id = session.user.id, { data, error } = await supabase.from('people').select('id, name').eq('owner_id', owner_id);
  if (error) throw error;
  const mine = (data ?? []) as { id: string; name: string }[], to = new Map<string, string>(), add: { id: string; name: string; owner_id: string; emoji: string }[] = [];
  for (const p of ask.values()) {
    const hit = mine.find(x => x.id === p.id) ?? [...mine, ...add].find(x => x.name.trim() === p.name.trim());
    if (hit) { to.set(p.id, hit.id); continue; }
    const id = p.fresh ? p.id : newId();
    to.set(p.id, id); add.push({ id, name: p.name, owner_id, emoji: '' });
  }
  if (add.length) {
    const r = await supabase.from('people').upsert(add, { onConflict: 'id', ignoreDuplicates: true });
    if (r.error) throw r.error;
    void qc.invalidateQueries({ queryKey: ['people'] });
  }
  return { ...f, px: { ...px, items: px.items.map(i => i.who?.kind === 'person' && !same(i.id, i.who) && to.has(i.who.id) ? { ...i, who: { ...i.who, id: to.get(i.who.id)! } } : i) } };
}
