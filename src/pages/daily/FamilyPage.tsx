/* 跟家人的帳：每位家人一本，不分月份。下面是誰已經用自己的帳號一起記、邀誰加入。 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Household } from '@/lib/household/types';
import { allClear, duesWith, invitable, netAll, openWith, restText, settlementsWith } from '@/lib/household/ledger';
import { useBack } from '@/lib/household/hooks';
import { useAddMember } from '@/lib/household/api';
import { errorText, MSG_ELSEWHERE_FAIL } from '@/lib/household/messages';
import { useToast } from '@/contexts/ToastContext';
import { Icon } from '@/components/Icon';
import { AddChip, AddPanel, EMPTY } from '@/components/household/AddPanel';
import { Face, TitleBar, twd } from '@/components/household/bits';

export default function FamilyPage({ H }: { H: Household }) {
  const navigate = useNavigate(), back = useBack('/daily');
  const rows = H.members.filter(m => m.id !== H.me).map(m => {
    const L = openWith(H.entries, H.me, m.id), T = duesWith(H, m.id);
    return { m, open: L.length + T.length, net: netAll(L, T, H.me, m.id), done: settlementsWith(H.settlements, H.me, m.id).length, rest: restText(H, [m.id]) };
  }).filter(r => r.open || r.done || r.rest).sort((a, b) => b.open - a.open);
  return (
    <div className="hh hhpage">
      <TitleBar title="跟家人的帳" onBack={back} />
      {rows.map(({ m, open, net, done, rest }) => (
        <button className="exprow" key={m.id} onClick={() => navigate(`/daily/family/${m.id}`)}>
          <span className="ic"><Face H={H} id={m.id} /></span>
          <span className="mid"><span className="t">{m.name}</span>
            <span className="s">{open ? `${net > 0 ? '要還你' : net < 0 ? '你要給' : '互相抵掉了'}，${open} 筆還沒結` : done ? allClear(H) : rest}</span></span>
          {open + done > 0 && <span className="a"><span className={`money${net ? '' : ' z'}`}>{twd(Math.abs(net))}</span></span>}
        </button>
      ))}
      {H.dues === null && <p className="hint elsefail">{MSG_ELSEWHERE_FAIL}</p>}
      {!rows.length && <div className="empty"><p>還沒有跟家人分的帳</p><p>記一筆時選「一起分」或「幫家人先付」，就會出現在這裡。</p></div>}
      {H.owner === H.me && <Together H={H} />}
    </div>
  );
}

/** 只有開這個家的人看得到。還沒加入的平常收著，要邀才打開 */
function Together({ H }: { H: Household }) {
  const navigate = useNavigate(), { toast } = useToast(), add = useAddMember();
  const [open, setOpen] = useState(false), [adding, setAdding] = useState(false), [item, setItem] = useState(EMPTY);
  const others = H.members.filter(m => m.id !== H.me), go = (id: string) => navigate(`/daily/family/${id}/account`);
  const addIt = () => {
    const name = item.name.trim();
    if (!name) { setItem({ ...item, error: true }); return; }
    add.mutate({ name, emoji: item.emoji }, { onSuccess: go, onError: e => toast(errorText(e)) });
  };
  const row = (m: Household['members'][number], s: string) => (
    <button className="exprow" key={m.id} onClick={() => go(m.id)}>
      <span className="ic"><Face H={H} id={m.id} /></span>
      <span className="mid"><span className="t">{m.name}</span><span className="s">{s}</span></span><Icon name="next" size={16} />
    </button>
  );
  return (
    <>
      <div className="listhd"><span>一起記的家人</span>
        <button className="swchip" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起來' : '邀家人一起記'}</button></div>
      {others.filter(m => m.user_id).map(m => row(m, '已經加入'))}
      {!open && !others.some(m => m.user_id) && <p className="hint elsefail">現在只有你在記</p>}
      {open && invitable(H).map(m => row(m, '還沒加入'))}
      {open && <div className="fld addhome"><div className="chips"><AddChip open={adding} label="新增家人" onClick={() => setAdding(!adding)} /></div>
        {adding && <AddPanel value={item} onChange={setItem} onAdd={addIt} busy={add.isPending} label="家人的名字" placeholder="例如：阿姨" />}</div>}
    </>
  );
}
