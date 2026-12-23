/* 轉帳：付的人一條線，匯到收的人那裡。還沒付是虛線，付清變實線。
   `side='in'`：左邊付、右邊收（收的人只畫一次）。
   `side='out'`：中心人在左邊「再給」右邊的人，方向反過來。
   線只是輔助；每一筆都有完整的一句話給讀螢幕的人。 */
import type { ReactNode } from 'react';
import { money } from '@/lib/format';
import type { SharedTrip, Transfer, MoneyOpts } from './types';
import Avatar from './Avatar';

export interface FlowProps {
  t: SharedTrip;
  tx: Transfer[];
  side?: 'in' | 'out';
  approx?: boolean;
  money?: MoneyOpts;
  isPaid?: (x: Transfer) => boolean;
  /** 每一筆金額下面的動作（標記付清／已付清）。有給就把列距拉開 */
  action?: (x: Transfer) => ReactNode;
}

const TOP = 30;          // 每一列的識別圖中心離列頂多遠
const NODE = 62;         // 兩個收款人至少隔這麼遠才不會疊到

export default function Flow({ t, tx, side = 'in', approx, money: mo, isPaid, action }: FlowProps) {
  const out = side === 'out', rowH = action ? 96 : 62;
  const hubOf = (x: Transfer) => (out ? x.from : x.to);
  const payOf = (x: Transfer) => (out ? x.to : x.from);
  const nameOf = (id: string) => t.members.find(m => m.id === id)?.name ?? '';
  const face = (id: string, size: 40 | 28 = 28) => {
    const i = t.members.findIndex(m => m.id === id), m = t.members[i];
    return <Avatar emoji={m?.emoji} name={m?.name} index={Math.max(0, i)} size={size} />;
  };

  /* 收款人放在付給他的那幾列的正中間，再往下推開避免重疊 */
  const hubs = [...new Set(tx.map(hubOf))].map(id => {
    const ys = tx.flatMap((x, i) => (hubOf(x) === id ? [i * rowH + TOP] : []));
    return { id, y: ys.reduce((a, v) => a + v, 0) / ys.length };
  }).sort((a, b) => a.y - b.y);
  hubs.forEach((h, i) => { h.y = Math.max(TOP, i ? Math.max(h.y, hubs[i - 1].y + NODE) : h.y); });
  const yOf = Object.fromEntries(hubs.map(h => [h.id, h.y]));
  const H = Math.max(tx.length * rowH, ...hubs.map(h => h.y + 40));

  return (
    <div className="flow" style={{ height: H }}>
      <svg viewBox={`0 0 390 ${H}`} preserveAspectRatio="none" aria-hidden="true">
        {tx.map((x, i) => {
          const y = i * rowH + TOP, q = yOf[hubOf(x)];
          const [x0, y0, x1, y1] = out ? [82, q, 196, y] : [196, y, 312, q];
          return <path key={i} className={isPaid?.(x) ? 'paid' : undefined}
            d={`M${x0} ${y0}C${x0 + 52} ${y0} ${x1 - 56} ${y1} ${x1} ${y1}`} />;
        })}
      </svg>
      {tx.map((x, i) => (
        <div key={`${x.from}>${x.to}`} className={`fpay${out ? ' out' : ''}`} data-tx={`${x.from}>${x.to}`} role="group"
          aria-label={`${nameOf(x.from)} 給 ${nameOf(x.to)} ${money(x.amount, mo)}`}
          style={{ top: i * rowH, height: rowH }}>
          {face(payOf(x))}
          <span className="fp">
            <span className="trunc">{nameOf(payOf(x))}</span>
            <span className="famt">
              {approx && <i className="approx">約</i>}
              <span className="money">{money(x.amount, mo)}</span>
            </span>
            {action?.(x)}
          </span>
        </div>
      ))}
      {hubs.map(h => (
        <span key={h.id} className={`fnode ${out ? 'l' : 'r'}`} data-hub={h.id} style={{ top: h.y - 20 }}>
          {face(h.id, 40)}
          <span className="trunc">{nameOf(h.id)}</span>
        </span>
      ))}
    </div>
  );
}
