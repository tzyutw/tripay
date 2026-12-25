/* 改匯率後補算台幣：只送台幣那幾欄，讀完才被改過的那筆重讀再算（024 的 apply_trip_rate） */
import { it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { render } from '@/test/utils';
import { bootStub, rows, stub } from '@/test/stubSupabase';
vi.mock('@/lib/supabaseClient', () => ({ get supabase() { return stub(); } }));
import TripFormSheet from './TripFormSheet';

type Rpc = (fn: string, a: { p_rows: Record<string, unknown>[] }) => unknown;
beforeEach(() => bootStub('screen=s02&trip=t1'));

async function changeRate(before: (n: number) => void) {
  const [auto, typed] = rows().expenses;
  Object.assign(auto, { foreign_amount: 43000, twd_amount: null, twd_pending: true, twd_from_rate: false });
  Object.assign(typed, { foreign_amount: 43000, twd_amount: 777, twd_pending: false, twd_from_rate: false });
  const db = stub() as unknown as { rpc: Rpc }, rpc = db.rpc, sent: Record<string, unknown>[][] = [];
  db.rpc = (fn, a) => { if (fn === 'apply_trip_rate') { sent.push(a.p_rows); before(sent.length); } return rpc(fn, a); };
  const done = vi.fn();
  render(<TripFormSheet tripId="t1" onClose={done} onCreated={() => {}} />);
  const box = await waitFor(() => { const x = document.querySelector<HTMLInputElement>('input[inputmode="decimal"]'); expect(x).not.toBeNull(); return x!; });
  await waitFor(() => expect((screen.getByPlaceholderText('例如：沖繩四人行 ☀️') as HTMLInputElement).value).not.toBe(''));
  fireEvent.change(box, { target: { value: '43' } });
  fireEvent.click(screen.getByText('儲存'));
  await waitFor(() => expect(done).toHaveBeenCalled());
  return { auto, typed, sent };
}

it('只送台幣那幾欄；手動填的台幣不動；同時改的標題留得住', async () => {
  const { auto, typed, sent } = await changeRate(() => { rows().expenses[0].title = '剛改的標題'; });
  expect(sent).toHaveLength(1);
  expect(Object.keys(sent[0][0]).sort()).toEqual(['exchange_rate', 'foreign_amount', 'id', 'twd_amount']);
  expect(auto).toMatchObject({ title: '剛改的標題', twd_amount: 1000, twd_pending: false, twd_from_rate: true });
  expect(typed.twd_amount).toBe(777);
});

it('送出前外幣金額剛好被改：重讀再算，用新的金額', async () => {
  const { auto, sent } = await changeRate(n => { if (n === 1) rows().expenses[0].foreign_amount = 86000; });
  expect(sent).toHaveLength(2);
  expect(auto).toMatchObject({ foreign_amount: 86000, twd_amount: 2000 });
});
