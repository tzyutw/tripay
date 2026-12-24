/* 誰付的、跟誰分。大多數是自己付自己出，所以收在這裡，要用才打開。 */
import { useState } from 'react';
import { Icon } from '@/components/Icon';
import Seg from '@/components/shared/Seg';
import type { Household, SplitMode } from '@/lib/household/types';
import { draftShares, fixTotal, hasFix, isOver, needsWho, partIds, spaced, toggleWho, withMode, withPayer, type Draft } from '@/lib/household/ledger';
import { AddChip, AddPanel, type NewItem } from '@/components/household/AddPanel';
import { BottomSheet } from '@/components/household/BottomSheet';
import { Chip, Face, memberOf, twd, Warn } from '@/components/household/bits';

const MINE: { value: SplitMode; label: string }[] = [{ value: 'self', label: '自己出' }, { value: 'split', label: '一起分' }, { value: 'lend', label: '幫家人先付' }];
const THEIRS: typeof MINE = [{ value: 'split', label: '一起分' }, { value: 'lend', label: '幫我先付' }];

/** 現在打開的是哪一個新增面板 */
export type Adding = '' | 'cat' | 'payer' | 'who';

export default function ShareSheet({ H, d, amount, set, onDone, error, adding, setAdding, item, setItem, onAdd, busy, onRemoveMember }: {
  H: Household; d: Draft; amount: number; set: (d: Draft) => void; onDone: () => void; error: boolean;
  adding: Adding; setAdding: (a: Adding) => void; item: NewItem; setItem: (i: NewItem) => void; onAdd: () => void; busy: boolean;
  onRemoveMember: (id: string) => void;
}) {
  const me = H.me, mePays = d.payer === me, others = H.members.filter(m => m.id !== me), uneven = hasFix(d, me);
  const [fixOpen, setFixOpen] = useState(uneven);
  const over = isOver(d, me, amount), missing = needsWho(d, me), ids = partIds(d, me);
  const shares = !missing && amount > 0 ? Object.fromEntries(draftShares(d, me, amount).map(s => [s.member_id, s.amount])) : {};
  const n = (id: string) => memberOf(H, id).name;

  /* 還沒有任何帳、也還沒加入的家人，打錯字可以拿掉 */
  const used = (id: string) => d.payer === id || d.who.includes(id) || H.entries.some(e => e.household_shares.some(s => s.member_id === id));
  const panel = (k: Adding) => adding === k && (
    <>
      <AddPanel value={item} onChange={setItem} onAdd={onAdd} busy={busy} label="家人的名字" placeholder="例如：阿姨" />
      {others.filter(m => !m.user_id && !used(m.id)).map(m => (
        <div className="ownrow" key={m.id}><Face H={H} id={m.id} /><span className="t">{m.name}</span>
          <button type="button" className="rmbtn" aria-label={`拿掉${m.name}`} disabled={busy} onClick={() => onRemoveMember(m.id)}><Icon name="close" size={16} /></button></div>
      ))}
    </>
  );
  const setFix = (id: string, v: string) => {
    const fix = { ...d.fix }, digits = v.replace(/\D/g, '').slice(0, 9);
    if (digits) fix[id] = +digits; else delete fix[id];
    set({ ...d, fix });
  };

  return (
    <BottomSheet label="誰付的" onScrim={onDone} footer={<button className="btn" onClick={onDone}>好了</button>}>
      <div className="fld first"><span className="lbl">誰付的？</span>
        <div className="chips">
          {[memberOf(H, me), ...others].map(m => (
            <Chip key={m.id} on={d.payer === m.id} onClick={() => set(withPayer(d, me, m.id))}><Face H={H} id={m.id} size={20} /> {m.name}</Chip>
          ))}
          <AddChip open={adding === 'payer'} label="新增家人" onClick={() => setAdding(adding === 'payer' ? '' : 'payer')} />
        </div>
        {panel('payer')}
      </div>
      <div className="fld"><span className="lbl">分帳方式</span>
        <Seg options={mePays ? MINE : THEIRS} value={d.mode} onChange={m => set(withMode(d, me, m))} />
        {d.mode === 'split' && !missing && (
          <div className="sharedhead"><div className="shareline">
            <b>{ids.length} 人{uneven ? '各自出' : '均分'}</b><span className="sep" aria-hidden="true">·</span>
            <b className="money">{uneven ? '你出' : '每人'} {amount > 0 ? twd(uneven ? shares[me] : Math.floor(amount / ids.length)) : '—'}</b>
          </div></div>
        )}
        {(d.mode === 'split' || (mePays && d.mode === 'lend')) && (
          <>
            <span className="lbl gap">{d.mode === 'split' ? '跟誰分？' : '幫誰付？'}</span>
            <div className="chips">
              {others.map(m => <Chip key={m.id} on={d.who.includes(m.id)} onClick={() => set(toggleWho(d, m.id))}><Face H={H} id={m.id} size={20} /> {m.name}</Chip>)}
              <AddChip open={adding === 'who'} label="新增家人" onClick={() => setAdding(adding === 'who' ? '' : 'who')} />
            </div>
            {panel('who')}
          </>
        )}
        {d.mode === 'split' && d.who.length > 0 && (fixOpen || uneven ? (
          <div className="fixbox">
            {ids.map(id => (
              <label className="fixrow" key={id}><Face H={H} id={id} /><span className="nm">{n(id)}</span>
                <input type="text" inputMode="numeric" autoComplete="off" aria-label={`${n(id)}出多少`} value={d.fix[id]?.toLocaleString('en-US') ?? ''}
                  placeholder={(shares[id] ?? 0).toLocaleString('en-US')} onChange={e => setFix(id, e.target.value)} /></label>
            ))}
            <button type="button" className="fxbtn" onClick={() => { setFixOpen(false); set({ ...d, fix: {} }); }}>改回平分</button>
          </div>
        ) : <button type="button" className="fxbtn" onClick={() => setFixOpen(true)}>不是平分？填每個人出多少</button>)}
        {over ? <Warn>加起來比 {twd(amount)} 多了 {twd(fixTotal(d, me) - amount)}</Warn>
          : missing ? error && <Warn>{d.mode === 'split' ? '選一下跟誰分' : '選一下幫誰付'}</Warn>
          : <Effect d={d} me={me} amount={amount} mine={shares[me] ?? 0} payerName={n(d.payer)} uneven={uneven} />}
      </div>
    </BottomSheet>
  );
}

/** 選完之後，這筆對這個月的數字會怎樣 */
function Effect({ d, me, amount, mine, payerName, uneven }: { d: Draft; me: string; amount: number; mine: number; payerName: string; uneven: boolean }) {
  if (amount <= 0 || (d.payer === me && d.mode === 'self')) return null;
  const m = `${+d.date.slice(5, 7)} 月`, gap = amount - fixTotal(d, me), allFixed = uneven && partIds(d, me).every(i => d.fix[i] != null);
  return (
    <p className="note effect">
      {allFixed && gap > 0 && `還有 ${twd(gap)} 沒分到，先算${d.payer === me ? '你' : spaced(payerName)}的。`}
      {d.payer === me ? `先算進 ${m} ${twd(amount)}，家人還了 ${twd(amount - mine)} 再扣掉。` : `你要給${spaced(payerName)} ${twd(mine)}，給了才會算進 ${m}。`}
    </p>
  );
}
