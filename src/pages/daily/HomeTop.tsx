/* 日常首頁最上面：跟行程列表同一條頂部列、同一條分段。 */
import { useNavigate } from 'react-router-dom';
import { Icon } from '@/components/Icon';
import HomeTabs from '@/components/shared/HomeTabs';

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
      <HomeTabs value="daily" />
    </>
  );
}
