/* 跟一位家人的帳：日常、旅遊、副卡還沒結的放在一起互相抵掉，想轉帳時再結清；也可以只結一邊。 */
import { useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useToast } from '@/contexts/ToastContext';
import { md } from '@/lib/format';
import { localToday } from '@/lib/tripDays';
import type { HEntry, Household, TripDue } from '@/lib/household/types';
import { allClear, billText, dueKind, duesWith, howSplit, leftWith, netAll, oldDuesWith, openWith, pendingWith, proxiesWith, waitingWith, repaidWith, settledText, settlementsWith, spaced } from '@/lib/household/ledger';
import { useBack } from '@/lib/household/hooks';
import { useUndoSettle } from '@/lib/household/api';
import { errorText, MSG_ELSEWHERE_FAIL, MSG_PROXY_FAIL, MSG_PROXY_WAIT, MSG_UNDONE } from '@/lib/household/messages';
import { Dialog } from '@/components/household/BottomSheet';
import { CatIcon, Chip, memberOf, TitleBar, twd } from '@/components/household/bits';
import { dueKey } from '@/lib/proxyLedger';
import ProxyLine from '@/components/household/ProxyLine';
import SettleSheet from './SettleSheet';

export default function PersonPage({ H }: { H: Household }) {
  const { id = '' } = useParams(), navigate = useNavigate(), location = useLocation(), { toast } = useToast();
  const [skip, setSkip] = useState<string[]>((location.state as { skip?: string[] } | null)?.skip ?? []);
  const [bill, setBill] = useState(''), [settling, setSettling] = useState(false), [undoId, setUndoId] = useState(''), [oldOpen, setOldOpen] = useState(false);
  const undo = useUndoSettle(), back = useBack('/daily/family');
  if (id === H.me || !H.members.some(m => m.id === id)) return <Navigate to="/daily/family" replace />;

  const who = memberOf(H, id), nm = spaced(who.name), daily = openWith(H.entries, H.me, id);
  const trips = duesWith(H, id), old = oldDuesWith(H, id), waiting = waitingWith(H, id);
  const px = proxiesWith(H, id), pxWait = pendingWith(H, id), all = daily.length + trips.length + px.length;
  /* skip 記的是點過的：平常是「先不算」；開始記日常之前的旅遊本來就不算，點過才是「加進來」 */
  const now = daily.filter(e => !skip.includes(e.id)), nowT = [...trips.filter(d => !skip.includes(d.trip_id)), ...old.filter(d => skip.includes(d.trip_id))];
  const nowP = px.filter(d => !skip.includes(dueKey(d)));
  const picked = now.length + nowT.length + nowP.length, net = netAll(now, nowT, H.me, id, nowP), past = settlementsWith(H.settlements, H.me, id, H.members);

  /* 「先不算」記在這一頁的歷史裡，點進去改一筆再回來還在 */
  const keepSkip = (next: string[]) => {
    setSkip(next); navigate('.', { replace: true, relative: 'path', state: { ...(location.state as object | null), skip: next } });
  };
  const toggle = (e: string) => keepSkip(skip.includes(e) ? skip.filter(x => x !== e) : [...skip, e]);
  const dailyIds = daily.map(e => e.id), tripIds = trips.map(d => d.trip_id), pxIds = px.map(dueKey), kinds = new Set(trips.map(d => d.kind));
  /* 有兩種以上才需要「只結其中一種」 */
  const groups = [{ t: '日常', ids: dailyIds }, { t: kinds.size > 1 ? '旅遊和副卡' : kinds.has('trip') ? '旅遊' : '副卡', ids: tripIds }, { t: '代購', ids: pxIds }].filter(g => g.ids.length);
  const same = (ids: string[]) => ids.length === skip.length && ids.every(x => skip.includes(x));
  const show = (text: string) => {
    setBill(text);
    navigator.clipboard?.writeText(text).then(() => toast('複製好了，可以貼到 LINE'), () => { /* 不給複製就讓人自己選字 */ });
  };
  const openTrip = (d: TripDue) => navigate(d.mine ? `/trips/${d.trip_id}/settlement` : '/my-cards');
  /* 名字很長就截短，全名在點結清時看得到 */
  const short = <span className="nmclip">{nm.trim()}</span>;
  const says = net > 0 ? <>{short}{nm.endsWith(' ') && ' '}要還你</> : net < 0 ? <>你要給{nm.startsWith(' ') && ' '}{short}</> : picked ? '互相抵掉了' : all ? '這次都先不算' : pxWait.length || (!past.length && old.length + waiting.length) ? '現在沒有要結的' : allClear(H);

  return (
    <div className="hh hhpage">
      <TitleBar title={`跟${nm}的帳`} onBack={back} />
      <div className="statcard"><div className="tot"><span>{says}</span><span className="totright"><b className="money">{twd(Math.abs(net))}</b></span></div></div>
      {groups.length > 1 && (
        <div className="fld which"><div className="chips">
          <Chip on={same([])} onClick={() => keepSkip([])}>全部一起結</Chip>
          {groups.map(g => { const rest = groups.filter(x => x !== g).flatMap(x => x.ids); return <Chip key={g.t} on={same(rest)} onClick={() => keepSkip(rest)}>只結{g.t}</Chip>; })}
        </div></div>
      )}
      {daily.length > 0 && trips.length + waiting.length + px.length + pxWait.length > 0 && <div className="listhd"><span>日常</span></div>}
      {daily.map(e => <Line key={e.id} e={e} H={H} other={id} net={net} off={skip.includes(e.id)} nm={nm} onOpen={() => navigate(`/daily/e/${e.id}`)} onToggle={() => toggle(e.id)} />)}
      {trips.length + waiting.length > 0 && <div className="listhd"><span>旅遊和副卡</span></div>}
      {H.dues === null && <p className="hint elsefail">{MSG_ELSEWHERE_FAIL}</p>}
      {trips.map(d => <TripLine key={d.trip_id} d={d} net={net} off={skip.includes(d.trip_id)} onOpen={openTrip} onToggle={toggle} />)}
      {waiting.map(d => <TripLine key={d.trip_id} d={d} net={net} off={false} onOpen={openTrip} />)}
      {px.length + pxWait.length > 0 && <div className="listhd"><span>代購</span></div>}
      {H.proxies === null && <p className="hint elsefail">{MSG_PROXY_FAIL}</p>}
      {[...px, ...pxWait].map(d => <ProxyLine key={dueKey(d)} d={d} against={net < 0} off={skip.includes(dueKey(d))} onToggle={toggle} />)}
      {pxWait.length > 0 && <p className="hint elsefail">{MSG_PROXY_WAIT}</p>}
      {old.length > 0 && <div className="listhd"><span>開始記日常之前的</span>
        <button className="swchip" aria-expanded={oldOpen} onClick={() => setOldOpen(!oldOpen)}>{oldOpen ? '收起來' : `看 ${old.length} 筆`}</button></div>}
      {oldOpen && old.map(d => <TripLine key={d.trip_id} d={d} net={net} off={!skip.includes(d.trip_id)} onOpen={openTrip} onToggle={toggle} />)}
      {past.length > 0 && <div className="listhd"><span>結過的</span></div>}
      {past.map(s => (
        <div className="exprow bill past" key={s.id}>
          <button className="bm" aria-label={`看 ${md(s.on)} 結清的是哪幾筆`} onClick={() => show(settledText(H.settlements.find(x => x.id === s.id)!, H))}>
          <span className="mid"><span className="t">{(s.amount > 0 ? `${nm}轉給你` : s.amount < 0 ? `你轉給${nm}` : '互相抵掉').trim()}</span>
            <span className="s"><span className="pill gr">{md(s.on)}</span><span className="pill gr">{s.count} 筆</span>{s.trips > 0 && <span className="pill gr">含旅遊或副卡</span>}{s.proxies > 0 && <span className="pill gr">含代購</span>}
              {s.waived !== 0 && <span className="pill gr">{twd(Math.abs(s.waived))} {s.waived > 0 ? '不用補' : '不用找'}</span>}</span></span>
          <span className="a"><span className="money">{twd(Math.abs(s.amount))}</span></span>
          </button>
          <button className="clearbtn" onClick={() => setUndoId(s.id)}>改回還沒</button>
        </div>
      ))}
      <div className="grow" />
      {(all > 0 || picked > 0) && (
        <div className="btnrow sticky">
          <button className="btn gh" disabled={!picked} onClick={() => show(billText(now, memberOf(H, H.me), who, localToday(), nowT, nowP))}>複製明細</button>
          <button className="btn" disabled={!picked} onClick={() => setSettling(true)}>結清</button>
        </div>
      )}
      {bill && <Dialog label="明細"><p className="billtx">{bill}</p><button className="btn" onClick={() => setBill('')}>好了</button></Dialog>}
      {settling && picked > 0 && <SettleSheet H={H} L={now} T={nowT} P={nowP} other={id} onClose={() => setSettling(false)} onDone={() => { setSettling(false); keepSkip([]); }} />}
      {undoId && (
        <Dialog label="改回還沒結">
          <p className="dlgt">改回還沒結？</p>
          <p className="dlgs">這 {past.find(s => s.id === undoId)?.count} 筆會回到還沒結的帳，{nm.trimStart()}那邊也會一起改。</p>
          <div className="dlgrow">
            <button className="btn gh" onClick={() => setUndoId('')}>算了</button>
            <button className="btn" disabled={undo.isPending} onClick={() => undo.mutate(undoId, {
              onSuccess: () => setUndoId(''), onError: e => { toast(errorText(e, { gone: MSG_UNDONE })); setUndoId(''); },
            })}>{undo.isPending ? '改回中…' : '改回還沒'}</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function Line({ e, H, other, net, off, nm, onOpen, onToggle }: {
  e: HEntry; H: Household; other: string; net: number; off: boolean; nm: string; onOpen: () => void; onToggle: () => void;
}) {
  const v = leftWith(e, H.me, other), paid = repaidWith(e, H.me, other), how = howSplit(e), against = net < 0 ? v > 0 : v < 0;
  return (
    <div className={`exprow bill${off ? ' off' : ''}`}>
      <button className="bm" onClick={onOpen}>
        <span className="ic"><CatIcon emoji={e.category_emoji} name={e.category ?? ''} /></span>
        <span className="mid"><span className="t">{e.title}</span>
          <span className="s"><span className="pill gr">{md(e.entry_date)}</span><span className="pill gr">{e.payer_member_id === H.me ? '你付的' : `${nm}付的`}</span>
            {how && <span className="pill gr">{how}</span>}{paid !== 0 && <span className="pill gr">已經還 {twd(Math.abs(paid))}</span>}</span></span>
        <span className="a"><span className="money">{twd(against ? -Math.abs(v) : Math.abs(v))}</span></span>
      </button>
      <button className="clearbtn" onClick={onToggle}>{off ? '加回來' : '先不算'}</button>
    </div>
  );
}

/** 一趟旅遊或一期副卡帳單。沒有 onToggle＝還沒結算，金額還會變，所以不寫 */
function TripLine({ d, net, off, onOpen, onToggle }: {
  d: TripDue; net: number; off: boolean; onOpen: (d: TripDue) => void; onToggle?: (id: string) => void;
}) {
  const v = d.left ?? 0, against = net < 0 ? v > 0 : v < 0, year = d.old ? `${d.date.slice(0, 4)}/` : '';
  return (
    <div className={`exprow bill trip${off ? ' off' : ''}`}>
      <button className="bm" onClick={() => onOpen(d)}>
        <span className="mid"><span className="t">{d.name}</span>
          <span className="s"><span className="pill gr">{year}{md(d.date)}</span><span className="pill gr">{dueKind(d.kind)}</span>
            {d.paid !== 0 && <span className="pill gr">已經付過 {twd(Math.abs(d.paid))}</span>}</span></span>
        {onToggle ? <span className="a"><span className="money">{twd(against ? -Math.abs(v) : Math.abs(v))}</span></span> : <span className="wait">還沒結算</span>}
      </button>
      {onToggle && <button className="clearbtn" onClick={() => onToggle(d.trip_id)}>{off ? (d.old ? '加進來' : '加回來') : '先不算'}</button>}
    </div>
  );
}
