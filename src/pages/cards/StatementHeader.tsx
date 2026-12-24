/* 帳單明細（S-03 帳單版）的頁首：月份、分享，下面一行是哪張卡、哪幾天。
   卡片資料在這裡才讀，旅遊行程不會多跑這兩個查詢。 */
import { Icon } from '@/components/Icon';
import { CardName, PersonAvatar } from '@/components/shared/PersonBits';
import { useCards, usePeople } from '@/lib/cards';
import { md } from '@/lib/format';
import type { Trip } from '@/types/database';
import Bar from './Bar';

export default function StatementHeader({ st, onBack, onShare }: { st: Trip; onBack: () => void; onShare: () => void }) {
  const people = usePeople().data ?? [];
  const card = useCards().data?.find(c => c.id === st.card_id);
  return (
    <>
      <Bar title={st.name} onBack={onBack} right={
        <button className="ic2" aria-label="分享" onClick={onShare}><Icon name="share" size={20} /></button>} />
      <div className="stmtid">
        {card && <><PersonAvatar id={card.holder_person_id} people={people} size={20} /><span className="nm"><CardName card={card} /></span></>}
        <span className="pd">{md(st.start_date)} – {md(st.end_date)}</span>
      </div>
    </>
  );
}
