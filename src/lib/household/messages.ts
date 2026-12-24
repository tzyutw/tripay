/* 日常記帳的文案，同一句只寫在這裡。 */
import { isOffline, MSG_SAVE_FAIL, MSG_SAVE_OFFLINE } from '@/lib/messages';

export const MSG_READ_FAIL_T = '現在讀不到你的日常記帳';
export const MSG_ELSEWHERE_FAIL = '旅遊和副卡帳單現在讀不到';
export const MSG_SETTLED = '這筆結清過了，要先到「跟家人的帳」改回還沒';
export const MSG_CHANGED_ENTRY = '家人剛改過這筆。再按一次會用你的蓋掉';
export const MSG_CHANGED_BILL = '帳剛剛有變動，再看一次數字';
export const MSG_GONE = '這筆已經被刪掉了';
export const MSG_MEMBER_USED = '這位已經有帳了，拿不掉';
export const MSG_UNDONE = '這次結清已經改回去了';

export type ErrorCode = 'changed' | 'settled' | 'gone' | 'other';
/** 資料庫的錯誤代碼，對照 030_household.sql */
export function codeOf(e: unknown): ErrorCode {
  const c = (e as { code?: unknown } | null)?.code;
  return c === 'HH001' ? 'changed' : c === 'HH002' ? 'settled' : c === '42501' ? 'gone' : 'other';
}
export function errorText(e: unknown, by: Partial<Record<ErrorCode, string>> = {}): string {
  const c = codeOf(e);
  if (c !== 'other' && by[c]) return by[c]!;
  if (c === 'changed') return MSG_CHANGED_BILL;
  if (c === 'settled') return MSG_SETTLED;
  if (c === 'gone') return MSG_GONE;
  return isOffline(e) ? MSG_SAVE_OFFLINE : MSG_SAVE_FAIL;
}
