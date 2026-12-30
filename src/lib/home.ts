/* 三個主功能，和這支手機上次用的是哪一個。
   Rozi 2026-12-29：「第一次進來有主選頁，但之後做成漢堡選單切換」。
   只有自己選的才記（選擇頁、選單、接受邀請）；從別處繞進某一頁不算換了主功能。 */
import { readStoredSession } from '@/lib/storedSession';

export type Home = 'trip' | 'daily' | 'bill';
/** 選擇頁和選單共用這一份，要多一個主功能就在這裡加一行 */
export const HOMES: { id: Home; name: string; desc: string; path: string }[] = [
  { id: 'trip', name: '旅遊', desc: '一起出去玩，算好誰要給誰多少', path: '/' },
  { id: 'daily', name: '日常', desc: '吃飯、房租，看這個月付了多少', path: '/daily' },
  { id: 'bill', name: '帳單', desc: '家人刷你的副卡，算好每個人要還多少', path: '/?tab=bill' },
];
export const homeOf = (id: Home) => HOMES.find(h => h.id === id)!;

/* 分帳號記：同一支手機換人登入，新的人也看得到選擇頁 */
const key = () => `tripay.home.${readStoredSession()?.user.id ?? 'local'}`;
/* 無痕模式存不了時先記在這裡，免得選完又跳回選擇頁 */
const mem = new Map<string, string>();
const read = () => { try { return localStorage.getItem(key()) ?? mem.get(key()); } catch { return mem.get(key()); } };

/** 上次用的那一個；空的＝還沒選過，要出現選擇頁 */
export const lastHome = (): Home | null => HOMES.find(h => h.id === read())?.id ?? null;
export function rememberHome(id: Home): void {
  mem.set(key(), id);
  try { localStorage.setItem(key(), id); } catch { /* 存不了就下次打開再選一次 */ }
}
/** 從邀請連結進來的人直接看那份帳，之後不再問；自己選過的不覆蓋 */
export const seedHome = (id: Home) => { if (!lastHome()) rememberHome(id); };
