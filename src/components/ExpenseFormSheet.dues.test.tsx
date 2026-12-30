/* 行程頁開著的時候存一筆、刪一筆：底下「代購・要收回」那一列要跟著重讀，不用離開再進來 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '@/contexts/ToastContext';

const h = vi.hoisted(() => ({ due: 0, next: 0 }));
vi.mock('@/lib/supabaseClient', async () => {
  const { makeSupabaseMock } = await import('@/test/utils');
  const trip = { id: 't1', owner_id: 'u1', name: 'ZZ', emoji: '', currency: 'TWD', start_date: '2026-12-01', end_date: '2026-12-31', status: 'active', kind: 'trip', share_token: 't', owner_member_id: 'm0', settlement_mode: 'direct', payment_methods: ['現金'], card_id: null, hub_member_id: null, cash_rate_twd: null, cash_rate_foreign: null,
    trip_members: [{ id: 'm0', trip_id: 't1', name: '小美', emoji: '', sort_order: 0, person_id: 'p-r', user_id: null }] };
  const e = { id: 'e1', trip_id: 't1', created_by: 'u1', title: '藥妝', category_emoji: '', expense_date: '2026-12-02', foreign_amount: null, twd_amount: 1000, foreign_pending: false, twd_pending: false, payment_method: 'cash', expense_type: 'shared', settled_on_spot: false, is_sponsor: false, split_fill_currency: 'TWD', individual_member_id: null, payer_member_id: 'm0', payment_label: null, category_emoji_manual: false, card_id: null, deleted_at: null, version: 1, created_at: '2026-12-02', updated_at: '2026-12-02', expense_proxy_items: [],
    expense_splits: [{ id: 's', expense_id: 'e1', member_id: 'm0', is_participating: true, split_amount: null, split_amount_foreign: null, split_pending: true }] };
  const s = makeSupabaseMock({ trips: [trip], expenses: [e], people: [] }) as unknown as Record<string, unknown>;
  s.rpc = (n: string) => {
    if (/save_expense|delete_expense/.test(n)) h.due = h.next;
    const data = n === 'my_proxy_dues' ? h.due ? [{ trip_id: 't1', person_id: 'p', expense_id: 'e1', left: h.due }] : [] : /save_expense|delete_expense/.test(n) ? { status: 'saved', version: 2 } : null;
    const p = Promise.resolve({ error: null, data }) as Promise<unknown> & { abortSignal: () => unknown }; p.abortSignal = () => p; return p;
  };
  return { supabase: s };
});
import ExpenseListPage from '@/pages/ExpenseListPage';

const row = () => [...document.querySelectorAll('.owerow')].map(x => x.textContent!.replace(/\s/g, '')).join();
const open = async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } })}><ToastProvider><MemoryRouter initialEntries={['/trips/t1?expense=e1']}>
    <Routes><Route path="/trips/:id" element={<ExpenseListPage />} /></Routes></MemoryRouter></ToastProvider></QueryClientProvider>);
  return screen.findByDisplayValue('藥妝', undefined, { timeout: 4000 });
};
beforeEach(() => { localStorage.clear(); });
afterEach(cleanup);
it('存完：要收回的錢馬上出現', async () => {
  h.due = 0; h.next = 300; const t = await open(); expect(row()).not.toContain('要收回');
  fireEvent.change(t, { target: { value: '藥妝2' } }); fireEvent.click(screen.getByText('記下來'));
  await waitFor(() => expect(row()).toContain('要收回$300'), { timeout: 3000 });
});
it('刪掉：舊的金額不會留著', async () => {
  h.due = 300; h.next = 0; await open(); await waitFor(() => expect(row()).toContain('要收回$300'));
  fireEvent.click(screen.getByText(/刪除這筆|刪掉這筆|^刪除$|^刪掉$/)); 
  const all = await screen.findAllByText(/^(刪除|刪掉|要刪|刪掉這筆|刪除這筆)$/); fireEvent.click(all[all.length - 1]);
  await waitFor(() => expect(row()).not.toContain('要收回'), { timeout: 3000 });
});
