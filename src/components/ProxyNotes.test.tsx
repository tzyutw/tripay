/* 行程頁「代購・要收回」那一列：都收齊了也要走得回去 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { proxyDues, proxyPast, type ProxyDue, type ProxyPast } from '@/lib/proxyDues';
import type { TripWithMembers } from '@/types/database';
import { ProxyDues } from './ProxyNotes';

const past = { id: 's', person_id: 'p', person_name: '阿明', person_emoji: '', amount: 630, settled_on: '2026-03-20', created_at: '', household_settlement_id: null,
  proxy_payments: [{ expense_id: 'e1', got: 630, off: 0, off_back: 0 }] } as ProxyPast;
const show = (D: Partial<ProxyDue>[], P: ProxyPast[], ids = ['e1']) => {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(proxyDues().queryKey, D as ProxyDue[]); qc.setQueryData(proxyPast().queryKey, P);
  render(<QueryClientProvider client={qc}><MemoryRouter><ProxyDues trip={{ id: 't1', kind: 'trip', owner_member_id: 'm1' } as TripWithMembers} expenses={ids.map(id => ({ id }))} /></MemoryRouter></QueryClientProvider>);
};
afterEach(cleanup);
describe('行程頁的代購那一列', () => {
  it('還有沒收的：說多少、幾個人', () => { show([{ trip_id: 't1', person_id: 'p', left: 630 }], []); expect(screen.getByRole('button').textContent).toContain('$ 630'); });
  it('都收齊了還在，按錯才改得回來', () => { show([], [past]); expect(screen.getByRole('button').textContent).toBe('代購・都結清了'); });
  it('別趟收的、沒有代購的，不出現', () => { show([], [past], ['e9']); expect(screen.queryByRole('button')).toBeNull(); });
});
