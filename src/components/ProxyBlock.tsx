/* 記一筆的「代購」那一塊：幫誰買、每一件多少、誰幫的。文案與版面照代購原型。
   狀態和檢查在 `lib/proxyForm.ts`，錢怎麼拆在 `lib/proxy.ts`。 */
import { useEffect, useRef, useState } from 'react';
import Avatar from '@/components/shared/Avatar';
import { Icon } from '@/components/Icon';
import { usePeople } from '@/lib/cards';
import { parseAmount, formatAmount, caretAfterFormat, roundWholeAmount } from '@/lib/amount';
import { decimalsFor, currencyName } from '@/lib/currencyTable';
import { getCurrencySymbol } from '@/lib/currencies';
import { gap, money } from '@/lib/format';
import { newId } from '@/lib/expenseDraft';
import { blankItem, buyerOf, isUnknown, noAmt, PX_OVER, togglePerson, type ProxyDraft, type ProxyForm } from '@/lib/proxyForm';
import type { ProxySplit } from '@/lib/proxy';
import type { ExpenseProxyItem, TripMember } from '@/types/database';

interface Props {
  px: ProxyForm; payer: string | null;
  /** 我是哪一位；不知道就是 null */
  me: string | null;
  members: TripMember[]; currency: string;
  split: ProxySplit<ExpenseProxyItem> | null;
  onChange: (px: ProxyForm) => void;
}

