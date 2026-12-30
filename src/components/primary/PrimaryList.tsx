/* 正卡的每一筆記在哪裡：匯入時的核對、帳單頁的正卡紀錄，同一份清單。 */
import { useState } from 'react';
import { Icon } from '@/components/Icon';
import { BottomSheet } from '@/components/household/BottomSheet';
import { CatIcon, Chip, twd } from '@/components/household/bits';
import { SCOPE } from '@/components/household/EntryRow';
import type { Category } from '@/lib/household/categories';
import type { Scope } from '@/lib/household/types';
import { md } from '@/lib/format';
import type { RowKind, RowPick } from '@/lib/primaryCard/match';
import { glue } from '@/lib/primaryCard/match';
import '@/household.css';

export interface Item {
  key: string; title: string; date: string; amount: number; foreign: string | null; kind: RowKind;
  category?: string | null; emoji?: string; scope?: Scope;
  /** 記在別處的：在哪裡 */
  where?: string;
}
const GROUPS: [string, string, (i: Item) => boolean][] = [
  ['none', '還沒分類', i => i.kind === 'daily' && !i.category],
  ['daily', '記進日常', i => i.kind === 'daily' && !!i.category],
  ['had', '日常記過的', i => i.kind === 'had'],
  ['trip', '算在旅遊的', i => i.kind === 'trip'],
  ['bill', '算在副卡的', i => i.kind === 'bill'],
  ['skip', '不記的', i => i.kind === 'skip'],
  ['pay', '繳上期帳單，不是消費', i => i.kind === 'pay'],
];
/** 繳上期帳單不是消費，不算 */
export const sumItems = (L: { kind: RowKind; amount: number }[]) => L.reduce((a, i) => a + (i.kind === 'pay' ? 0 : i.amount), 0);

export function PrimaryList({ items, onTap }: { items: Item[]; onTap: (i: Item) => void }) {
  return <>{GROUPS.map(([k, t, on]) => {
    const L = items.filter(on);
    if (!L.length) return null;
    return <section key={k} data-g={k}>
      <div className="sec mainsec"><span>{t} · {L.length} 筆</span>{k !== 'pay' && <span className="secright">{twd(sumItems(L))}</span>}</div>
      {L.map(i => { const T = i.kind === 'pay' ? 'div' : 'button'; return (
        <T key={i.key} className={`exprow${i.kind === 'skip' || i.kind === 'pay' ? ' dup' : ''}`} onClick={i.kind === 'pay' ? undefined : () => onTap(i)}>
          {i.kind === 'daily' && <span className="ic">{i.category ? <CatIcon emoji={i.emoji ?? ''} name={i.category} /> : <span className="nocat"><Icon name="more" size={16} /></span>}</span>}
          <span className="mid"><span className="t">{i.title}</span>
            <span className="s"><span className="pill gr">{md(i.date)}</span>{i.foreign && <span className="pill gr">{glue(i.foreign)}</span>}
              {i.kind === 'daily' && i.category && <><span className="pill gr">{i.category}</span><span className="pill gr">{SCOPE[i.scope ?? 'personal']}</span></>}
              {i.where && <span className="pill gr">{glue(i.where)}</span>}</span></span>
          <span className="a"><span className="money">{twd(i.amount)}</span></span>
        </T>); })}
    </section>; })}</>;
}

/** 還沒存之前改一筆：名稱、類別、家用或個人，或不要記 */
export function EditSheet({ item, cats, same, onClose, onSave }: { item: Item; cats: Category[]; same: number; onClose: () => void; onSave: (p: RowPick) => void }) {
  const [f, setF] = useState<Omit<RowPick, 'off'>>({ title: item.title, category: item.category ?? null, emoji: item.emoji ?? '', scope: item.scope ?? 'personal' });
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  return (
    <BottomSheet label="改這一筆" title={`${md(item.date)}　${twd(item.amount)}`} onClose={onClose} onScrim={onClose}
      footer={<><button className="btn gh" onClick={() => onSave({ ...f, off: true })}>這筆不要記</button><button className="btn" onClick={() => onSave({ ...f, title: f.title.trim() || item.title, off: false })}>改好了</button></>}>
      <div className="fld"><label className="fieldrow"><span className="lbl">名稱</span><input type="text" maxLength={100} value={f.title} onChange={e => set({ title: e.target.value })} /></label></div>
      <div className="cg maincg">{cats.map(c => (
        <button key={c.name} className={f.category === c.name ? 'on' : undefined} aria-pressed={f.category === c.name} onClick={() => set({ category: c.name, emoji: c.emoji, scope: c.scope })}>
          <span className="e"><CatIcon emoji={c.emoji} name={c.name} /></span><span className="n">{c.name}</span></button>))}</div>
      <div className="fld mainscope"><div className="chips">{(['home', 'personal'] as const).map(s => <Chip key={s} on={f.scope === s} onClick={() => set({ scope: s })}>{SCOPE[s]}</Chip>)}</div>
        {same > 0 && <p className="hint">同一家店的另外 {same} 筆，類別會一起改。</p>}</div>
    </BottomSheet>
  );
}
