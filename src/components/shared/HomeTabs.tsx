/* 首頁分段：旅遊、日常、帳單共用同一條。要多一格就在這裡加一行。
   三格各有網址，從裡面返回時會停在原本那一格。 */
import { useNavigate } from 'react-router-dom';
import Seg, { type SegOption } from './Seg';

export type HomeTab = 'trip' | 'daily' | 'bill';
const TABS: SegOption<HomeTab>[] = [
  { value: 'trip', label: '旅遊' },
  { value: 'daily', label: '日常' },
  { value: 'bill', label: '帳單' },
];
const PATH: Record<HomeTab, string> = { trip: '/', daily: '/daily', bill: '/?tab=bill' };

export default function HomeTabs({ value }: { value: HomeTab }) {
  const navigate = useNavigate();
  return <div className="homeseg"><Seg options={TABS} value={value} onChange={v => v !== value && navigate(PATH[v], { replace: true })} /></div>;
}
