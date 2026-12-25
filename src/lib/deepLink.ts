/* 給別人點的連結（分享、副卡邀請、日常邀請、一起記一趟的邀請）。
 * GitHub Pages 整站只有一份 404.html，測試版的內頁直接打開會被帶回測試版首頁（deploy.yml），連結裡的代碼就不見了。
 * 所以測試版的連結一律開首頁、把要去的地方放在 `?to=`，開機時再換過去；正式版的連結長相不變。 */
const OPENABLE = /^(share|card-invite|daily-invite|join)\/[\w-]+$/;

export function linkTo(path: string, params = '', base: string = import.meta.env.BASE_URL): string {
  const root = window.location.origin + base;
  if (!base.endsWith('/beta/')) return root + path + (params && `?${params}`);
  return `${root}?to=${encodeURIComponent(path)}${params && `&${params}`}`;
}

/** 畫面出來之前呼叫一次。只認上面那幾種頁面，其他的一律不理 */
export function openLinkedPage(base: string = import.meta.env.BASE_URL): void {
  const q = new URLSearchParams(window.location.search), to = q.get('to');
  if (window.location.pathname !== base || !to || !OPENABLE.test(to)) return;
  q.delete('to');
  window.history.replaceState(null, '', base + to + (q.toString() && `?${q}`));
}
