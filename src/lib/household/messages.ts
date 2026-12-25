/* 日常記帳的文案，同一句只寫在這裡。 */
import { md } from '@/lib/format';
import { isOffline, MSG_SAVE_FAIL } from '@/lib/messages';
import { spaced, type Candidate } from './ledger';

export const MSG_READ_FAIL_T = '現在讀不到你的日常記帳';
export const MSG_ELSEWHERE_FAIL = '旅遊和副卡帳單現在讀不到';
export const MSG_PROXY_FAIL = '代購的帳現在讀不到';
export const MSG_PROXY_WAIT = '台幣還沒填的先記著了，補上就會算進來。';
export const MSG_SETTLED = '這筆結清過了，要先到「跟家人的帳」改回還沒';
export const MSG_CHANGED_ENTRY = '家人剛改過這筆。再按一次會用你的蓋掉';
export const MSG_CHANGED_BILL = '帳剛剛有變動，再看一次數字';
export const MSG_GONE = '這筆已經被刪掉了';
export const MSG_MEMBER_USED = '這位已經有帳了，拿不掉';
export const MSG_UNDONE = '這次結清已經改回去了';

/** 訊號慢時可能其實存到了，所以不說沒存到；再按一次不會變兩筆 */
export const MSG_UNSURE = '連不上網路，不確定有沒有存到。再按一次就好，不會重複';
export const MSG_NOT_YOURS = '這筆是家人付的，要請付錢或記帳的人來改';
export const MSG_ALREADY = '剛剛那次其實記好了';
export const MSG_SETTLED_EDIT = '這筆結清過，改了之後的差額會放回還沒結的帳';

/** 三邊（旅遊、帳單、日常）記到同一筆時問的，每一邊都用這一份 */
export const DUP_T = '這筆好像記過了', DUP_APART = '是另一筆', DUP_SAME = '不用再記';
const twd = (n: number) => `$ ${Math.round(n).toLocaleString('en-US')}`;
export const dupText = (c: Candidate) =>
  `${c.where}裡有一筆 ${md(c.date)} 的「${c.what}」，${c.foreign ? `台幣是 ${twd(c.twd)}` : `也是 ${twd(c.twd)}`}${c.by && `，${spaced(c.by).trimStart()}付的`}。`;

export type ErrorCode = 'changed' | 'settled' | 'gone' | 'payer' | 'other';
/** 資料庫的錯誤代碼，對照 030_household.sql */
export function codeOf(e: unknown): ErrorCode {
  const c = (e as { code?: unknown } | null)?.code;
  return c === 'HH001' ? 'changed' : c === 'HH002' ? 'settled' : c === 'HH004' ? 'payer' : c === '42501' ? 'gone' : 'other';
}
export function errorText(e: unknown, by: Partial<Record<ErrorCode, string>> = {}): string {
  const c = codeOf(e);
  if (c !== 'other' && by[c]) return by[c]!;
  if (c === 'changed') return MSG_CHANGED_BILL;
  if (c === 'settled') return MSG_SETTLED;
  if (c === 'gone') return MSG_GONE;
  if (c === 'payer') return MSG_NOT_YOURS;
  return isOffline(e) ? MSG_UNSURE : MSG_SAVE_FAIL;
}
