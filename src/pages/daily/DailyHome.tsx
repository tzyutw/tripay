/* 日常首頁：這個月實際付了多少（家用／個人），再來是跟家人還沒結的帳，下面一筆一筆。 */
import { Fragment, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Icon } from '@/components/Icon';
import type { Household } from '@/lib/household/types';
import { allClear, monthList, monthSum, duesWith, netAll, openWith, pendingWith, proxiesWith, restText, spaced, homeUrl, inView, viewOf, ymOf, type View } from '@/lib/household/ledger';
import { useQuery } from '@tanstack/react-query';
import { proxyPast } from '@/lib/proxyDues';
import { duesNet, owedPeople } from '@/lib/proxyLedger';
import { useElsewhere } from '@/lib/household/api';
import { MSG_ELSEWHERE_FAIL } from '@/lib/household/messages';
import { useToday } from '@/lib/household/hooks';
import EntryRow from '@/components/household/EntryRow';
import MonthTrail from '@/components/household/MonthTrail';
import { SCOPE } from '@/components/household/EntryRow';
import { Chip, day, Face, memberOf, twd } from '@/components/household/bits';
import HomeTop from './HomeTop';

const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const VIEWS: [View, string][] = [['all', '全部'], ['personal', SCOPE.personal], ['home', SCOPE.home]];

/** 跟家人的帳那一行：有沒有、要說什麼 */
function owe(H: Household, soloPast: boolean): { text: string; open: boolean } | null {
  const others = H.members.filter(m => m.id !== H.me);
  let get = 0, pay = 0, open = false;
  others.forEach(m => {
    const L = openWith(H.entries, H.me, m.id), T = duesWith(H, m.id), P = proxiesWith(H, m.id), v = netAll(L, T, H.me, m.id, P);
    if (L.length || T.length || P.length) open = true;
    if (v > 0) get += v; else pay -= v;
  });
  /* 幫不在日常裡的人代購的，也是還沒結的帳 */
  const outside = owedPeople((H.proxies ?? []).filter(d => !d.member_id), []);
  outside.forEach(p => { const v = duesNet(p.open); open = true; if (v > 0) get += v; else pay -= v; });
  if (!open) {
    const rest = restText(H, others.map(m => m.id)), wait = others.some(m => pendingWith(H, m.id).length);
    const text = !wait && (H.settlements.length || (soloPast && !rest)) ? allClear(H) : rest;
    return text ? { text, open } : null;
  }
  const text = [get && `${outside.length ? '' : '家人'}要還你 ${twd(get)}`, pay && `你要給 ${twd(pay)}`].filter(Boolean).join('，') || (outside.length ? '還有代購沒結' : '互相抵掉了，按一下結清');
  return { text, open };
}

