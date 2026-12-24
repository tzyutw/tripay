/* 旅遊的路線一站是一天，這裡一站是一個月，多一行金額。樣式沿用 .daypick。 */
import { useLayoutEffect, useRef } from 'react';

export default function MonthTrail({ months, value, onPick }: {
  months: { ym: string; paid: number }[]; value: string; onPick: (ym: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const w = box.current, on = w?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (w && on) w.scrollLeft = on.offsetLeft - w.clientWidth / 2 + on.offsetWidth / 2;
  }, [value, months.length]);
  return (
    <div className="daypick months scrollbar-hide" ref={box} role="group" aria-label="看哪個月">
      <div className="dprow">
        {months.map(({ ym, paid }, i) => (
          <button key={ym} type="button" className={ym === value ? 'on' : undefined} aria-pressed={ym === value} onClick={() => onPick(ym)}>
            <i /><span>{ym.endsWith('-01') && i ? `${ym.slice(0, 4)}/` : ''}{+ym.slice(5)} 月</span><b>{paid.toLocaleString('en-US')}</b>
          </button>
        ))}
      </div>
    </div>
  );
}
