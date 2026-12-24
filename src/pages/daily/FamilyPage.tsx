/* 跟家人的帳：每位家人一本，不分月份。 */
import { useNavigate } from 'react-router-dom';
import type { Household } from '@/lib/household/types';
import { netWith, openWith, settlementsWith } from '@/lib/household/ledger';
import { useBack } from '@/lib/household/hooks';
import { Face, TitleBar, twd } from '@/components/household/bits';

export default function FamilyPage({ H }: { H: Household }) {
  const navigate = useNavigate(), back = useBack('/daily');
  const rows = H.members.filter(m => m.id !== H.me).map(m => {
    const L = openWith(H.entries, H.me, m.id);
    return { m, open: L.length, net: netWith(L, H.me, m.id), done: settlementsWith(H.settlements, H.me, m.id).length };
  }).filter(r => r.open || r.done).sort((a, b) => b.open - a.open);
  return (
    <div className="hh hhpage">
      <TitleBar title="跟家人的帳" onBack={back} />
      {rows.map(({ m, open, net }) => (
        <button className="exprow" key={m.id} onClick={() => navigate(`/daily/family/${m.id}`)}>
          <span className="ic"><Face H={H} id={m.id} /></span>
          <span className="mid"><span className="t">{m.name}</span>
            <span className="s">{open ? `${net > 0 ? '要還你' : net < 0 ? '你要給' : '互相抵掉了'}，${open} 筆還沒結` : '都結清了'}</span></span>
          <span className="a"><span className={`money${net ? '' : ' z'}`}>{twd(Math.abs(net))}</span></span>
        </button>
      ))}
      {!rows.length && <div className="empty"><p>還沒有跟家人分的帳</p><p>記一筆時選「一起分」或「幫家人先付」，就會出現在這裡。</p></div>}
    </div>
  );
}
