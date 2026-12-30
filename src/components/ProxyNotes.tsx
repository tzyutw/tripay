/* 行程頁和結算上的代購提醒：還缺什麼、還要跟沒同行的人收多少 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '@/components/Icon';
import Dialog from '@/components/shared/Dialog';
import { askText, proxyTodos, viewerOf } from '@/lib/proxyView';
import { duesSum, proxyDues, proxyPast } from '@/lib/proxyDues';
import { gap, money } from '@/lib/format';
import { saidNone, sayNone, useTripSelf } from '@/lib/self';
import { SelfChips, WHO_T } from '@/components/shared/WhoAreYou';
import type { ExpenseWithSplits, TripWithMembers } from '@/types/database';

/** 誰有幾筆代購還缺資料。自己的點進去補，旅伴的複製一段文字傳給他 */
export function ProxyTodos({ trip, expenses, me, onEdit }: { trip: TripWithMembers; expenses: ExpenseWithSplits[]; me: string | null; onEdit: (id: string) => void }) {
  const [text, setText] = useState(''), [copied, setCopied] = useState(false), v = viewerOf(trip, me);
  const copy = async (t: string) => {
    setText(t);
    try { await navigator.clipboard.writeText(t); setCopied(true); } catch { setCopied(false); }
  };
  return <>
    {proxyTodos(expenses, trip, v).map(({ who, list, text: say }) => (
      <div className="pxtodo" key={who} data-pxtodo={who}>
        <button className="unsettled" onClick={() => onEdit(list[0].e.id)}>
          <span><Icon name="warn" size={16} /> <span className="say">{say}</span></span>
          <Icon name="next" size={16} />
        </button>
        {who !== me && <button className="clearbtn" onClick={() => void copy(askText(trip, v, who, list))}>{gap(`複製給${v.name(who)}`)}</button>}
      </div>))}
    {text && <Dialog title={copied ? '複製好了' : '長按選字複製'} onClose={() => setText('')} actions={<button className="btn" onClick={() => setText('')}>好了</button>}>
      <p className="billtx">{text}</p></Dialog>}
  </>;
}

/** 這一趟還要跟沒同行的人收多少。都收齊了也留著，按錯才改得回來。讀不到就不顯示，不擋整頁 */
export function ProxyDues({ trip, expenses }: { trip: TripWithMembers; expenses: Pick<ExpenseWithSplits, 'id' | 'expense_proxy_items'>[] }) {
  const { data = [] } = useQuery(proxyDues()), navigate = useNavigate();
  const ask = useTripSelf(trip), [asking, setAsking] = useState(false), [none, setNone] = useState(() => saidNone(trip.id));
  const s = duesSum(data.filter(d => d.trip_id === trip.id));
  const { data: past = [] } = useQuery(proxyPast());
  /* 不知道哪一位是你，就不知道這些錢是不是你要收的。不說的話，看起來像沒有要收的 */
  if (!none && ask.length && expenses.some(e => e.expense_proxy_items?.some(i => i.outside && !i.cash && i.expense_proxy_names))) return <>
    <button className="owerow" onClick={() => setAsking(true)}>
      <span className="mid"><b>代購・先選哪一位是你</b><span>選了才看得到要跟誰收多少</span></span><Icon name="next" size={16} /></button>
    {asking && <Dialog title={WHO_T} onClose={() => setAsking(false)} actions={<button className="btn gh" onClick={() => setAsking(false)}>先不要</button>}>
      <div style={{ marginBottom: 14 }}><SelfChips ask={ask} onNone={() => { sayNone(trip.id); setNone(true); }} /></div></Dialog>}
  </>;
  if (!s.people && !past.some(p => p.proxy_payments.some(x => expenses.some(e => e.id === x.expense_id)))) return null;
  if (!s.people) return <button className="owerow" onClick={() => navigate('/owed')}>
    <span className="mid"><b>代購・都結清了</b></span><Icon name="next" size={16} /></button>;
  return <button className="owerow" onClick={() => navigate('/owed')}>
    <span className="mid"><b>代購・要收回 <span className="money">{money(s.due)}</span></b>
      <span>{s.people} 個沒同行的人{s.back ? `，另要退 ${money(s.back)}` : ''}{s.pending ? `，${s.pending} 筆台幣還沒填` : ''}</span></span>
    <Icon name="next" size={16} /></button>;
}
