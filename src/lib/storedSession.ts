/* 這支手機上存著的登入資料。
 *
 * 由來：登入憑證一小時過期。沒網路時換不到新的，supabase 的 `getSession()` 會重試約半分鐘，
 * 最後回 null——但登入資料其實還在手機裡。把那個 null 當成「沒登入」，
 * 使用者就會在沒收訊的地方看到登入頁，以為自己被登出。
 *
 * 真的登出、或伺服器拒絕這個帳號時，supabase 會把這一格清掉，所以「這一格還在」＝還登入著。
 */
import type { Session } from '@supabase/supabase-js';

/** 與 supabase-js 的預設鍵相同（`sb-<專案代號>-auth-token`），已登入的人不會因此被登出 */
export function sessionKey(url: string): string {
  return `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;
}

export function readStoredSession(): Session | null {
  try {
    const raw = localStorage.getItem(sessionKey(import.meta.env.VITE_SUPABASE_URL as string));
    const s = raw ? JSON.parse(raw) as Session : null;
    return s?.access_token && s.refresh_token && s.user?.id ? s : null;
  } catch { return null; }
}

/** 換新憑證最多等這麼久；再久就先用手上這一份，讓暫存的資料出得來 */
export const REFRESH_WAIT_MS = 5_000;

type GetSession<R> = () => Promise<R>;

/**
 * 包住 `auth.getSession()`：沒網路、換太久、或換不到但登入資料還在時，用手機上那一份。
 * 每一支查詢送出前都會先問 `getSession()`，不包的話查詢會跟著卡半分鐘。
 * 憑證真的過期時伺服器一樣會拒絕，這裡不會讓任何人多看到資料。
 */
export function withStoredSession<R extends { data: { session: Session | null } }>(
  real: GetSession<R>, waitMs = REFRESH_WAIT_MS,
): GetSession<R> {
  const useStored = (s: Session) => ({ data: { session: s }, error: null }) as unknown as R;
  /* 等過一次沒等到，接下來 15 秒不再等：一個畫面會連問好幾次，每次都等就變成好幾個 5 秒。
     這段時間背景仍在換，換到了會寫回手機，下一次讀到的就是新的。 */
  let noWaitUntil = 0;
  return async () => {
    const before = readStoredSession();
    if (!before) return real();
    if (navigator.onLine === false || Date.now() < noWaitUntil) return useStored(before);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<null>(res => { timer = setTimeout(() => res(null), waitMs); });
    const got = await Promise.race([real(), waited]).finally(() => clearTimeout(timer));
    if (got?.data.session) return got;
    if (!got) noWaitUntil = Date.now() + 15_000;
    /* 重讀一次：等的這段時間可能真的登出了 */
    const after = readStoredSession();
    return after ? useStored(after) : got ?? real();
  };
}

/**
 * 換憑證超過 5 秒時，查詢會先帶著舊的那一份送出去，伺服器回 401。
 * 這時候等真正換好的那一份再送一次，不要讓畫面說「讀不到」——其實只是換得慢。
 * 401 代表伺服器什麼都沒做，所以存檔的請求重送也不會變成兩筆。
 */
export function retryWithFreshToken(
  real: GetSession<{ data: { session: { access_token: string } | null } }>,
  send: typeof fetch = (input, init) => fetch(input, init),
): typeof fetch {
  return async (input, init) => {
    const res = await send(input, init);
    const url = input instanceof Request ? input.url : String(input);
    if (res.status !== 401 || url.includes('/auth/v1/')) return res;
    const headers = new Headers(init?.headers);
    const token = (await real().catch(() => null))?.data.session?.access_token;
    if (!token || headers.get('Authorization') === `Bearer ${token}`) return res;
    headers.set('Authorization', `Bearer ${token}`);
    return send(input, { ...init, headers });
  };
}
