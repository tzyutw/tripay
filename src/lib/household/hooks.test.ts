import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAfterRead } from './hooks';

describe('按了存檔，別處的帳還在讀', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const open = (reading: boolean) => {
    const go = vi.fn(), h = renderHook(({ r, v }: { r: boolean; v: string }) => useAfterRead(r, () => go(v)), { initialProps: { r: reading, v: '甲' } });
    act(() => h.result.current[1]());
    return { ...h, go };
  };
  it('讀完就接著存一次，用最新的內容', () => {
    const { go, result, rerender } = open(true);
    expect(result.current[0]).toBe(true); expect(go).not.toHaveBeenCalled();
    rerender({ r: false, v: '乙' }); expect(go.mock.calls).toEqual([['乙']]); expect(result.current[0]).toBe(false);
    act(() => { vi.advanceTimersByTime(10_000); }); rerender({ r: true, v: '丙' }); rerender({ r: false, v: '丙' }); expect(go).toHaveBeenCalledTimes(1);
  });
  it('最多等 4 秒；中間重讀也不會重新算時間', () => {
    const { go, rerender } = open(true);
    act(() => { vi.advanceTimersByTime(3000); }); rerender({ r: true, v: '甲' }); act(() => { vi.advanceTimersByTime(900); }); expect(go).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(200); }); expect(go).toHaveBeenCalledTimes(1);
  });
  it('等的時候離開頁面：馬上照存一次；沒在等就不會', () => {
    const { go, unmount } = open(true); unmount(); act(() => { vi.advanceTimersByTime(10_000); }); expect(go).toHaveBeenCalledTimes(1);
    const b = open(false); expect(b.go).toHaveBeenCalledTimes(1); b.unmount(); expect(b.go).toHaveBeenCalledTimes(1);
  });
});
