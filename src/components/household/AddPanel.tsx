/* 當場新增類別或家人，同一個面板。emoji 可以不選，會用名字第一個字。 */
import { useEffect, useRef } from 'react';
import { firstGrapheme } from '@/lib/format';
import { Icon } from '@/components/Icon';
import { Warn } from './bits';

export interface NewItem { name: string; emoji: string; error?: boolean }
export const EMPTY: NewItem = { name: '', emoji: '' };

export function AddChip({ open, label, onClick }: { open: boolean; label: string; onClick: () => void }) {
  return <button type="button" className="chip alt" aria-expanded={open} onClick={onClick}><Icon name={open ? 'close' : 'add'} size={14} /> {open ? '收起來' : label}</button>;
}

export function AddPanel({ value, onChange, onAdd, busy, label, placeholder }: {
  value: NewItem; onChange: (v: NewItem) => void; onAdd: () => void; busy: boolean; label: string; placeholder: string;
}) {
  const name = useRef<HTMLInputElement>(null);
  /* 使用者剛按了「新增」才會掛上來，所以可以直接聚焦 */
  useEffect(() => { name.current?.focus({ preventScroll: true }); }, []);
  return (
    <>
      <div className="addrow">
        <div className="fieldrow">
          <span className="avatar tap44"><input type="text" aria-label="emoji，可以不選" placeholder="🙂" value={value.emoji}
            onChange={e => onChange({ ...value, emoji: firstGrapheme(e.target.value) })} /></span>
          <input ref={name} type="text" autoComplete="off" maxLength={40} aria-label={label} placeholder={placeholder} value={value.name}
            onChange={e => onChange({ ...value, name: e.target.value, error: false })}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); onAdd(); } }} />
        </div>
        <button type="button" className="btn" disabled={busy} onClick={onAdd}>{busy ? '加入中…' : '加入'}</button>
      </div>
      {value.error && <Warn>先填名字</Warn>}
    </>
  );
}
