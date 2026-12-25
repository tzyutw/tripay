/* 各類花多少：家用、個人分開列，點一類看是哪幾筆。 */
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Icon } from '@/components/Icon';
import Seg from '@/components/shared/Seg';
import { localToday } from '@/lib/tripDays';
import type { HEntry, Household, Kind, Scope } from '@/lib/household/types';
import { categorySums, inView, monthSum, repaidWith, scopeOf, viewOf, ymOf } from '@/lib/household/ledger';
import { useBack } from '@/lib/household/hooks';
import EntryRow, { SCOPE } from '@/components/household/EntryRow';
import { CatIcon, TitleBar, twd } from '@/components/household/bits';

export const KINDS = [{ value: 'out' as Kind, label: '支出' }, { value: 'in' as Kind, label: '收入' }];

function Group({ H, L, title, open, setOpen }: { H: Household; L: HEntry[]; title?: string; open: string; setOpen: (k: string) => void }) {
  const navigate = useNavigate();
  if (!L.length) return null;
  const S = categorySums(L, H.me), key = (n: string) => `${title}/${n}`;
  /* 家人還我的、我給家人的分開列，混成一個數字會看不出是誰付給誰 */
  const moved = L.map(e => H.members.reduce((b, m) => b + repaidWith(e, H.me, m.id), 0));
  const got = moved.reduce((a, v) => a + Math.max(0, v), 0), gave = moved.reduce((a, v) => a - Math.min(0, v), 0);
  const total = S.reduce((a, c) => a + c.total, 0) - got + gave;
  return (
    <>
      {title && <div className="sec scsec"><span>{title}</span><b className="money">{twd(total)}</b></div>}
      {S.map(c => (
        <div key={c.name}>
          <button className="exprow" aria-expanded={open === key(c.name)} onClick={() => setOpen(open === key(c.name) ? '' : key(c.name))}>
            <span className="ic"><CatIcon emoji={c.emoji} name={c.name} /></span>
            <span className="mid"><span className="t">{c.name} <span className="n">{c.list.length} 筆</span></span></span>
            <span className="a"><span className={`money${c.total ? '' : ' z'}`}>{twd(c.total)}</span></span>
            <Icon name={open === key(c.name) ? 'up' : 'down'} size={16} />
          </button>
          {open === key(c.name) && c.list.map(e => <EntryRow key={e.id} e={e} H={H} sub onOpen={id => navigate(`/daily/e/${id}`)} />)}
        </div>
      ))}
      {([['家人還你', -got], ['你給家人', gave]] as const).map(([t, v]) => v !== 0 && (
        <div className="exprow ro" key={t}><span className="mid"><span className="t">{t}</span></span><span className="a"><span className="money">{twd(v)}</span></span></div>
      ))}
    </>
  );
}

export default function CategoryPage({ H }: { H: Household }) {
  const goBack = useBack('/daily'), [q, setQ] = useSearchParams();
  const ym = q.get('m') || ymOf(localToday()), kind: Kind = q.get('k') === 'in' ? 'in' : 'out', n = +ym.slice(5);
  const [open, setOpen] = useState('');
  const view = viewOf(q.get('f')), side = view === 'all' ? '' : SCOPE[view];
  const M = monthSum(inView(H.entries, H.me, view), H.me, ym), of = (s: Scope) => M.out.filter(e => scopeOf(e, H.me) === s);
  const inc = M.all.filter(e => e.kind === 'in'), empty = kind === 'in' ? !inc.length : !M.out.length;
  return (
    <div className="hh hhpage">
      <TitleBar title={`${n} 月${side}各類花多少`} onBack={goBack} />
      {view === 'all' && <div className="fld hometabs"><Seg options={KINDS} value={kind} onChange={k => { setOpen(''); setQ({ m: ym, k }, { replace: true }); }} /></div>}
      <div className="statcard"><div className="tot"><span>{kind === 'in' ? '收入' : '實際付了'}</span>
        <span className="totright"><b className="money">{twd(kind === 'in' ? M.income : M.paid)}</b></span></div></div>
      {kind === 'in' ? <Group H={H} L={inc} open={open} setOpen={setOpen} />
        : (['home', 'personal'] as const).filter(s => view === 'all' || s === view).map(s => <Group key={s} H={H} L={of(s)} title={SCOPE[s]} open={open} setOpen={setOpen} />)}
      {empty && <div className="empty"><p>{n} 月沒有記{kind === 'in' ? '收入' : '支出'}</p></div>}
    </div>
  );
}