export default function DailyHome({ H }: { H: Household }) {
  const navigate = useNavigate(), [q] = useSearchParams(), today = useToday();
  const { data: solo = [] } = useQuery(proxyPast());
  const ym = YM.test(q.get('m') ?? '') ? q.get('m')! : ymOf(today), n = +ym.slice(5);
  /* 整本帳空了就沒有頁籤可切，一律看全部 */
  const view = H.entries.length ? viewOf(q.get('f')) : 'all', all = view === 'all', side = view === 'all' ? '' : SCOPE[view], shown = inView(H.entries, H.me, view);
  const M = monthSum(shown, H.me, ym), oweText = view === 'personal' ? null : owe(H, solo.some(s => !s.household_settlement_id)), other = useElsewhere(ym);
  const months = H.entries.length ? monthList(H.entries, today, ym).map(k => ({ ym: k, paid: monthSum(shown, H.me, k).paid })) : [];
  /* 網址還留著個人或家用的話拿掉，不然記了第一筆會跳到看不到它的那一邊 */
  const stale = !H.entries.length && q.has('f');
  useEffect(() => { if (stale) navigate(homeUrl(ym, today, 'all'), { replace: true }); }, [stale]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (m: string, v: View) => navigate(homeUrl(m, today, v), { replace: true });
  const days = [...new Set(M.all.map(e => e.entry_date))];
  const back = Object.entries(M.back);
  const open = (id: string) => navigate(`/daily/e/${id}`);

  return (
    <div className="hh hhpage">
      <HomeTop />
      {months.length > 0 && (
        <>
          <div className="chips subseg" role="group" aria-label="看哪一種">
            {VIEWS.map(([v, t]) => <Chip key={v} on={view === v} onClick={() => go(ym, v)}>{t}</Chip>)}
          </div>
          <MonthTrail months={months} value={ym} onPick={k => go(k, view)} />
        </>
      )}
      <div className="statcard">
        <div className="tot"><span>{n} 月{side}實際付了</span><span className="totright"><b className="money">{twd(M.paid)}</b></span></div>
        {all && M.out.length > 0 && (
          <div className="splitby">
            <div><span>家用</span><b className="money">{twd(M.home)}</b></div>
            <div><span>個人</span><b className="money">{twd(M.personal)}</b></div>
          </div>
        )}
        {M.income > 0 && (
          <div className="incline">
            <span>收入 <b className="money">{twd(M.income)}</b></span>
            <span>{M.income >= M.paid ? '扣掉還剩' : '比付出去的少'} <b className="money">{twd(Math.abs(M.income - M.paid))}</b></span>
          </div>
        )}
      </div>
      {oweText && (
        <button className="owerow" onClick={() => navigate('/daily/family')}>
          <span className="mid"><b>{oweText.open ? '還沒結的帳' : '跟家人的帳'}</b><span>{oweText.text}</span></span><Icon name="next" size={16} />
        </button>
      )}
      <div className="listhd"><span>{n} 月 · {M.all.length} 筆</span>
        {M.all.length > 0 && <button className="swchip" onClick={() => navigate(homeUrl(ym, '', view, '/daily/categories'))}>看各類花多少</button>}
      </div>
      {days.map((d, i) => {
        const L = M.all.filter(e => e.entry_date === d), mine = L.filter(e => e.kind === 'out' && e.payer_member_id === H.me);
        return (
          <Fragment key={d}>
            <div className={`sec rt-stn${i ? '' : ' rt-first'}${d === today ? ' rt-now' : ''}`}>{day(d)}{d === today && <em>今天</em>}
              {mine.length > 1 && <span className="daysum">{twd(mine.reduce((a, e) => a + e.amount, 0))}</span>}
            </div>
            {L.map(e => <EntryRow key={e.id} e={e} H={H} view={view} onOpen={open} />)}
          </Fragment>
        );
      })}
      {/* 還款也列成一列，每列加起來才會等於上面的大數字 */}
      {back.length > 0 && <div className="sec rt-stn">跟家人的還款</div>}
      {back.map(([id, v]) => {
        const name = spaced(memberOf(H, id).name);
        return (
          <button key={id} className="exprow rt-row" onClick={() => navigate(`/daily/family/${id}`)}>
            <span className="ic"><Face H={H} id={id} /></span>
            <span className="mid"><span className="t">{v > 0 ? `${name}還你` : `你給${name}`}</span></span>
            <span className="a"><span className="money">{twd(-v)}</span></span>
          </button>
        );
      })}
      {!M.all.length && (
        <div className="empty">{H.entries.length ? <p>{n} 月還沒有{side ? `${side}的帳` : '記帳'}</p> : <><p>付了就記一筆</p><p>吃飯、房租、水電都算，月底就知道自己實際付了多少。</p></>}</div>
      )}
      {all && (other.isError || !!other.data?.length) && <div className="listhd"><span>沒有算在上面的</span></div>}
      {all && other.isError && <p className="hint elsefail">{MSG_ELSEWHERE_FAIL}</p>}
      {all && other.data?.map(o => (
        <div className="exprow ro" key={o.id}>
          <span className="mid"><span className="t">{o.name}</span><span className="s">{o.note}</span></span>
          <span className="a"><span className="money">{twd(o.amount)}</span></span>
        </div>
      ))}
      <div className="grow" />
      <div className="btnrow sticky"><button className="btn" onClick={() => navigate(homeUrl(ym, today, view, '/daily/new'))}><Icon name="add" size={16} /> 記一筆</button></div>
    </div>
  );
}
