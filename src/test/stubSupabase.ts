/* 單元測試借用量測靶的樁：它的新增／修改／刪除真的會動資料，而且跟資料庫一樣嚴。
 * 用法（vi.mock 要寫在測試檔最上層）：
 *   vi.mock('@/lib/supabaseClient', () => ({ get supabase() { return stub(); } }));
 *   beforeEach(() => bootStub('p2=1'));
 */
import { vi } from 'vitest';

type Rows = Record<string, Record<string, unknown>[]>;
const w = window as unknown as { __SUPABASE_STUB__: never; __ROWS__: Rows; __FAIL__?: string | null; __WRITES__: string[] };

export const stub = () => w.__SUPABASE_STUB__;
/** 樁裡現在真正的資料 */
export const rows = () => w.__ROWS__;
export const writes = () => w.__WRITES__;
/** 日常已經知道登入的人是通訊錄裡的 Rozi */
export const knowSelf = () => { rows().household_members = [{ id: 'h-rozi', name: 'Rozi', emoji: '', user_id: 'u1', person_id: 'p-rozi' }]; };
export const setFail = (v: string | null) => { w.__FAIL__ = v; };

export async function bootStub(query: string) {
  window.history.replaceState(null, '', `/harness.html?${query}`);
  setFail(null);
  vi.resetModules();
  await import('@/test/harness/installStub');
}
