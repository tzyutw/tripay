/* 路線：一天一站（S-01 行程列、S-03／S-06 封皮）。走過實心、今天醒目、還沒到的虛線空心。
   整條是一個點擊區：每一站只有 9px，天數多的時候不可能各自撐到 44。 */
import { md } from '@/lib/format';
import { localToday, tripDays } from '@/lib/tripDays';
import type { DisplayStatus } from '@/types/database';

/** 站太密就只畫頭、尾、今天 */
const MAX_DOTS = 24;

export default function RouteStrip({ start, end, status, onPick }: {
  start: string; end?: string | null; status: DisplayStatus;
  /** 點某一天（YYYY-MM-DD）。不傳就是純顯示 */
  onPick?: (day: string) => void;
}) {
  const days = tripDays(start, end), last = days.length - 1;
  const today = localToday();
  const now = status === 'active' ? days.indexOf(today) : -1;
  const done = status === 'settled' || status === 'archived' || (status === 'active' && today > days[last]);
  const reached = done ? last : now;
  const at = (i: number) => (last ? i / last : .5);

  const dots = days.map((_, i) => i).filter(i => days.length <= MAX_DOTS || i === 0 || i === last || i === now);
  /* 十天以內每天都寫日期；再多只寫頭、尾、今天，靠太近時讓給今天 */
  const labels = dots.filter(i => i === now
    || (days.length <= 10 || i === 0 || i === last) && (now < 0 || days.length <= 10 || Math.abs(at(i) - at(now)) > .15));

  const body = (
    <>
      <span className="ln">
        <s className="todo" />
        {last > 0 && reached > 0 && <s style={{ width: `${at(reached) * 100}%` }} />}
        {dots.map(i => (
          <i key={i} className={i === now ? 'now' : i <= reached ? 'on' : undefined} style={{ left: `${at(i) * 100}%` }} />
        ))}
      </span>
      <span className="lb tnum">
        {labels.map(i => (
          <span key={i} className={last && i === 0 ? 'first' : last && i === last ? 'last' : undefined}
            style={{ left: `${at(i) * 100}%` }}>
            {i === now ? <b>今天</b> : md(days[i])}
          </span>
        ))}
      </span>
    </>
  );
  if (!onPick) return <span className="pv-strip" aria-hidden="true">{body}</span>;
  return (
    <button type="button" className="pv-strip" aria-label="跳到某一天"
      onClick={e => {
        const r = e.currentTarget.querySelector('.ln')!.getBoundingClientRect();
        /* 用鍵盤按沒有座標：去今天，沒有今天就去第一天 */
        const i = e.detail === 0 || !r.width ? Math.max(now, 0) : Math.round((e.clientX - r.left) / r.width * last);
        onPick(days[Math.min(last, Math.max(0, i))]);
      }}>{body}</button>
  );
}

/** 捲到那一天的消費；那天沒有記帳就去最接近的一天 */
export function scrollToDay(day: string) {
  const all = [...document.querySelectorAll<HTMLElement>('[data-day]')];
  const gap = (el: HTMLElement) => Math.abs(Date.parse(el.dataset.day!) - Date.parse(day));
  const el = all.sort((a, b) => gap(a) - gap(b))[0];
  /* 標題列黏在上緣，行程名可能一行或兩行：照當下的高度讓開 */
  const bar = document.querySelector<HTMLElement>('.covbar.pinned');
  if (el && bar) el.style.scrollMarginTop = `${bar.offsetHeight + 2}px`;
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el?.scrollIntoView?.({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
}
