/* 這趟確認過的每一次結算，由新到舊。行程頁的「複製文字摘要」和結算頁共用 */
import { queryOptions } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import type { Settlement, SettlementItem } from '@/types/database';

export type SettlementWithItems = Settlement & { settlement_items: SettlementItem[] };

export const settlementsOf = (tripId: string | undefined) => queryOptions({
  queryKey: ['settlement', tripId], enabled: Boolean(tripId),
  queryFn: async () => {
    const { data, error } = await supabase.from('settlements').select('*, settlement_items(*)')
      .eq('trip_id', tripId!).eq('status', 'confirmed').order('created_at', { ascending: false });
    /* 讀不到要拋出來：當成「沒結算過」的話，已結算的行程會顯示另一組金額 */
    if (error) throw error;
    return (data ?? []) as SettlementWithItems[];
  },
});
