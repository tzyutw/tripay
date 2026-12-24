/* 跟一位家人的帳：全部還沒結的放在一起互相抵掉，想轉帳時再結清。 */
import { useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useToast } from '@/contexts/ToastContext';
import { md } from '@/lib/format';
import { localToday } from '@/lib/tripDays';
import type { HEntry, Household } from '@/lib/household/types';
import { billText, howSplit, leftWith, netWith, openWith, repaidWith, settledText, settlementsWith, spaced } from '@/lib/household/ledger';
import { useBack } from '@/lib/household/hooks';
import { useUndoSettle } from '@/lib/household/api';
import { errorText, MSG_UNDONE } from '@/lib/household/messages';
import { Dialog } from '@/components/household/BottomSheet';
import { CatIcon, memberOf, TitleBar, twd } from '@/components/household/bits';
import SettleSheet from './SettleSheet';

export default function PersonPage({ H }: { H: Household }) {
  const { id = '' } = useParams(), navigate = useNavigate(), location = useLocation(), { toast } = useToast();
  const [skip, setSkip] = useState<string[]>((location.state as { skip?: string[] } | null)?.skip ?? []);
  const [bill, setBill] = useState(''), [settling, setSettling] = useState(false), [undoId, setUndoId] = useState('');
  const undo = useUndoSettle(), back = useBack('/daily/family');
  if (id === H.me || !H.members.some(m => m.id === id)) return <Navigate to="/daily/family" replace />;

  const who = memberOf(H, id), nm = spaced(who.name), all = openWith(H.entries, H.me, id);
  const now = all.filter(e => !skip.includes(e.id)), net = netWith(now, H.me, id), past = settlementsWith(H.settlements, H.me, id);

  /* 「先不算」記在這一頁的歷史裡，點進去改一筆再回來還在 */
  const keepSkip = (next: string[]) => {
    setSkip(next); navigate('.', { replace: true, relative: 'path', state: { ...(location.state as object | null), skip: next } });
  };
  const toggle = (e: string) => keepSkip(skip.includes(e) ? skip.filter(x => x !== e) : [...skip, e]);
  const show = (text: string) => {
    setBill(text);
    navigator.clipboard?.writeText(text).then(() => toast('複製好了，可以貼到 LINE'), () => { /* 不給複製就讓人自己選字 */ });
  };
  /* 名字很長就截短，全名在點結清時看得到 */
  const short = <span className="nmclip">{nm.trim()}</span>;
  const says = net > 0 ? <>{short}{nm.endsWith(' ') && ' '}要還你</> : net < 0 ? <>你要給{nm.startsWith(' ') && ' '}{short}</> : all.length ? (now.length ? '互相抵掉了' : '這次都先不算') : '都結清了';

  return (
    <div className="hh hhpage">
      <TitleBar title={`跟${nm}的帳`} onBack={back} />
      <div className="statcard"><div className="tot"><span>{says}</span><span className="totright"><b className="money">{twd(Math.abs(net))}</b></span></div></div>
      {all.map(e => <Line key={e.id} e={e} H={H} other={id} net={net} off={skip.includes(e.id)} nm={nm} onOpen={() => navigate(`/daily/e/${e.id}`)} onToggle={() => toggle(e.id)} />)}
      {past.length > 0 && <div className="listhd"><span>結過的</span></div>}
      {past.map(s => (
        <div className="exprow bill past" key={s.id}>
          <button className="bm" aria-label={`看 ${md(s.on)} 結清的是哪幾筆`} onClick={() => show(settledText(H.settlements.find(x => x.id === s.id)!, H))}>
          <span className="mid"><span className="t">{(s.amount > 0 ? `${nm}轉給你` : s.amount < 0 ? `你轉給${nm}` : '互相抵掉').trim()}</span>
            <span className="s"><span className="pill gr">{md(s.on)}</span><span className="pill gr">{s.count} 筆</span>
              {s.waived !== 0 && <span className="pill gr">{twd(Math.abs(s.waived))} {s.waived > 0 ? '不用補' : '不用找'}</span>}</span></span>
          <span className="a"><span className="money">{twd(Math.abs(s.amount))}</span></span>
          </button>
          <button className="clearbtn" onClick={() => setUndoId(s.id)}>改回還沒</button>
        </div>
      ))}
      <div className="grow" />
      {all.length > 0 && (
        <div className="btnrow sticky">
          <button className="btn gh" disabled={!now.length} onClick={() => show(billText(now, memberOf(H, H.me), who, localToday()))}>複製明細</button>
          <button className="btn" disabled={!now.length} onClick={() => setSettling(true)}>結清</button>
        </div>
      )}
      {bill && <Dialog label="明細"><p className="billtx">{bill}</p><button className="btn" onClick={() => setBill('')}>好了</button></Dialog>}
      {settling && now.length > 0 && <SettleSheet H={H} L={now} other={id} onClose={() => setSettling(false)} onDone={() => { setSettling(false); keepSkip([]); }} />}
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
