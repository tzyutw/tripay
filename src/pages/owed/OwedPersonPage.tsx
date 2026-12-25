/* 跟一位沒同行的人的帳：每一筆代購還差多少，收到錢再結清。 */
import { useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useToast } from '@/contexts/ToastContext';
import { gap, md } from '@/lib/format';
import { localToday } from '@/lib/tripDays';
import type { ProxyDue, ProxyPast } from '@/lib/proxyDues';
import { dueKey, duesNet, isReady, openDues, proxyBill } from '@/lib/proxyLedger';
import { spaced } from '@/lib/household/ledger';
import { useBack } from '@/lib/household/hooks';
import { useUndoProxy } from '@/lib/household/api';
import { errorText, MSG_PROXY_WAIT, MSG_UNDONE } from '@/lib/household/messages';
import { Dialog } from '@/components/household/BottomSheet';
import { TitleBar, twd } from '@/components/household/bits';
import ProxyLine from '@/components/household/ProxyLine';
import ProxySettleSheet from './ProxySettleSheet';

export default function OwedPersonPage({ D, P }: { D: ProxyDue[]; P: ProxyPast[] }) {
  const { person = '' } = useParams(), navigate = useNavigate(), location = useLocation(), { toast } = useToast(), back = useBack('/owed'), undo = useUndoProxy();
  const [skip, setSkip] = useState<string[]>((location.state as { skip?: string[] } | null)?.skip ?? []);
  const [bill, setBill] = useState(''), [settling, setSettling] = useState(false), [undoId, setUndoId] = useState('');
  const L = openDues(D).filter(d => d.person_id === person), past = P.filter(s => s.person_id === person), one = L[0];
  if (!one && !past.length) return <Navigate to="/owed" replace />;
  if (one?.member_id) return <Navigate to={`/daily/family/${one.member_id}`} replace />;

  const name = one?.name ?? past[0].person_name, nm = spaced(name), ready = L.filter(isReady), now = ready.filter(d => !skip.includes(dueKey(d))), net = duesNet(now);
  /* 「先不算」記在這一頁的歷史裡，點進去改一筆再回來還在 */
  const keepSkip = (next: string[]) => { setSkip(next); navigate('.', { replace: true, relative: 'path', state: { ...(location.state as object | null), skip: next } }); };
  const toggle = (k: string) => keepSkip(skip.includes(k) ? skip.filter(x => x !== k) : [...skip, k]);
  const copy = () => {
    const text = proxyBill(name, now, localToday());
    setBill(text);
    navigator.clipboard?.writeText(text).then(() => toast('複製好了，可以貼到 LINE'), () => { /* 不給複製就讓人自己選字 */ });
  };
  const short = <span className="nmclip">{nm.trim()}</span>;
  const says = net > 0 ? <>{short}{nm.endsWith(' ') && ' '}要還你</> : net < 0 ? <>你要給{nm.startsWith(' ') && ' '}{short}</>
    : now.length ? '互相抵掉了' : ready.length ? '這次都先不算' : L.length ? '現在沒有要結的' : '都結清了';
  return (
    <div className="hh hhpage">
      <TitleBar title={`跟${nm}的帳`} onBack={back} />
      <div className="statcard"><div className="tot"><span>{says}</span><span className="totright"><b className="money">{twd(Math.abs(net))}</b></span></div></div>
      {L.map(d => <ProxyLine key={dueKey(d)} d={d} off={skip.includes(dueKey(d))} onToggle={toggle} />)}
      {L.length > ready.length && <p className="hint elsefail">{MSG_PROXY_WAIT}</p>}
      {past.length > 0 && <div className="listhd"><span>結過的</span></div>}
      {past.map(s => {
        const off = s.proxy_payments.reduce((a, p) => a + p.off + p.off_back, 0);
        return (
          <div className="exprow bill past" key={s.id}>
            <span className="mid"><span className="t">{(s.amount > 0 ? `${nm}轉給你` : s.amount < 0 ? `你轉給${nm}` : '互相抵掉').trim()}</span>
              <span className="s"><span className="pill gr">{md(s.settled_on)}</span><span className="pill gr">{s.proxy_payments.length} 筆</span>{off > 0 && <span className="pill gr">{twd(off)} 不用補</span>}</span></span>
            <span className="a"><span className="money">{twd(Math.abs(s.amount))}</span></span>
            {!s.household_settlement_id && <button className="clearbtn" onClick={() => setUndoId(s.id)}>改回還沒</button>}
          </div>
        );
      })}
      <div className="grow" />
      {ready.length > 0 && (
        <div className="btnrow sticky">
          <button className="btn gh" disabled={!now.length} onClick={copy}>複製明細</button>
          <button className="btn" disabled={!now.length} onClick={() => setSettling(true)}>結清</button>
        </div>
      )}
      {bill && <Dialog label="明細"><p className="billtx">{bill}</p><button className="btn" onClick={() => setBill('')}>好了</button></Dialog>}
      {settling && <ProxySettleSheet L={now} past={past} person={person} name={name} onClose={() => setSettling(false)} onDone={() => { setSettling(false); keepSkip([]); }} />}
      {undoId && (
        <Dialog label="改回還沒結">
          <p className="dlgt">改回還沒結？</p>
          <p className="dlgs">{gap(`這 ${past.find(s => s.id === undoId)?.proxy_payments.length ?? 0} 筆會回到還沒結的帳。`)}</p>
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
