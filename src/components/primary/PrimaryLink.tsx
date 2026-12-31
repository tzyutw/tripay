/* 帳單頁多的那一列：你自己的正卡。只有匯入時記過才出現，不算進家人要還的。 */
import { useNavigate } from 'react-router-dom';
import { Icon } from '@/components/Icon';
import { ymOf } from '@/lib/cards';
import { usePrimaryRows } from '@/lib/primaryCard/api';
import type { Trip } from '@/types/database';
import { twd } from '@/components/household/bits';
import { sumItems } from './PrimaryList';

export default function PrimaryLink({ st }: { st: Trip }) {
  const navigate = useNavigate(), q = usePrimaryRows();
  const L = (q.data ?? []).filter(r => r.card_id === st.card_id && r.ym === ymOf(st) && r.kind !== 'pay');
  if (!L.length) return null;
  return <div className="mainlink"><button className="rowb stmtrow" onClick={() => navigate(`/trips/${st.id}/main`)}>
    <span className="mid"><span className="t">你自己的正卡</span><span className="s">{L.length} 筆，沒有算在上面</span></span>
    <span className="money">{twd(sumItems(L))}</span><Icon name="next" size={16} /></button></div>;
}
