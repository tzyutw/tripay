/* 一趟的目的地地圖（S-02／S-03／S-04／S-05／S-06）。認不出地點時由呼叫端決定不畫。 */
import { memo } from 'react';
import { PLACES, type Place } from '@/lib/map/places';
import { projector, type View } from '@/lib/map/project';
import MapSvg, { MapPin, MapText, useWidth } from './MapSvg';

type Box = [x0: number, y0: number, x1: number, y1: number];
const hits = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

export interface TripMapProps {
  place: Place;
  H: number;
  /** 目的地落在寬度的幾分之幾、第幾個像素高 */
  at: [xRatio: number, y: number];
  zoom?: number;
  /** 標題牌、日期牌占走的寬與高（從左上角算）；附近地名要避開 */
  avoid?: [w: number, h: number];
  /** 上緣多畫幾個像素（瀏海） */
  top?: number;
}

function TripMap({ place: p, H, at, zoom = 1, avoid, top }: TripMapProps) {
  const [ref, W] = useWidth();
  const cx = W * at[0], cy = at[1];
  const view: View = { lon: p.lon, lat: p.lat, k: Math.min(W, 480) / (p.span * zoom), W, H, cx, cy, top };
  const pt = projector(view);

  /* 附近的地名：淡字、沒有圖釘——只幫人認出這是哪裡，**不代表去過** */
  const used: Box[] = [[cx - 50, cy - 34, cx + 50, cy + 26]];
  if (avoid) used.push([0, 0, avoid[0], avoid[1]]);
  const near: { n: string; x: number; y: number }[] = [];
  for (const [n, lon, lat, span, , area] of PLACES) {
    if (near.length >= 4) break;
    if (n === p.name || (area && span < p.span / 9)) continue;
    const [x, y] = pt(lon, lat);
    const b: Box = [x - 8, y - 10, x + n.length * 13 + 14, y + 10];
    if (b[0] < 12 || b[2] > W - 12 || b[1] < 12 || b[3] > H - 8 || used.some(u => hits(b, u))) continue;
    used.push(b); near.push({ n, x, y });
  }

  return (
    <div className="tripmap" ref={ref} style={{ height: H + (top ?? 0) }}>
      <MapSvg view={view} label={`${p.name}的地圖`}>
        {near.map(q => (
          <g key={q.n}>
            <circle className="neardot" cx={q.x} cy={q.y} r={2} />
            <MapText x={q.x + 6} y={q.y + 4} s={q.n} size={12} anchor="start" soft />
          </g>
        ))}
        {!p.area && <MapPin x={cx} y={cy} />}
        <MapText x={cx} y={cy + (p.area ? 5 : 18)} s={p.name} size={15} />
      </MapSvg>
    </div>
  );
}

export default memo(TripMap);
