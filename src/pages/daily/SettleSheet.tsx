/* 結清：預設填剛好的數字，實際轉多少就改多少；差的可以不用補，也可以留到下次。 */
import { useEffect, useState } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { localToday } from '@/lib/tripDays';
import type { HEntry, Household, TripDue } from '@/lib/household/types';
import { canWaive, defaultRest, monthSum, netAll, settlePlan, spaced, ymOf, type Rest } from '@/lib/household/ledger';
import { dueKey, type ReadyDue } from '@/lib/proxyLedger';
import { useSettle } from '@/lib/household/api';
import { codeOf, errorText, MSG_ALREADY } from '@/lib/household/messages';
import { BottomSheet } from '@/components/household/BottomSheet';
import { Chip, memberOf, twd, Warn } from '@/components/household/bits';

export default function SettleSheet({ H, L, T, P, other, onClose, onDone }: {
  H: Household; L: HEntry[]; T: TripDue[]; P: ReadyDue[]; other: string; onClose: () => void; onDone: () => void;
}) {
  const { toast } = useToast(), settle = useSettle(), nm = spaced(memberOf(H, other).name);
  const net = netAll(L, T, H.me, other, P);
  const [text, setText] = useState(String(Math.abs(net))), [rest, setRest] = useState<Rest | null>(null), [err, setErr] = useState(false);
  const [newId] = useState(() => crypto.randomUUID());
  const typed = +text || 0, gap = net ? Math.abs(net) - typed : 0, free = canWaive(net, gap), how = rest ?? defaultRest(gap);
  const plan = settlePlan(L, H.me, other, typed, how, T, P), blank = net !== 0 && typed === 0;

  /* 結清之後，哪幾個月的「實際付了」會變 */
  const change = new Map<string, number>();
  for (const i of plan.items) {
    const e = L.find(x => x.id === i.entry_id)!, k = ymOf(e.entry_date);
    change.set(k, (change.get(k) ?? 0) + (e.payer_member_id === H.me ? -i.repaid : i.repaid));
  }
  const months = [...change].filter(([, v]) => v).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 3);

  /* 沒等到回應、其實存進去了：重讀看到這一次的紀錄，就收起來，不讓人再結一次 */
  const stored = settle.isError && H.settlements.some(s => s.id === newId);
  useEffect(() => { if (stored) { onDone(); toast(MSG_ALREADY); } }, [stored]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = () => {
    if (blank) { setErr(true); return; }
    /* 用 mutateAsync：存好的那一刻面板可能已經收起來，提示還是要出現 */
    settle.mutateAsync({ other, on: localToday(), plan, newId }).then(() => {
      const left = how === 'keep' ? Math.abs(gap) : 0;
      onDone();
      toast(left ? `記下來了，還有 ${twd(left)} 沒結` : '結清了');
    }, e => { toast(errorText(e)); if (codeOf(e) !== 'other') onClose(); });
  };
  return (
    <BottomSheet label="結清" title={net > 0 ? `${nm}轉給你多少？`.trimStart() : net < 0 ? `你轉給${nm}多少？` : '互相抵掉，不用轉帳'} onClose={onClose}
      footer={<button className="btn" disabled={settle.isPending} onClick={go}>{settle.isPending ? '結清中…' : '結清'}</button>}>
      <div className="fld">
        {net !== 0 && (
          <label className="stamt"><span>$</span>
            <input type="text" inputMode="numeric" autoComplete="off" aria-label="實際轉帳金額" value={typed ? typed.toLocaleString('en-US') : ''}
              onChange={e => { setErr(false); setRest(null); setText(e.target.value.replace(/\D/g, '').slice(0, 9)); }} /></label>
        )}
        {gap !== 0 && !blank && (
          <div className="gapbox"><span className="lbl">{gap > 0 ? `比算出來的少 ${twd(gap)}` : `比算出來的多 ${twd(-gap)}`}</span>
            <div className="chips">
              {free && <Chip on={how === 'off'} onClick={() => setRest('off')}>{gap > 0 ? '不用補了' : '不用找了'}</Chip>}
              <Chip on={how === 'keep'} onClick={() => setRest('keep')}>留到下次算</Chip>
            </div></div>
        )}
        {blank ? err && <Warn>先填金額</Warn> : (
          <div className="eff">{months.map(([k, v]) => {
            const p = monthSum(H.entries, H.me, k).paid;
            return <div key={k}><span>{+k.slice(5)} 月實際付了</span><b className="money">{twd(p)} → {twd(p + v)}</b></div>;
          })}
          {/* 旅遊和副卡不算進「實際付了」，只說那一趟會不會付清 */}
          {T.map(d => {
            const p = plan.trips.find(x => x.trip_id === d.trip_id), v = (d.left ?? 0) - (p ? p.repaid + p.waived : 0);
            return <div key={d.trip_id}><span>{d.name}</span><b className="money nw">{!v ? '付清' : v * (d.left ?? 0) > 0 ? `還差 ${twd(Math.abs(v))}` : `多付 ${twd(Math.abs(v))}`}</b></div>;
          })}
          {P.map(d => {
            const p = plan.proxies.find(x => dueKey(x) === dueKey(d)), v = d.left - (p ? p.repaid + p.waived : 0);
            return <div key={dueKey(d)}><span>{d.title || '沒有寫名稱'}（代購）</span><b className="money nw">{!v ? '付清' : v * d.left > 0 ? `還差 ${twd(Math.abs(v))}` : `多付 ${twd(Math.abs(v))}`}</b></div>;
          })}</div>
        )}
      </div>
    </BottomSheet>
  );
}
