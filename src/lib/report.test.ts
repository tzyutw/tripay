/* 家人回報：離線先存、連線補送、不重複、不用別人的名義送。 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
const st = vi.hoisted(() => ({ insert: vi.fn(), user: 'u2' as string | null }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  from: vi.fn(() => ({ insert: st.insert })),
  auth: { getSession: () => Promise.resolve({ data: { session: st.user ? { user: { id: st.user } } : null } }) },
} }));
import { sendReport, flushReports } from './report';

const TRIP = '11111111-2222-3333-4444-555555555555';
const KEY = 'tripay.report.queue.v1';
const queue = () => JSON.parse(localStorage.getItem(KEY) ?? '[]');
const online = (v: boolean) => Object.defineProperty(navigator, 'onLine', { value: v, configurable: true });
beforeEach(() => { localStorage.clear(); st.insert.mockReset(); st.user = 'u2'; online(true); });

describe('回報問題', () => {
  it('自動附上哪一趟、哪個畫面、版本', async () => {
    st.insert.mockResolvedValue({ error: null });
    expect(await sendReport('  拉麵不見了 ', `/tripay/trips/${TRIP}/settlement`)).toBe('sent');
    expect(st.insert.mock.calls[0][0]).toMatchObject(
      { message: '拉麵不見了', trip_id: TRIP, screen: '結算', user_id: 'u2', app_version: expect.any(String) });
    expect(queue()).toEqual([]);
  });

  it('離線：先存著；連上後補送剛好 1 則，再補一次也不會多', async () => {
    online(false);
    expect(await sendReport('斷線時寫的', '/settings')).toBe('queued');
    expect(st.insert).not.toHaveBeenCalled();
    online(true); st.insert.mockResolvedValue({ error: null });
    await Promise.all([flushReports(), flushReports()]);
    await flushReports();
    expect(st.insert).toHaveBeenCalledTimes(1);
    expect(queue()).toEqual([]);
  });

  it('其實送到了、只是沒收到回覆：重送用同一個編號，撞到就當作送到了', async () => {
    st.insert.mockRejectedValueOnce(new Error('Failed to fetch'));
    expect(await sendReport('x', '/')).toBe('queued');
    st.insert.mockResolvedValue({ error: { code: '23505' } });
    await flushReports();
    expect(st.insert.mock.calls[1][0].id).toBe(st.insert.mock.calls[0][0].id);
    expect(queue()).toEqual([]);
  });

  it('換別人登入：不會用那個人的名義送；原本的人回來才送', async () => {
    online(false); await sendReport('小美寫的', '/'); online(true);
    st.insert.mockResolvedValue({ error: null });
    st.user = 'u9'; await flushReports();
    expect(st.insert).not.toHaveBeenCalled();
    st.user = 'u2'; await flushReports();
    expect(st.insert).toHaveBeenCalledTimes(1);
  });

  it('連存都存不了：老實回報沒送出去', async () => {
    st.insert.mockResolvedValue({ error: { message: 'x' } });
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    expect(await sendReport('x', '/')).toBe('failed');
    spy.mockRestore();
  });

  it('沒登入：不送', async () => {
    st.user = null;
    expect(await sendReport('x', '/')).toBe('failed');
    expect(st.insert).not.toHaveBeenCalled();
  });
});
