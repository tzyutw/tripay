/* 日常首頁最上面：跟行程列表同一條頂部列。分頁切換等首頁那一份做好就換成共用的。 */
import { useNavigate } from 'react-router-dom';
import { Icon } from '@/components/Icon';
import Seg from '@/components/shared/Seg';

const TABS = [{ value: 'trip' as const, label: '旅遊' }, { value: 'daily' as const, label: '日常' }];

export default function HomeTop() {
  const navigate = useNavigate();
  return (
    <>
      <div className="topbarwrap flex-shrink-0">
        <div className="topbar px-[14px] pb-0 flex items-center justify-between">
          <span className="font-sans text-title font-bold tracking-tight text-w">Tripay</span>
          <button className="ic2 text-md" aria-label="設定" onClick={() => navigate('/settings')}><Icon name="settings" size={20} /></button>
        </div>
      </div>
      <div className="fld hometabs"><Seg options={TABS} value="daily" onChange={v => v === 'trip' && navigate('/')} /></div>
    </>
  );
}
