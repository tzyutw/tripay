/* 我的副卡：持卡人自己看，只能看不能改。上面整年刷了多少，下面每個月；點月份看明細。 */
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Icon } from '@/components/Icon';
import Avatar from '@/components/shared/Avatar';
import ReadError from '@/components/shared/ReadError';
import { billName } from '@/lib/statement';
import { md, money } from '@/lib/format';
import { MSG_READ_FAIL_MYCARDS_T } from '@/lib/messages';
import { left, owes, shared, total, used, useMyBooks, yearsOf, type MyBook, type MyMonth } from '@/lib/myCards';
import Bar from './Bar';

const Total = ({ label, n }: { label: string; n: number }) =>
  <div className="statcard"><div className="tot"><span>{label}</span><span className="totright"><b className="money">{money(n)}</b></span></div></div>;

export default function MyCardsPage() {
  const navigate = useNavigate(), [sp, setSp] = useSearchParams(), q = useMyBooks();
  const wrap = (title: string, onBack: () => void, body: React.ReactNode) =>
    <div className="min-h-screen bg-bg flex flex-col"><Bar title={title} onBack={onBack} />{body}</div>;
  const home = () => navigate('/?tab=bill');
  if (q.isError) return wrap('我的副卡', home, <ReadError title={MSG_READ_FAIL_MYCARDS_T} onRetry={() => q.refetch()} />);
  if (!q.data) return wrap('我的副卡', home, <div className="spin"><i /></div>);
  const book = q.data.find(b => b.person_id === sp.get('who')), month = book?.months.find(m => m.ym === sp.get('month'));
  if (book && month) return wrap(billName(month.ym), () => navigate(-1), <Month m={month} owner={book.owner} />);
  return wrap('我的副卡', home, q.data.length
    ? q.data.map(b => <Book key={b.person_id} b={b} onOpen={m => { setSp({ who: b.person_id, month: m.ym }); window.scrollTo(0, 0); }} />)
    : <div className="empty"><p>還沒有副卡連到這個帳號。</p><p>請幫你記帳的人傳連結給你</p></div>);
}

function Book({ b, onOpen }: { b: MyBook; onOpen: (m: MyMonth) => void }) {
  const years = yearsOf(b), [year, setYear] = useState(years[0]);
  const all = b.months.filter(m => m.ym.startsWith(year ?? '-')).sort((x, y) => y.ym.localeCompare(x.ym));
  /* 還沒還的看全部，不只這一年：去年 12 月的還沒還，換了年份也還是要還 */
  const due = b.months.filter(m => left(m) !== 0).sort((x, y) => x.ym.localeCompare(y.ym)), extra = due.every(m => left(m) === owes(m)) ? due.reduce((a, m) => a + shared(m), 0) : 0;
  const all$ = due.reduce((a, m) => a + left(m), 0);
  return (
    <section>
      <div className="stmtid"><Avatar emoji={b.emoji} name={b.name} index={0} size={20} />
        <span className="nm"><span className="cn">{b.name}的副卡</span>{b.cards.map((c, i) => c.last4 && <span className="l4" key={i}>{c.last4}</span>)}</span>
        {years.length === 1 && <span className="pd">{year}</span>}</div>
      {years.length > 1 && <div className="fld"><div className="chips tapgap">{years.map(y => <button key={y} className={`chip tapchip${y === year ? ' on' : ''}`} aria-pressed={y === year} onClick={() => setYear(y)}>{y} 年</button>)}</div></div>}
      {!b.months.length ? <div className="empty"><p>還沒有帳單。</p><p>{b.owner} 記了之後，這裡就看得到</p></div> : <>
        <Total label={`${year} 年刷了`} n={all.reduce((a, m) => a + used(m), 0)} />
        <div className="statcard"><div className="perrow ro"><span className="nm">{due.length ? all$ < 0 ? `${b.owner} 要還你` : `還沒還 ${b.owner}` : `都還給 ${b.owner} 了`}
          {due.length > 0 && <small>{due.map(m => +m.ym.slice(5)).join('、')} 月的{extra ? `，含一起分的 ${money(extra)}` : ''}</small>}</span>
          <span className="am"><span className="money">{money(Math.abs(all$))}</span></span></div></div>
        <div className="sec"><span>每個月刷了多少</span></div>
        <div className="fld">{all.map(m => <button className="rowb stmtrow" key={m.ym} onClick={() => onOpen(m)}><span className="mid"><span className="t">{billName(m.ym)}</span>
          <span className="s">{m.paid ? '還清了' : left(m) ? left(m) < 0 ? `${b.owner} 要還你 ${money(-left(m))}` : `要還 ${money(left(m))}` : '不用還'}</span></span><span className="money">{money(used(m))}</span><Icon name="next" size={16} /></button>)}</div>
        <p className="hint" style={{ padding: '0 14px 28px' }}>這是 {b.owner} 記的帳，有錯請 {b.owner} 改。</p></>}
    </section>
  );
}

function Month({ m, owner }: { m: MyMonth; owner: string }) {
  const off = used(m) - m.rows.reduce((a, r) => a + r.owe, 0);
  const due = m.paid ? total(m) : left(m), late = owes(m) - total(m), done = total(m) - left(m);
  const line = (k: string, title: string, date: string, n: number, tag?: string) => <div className="exprow" key={k}><span className="mid"><span className="t">{title}</span>
    <span className="s"><span>{md(date)}</span>{tag && <span className="pill ind">{tag}</span>}</span></span><span className="a"><span className="money">{money(n)}</span></span></div>;
  const sec = (t: string, n: number) => <div className="sec"><span>{t}</span><span className="money">{money(n)}</span></div>;
  return (
    <div className="mymonth">
      <Total label={due < 0 ? `這個月 ${owner} ${m.paid ? '已經還你' : '要還你'}` : m.paid ? `已經還 ${owner}` : `這個月要還 ${owner}`} n={Math.abs(due)} />
      {sec(`你的副卡刷了 ${m.rows.length} 筆`, used(m))}
      {m.rows.map((r, i) => line(`r${i}`, r.title, r.date, r.amt, r.amt < 0 ? '退款' : r.owe === 0 ? '不用還' : r.owe !== r.amt ? `你出 ${money(r.owe)}` : undefined))}
      {m.share.length > 0 && <>{sec('一起分的，你要出', shared(m))}{m.share.map((r, i) => line(`s${i}`, r.title, r.date, r.owe))}</>}
      {off !== 0 && sec('不用你還的，扣掉', off)}
      {late !== 0 && sec('算好之後才改的，還沒算進來', late)}
      {!m.paid && done !== 0 && sec('已經還了的，扣掉', done)}
    </div>
  );
}
