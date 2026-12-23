/* 行程頁與分享頁的封皮：地圖＋標題牌＋路線。兩頁共用這一份，只差牌子左右放什麼。
   認不出地點時（`plain`）沒有地圖，標題牌與路線照舊。 */
import type { ReactNode } from 'react';
import { placeOf } from '@/lib/map/places';
import { dateRange } from '@/lib/format';
import type { DisplayStatus } from '@/types/database';
import TripMap from './TripMap';
import RouteStrip, { scrollToDay } from './RouteStrip';

/** 上緣多畫的高度：蓋得住目前最高的瀏海 */
const NOTCH = 64;

export default function TripCover({ trip, status, left, right }: {
  trip: { name: string; currency?: string | null; start_date: string; end_date?: string | null };
  status: DisplayStatus; left?: ReactNode; right?: ReactNode;
}) {
  const place = placeOf(trip);
  return (
    <div className={`hero ${place ? 'mapped' : 'plain'}`}>
      {place && (
        <div className="mapbg">
          <TripMap place={place} H={146} at={[.64, 104]} zoom={1.6} avoid={[9999, 66]} top={NOTCH} />
        </div>
      )}
      <div className="over">
        <div className="navrow">
          {left}
          {/* 收合之後標題牌會收掉，行程名改在這一列顯示——不然只剩兩顆鍵，不知道在哪一趟 */}
          <span className="navttl" aria-hidden="true">{trip.name}</span>
          <div className="plate">
            <div className="tt">{trip.name}</div>
            <div className="dt tnum">{dateRange(trip.start_date, trip.end_date)}</div>
          </div>
          {right}
        </div>
      </div>
      <RouteStrip start={trip.start_date} end={trip.end_date} status={status} onPick={scrollToDay} />
    </div>
  );
}
