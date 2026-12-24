/* 連 Gmail 的通行證。
 *
 * - 整頁去 Google、整頁回來，跟現在的登入同一種走法。Google 建議的小視窗要載入外部程式，
 *   而且 iPhone 從主畫面打開時小視窗常常回不來。
 * - 通行證**只放在這支檔案的變數裡**：不寫進手機儲存區、不寫進資料庫、不印出來。重新整理就沒了。
 * - Google 把通行證放在網址的 # 後面送回來。`takeReturn()` 要在 supabase 建立之前跑
 *   （supabaseClient.ts 第一行就 import 這支）：先把網址洗乾淨，supabase 才不會把它當成登入憑證。
 */
import { GMAIL_CLIENT_ID, importUrl, redirectUri } from '@/lib/gmail/config';
import type { Mail } from './mail';

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const WAIT_KEY = 'tripay.gmail.wait', MARK = 'gm1.', WAIT_MS = 30 * 60_000;

export type Back = 'ok' | 'denied' | 'noscope' | 'failed' | 'expired';
export interface Found { email: string; mails: Mail[]; more: boolean }
interface Session { token: string; until: number; found: Found | null }

let ses: Session | null = null, back: Back | null = null;

export const authUrl = (state: string) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
  client_id: GMAIL_CLIENT_ID, redirect_uri: redirectUri(), response_type: 'token', scope: GMAIL_SCOPE,
  include_granted_scopes: 'false', prompt: 'select_account', state,
})}`;

/** 離開 Tripay 去 Google。回來會停在匯入頁 */
export function connect(card: string | null, go: (url: string) => void = u => location.assign(u)): void {
  const s = MARK + Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
  /* 存的是一次性的對照碼，不是通行證。用 localStorage：iPhone 主畫面 App 去外站再回來，sessionStorage 不一定還在 */
  try { localStorage.setItem(WAIT_KEY, JSON.stringify({ s, card, at: Date.now() })); } catch { /* 存不了就對不上，回來會說沒連上 */ }
  dropGmail();
  go(authUrl(s));
}

/** 開 App 時跑一次：網址是 Google 送回來的，就收下結果、把網址洗乾淨 */
export function takeReturn(): void {
  const q = new URLSearchParams(location.hash.slice(1)), state = q.get('state');
  if (!GMAIL_CLIENT_ID || !state?.startsWith(MARK)) return;
  let wait: { s?: unknown; card?: unknown; at?: unknown } | null = null;
  try { wait = JSON.parse(localStorage.getItem(WAIT_KEY) ?? 'null'); localStorage.removeItem(WAIT_KEY); } catch { /* 當成對不上 */ }
  const mine = wait?.s === state && typeof wait.at === 'number' && Date.now() - wait.at < WAIT_MS;
  history.replaceState(null, '', importUrl(mine && typeof wait?.card === 'string' ? wait.card : null));
  const token = q.get('access_token'), secs = Number(q.get('expires_in'));
  if (!mine) back = 'failed';
  else if (q.get('error')) back = q.get('error') === 'access_denied' ? 'denied' : 'failed';
  else if (!token || !(secs > 0)) back = 'failed';
  else if (!(q.get('scope') ?? '').split(' ').includes(GMAIL_SCOPE)) back = 'noscope';
  else openSession(token, secs);
}

/** 收下通行證。提早一分鐘當作過期，免得用到一半失效 */
export function openSession(token: string, secs: number): void {
  ses = { token, until: Date.now() + (secs - 60) * 1000, found: null }; back = 'ok';
}
/** 還能用的通行證；過期就丟掉 */
export function gmailToken(): string | null {
  if (ses && Date.now() >= ses.until) expireGmail();
  return ses?.token ?? null;
}
export function expireGmail(): void { ses = null; back = 'expired'; }
export function dropGmail(): void { ses = null; back = null; }
export const gmailBack = () => back;
/** 找到的信也只留在記憶體，回到清單時不用再找一次 */
export const gmailFound = () => ses?.found ?? null;
export function keepFound(f: Found | null): void { if (ses) ses.found = f; }
