/* 地圖的共用底層：量寬度、等海岸線、畫底圖與字。三張地圖（首頁／行程／表單）都用它。 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { coastPath, landReady, loadLand, type View } from '@/lib/map/project';

/** 容器實際寬度。量到之前先用 390（iPhone 常見寬度） */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(390);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => { if (el.clientWidth) setW(el.clientWidth); };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export default function MapSvg({ view, label, children }: { view: View; label?: string; children?: ReactNode }) {
  const [ready, setReady] = useState(landReady);
  useEffect(() => {
    if (ready) return;
    let on = true;
    void loadLand().then(r => { if (on && r) setReady(true); });
    return () => { on = false; };
  }, [ready]);
  const { W, H, top = 0 } = view;
  const d = ready ? coastPath(view) : '';
  return (
    <svg className="mapsvg" width={W} height={H + top} viewBox={`0 ${-top} ${W} ${H + top}`}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      {d && <path key={d.length} className="coast" d={d} />}
      {children}
    </svg>
  );
}

export function MapText({ x, y, s, size = 14, anchor = 'middle', soft }:
  { x: number; y: number; s: string; size?: number; anchor?: 'start' | 'middle' | 'end'; soft?: boolean }) {
  return <text className={`maptxt${soft ? ' soft' : ''}`} x={x} y={y} fontSize={size} textAnchor={anchor}>{s}</text>;
}

export function MapPin({ x, y }: { x: number; y: number }) {
  return (
    <g className="mappinshape" transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}>
      <path d="M0 0Q-9-11-9-17A9 9 0 0 1 9-17Q9-11 0 0Z" />
      <circle cy={-17} r={3.2} />
    </g>
  );
}
