/* LINE 內建瀏覽器。Google 不准在 App 內建的瀏覽器登入，所以要換到手機自己的瀏覽器。
 * 網址帶 `openExternalBrowser=1`，LINE 就會改用外部瀏覽器打開
 * （https://developers.line.biz/en/docs/line-login/using-line-url-scheme/）。 */
const PARAM = 'openExternalBrowser';

/* 開機時就記下來：沒登入會轉到 /login，網址上的參數那時就不見了 */
const bootSearch = window.location.search;

/** 不在 LINE 裡回 false；`stuck`＝網址已經帶了參數，卻還在 LINE 裡 */
export function inLine(ua = navigator.userAgent, search = bootSearch): false | 'line' | 'stuck' {
  if (!/\bLine\/\d/.test(ua)) return false;
  return new URLSearchParams(search).get(PARAM) === '1' ? 'stuck' : 'line';
}

/* 開首頁而不是 /login：GitHub Pages 的內頁走 404.html，首頁才是真的檔案；沒登入自然會到登入頁 */
export function externalLoginUrl(): string {
  return `${window.location.origin}${import.meta.env.BASE_URL}?${PARAM}=1`;
}
