/* 帳單列表：每張主卡一段，段內由新到舊。S-10 帳單頁與首頁「帳單」分段共用這一份。
   noMoney＝首頁用：只列月份、起訖與筆數，一個金額都不放（決策 22）。 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NewCardExpense } from '@/components/ExpenseFormSheet';
import { Icon } from '@/components/Icon';
import ReadError from '@/components/shared/ReadError';
import Avatar from '@/components/shared/Avatar';
import { CardName, PersonAvatar } from '@/components/shared/PersonBits';
import { billRow, markBillsFrom, primaryCards, useCards, usePeople, useStatements, type Statement } from '@/lib/cards';
import { dateRange, money } from '@/lib/format';
import { MSG_NO_BILL_B, MSG_NO_BILL_T, MSG_NO_CARD_B, MSG_NO_CARD_T, MSG_READ_FAIL_BILLS_T } from '@/lib/messages';
import type { Person } from '@/types/database';

/* holder＝上面已經有「我的副卡」：自己沒有卡也不說「還沒有卡片」，只留加卡的入口 */
export default function BillList({ noMoney, holder }: { noMoney?: boolean; holder?: boolean }) {
  const navigate = useNavigate(), [adding, setAdding] = useState(false);
  const qPeople = usePeople(), qCards = useCards(), qSts = useStatements();
  const qs = [qPeople, qCards, qSts];
  if (qs.some(q => q.isError)) return <ReadError title={MSG_READ_FAIL_BILLS_T} onRetry={() => { for (const q of qs) q.refetch(); }} />;
  if (!qPeople.data || !qCards.data || !qSts.data) return <div className="spin"><i /></div>;
  const people = qPeople.data, sts = qSts.data, ps = primaryCards(qCards.data);

  if (!ps.length && holder) return <div className="fld"><button className="addrow" onClick={() => navigate('/cards')}><Icon name="add" size={16} /> 加一張自己的卡</button></div>;
  if (!ps.length) return (
    <div className="empty">
      <p>{MSG_NO_CARD_T}</p><p>{MSG_NO_CARD_B}</p>
      <button className="btn" style={{ width: 'auto', padding: '0 18px', marginTop: 14 }}
        onClick={() => navigate('/cards')}><Icon name="add" size={16} /> 加一張卡</button>
    </div>
  );
  return (
    <div style={{ paddingBottom: 24 }}>
      <div className="fld"><button className="addrow" onClick={() => setAdding(true)}><Icon name="add" size={16} /> 記一筆</button>
        <button className="addrow" onClick={() => navigate('/bills/import')}><Icon name="add" size={16} /> 匯入信用卡帳單</button></div>
      {!sts.length && <div className="empty"><p>{MSG_NO_BILL_T}</p><p>{MSG_NO_BILL_B}</p></div>}
      {ps.map(p => {
        const mine = sts.filter(s => s.card_id === p.id);
        return mine.length > 0 && (
          <section key={p.id}>
            <div className="sec cardsec"><PersonAvatar id={p.holder_person_id} people={people} size={20} /><CardName card={p} /></div>
            {mine.map(s => <Row key={s.id} st={s} people={people} noMoney={noMoney} onOpen={() => { markBillsFrom(noMoney ? '/?tab=bill' : '/bills'); navigate(`/trips/${s.id}`); }} />)}
          </section>
        );
      })}
      {adding && <NewCardExpense onClose={() => setAdding(false)} />}
    </div>
  );
}

function Row({ st, people, noMoney, onOpen }: { st: Statement; people: Person[]; noMoney?: boolean; onOpen: () => void }) {
  const r = billRow(st);
  return (
    <button className="rowb stmtrow" onClick={onOpen}>
      <span className="mid">
        <span className="t">{st.name}</span>
        <span className="s">
          {dateRange(st.start_date, st.end_date)} · {r.count} 筆
          {r.pending > 0 && <span style={{ color: 'var(--out)' }}> · 有 {r.pending} 筆還沒算清楚</span>}
        </span>
        {!noMoney && (r.owes.length > 0 || r.cleared) && (
          <span className="owe">
            {r.owes.map(({ member: m, amount }) => (
              <span key={m.id} className="mtag">
                <Avatar emoji={m.emoji} name={m.name} index={Math.max(0, people.findIndex(x => x.id === m.person_id))} size={20} />
                <span>{m.name} 要還 <b className="money inline">{money(amount)}</b></span>
              </span>
            ))}
            {r.cleared && <span>都還清了</span>}
          </span>
        )}
      </span>
      {!noMoney && <span className="money">{money(r.total)}</span>}
      <Icon name="next" size={16} />
    </button>
  );
}
