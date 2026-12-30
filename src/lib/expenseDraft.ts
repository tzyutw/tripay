/* 「記一筆」還沒存的內容。放在手機上（localStorage），一趟一份。
 *
 * 由來：碰到表單外面的灰底，打好的全部不見；手機把 App 關掉也一樣。
 *
 * `id` 是這一筆將來在資料庫的編號，由手機先產生。訊號慢時按了兩次「記下來」，
 * 兩次帶的是同一個編號，所以只會有一筆。
 * `sent`＝送出當時的內容（null＝還沒送出過）。送出不等於成功：可能存進去了，也可能沒有。
 * `apart`＝問過「是同一筆嗎」、回答不是的那幾筆（別人記的），不再問第二次。
 * `mixed`＝改過又送過，資料庫裡可能是其中任何一種，清單上看到這筆也不能當作這份已經存好。
 */
import type { FormState } from '@/components/ExpenseFormSheet';

export interface ExpenseDraft { id: string; sent: string | null; mixed?: boolean; apart?: string[]; f: FormState }

const key = (tripId: string) => `tripay.draft.${tripId}`;

/** `crypto.randomUUID` 要 iOS 15.4 以上，舊的自己組 */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 有沒有值得留的東西。只選了付款人或日期不算 */
export function worthKeeping(f: FormState): boolean {
  if (f.px?.items.some(i => i.who || i.amt.trim())) return true;
  return [f.title, f.forAmt, f.twdAmt, f.note, ...Object.values(f.indiv)].some(v => v.trim() !== '');
}

export function saveDraft(tripId: string, d: ExpenseDraft): void {
  try { localStorage.setItem(key(tripId), JSON.stringify(d)); } catch { /* 隱私模式寫不進去就算了 */ }
}

/** 用來比「送出之後有沒有再改過」。名單收合與否不是內容 */
export const snapshot = (f: FormState): string => JSON.stringify({ ...f, partsOpen: false });

/** 上次送出的那筆可能已經存好，現在打的是不是另一筆：品名換了；沒寫品名就看金額。
 *  是的話要用新編號，寧可多一筆也不要蓋掉那筆 */
export function isAnother(sent: string, f: FormState): boolean {
  const old = JSON.parse(sent) as FormState;
  if (old.title.trim() || f.title.trim()) return old.title.trim() !== f.title.trim();
  return old.forAmt !== f.forAmt || old.twdAmt !== f.twdAmt;
}

const SAVED = 'tripay:expense-saved';

/** 存進去了：內容跟送出時一樣才清掉；送出後又改過的留著，那是使用者還沒存的東西 */
export function draftSaved(tripId: string, id: string, sent: string): void {
  try {
    const d = read(tripId);
    if (d?.id === id && snapshot(d.f) === sent) localStorage.removeItem(key(tripId));
  } catch { /* 同上 */ }
  window.dispatchEvent(new CustomEvent(SAVED, { detail: { id, sent } }));
}

/** 說過「連不上」之後才慢慢存好的那次，開著的表單要知道 */
export function onExpenseSaved(cb: (id: string, sent: string) => void): () => void {
  const h = (e: Event) => {
    const d = (e as CustomEvent<{ id: string; sent: string }>).detail;
    cb(d.id, d.sent);
  };
  window.addEventListener(SAVED, h);
  return () => window.removeEventListener(SAVED, h);
}

/**
 * 分帳那一列的編號，由「哪一筆＋哪個人」固定算出來。
 * 同一筆重送時每個人都是同一個編號，資料庫不可能多出第二份。
 */
export function splitId(expenseId: string, memberId: string): string {
  const [a, b] = [expenseId, memberId].map(x => x.replace(/-/g, ''));
  if (!/^[0-9a-f]{32}$/i.test(a) || !/^[0-9a-f]{32}$/i.test(b)) return `${expenseId}:${memberId}`;
  const h = [...a].map((c, i) => (parseInt(c, 16) ^ parseInt(b[i], 16)).toString(16)).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 使用者自己清掉。只清自己那一份 */
export function clearDraft(tripId: string, id: string): void {
  try { if (read(tripId)?.id === id) localStorage.removeItem(key(tripId)); } catch { /* 同上 */ }
}

function read(tripId: string): ExpenseDraft | null {
  const raw = localStorage.getItem(key(tripId));
  return raw ? JSON.parse(raw) as ExpenseDraft : null;
}

/**
 * @param base    空白表單；以後多了欄位，舊的那份也補得齊
 * @param members 這趟現在的成員；中途被移除的人要拿掉
 * @param saved   清單上已經有的消費：上次其實有存進去，就不要再拿出來
 */
export function loadDraft(
  tripId: string, base: FormState, members: string[],
  saved: { id: string; expense_splits: unknown[] }[],
): ExpenseDraft | null {
  try {
    const d = read(tripId);
    if (!d?.id || !d.f) return null;
    const has = (id: string | null) => id != null && members.includes(id);
    const f: FormState = { ...base, ...d.f };
    f.parts = f.parts.filter(has);
    f.payer = has(f.payer) ? f.payer : null;
    f.single = has(f.single) ? f.single : null;
    /* 代購：不在的人變回還沒填，那一件留著 */
    if (f.px) f.px = { ...f.px, items: f.px.items.map(i => ({ ...i, by: has(i.by) ? i.by : null, who: i.who?.kind === 'member' && !has(i.who.id) ? null : i.who })) };
    if (f.kind === 'single' && !f.single && f.cardId === undefined) f.kind = 'shared';   // 帳單的不退回一起分：會算到別人頭上，留空讓他重選
    if (!worthKeeping(f)) return null;
    /* 分帳的人也要齊才算存好；只存到一半的留著，再按一次會補完 */
    const row = !d.mixed && d.sent === snapshot(d.f) ? saved.find(e => e.id === d.id) : undefined;
    const need = (f.px?.on ? f.px.rest === 'own' : f.kind === 'single') ? 1 : f.parts.length;
    if (row && row.expense_splits.length >= need) { clearDraft(tripId, d.id); return null; }
    return { id: d.id, sent: d.sent ?? null, mixed: d.mixed, apart: d.apart, f };
  } catch { return null; }
}
