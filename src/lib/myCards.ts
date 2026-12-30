/* 持卡人（例：小美）看自己的副卡，以及你這邊的邀請與解除。
   一律走資料庫函式（020／021），不直接讀表：一起分的消費不能把整筆金額給出去。
   函式還沒套用時全部當作「沒有」，入口就不出現。 */
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { linkTo } from '@/lib/deepLink';

/** 自己的副卡刷的一筆。owe＝這筆自己要出多少（不用還的是 0） */
export interface MyRow { date: string; title: string; amt: number; owe: number }
/** 別人的卡刷、分給自己的一筆。只有自己那一份，沒有整筆金額 */
export interface MyShare { date: string; title: string; owe: number }
/** total＝這個月總共要還多少、left＝還剩多少沒還（負數＝對方要還你）。
    結算過的月份以結算當時的金額為準，所以可能跟明細加起來不同（結算後又補記） */
export interface MyMonth { ym: string; paid: boolean; total?: number; left?: number; rows: MyRow[]; share: MyShare[] }
export interface MyBook { person_id: string; name: string; emoji: string; owner: string; cards: { nickname: string; last4: string | null }[]; months: MyMonth[] }

const add = (a: number[]) => a.reduce((x, y) => x + y, 0);
export const used = (m: MyMonth) => add(m.rows.map(r => r.amt));
export const shared = (m: MyMonth) => add(m.share.map(r => r.owe));
export const owes = (m: MyMonth) => add(m.rows.map(r => r.owe)) + shared(m);
export const total = (m: MyMonth) => m.total ?? owes(m);
export const left = (m: MyMonth) => m.left ?? (m.paid ? 0 : owes(m));
export const yearsOf = (b: MyBook) => [...new Set(b.months.map(m => m.ym.slice(0, 4)))].sort().reverse();

export async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>)(fn, args);
  /* PGRST202＝資料庫還沒有這支函式（020／021 還沒套用）：當作沒有，不要每次開首頁都記一筆錯誤 */
  if ((error as { code?: string } | null)?.code === 'PGRST202') return null as T;
  if (error) throw error;
  return data as T;
}

export const useMyBooks = () => useQuery({ queryKey: ['my-cards'], queryFn: async () => { const r = await call<MyBook[] | null>('my_card_books'); return Array.isArray(r) ? r : []; } });

/** 這個人的帳號連上了沒 */
export interface LinkState { linked: boolean; email: string | null }
export const usePersonLink = (personId: string | null) => useQuery({
  queryKey: ['person-link', personId], enabled: Boolean(personId), retry: false,
  queryFn: async () => { const r = await call<LinkState | null>('person_link_state', { p_person_id: personId }); return typeof r?.linked === 'boolean' ? r : null; },
});
export const newInvite = (personId: string) => call<string>('create_person_invite', { p_person_id: personId });
export const unlinkPerson = (personId: string) => call<boolean>('unlink_person', { p_person_id: personId });

/** 登入前只拿得到是誰邀的；登入後才有名字 */
export interface InvitePeek { ok: boolean; owner: string | null; name: string | null; emoji: string | null }
export const peekInvite = (code: string) => call<InvitePeek>('peek_person_invite', { p_code: code });
export const acceptInvite = (code: string) => call<boolean>('accept_person_invite', { p_code: code });

/** 帶 openExternalBrowser：從 LINE 點開會改用手機的瀏覽器，不然 Google 不給登入 */
export const inviteUrl = (code: string, path = 'card-invite') => linkTo(`${path}/${code}`, 'openExternalBrowser=1');

/* Google 登入完只會回到首頁，先把代碼記在這支手機，回來再接著走。
   日常記成「daily-invite/代碼」、一起記一趟記成「join/代碼」，副卡的只有代碼 */
const KEY = 'tripay.cardInvite';
export const rememberInvite = (code: string) => { try { localStorage.setItem(KEY, code); } catch { /* 存不了就要再點一次連結 */ } };
export const pendingInvite = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const pendingInvitePath = () => { const c = pendingInvite(); return c && (c.includes('/') ? `/${c}` : `/card-invite/${c}`); };
export const forgetInvite = () => { try { localStorage.removeItem(KEY); } catch { /* 同上 */ } };
