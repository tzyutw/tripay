/* 海岸線：Natural Earth 1:10m（公有領域）。land.txt 是經緯度 ×1000 的差值字串，
   畫的時候才投影，所以任何地點都能即時畫，不必每個城市存一張圖。
   **延後載入**：約 470KB，用 fetch 拿不用動態 import——載不到時只是少了海岸線，
   不會觸發 `vite:preloadError` 那條「重新載入整頁」的自救，打到一半的表單才不會不見。 */
import landUrl from './land.txt?url';

type Ring = { p: [number, number][]; a: number; b: number; c: number; d: number };

let land: Ring[] | null = null;
let loading: Promise<Ring[] | null> | null = null;

export const landReady = () => land !== null;

export function loadLand(): Promise<Ring[] | null> {
  loading ??= fetch(landUrl)
    .then(r => { if (!r.ok) throw new Error(`land ${r.status}`); return r.text(); })
    .then(s => (land = parseLand(s)))
    /* 這次載不到就先沒有海岸線，下次開頁面再試 */
    .catch(() => { loading = null; return null; });
  return loading;
}

export function parseLand(text: string): Ring[] {
  return text.split('|').map(s => {
    const n = s.match(/-?\d+/g) ?? [];
    const p: [number, number][] = [];
    let x = 0, y = 0, a = 999, b = -999, c = 999, d = -999;
    for (let i = 0; i + 1 < n.length; i += 2) {
      x += +n[i]; y += +n[i + 1];
      let lon = x / 1000; const lat = y / 1000, q = p[p.length - 1];
      if (q) { while (lon - q[0] > 180) lon -= 360; while (q[0] - lon > 180) lon += 360; }
      p.push([lon, lat]);
      a = Math.min(a, lon); b = Math.max(b, lon); c = Math.min(c, lat); d = Math.max(d, lat);
    }
    return { p, a, b, c, d };
  });
}

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * 180 / Math.PI;
const unMercY = (y: number) => (2 * Math.atan(Math.exp(y * Math.PI / 180)) - Math.PI / 2) * 180 / Math.PI;

export interface View {
  /** (lon, lat) 落在畫面的 (cx, cy)，每一度經度 k 個像素 */
  lon: number; lat: number; k: number;
  W: number; H: number; cx: number; cy: number;
  /** 上緣多畫幾個像素：瀏海底下也要有地圖 */
  top?: number;
}
export type Project = (lon: number, lat: number) => [number, number];

export function projector(v: View): Project {
  const y0 = mercY(v.lat);
  return (lon, lat) => [v.cx + (lon - v.lon) * v.k, v.cy - (mercY(lat) - y0) * v.k];
}

/** 裝得下所有點的視野 */
export function fitView(pts: { lon: number; lat: number }[], W: number, H: number,
  pad: { x: number; t: number; b: number }, o: { zoom?: number; dx?: number } = {}): View {
  const X = pts.map(p => p.lon), Y = pts.map(p => mercY(p.lat));
  const x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y);
  const k = Math.min((W - 2 * pad.x) / Math.max(x1 - x0, .1), (H - pad.t - pad.b) / Math.max(y1 - y0, .1),
    Math.min(W, 480) / 26) * (o.zoom ?? 1);
  return { lon: (x0 + x1) / 2, lat: unMercY((y0 + y1) / 2), k, W, H,
    cx: W / 2 + (o.dx ?? 0), cy: pad.t + (H - pad.t - pad.b) / 2 };
}

const cache = new Map<string, string>();

/** 海岸線的 SVG path。資料還沒到時回空字串。 */
export function coastPath(v: View): string {
  if (!land) return '';
  const { W, H, top = 0 } = v;
  const key = [v.lon, v.lat, v.k, W, H, v.cx, v.cy, top].map(n => n.toFixed(2)).join();
  const hit = cache.get(key);
  if (hit != null) return hit;
  const pt = projector(v);
  let d = '';
  /* 跨太平洋時把美洲接在東邊（經度＋360），所以每塊陸地試畫三次 */
  for (const r of land) for (const o of [-360, 0, 360]) {
    const A = pt(r.a + o, Math.min(r.d, 84)), B = pt(r.b + o, Math.max(r.c, -84));
    if (B[0] < -20 || A[0] > W + 20 || B[1] < -20 - top || A[1] > H + 20) continue;
    if (B[0] - A[0] + B[1] - A[1] < 2.4) continue;
    let l: [number, number, boolean] | null = null;
    for (const q of r.p) {
      const [x, y] = pt(q[0] + o, Math.max(-84, Math.min(84, q[1])));
      const far = x < -80 || x > W + 80 || y < -80 - top || y > H + 80;
      if (l && Math.abs(x - l[0]) + Math.abs(y - l[1]) < (far && l[2] ? 24 : 1)) continue;
      d += (l ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
      l = [x, y, far];
    }
    d += 'Z';
  }
  if (cache.size > 30) cache.delete(cache.keys().next().value!);
  cache.set(key, d);
  return d;
}
