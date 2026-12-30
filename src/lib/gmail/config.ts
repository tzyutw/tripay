/* Gmail 連線設定。量測靶用 src/test/harness/gmailConfig.ts 換掉這一支。 */

/** Google 後台那組「網頁應用程式」的用戶端編號。沒設定＝不顯示「從 Gmail 找」 */
/* 不是密碼，每次去 Google 的網址上都看得到。測試版由 main 的 deploy.yml 建，那份還沒有這個變數，所以預設寫在這裡 */
const OURS = import.meta.env.PROD ? '523433193370-4u3ors2ovt7d1b92scq9u37eparrt1kk.apps.googleusercontent.com' : '';
export const GMAIL_CLIENT_ID = ((import.meta.env.VITE_GMAIL_CLIENT_ID as string | undefined) ?? OURS).trim();

/** Google 送回來的網址：網站首頁。要跟後台登記的一字不差（含最後的斜線） */
export const redirectUri = () => new URL(import.meta.env.BASE_URL, location.origin).href;

/** 回來以後網址換成匯入頁 */
export const importUrl = (card: string | null) => `${import.meta.env.BASE_URL}bills/import${card ? `?card=${encodeURIComponent(card)}` : ''}`;
