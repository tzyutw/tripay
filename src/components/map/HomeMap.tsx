/* 所有行程畫在同一張，從台灣出發（S-00／S-01）。範圍自動縮放到剛好裝得下。 */
import { placeOf, type Place } from '@/lib/map/places';
import { fitView, projector } from '@/lib/map/project';
import MapSvg, { MapPin, MapText, useWidth } from './MapSvg';

export interface HomeTrip { id: string; name: string; currency?: string | null; planned?: boolean }

const TW = { lon: 121, lat: 23.7 };
type Box = [number, number, number, number];

export default function HomeMap({ trips, H, pad = { x: 62, t: 46, b: 26 }, zoom, dx, onOpen }: {
  trips: HomeTrip[]; H: number;
  pad?: { x: number; t: number; b: number }; zoom?: number; dx?: number;
  /** 不傳就是純裝飾（登入頁），圖釘不能按 */
  onOpen?: (id: string) => void;
}) {
  const [ref, W] = useWidth();
  /* 同一個地點只放一支圖釘，點了開最近的那一趟（清單本來就是新到舊） */
  const spots = new Map<string, Place & { trip: HomeTrip }>();
  for (const t of trips) {
    const p = placeOf(t);
    /* 美洲接在東邊，線才不會往回橫跨整張圖 */
    if (p && !spots.has(p.name)) spots.set(p.name, { ...p, lon: p.lon < -30 ? p.lon + 360 : p.lon, trip: t });
  }
  const ps = [...spots.values()];
  const view = fitView([...ps, TW], W, H, pad, { zoom, dx });
  const pt = projector(view);
  const [ax, ay] = pt(TW.lon, TW.lat);

  const away = ps.filter(p => p.name !== '台灣').map(p => { const [x, y] = pt(p.lon, p.lat); return { ...p, x, y }; });
  /* 地名依序試四個位置，都會撞就不寫——下面的行程列本來就有完整名稱 */
  const boxes: Box[] = [[ax - 6, ay - 10, ax + 52, ay + 24],
    ...away.map(({ x, y }): Box => [x - 11, y - 28, x + 11, y + 2])];
  const names = away.flatMap(({ name, x, y }) => {
    const w = name.length * 14.5;
    const tries: [number, number, 'start' | 'middle' | 'end', number, number][] = [
      [x - w / 2, y + 4, 'middle', x, y + 18], [x + 12, y - 26, 'start', x + 13, y - 12],
      [x - 12 - w, y - 26, 'end', x - 13, y - 12], [x - w / 2, y - 46, 'middle', x, y - 32]];
    const ok = tries.find(([l, t]) => l > 6 && l + w < W - 6 && t > 6
      && !boxes.some(u => l < u[2] && l + w > u[0] && t < u[3] && t + 18 > u[1]));
    if (!ok) return [];
    boxes.push([ok[0], ok[1], ok[0] + w, ok[1] + 18]);
    return [<MapText key={name} x={ok[3]} y={ok[4]} s={name} anchor={ok[2]} />];
  });

  return (
    <div className="homemap" ref={ref} style={{ height: H }}>
      <MapSvg view={view}>
        {away.map(({ name, x, y, trip }) => {
          const far = Math.hypot(x - ax, y - ay);
          return far > 14 && (
            <path key={name} className={`way${trip.planned ? ' todo' : ''}`}
              d={`M${ax} ${ay}Q${(ax + x) / 2} ${(ay + y) / 2 - Math.min(60, far * .22)} ${x} ${y}`} />
          );
        })}
        {away.map(p => <MapPin key={p.name} x={p.x} y={p.y} />)}
        {names}
        <circle className="homedot" cx={ax} cy={ay} r={5} />
        <MapText x={ax + 11} y={ay + 17} s="台灣" size={13} anchor="start" soft />
      </MapSvg>
      {onOpen && away.map(({ name, x, y, trip }) => (
        <button key={name} type="button" className="mappin" aria-label={trip.name}
          style={{ left: x, top: y - 12 }} onClick={() => onOpen(trip.id)} />
      ))}
    </div>
  );
}
