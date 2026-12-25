/* 後台入口：只有管理者在設定頁看得到，有要處理的多一個紅點；其他人看到的是「回報問題」。 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import { render } from '@/test/utils';

const st = vi.hoisted(() => ({ admin: null as boolean | null | 'error', reports: [] as unknown[] }));
vi.mock('@/lib/supabaseClient', async () => {
  const { makeSupabaseMock } = await import('@/test/utils');
  const sb = makeSupabaseMock({});
  sb.auth.getUser = vi.fn(() => Promise.resolve({
    data: { user: { id: 'u1', email: 'x@example.test', user_metadata: { full_name: 'Rozi' } } }, error: null,
  })) as never;
  sb.auth.getSession = vi.fn(() => Promise.resolve({ data: { session: { user: { id: 'u1' } } }, error: null })) as never;
  sb.rpc = vi.fn((fn: string) => Promise.resolve(fn === 'admin_snapshot' ? { data: { trips: [], expenses: [], settlements: [], users: [] }, error: null }
    : fn === 'admin_extras' ? { data: { reports: st.reports }, error: null } : fn !== 'admin_check' ? { data: [], error: null }
    : st.admin === 'error' ? { data: null, error: { message: 'Could not find the function public.admin_check' } }
    : { data: st.admin, error: null })) as never;
  return { supabase: sb };
});

import SettingsPage from '@/pages/SettingsPage';
import { supabase } from '@/lib/supabaseClient';

const show = () => render(
  <Routes>
    <Route path="/settings" element={<SettingsPage />} />
    <Route path="/admin" element={<div>後台頁</div>} />
  </Routes>, { route: '/settings' });

beforeEach(() => { st.admin = null; st.reports = []; vi.mocked(supabase.rpc).mockClear(); });

describe('設定頁的後台入口', () => {
  it('管理者：看得到入口，按了進後台', async () => {
    st.admin = true;
    show();
    fireEvent.click(await screen.findByText('後台（只有你看得到）'));
    expect(await screen.findByText('後台頁')).toBeInTheDocument();
  });

  it.each([[false], [null], ['error']] as const)('不是管理者（admin_check 回 %s）：沒有入口', async v => {
    st.admin = v;
    show();
    await screen.findByText('Rozi');
    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith('admin_check'));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByText(/後台/)).toBeNull();
    /* 改看到「回報問題」，按了開得起來；也沒有去抓後台的資料 */
    fireEvent.click(await screen.findByRole('button', { name: '回報問題' }));
    expect(await screen.findByRole('dialog', { name: '回報問題' })).toBeInTheDocument();
    expect(vi.mocked(supabase.rpc).mock.calls.map(c => c[0]).filter(f => (f as string) !== 'admin_check')).toEqual([]);
  });

  it('管理者：有還沒處理的才有紅點，念得出幾件；沒有「回報問題」', async () => {
    st.admin = true;
    const { unmount } = show();
    await screen.findByText('後台（只有你看得到）');
    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith('admin_extras'));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByRole('img', { name: /要處理/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '回報問題' })).toBeNull();
    unmount();
    st.reports = [{ id: 'a', handled_at: null }, { id: 'b', handled_at: '2026-12-24T00:00:00Z' }, { id: 'c', handled_at: null }];
    show();
    expect(await screen.findByRole('img', { name: '有 2 件要處理' })).toBeInTheDocument();
  });
});
