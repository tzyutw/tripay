/* 跟沒同行的人結清：預設剛好的數字；少了可以下次再收，或說好不用補。 */
import { useEffect, useState } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { localToday } from '@/lib/tripDays';
import type { ProxyPast } from '@/lib/proxyDues';
import { duesNet, planProxy, type ReadyDue } from '@/lib/proxyLedger';
import { spaced } from '@/lib/household/ledger';
import { useSettleProxy } from '@/lib/household/api';
import { codeOf, errorText, MSG_ALREADY } from '@/lib/household/messages';
import { BottomSheet } from '@/components/household/BottomSheet';
import { Chip, twd } from '@/components/household/bits';

export default function ProxySettleSheet({ L, past, person, name, onClose, onDone }: {
  L: ReadyDue[]; past: ProxyPast[]; person: string; name: string; onClose: () => void; onDone: () => void;
}) {
  const { toast } = useToast(), settle = useSettleProxy(), nm = spaced(name), net = duesNet(L);
  const [text, setText] = useState(String(Math.abs(net))), [rest, setRest] = useState<'keep' | 'off'>('keep'), [newId] = useState(() => crypto.randomUUID());
  const typed = +text || 0, plan = planProxy(L, typed, rest), over = plan.gap < 0, nothing = net !== 0 && !typed && rest === 'keep';
  /* 沒等到回應、其實存進去了：重讀看到這一次的紀錄就收起來，不讓人再結一次 */
  const stored = settle.isError && past.some(s => s.id === newId);
  useEffect(() => { if (stored) { onDone(); toast(MSG_ALREADY); } }, [stored]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = () => settle.mutateAsync({ person, on: localToday(), plan, newId }).then(() => {
    onDone();
    toast(rest === 'keep' && plan.gap ? `記下來了，還有 ${twd(plan.gap)} 沒結` : '結清了');
  }, e => { toast(errorText(e)); if (codeOf(e) !== 'other') onClose(); });
  return (
    <BottomSheet label="結清" title={net > 0 ? `${nm}轉給你多少？`.trimStart() : net < 0 ? `你轉給${nm}多少？` : '互相抵掉，不用轉帳'} onClose={onClose}
      footer={<button className="btn" disabled={settle.isPending || over || nothing} onClick={() => void go()}>{settle.isPending ? '結清中…' : '結清'}</button>}>
      <div className="fld">
        {net !== 0 && (
          <label className="stamt"><span>$</span>
            <input type="text" inputMode="numeric" autoComplete="off" aria-label="實際轉帳金額" value={typed ? typed.toLocaleString('en-US') : ''}
              onChange={e => setText(e.target.value.replace(/\D/g, '').slice(0, 9))} /></label>
        )}
        {plan.gap > 0 && (
          <div className="gapbox"><span className="lbl">少了 {twd(plan.gap)}</span>
            <div className="chips"><Chip on={rest === 'keep'} onClick={() => setRest('keep')}>{net > 0 ? '下次再收' : '下次再退'}</Chip><Chip on={rest === 'off'} onClick={() => setRest('off')}>不用補</Chip></div></div>
        )}
        {over && <p className="lbl gapbox">比{net > 0 ? '要收的' : '要退的'}多 {twd(-plan.gap)}，先改成剛好的數字</p>}
      </div>
    </BottomSheet>
  );
}
