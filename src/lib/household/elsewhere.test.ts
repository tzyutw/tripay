import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { groupElsewhere } from './api';
import { countedNote } from '@/lib/billImport/plan';

const M = [{ id: 'a', name: 'Rozi' }, { id: 'b', name: '小美' }];
const row = (id: string, twd: number, o: object = {}) => ({ id, trip_id: 's', twd_amount: twd, foreign_amount: null, expense_type: 'shared', payer_member_id: 'a', individual_member_id: 'b', is_sponsor: false, note: null, deleted_at: null, expense_date: '2026-12-20',
  expense_splits: [{ member_id: 'b', is_participating: true, split_amount: null }], trips: { id: 's', kind: 'statement', name: '12 月帳單', owner_member_id: 'a', trip_members: M }, ...o });
const list = (...L: object[]) => groupElsewhere(L as never).map(x => [x.amount, x.note]);

describe('沒有算在上面的：副卡帳單', () => {
  const seen = { is_sponsor: true, individual_member_id: null, note: countedNote({ place: '日常', where: '日常' }) };
  it('匯入時認過「算過了」的不再列一次；自己按「不用還」的照列', () => {
    expect(list(row('1', 180), row('2', 1200, seen))).toEqual([[180, '副卡帳單，扣掉別處算過的']]);
    expect(list(row('1', 180), row('2', 1200, { ...seen, note: null }))).toEqual([[1380, '副卡帳單']]);
    expect(list(row('1', 180), row('2', 1200, { ...seen, note: '上次算過了' }))).toEqual([[1380, '副卡帳單']]);
    expect(list(row('2', 1200, { ...seen, note: countedNote({ place: '旅遊', where: '「釜山」' }) }))).toEqual([]);
  });
});
