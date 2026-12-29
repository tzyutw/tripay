/* 打開 App 的第一站：還沒選過主功能就出現選擇頁；選過就直接到上次用的那一個。 */
import { useLayoutEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '@/components/Icon';
import HomeMap from '@/components/map/HomeMap';
import { HOMES, homeOf, lastHome, rememberHome, type Home } from '@/lib/home';
import TripListPage from './TripListPage';

/* 以下三張是插圖，不是使用者的資料 */
const SHOW = ['東京', '沖繩'].map(name => ({ id: name, name }));

/** 地圖跟著卡片剩下的高度畫；矮手機只畫一個地方，地名才不會被切掉 */
function TripPic() {
  const ref = useRef<HTMLSpanElement>(null), [h, setH] = useState(110);
  useLayoutEffect(() => {
    const el = ref.current!, read = () => { if (el.clientHeight) setH(el.clientHeight); };
    read();
    if (!window.ResizeObserver) return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <span className="pic" ref={ref}><HomeMap trips={h < 100 ? SHOW.slice(1) : SHOW} H={h} pad={{ x: 60, t: 36, b: 28 }} /></span>;
}

const STOPS: [number, string, string][] = [[85, '🍜', '吃飯'], [162, '🛒', '採買'], [238, '🏠', '房租'], [315, '🚇', '交通']];
const DailyPic = () => (
  <span className="pic daily"><svg viewBox="55 24 290 82" aria-hidden="true">
    <path className="way" d="M-400 76H800" />
    {STOPS.map(([x, e, t], i) => <g key={t} textAnchor="middle">
      <circle className={i === 3 ? 'nowdot' : 'homedot'} cx={x} cy={76} r={i === 3 ? 7 : 5} />
      <text x={x} y={54} fontSize={27}>{e}</text><text className="pictxt" x={x} y={99} fontSize={13}>{t}</text></g>)}
  </svg></span>
);

const USERS: [number, string, string][] = [[32, '🐱', '小美'], [80, '🐻', '阿哲']];
const BillPic = () => (
  <span className="pic bill"><svg viewBox="58 11 276 90" aria-hidden="true">
    <path className="way" d="M150 56C205 56 205 32 262 32M150 56C205 56 205 80 262 80" />
    <rect className="cardbox" x={66} y={29} width={84} height={54} rx={8} /><path className="cardline" d="M66 44H150" />
    <text className="pictxt" x={78} y={70} fontSize={13}>你的卡</text>
    {USERS.map(([y, e, n]) => <g key={n}><circle className="cardbox" cx={276} cy={y} r={15} />
      <text x={276} y={y + 6} fontSize={17} textAnchor="middle">{e}</text><text className="pictxt" x={299} y={y + 5} fontSize={13}>{n}</text></g>)}
  </svg></span>
);
const PIC: Record<Home, () => React.JSX.Element> = { trip: TripPic, daily: DailyPic, bill: BillPic };

function HomePick() {
  const navigate = useNavigate();
  const go = (id: Home) => { rememberHome(id); navigate(homeOf(id).path, { replace: true }); };
  return (
    <main className="homepick">
      <div className="pkhd"><p className="brand">Tripay</p><h1>你想先記什麼？</h1><p className="hint">這頁只會出現一次，之後按左上角的選單就能換。</p></div>
      {HOMES.map(({ id, name, desc }) => { const Pic = PIC[id]; return (
        <button key={id} className="door" onClick={() => go(id)}><Pic />
          <span className="cap"><span className="mid"><span className="t">{name}</span><span className="s">{desc}</span></span><Icon name="next" size={16} /></span>
        </button>); })}
    </main>
  );
}

export default function HomePage() {
  const { key, search } = useLocation(), last = lastHome();
  /* 網址指名要看帳單（從某個月返回）就照網址 */
  if (new URLSearchParams(search).has('tab')) return <TripListPage />;
  if (!last) return <HomePick />;
  /* 'default'＝剛打開 App 的第一頁。從行程裡按返回也會到這個網址，那時要留在行程列表 */
  if (key === 'default' && last !== 'trip') return <Navigate to={homeOf(last).path} replace />;
  return <TripListPage />;
}
