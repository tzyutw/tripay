/* 轉帳明細：**S-05 與分享頁共用這一份**。兩處分開寫遲早會走鐘。
   hub 模式把方向拆成「大家給 X」與「X 再給」兩段，
   同一列只顯示需要的那一半名字——重複印中心人的名字會讓人以為是兩筆不同的帳。
   逐字對齊 Tripay_原型.html 的 transferView()。 */
import { Icon } from '@/components/Icon';
import { MemberTag } from './Avatar';
import Flow from './Flow';
import { MSG_EVEN } from '@/lib/messages';
import type { SharedTrip, Transfer, MoneyOpts } from './types';

export interface TransferViewProps {
  t: SharedTrip;
  tx: Transfer[];
  approx?: boolean;
  withClear?: boolean;
  money?: MoneyOpts;
  clearedIds?: string[];
  /** 標過付清、但在日常那邊還差錢的（`from>to`）：不能寫「已付清」，金額寫在下面那句說明裡 */
  partIds?: string[];
  /** 跟日常那邊剛好抵掉、不用轉的：不給「標記付清」，按了會變成真的轉過 */
  skipIds?: string[];
  onClear?: (tx: Transfer) => void;
  /** 這一筆我能不能標。旅伴只能標自己收的；不給＝都能標 */
  canClear?: (tx: Transfer) => boolean;
  /** 'arrows'＝S-06 分享頁：那一頁不做結算動作，中心人不分段，一律平鋪。
   *  跟 S-05 是**同一份 tx、同一個 `Flow`**，只差分不分段。 */
  variant?: 'rows' | 'arrows';
}

const key = (x: Transfer) => `${x.from}>${x.to}`;

export default function TransferView({
  t, tx, approx, withClear, money: mo, clearedIds = [], partIds = [], skipIds = [], onClear, canClear, variant = 'rows',
}: TransferViewProps) {
  if (!tx.length) {
    return <div className="txempty">{variant === 'arrows' ? (t.bill ? '這個月還沒結算。' : '這趟旅程還沒結算。') : MSG_EVEN}</div>;
  }

  const isPaid = (x: Transfer) => clearedIds.includes(key(x));
  const common = {
    t, approx, money: mo, isPaid,
    action: !withClear ? undefined : (x: Transfer) => (isPaid(x) && partIds.includes(key(x))
      ? <span className="cleared">付了一部分</span>
      : isPaid(x)
      ? <span className="cleared"><Icon name="check" size={13} /> 已付清</span>
      : skipIds.includes(key(x)) ? <span className="cleared">不用轉</span>
      : canClear && !canClear(x) ? null
      : <button className="clearbtn" onClick={() => onClear?.(x)}>標記付清</button>),
  };

  if (variant === 'rows' && t.settleMode === 'hub' && t.hubMember) {
    const hub = t.hubMember;
    const i = t.members.findIndex(m => m.id === hub), m = t.members[i];
    const inbound = tx.filter(x => x.to === hub);
    const outbound = tx.filter(x => x.from === hub);
    return (
      <>
        <div className="txhead">都跟 <MemberTag m={m} index={Math.max(0, i)} /> 結算</div>
        {inbound.length > 0 && <div className="txsec">大家給 {m?.name}</div>}
        {inbound.length > 0 && <Flow tx={inbound} {...common} />}
        {outbound.length > 0 && <div className="txsec">{m?.name} 再給</div>}
        {outbound.length > 0 && <Flow tx={outbound} side="out" {...common} />}
      </>
    );
  }
  /* 一個人付給好幾個人時，付的人只畫一次；左邊永遠是付的、右邊永遠是收的 */
  const oneToMany = new Set(tx.map(x => x.from)).size < new Set(tx.map(x => x.to)).size;
  return <Flow tx={tx} side={oneToMany ? 'out' : 'in'} {...common} />;
}
