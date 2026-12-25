/* 一筆代購還差多少。點進去是行程裡的那一筆，錢記在那裡；已經拿掉的可能整筆刪了，只開那一趟 */
import { useNavigate } from 'react-router-dom';
import { md } from '@/lib/format';
import type { ProxyDue } from '@/lib/proxyDues';
import { dueForeign, dueKey } from '@/lib/proxyLedger';
import { twd } from './bits';

/** `against`：整張是我要給對方，正負號跟著反過來 */
export default function ProxyLine({ d, against = false, off, onToggle }: { d: ProxyDue; against?: boolean; off: boolean; onToggle: (key: string) => void }) {
  const navigate = useNavigate(), f = dueForeign(d), got = d.got ? twd(Math.abs(d.got)) : '';
  return (
    <div className={`exprow bill trip${off ? ' off' : ''}`}>
      <button className="bm" onClick={() => navigate(`/trips/${d.trip_id}${d.gone ? '' : `?expense=${d.expense_id}`}`)}>
        <span className="mid"><span className="t">{d.title || '沒有寫名稱'}</span>
          <span className="s"><span className="pill gr">{md(d.date)}</span><span className="pill gr">{d.trip}代購</span>{f && <span className="pill gr">{f}</span>}
            {got && <span className="pill gr">已經收 {got}{d.gone && '（收過的要退）'}</span>}</span></span>
        {d.left == null ? <span className="a pxwait">台幣還沒填</span> : <span className="a"><span className="money">{twd(against ? -d.left : d.left)}</span></span>}
      </button>
      {d.left != null && <button className="clearbtn" onClick={() => onToggle(dueKey(d))}>{off ? '加回來' : '先不算'}</button>}
    </div>
  );
}
