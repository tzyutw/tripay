import { describe, it, expect, vi, afterEach } from 'vitest';
import { deriveDisplayStatus } from './deriveStatus';
import { defaultExpDate } from '@/components/ExpenseFormSheet';

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));

/* 用當地時間造時刻，跑測試的機器在哪個時區都量得到。
   台灣、日本時區的實際畫面由 實作_斷網與重送測試.cjs 走。 */
describe('今天是手機當地的今天', () => {
  afterEach(() => vi.useRealTimers());
  it.each([[0, 10], [7, 20], [8, 10], [23, 50]])('出發日 %i:%i 是旅途中，記在出發日', (h, m) => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 2, 14, h, m));
    expect(deriveDisplayStatus({ status: 'active', start_date: '2026-03-14' })).toBe('active');
    expect(defaultExpDate({ end_date: '2026-03-18' })).toBe('2026-03-14');
  });
});
