/* 行程頁與分享頁的封皮：標題列＋地圖＋路線。兩頁共用這一份，只差標題列左右放什麼。
   標題列自己一條白底，**不疊在地圖上**（Rozi 2026-12-24：「看起來很雜亂」——
   目的地周圍是陸地時地圖也是白的，白牌子跟圓鈕、海岸線、圖釘全擠在一起）。
   認不出地點時（`plain`）沒有地圖，標題列與路線照舊。
   ⚠️ 回傳的是 Fragment：`pinned` 靠 sticky 黏在上緣，外面多包一層它就只黏得到那一層的底。 */
import type { ReactNode } from 'react';
import { placeOf } from '@/lib/map/places';
import { dateRange } from '@/lib/format';
import type { DisplayStatus } from '@/types/database';
import TripMap from './TripMap';
import RouteStrip, { scrollToDay } from './RouteStrip';

/* 放在外面：每次重繪傳新陣列的話，地圖的 `memo` 就白做了 */
const MAP_AT: [number, number] = [.64, 50];
const NO_NEAR: [number, number] = [9999, 9999];

export default function TripCover({ trip, status, left, right, pinned }: {
  trip: { name: string; currency?: string | null; start_date: string; end_date?: string | null };
  status: DisplayStatus; left?: ReactNode; right?: ReactNode;
  /** 捲動時標題列留在上緣（S-03） */
  pinned?: boolean;
}) {
  const place = placeOf(trip);
  return (
    <>
      <div className={`covbar${pinned ? ' pinned' : ''}`}>
        {left}
        <div className="covttl">
          <div className="tt">{trip.name}</div>
          <div className="dt tnum">{dateRange(trip.start_date, trip.end_date)}</div>
        </div>
        {right}
      </div>
      <div className="herowrap">
        <div className={`hero ${place ? 'mapped' : 'plain'}`}>
          {/* 附近地名整張不標：這一條只剩 88px 高，再多字就擠 */}
          {place && <TripMap place={place} H={88} at={MAP_AT} zoom={1.6} avoid={NO_NEAR} />}
          <RouteStrip start={trip.start_date} end={trip.end_date} status={status} onPick={scrollToDay} />
        </div>
      </div>
    </>
  );
}
