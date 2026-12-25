/* 日常各頁共用的小零件 */
import type { ReactNode } from 'react';
import { md, weekday } from '@/lib/format';
import { Icon } from '@/components/Icon';
import Avatar, { LETTER_COLORS } from '@/components/shared/Avatar';
import CatEmoji from '@/components/shared/CatEmoji';
import type { HMember, Household } from '@/lib/household/types';

/** $ 1,234；負的寫 −$ 1,234 */
export const twd = (n: number) => `${n < 0 ? '−' : ''}$ ${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
export const day = (d: string) => `${md(d)}（${weekday(d)}）`;

export const memberOf = (H: Household, id: string): HMember =>
  H.members.find(m => m.id === id) ?? { id, name: '已移除的家人', emoji: '', user_id: null, sort_order: 0 };

export function Face({ H, id, size = 28 }: { H: Household; id: string; size?: 28 | 20 }) {
  const m = memberOf(H, id);
  return <Avatar emoji={m.emoji} name={m.name} index={Math.max(0, H.members.indexOf(m))} size={size} />;
}
export function FaceName({ H, id }: { H: Household; id: string }) {
  return <span className="mtag"><Face H={H} id={id} size={20} /><span className="trunc">{memberOf(H, id).name}</span></span>;
}
/** 類別圖示：沒選 emoji 就用名字第一個字，底色跟著名字走，每次都一樣 */
export function CatIcon({ emoji, name }: { emoji: string; name: string }) {
  if (emoji) return <CatEmoji emoji={emoji} />;
  const n = [...name].reduce((a, c) => a + c.codePointAt(0)!, 0) % LETTER_COLORS.length;
  return <Avatar name={name || '？'} index={n} />;
}
export const Warn = ({ children }: { children: ReactNode }) => (
  <div className="note warn" role="alert"><Icon name="warn" size={14} /> {children}</div>
);
export function Chip({ on, onClick, children, label }: { on: boolean; onClick: () => void; children: ReactNode; label?: string }) {
  return <button type="button" className={`chip${on ? ' on' : ''}`} aria-pressed={on} aria-label={label} onClick={onClick}>{children}</button>;
}
/** 還沒結的帳：一位一列，不一定是家人 */
export function OwedRow({ emoji, name, index, text, net, onClick }: { emoji: string; name: string; index: number; text: string; net: number; onClick: () => void }) {
  return (
    <button className="exprow" onClick={onClick}>
      <span className="ic"><Avatar emoji={emoji} name={name} index={index} /></span>
      <span className="mid"><span className="t">{name}</span><span className="s">{text}</span></span>
      <span className="a"><span className={`money${net ? '' : ' z'}`}>{twd(Math.abs(net))}</span></span>
    </button>
  );
}
export function TitleBar({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="shd pagebar"><button className="ic2" aria-label="回上一頁" onClick={onBack}><Icon name="back" size={20} /></button>
      <h3 className="trunc">{title}</h3><span className="pagebar-gap" /></div>
  );
}
