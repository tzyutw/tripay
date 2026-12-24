import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readStoredSession, sessionKey, withStoredSession } from './storedSession';

const KEY = sessionKey(import.meta.env.VITE_SUPABASE_URL as string);
const saved = { access_token: 'old', refresh_token: 'r', user: { id: 'u1' } };
const put = () => localStorage.setItem(KEY, JSON.stringify(saved));
type R = { data: { session: { access_token: string } | null }; error: unknown };
const token = (r: unknown) => (r as R).data.session?.access_token ?? null;
const online = (v: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(v);

describe('手機上存著的登入資料', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('鍵名與 supabase-js 的預設相同，否則已登入的人會被登出', () => {
    expect(sessionKey('https://abcd.supabase.co')).toBe('sb-abcd-auth-token');
  });

  it('壞掉或缺欄位的資料當作沒有', () => {
    localStorage.setItem(KEY, '{');
    expect(readStoredSession()).toBeNull();
    localStorage.setItem(KEY, JSON.stringify({ access_token: 'x' }));
    expect(readStoredSession()).toBeNull();
  });

  it('沒網路：直接用手機上那一份，不去換新的', async () => {
    put(); online(false);
    const real = vi.fn();
    expect(token(await withStoredSession(real as never)())).toBe('old');
    expect(real).not.toHaveBeenCalled();
  });

  it('換太久：先用手機上那一份', async () => {
    put(); online(true);
    const get = withStoredSession((() => new Promise(() => {})) as never);
    const p = get();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(token(await p)).toBe('old');
    /* 緊接著再問不必重等（時間沒有往前走也要拿得到） */
    expect(token(await get())).toBe('old');
  });

  it('換得到就用新的', async () => {
    put(); online(true);
    const real = async () => ({ data: { session: { access_token: 'new' } }, error: null });
    expect(token(await withStoredSession(real as never)())).toBe('new');
  });

  it('等的時候真的登出了（手機上那一份被清掉）→ 沒登入', async () => {
    put(); online(true);
    const real = async () => { localStorage.clear(); return { data: { session: null }, error: null }; };
    expect(token(await withStoredSession(real as never)())).toBeNull();
  });
});