export default function ProxyBlock({ px, payer, me, members, currency, split, onChange }: Props) {
  const { data: people = [] } = usePeople();
  const [adding, setAdding] = useState(false);
  /* 按了「別人幫的」、還沒選是誰 */
  const [open, setOpen] = useState<string[]>([]);
  const dec = decimalsFor(currency), sym = currency === 'TWD' ? '$' : getCurrencySymbol(currency);
  const idx = (id: string) => members.findIndex(m => m.id === id);
  const nameOf = (id: string | null) => members.find(m => m.id === id)?.name ?? '';
  const setItem = (id: string, p: Partial<ProxyDraft>) => onChange({ ...px, items: px.items.map(i => i.id === id ? { ...i, ...p } : i) });

  /* 通訊錄裡已經是這趟成員的不重複列；剛打的、已經選了的也要在 */
  const inTrip = (p: { id: string; name: string }) => members.some(m => m.person_id === p.id || m.name.trim() === p.name.trim());
  const picked = px.items.flatMap(i => i.who?.kind === 'person' ? [i.who] : []);
  const book = [...people.filter(p => !inTrip(p)).map(p => ({ kind: 'person' as const, id: p.id, name: p.name, emoji: p.emoji })),
    ...picked.filter((p, k) => !people.some(x => x.id === p.id) && picked.findIndex(x => x.id === p.id) === k)];
  /** 還沒分出去的，用填的那個幣別 */
  const left = split && !split.over ? (currency === 'TWD' ? split.rest : split.restForeign) : null;
  const has = (kind: string, id: string) => px.items.some(i => i.who?.kind === kind && 'id' in i.who && i.who.id === id);

  const add = (raw: string) => {
    const name = raw.trim(); if (!name) return;
    const m = members.find(x => x.name.trim() === name), p = book.find(x => x.name.trim() === name);
    setAdding(false);
    if (m ? m.id === payer || has('member', m.id) : p && has('person', p.id)) return;
    onChange(togglePerson(px, m ? { kind: 'member', id: m.id } : p ?? { kind: 'person', id: newId(), name, emoji: '', fresh: true }));
  };

  return <>
    <div className="chips">
      <button type="button" className={`chip tapchip${px.on ? ' on' : ''}`} aria-pressed={px.on} onClick={() => { setAdding(false); onChange({ ...px, on: !px.on, spare: px.spare ?? newId() }); }}>這筆是代購</button>
    </div>
    {px.on && <div className="pxblock">
      <span className="lbl">幫誰買？</span>
      <div className="chips tapgap">
        {members.filter(m => m.id !== payer).map(m => (
          <button type="button" key={m.id} className={`chip tapchip${has('member', m.id) ? ' on' : ''}`} aria-pressed={has('member', m.id)} onClick={() => onChange(togglePerson(px, { kind: 'member', id: m.id }))}>
            <Avatar emoji={m.emoji} name={m.name} index={idx(m.id)} size={20} /> <span className="cn">{m.name}</span></button>))}
        {book.map((p, k) => (
          <button type="button" key={p.id} className={`chip tapchip${has('person', p.id) ? ' on' : ''}`} aria-pressed={has('person', p.id)} onClick={() => onChange(togglePerson(px, p))}>
            <Avatar emoji={p.emoji} name={p.name} index={k} size={20} /> <span className="cn">{p.name}</span></button>))}
        <button type="button" className="chip alt tapchip" aria-expanded={adding} onClick={() => setAdding(!adding)}><Icon name="add" size={14} /> 其他人</button>
        <button type="button" className="chip alt tapchip" onClick={() => onChange({ ...px, items: [...px.items, blankItem()] })}><Icon name="add" size={14} /> 還不知道幫誰</button>
      </div>
      {adding && <NewName onAdd={add} />}
      {px.items.map(i => {
        const by = buyerOf(i, payer), other = by !== payer, w = i.who, m = w?.kind === 'member' ? members.find(x => x.id === w.id) : undefined;
        /* 幫同行的人買：當場的現金是給付款人的 */
        const mate = Boolean(m && m.id !== by), forPayer = m?.id === payer;
        const part = split?.parts.find(p => p.item.id === i.id), name = m?.name ?? (w?.kind === 'person' ? w.name : w ? '別人' : '還不知道幫誰');
        const showBy = !mate && (other || open.includes(i.id)), auto = part?.frn ?? (currency === 'TWD' ? part?.twd : null);
        return (
          <div className="buyrow" key={i.id}>
            <div className="amtrow">
              {m ? <Avatar emoji={m.emoji} name={m.name} index={idx(m.id)} /> : w?.kind === 'person' ? <Avatar emoji={w.emoji} name={w.name} index={Math.max(0, book.findIndex(p => p.id === w.id))} /> : null}
              <span className="rowname">{name}</span>
              <span className="cur">{sym}</span>
              <ItemAmount value={i.amt} decimals={dec} label={`${name}這一件的${currencyName(currency)}`}
                placeholder={i.was ? (i.was.twd != null ? money(i.was.twd) : `${formatAmount(String(i.was.foreign), 2)} 外幣`) : isUnknown(i, payer) ? '還不知道' : noAmt(i) ? (auto ? formatAmount(String(Math.round(auto)), dec) : '全部') : ''} onChange={amt => setItem(i.id, { amt, was: undefined })} />
              <button type="button" className="ic2" aria-label={`拿掉${name}`} onClick={() => onChange({ ...px, items: px.items.filter(x => x.id !== i.id) })}><Icon name="close" size={18} /></button>
            </div>
            <div className="buyfoot">
              <div className="chips tapgap">
                {!forPayer && <button type="button" className={`chip tapchip${i.cash ? ' on' : ''}`} aria-pressed={i.cash} onClick={() => setItem(i.id, { cash: !i.cash })}>{mate ? gap(`當場給了${nameOf(payer) || '付款人'}現金`) : '當場收了現金'}</button>}
                {!mate && <button type="button" className={`chip tapchip${showBy ? ' on' : ''}`} aria-pressed={showBy} onClick={() => {
                  setOpen(showBy ? open.filter(x => x !== i.id) : [...open, i.id]);
                  if (showBy) setItem(i.id, { by: null });
                }}>別人幫的</button>}
                {other && noAmt(i) && Boolean(left) && <button type="button" className="chip tapchip" onClick={() => setItem(i.id, { amt: formatAmount(String(left), dec) })}>整筆都是</button>}
                {other && !mate && m?.id !== by && w?.kind !== 'hidden' && <button type="button" className="chip tapchip" onClick={() => { setOpen(open.filter(x => x !== i.id)); setItem(i.id, { who: { kind: 'member', id: by! } }); }}>{by === me ? '我' : '他'}自己要的</button>}
              </div>
              {part?.twd != null && <span className="twd">台幣 {money(part.twd)}</span>}
            </div>
            {showBy && <div className="bywho">
              <span className="lbl">誰幫的？</span>
              <div className="chips tapgap">{members.map(x => (
                <button type="button" key={x.id} className={`chip tapchip${by === x.id ? ' on' : ''}`} aria-pressed={by === x.id} onClick={() => { setOpen(open.includes(i.id) ? open : [...open, i.id]); setItem(i.id, { by: x.id === payer ? null : x.id }); }}>
                  <Avatar emoji={x.emoji} name={x.name} index={idx(x.id)} size={20} /> <span className="cn">{x.name}</span></button>))}</div>
            </div>}
          </div>);
      })}
      {split?.over ? <div className="note warn"><Icon name="warn" size={14} /> {PX_OVER}</div>
        : split && !split.whole && (split.restForeign ?? split.rest) ? <div className="ownline"><span>剩下的</span>
          <b>{split.restForeign != null && currency !== 'TWD' ? `${sym} ${split.restForeign.toLocaleString('en-US', { maximumFractionDigits: dec })}` : money(split.rest ?? 0)}</b></div> : null}
    </div>}
  </>;
}

/** 打新名字。使用者按了「其他人」才出現，所以直接把游標放進去 */
function NewName({ onAdd }: { onAdd: (name: string) => void }) {
  const [v, setV] = useState(''), ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return <div className="pxadd">
    <input ref={ref} type="text" value={v} maxLength={20} placeholder="名字" aria-label="名字" onChange={e => setV(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) onAdd(v); }} />
    <button type="button" className="btn" onClick={() => onAdd(v)}>加入</button>
  </div>;
}

function ItemAmount({ value, decimals, placeholder, label, onChange }: { value: string; decimals: 0 | 2; placeholder: string; label: string; onChange: (v: string) => void }) {
  return <input type="text" inputMode="decimal" value={value} placeholder={placeholder} aria-label={label}
    onChange={e => {
      const el = e.target, next = formatAmount(el.value, decimals), pos = caretAfterFormat(el.value, el.selectionStart ?? el.value.length, next);
      onChange(next);
      requestAnimationFrame(() => { if (document.activeElement === el) el.setSelectionRange(pos, pos); });
    }}
    onBlur={() => { if (decimals === 0 && value.includes('.')) onChange(roundWholeAmount(value)); else if (value && !parseAmount(value)) onChange(''); }} />;
}
