/* 代購打的新名字：存這一筆的時候才加進自己的通訊錄（沒網路時也能先打好） */
import type { QueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';

export async function addProxyPeople(L: { id: string; name: string }[], qc: QueryClient): Promise<void> {
  if (!L.length) return;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('未登入');
  /* 編號是手機先產生的：上次其實加進去了，再送一次不會多一位 */
  const { error } = await supabase.from('people').upsert(L.map(p => ({ id: p.id, name: p.name, owner_id: session.user.id, emoji: '' })), { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw error;
  void qc.invalidateQueries({ queryKey: ['people'] });
}
