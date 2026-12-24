/* 整頁壞掉：有話講、有下一步、記得到錯誤；登入的人可以回報，訪客看不到回報鈕。 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { render, supabaseWrites } from '@/test/utils';
const st = vi.hoisted(() => ({ user: { id: 'u2' } as { id: string } | null }));
vi.mock('@/lib/supabaseClient', async () => {
  const { makeSupabaseMock } = await import('@/test/utils');
  const sb = makeSupabaseMock();
  sb.auth.getSession = vi.fn(() => Promise.resolve({ data: { session: st.user ? { user: st.user } : null }, error: null })) as never;
  return { supabase: sb };
});
import ErrorBoundary from './ErrorBoundary';
import { supabase } from '@/lib/supabaseClient';

const Boom = ({ msg }: { msg: string }) => { throw new Error(msg); };
beforeEach(() => { localStorage.clear(); supabaseWrites.length = 0; vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

describe('整頁壞掉', () => {
  it('不是一片白；後台多 1 筆', async () => {
    st.user = { id: 'u2' };
    render(<ErrorBoundary><Boom msg="壞掉一" /></ErrorBoundary>);
    expect(screen.getByText('這一頁打不開')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新整理' })).toBeInTheDocument();
    await waitFor(() => expect(supabaseWrites.filter(w => w.table === 'client_error_log')).toHaveLength(1));
    expect((supabaseWrites[0].payload as { message: string; kind: string }[])[0])
      .toMatchObject({ kind: 'other', message: '整頁壞掉：壞掉一' });
  });

  it('登入的人可以回報：空白會提醒，寫了才送', async () => {
    st.user = { id: 'u2' };
    render(<ErrorBoundary><Boom msg="壞掉二" /></ErrorBoundary>);
    fireEvent.click(await screen.findByRole('button', { name: '回報問題' }));
    fireEvent.click(screen.getByRole('button', { name: '送出' }));
    expect(screen.getByText('寫一句發生什麼事')).toBeInTheDocument();
    expect(supabaseWrites.filter(w => w.table === 'user_reports')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('發生什麼事'), { target: { value: '按結算就白掉' } });
    fireEvent.click(screen.getByRole('button', { name: '送出' }));
    await screen.findByText('送出了，Rozi 會看到');
    expect(supabaseWrites.filter(w => w.table === 'user_reports')).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('沒登入：不寫錯誤紀錄表、走只收畫面與訊息的那一條，也沒有回報鈕', async () => {
    st.user = null;
    render(<ErrorBoundary><Boom msg="壞掉三 zz@example.test 0912345678" /></ErrorBoundary>);
    await waitFor(() => expect(supabase.rpc).toHaveBeenCalledWith('guest_log_error', expect.anything()));
    const args = vi.mocked(supabase.rpc).mock.calls.at(-1)![1] as unknown as Record<string, string>;
    expect(Object.keys(args).sort()).toEqual(['p_kind', 'p_message', 'p_screen', 'p_version']);
    expect(args.p_message).toBe('整頁壞掉：壞掉三 … …');
    expect(supabaseWrites).toEqual([]);
    expect(screen.queryByRole('button', { name: '回報問題' })).toBeNull();
  });
});
