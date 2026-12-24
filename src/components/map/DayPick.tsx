/* S-04　在路線上選日期：每天至少 48 寬，天數多就在自己這一條裡左右滑。 */
import { useLayoutEffect, useRef } from 'react';
import { md } from '@/lib/format';
import { tripDays } from '@/lib/tripDays';

export default function DayPick({ start, end, value, onPick }: {
  start: string; end?: string | null; value: string; onPick: (day: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  /* 選到的那一天捲到中間。只動這一條自己的 scrollLeft，不用 scrollIntoView——那會連整頁一起捲 */
  useLayoutEffect(() => {
    const w = box.current, on = w?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (w && on) w.scrollLeft = on.offsetLeft - w.clientWidth / 2 + on.offsetWidth / 2;
  }, [value, start, end]);
  return (
    <div className="daypick scrollbar-hide" ref={box} role="group" aria-label="記在哪一天">
      <div className="dprow">
        {tripDays(start, end).map((d, i) => (
          <button key={d} type="button" className={d === value ? 'on' : undefined} data-dpick={d}
            aria-pressed={d === value} aria-label={`第 ${i + 1} 天 ${md(d)}`} onClick={() => onPick(d)}>
            <i /><span>{md(d)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
