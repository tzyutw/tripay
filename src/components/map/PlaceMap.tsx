/* S-02／S-02b　打字時地圖跟著飛過去。認得名字就去那裡；寫了但認不出看幣別；還沒寫就停在台灣。 */
import { placeOf } from '@/lib/map/places';
import TripMap from './TripMap';
import HomeMap from './HomeMap';

const NONE: never[] = [];
const PAD = { x: 62, t: 20, b: 20 };

export default function PlaceMap({ name, currency }: { name: string; currency?: string }) {
  const place = name.trim() ? placeOf({ name, currency }) : null;
  return (
    <div className="placemap">
      {place
        ? <TripMap place={place} H={108} at={[.5, 58]} zoom={1.35} />
        : <HomeMap trips={NONE} H={108} pad={PAD} />}
    </div>
  );
}
