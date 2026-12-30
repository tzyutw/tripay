/* 🔴 實作-AC　「查看計算依據」展開後的每人卡片。**S-05 與分享頁共用這一份。**
 *
 * 由來：實作-AB 之後，同一個人在同一畫面出現兩次而且數字不一樣——
 * 展開區上半的卡片寫「Ziyu 要給出 $24,192」（那是**上一次已確認結算**存的值），
 * 畫面更上面的「大家給 Ning」寫的是即時算出來的 $24,209。
 * Rozi 拍板：計算依據整理進每個人自己的卡片，四欄表整張拿掉，分享頁一起做。
 *
 * ⚠️ 兩頁**必須是同一支元件**（驗收會驗）。分享頁另寫一套就是「移植檢查」那條陷阱。
 * ⚠️ 這裡**不做任何計算**——`breakdown`／`net`／`tx` 都由呼叫端算好傳進來。
 */
import { useState, type ReactNode } from 'react';
import { money, md } from '@/lib/format';
import { Icon } from '@/components/Icon';
import Avatar from './Avatar';
import type { SharedTrip, Transfer } from './types';

/** 實-12　明細的一筆（與 `SettlementPage` 的 `BreakdownItem` 同形狀）。
 *  `amount` 是那一行累加進去的同一個數，畫面照那一行的格式加正負號。 */
export interface BreakdownItemLike {
  id: string; title: string; date: string; payer: string | null; n: number; amount: number;
}
type PartKey = 'fronted' | 'shared' | 'each' | 'sponsor' | 'sponsorHeld' | 'self';

/** 一位成員的四行組成。與 `SettlementPage` 的 `Breakdown` 同形狀，
 *  這裡只列出畫得到的欄位，避免共用元件反過來依賴頁面。 */
export interface BreakdownLike {
  shared: number; sharedN: number;
  self: number;   selfN: number;
  each: number;   eachN: number;
  fronted: number; frontedN: number;
  /** 贊助折抵。**正數**——那是替你抵掉的錢，不是你要付的 */
  sponsor: number; sponsorN: number;
  /** 代收要發出去。**負數**，只有收下贊助的那個人有 */
  sponsorHeld: number; sponsorHeldN: number;
  /** 前幾次結算已經付清的，正的＝他付出去的。沒有就不顯示 */
  settled?: number;
  /** 他付出去的**全部**（含自己買給自己的）。AC-2 明訂保留原意，供其他斷言用 */
  paid: number;
  /** 實-12　每一行是哪幾筆（`breakdownFor()` 在累加的同一處記下） */
  items?: Partial<Record<PartKey, BreakdownItemLike[]>>;
}

export interface SettleBreakdownProps {
  t: SharedTrip;
  tx: Transfer[];
  /** 每人淨額。**正＝可以拿回、負＝要給出**（全站慣例） */
  net: Record<string, number>;
  breakdownOf: (id: string) => BreakdownLike;
  /** 實-12　點明細某一筆時要做什麼（結算頁：打開那一筆的編輯）。
   *  **沒有傳＝明細不可點**——分享頁（旅伴沒登入、唯讀）與已封存的行程就不傳。 */
  onOpenExpense?: (expenseId: string) => void;
}

/** `−$ 0` 不准出現：0 就是 0，加個負號只會讓人以為少了什麼 */
const signedAmt = (v: number) => (v < 0 ? `−${money(-v)}` : money(v));
/** 贊助折抵是替你抵掉的錢，帶 `+`（與改之前的寫法逐字一樣） */
const plusAmt = (v: number) => `+${money(v)}`;

/** 實-12　一行點開的明細：日期／名稱＋誰付・幾人分／這個人在那一筆的金額，最後「N 筆加起來」 */
function PartList({ t, part, items, fmt, onOpen }: {
  t: SharedTrip; part: PartKey; items: BreakdownItemLike[];
  fmt: (v: number) => string; onOpen?: (id: string) => void;
}) {
  const nm = (id: string | null) => t.members.find(m => m.id === id)?.name ?? '';
  /* 付款人就是他自己的兩行（fronted／self），不用再寫誰付 */
  const who = (x: BreakdownItemLike) =>
    part === 'fronted' || part === 'self' || !x.payer ? `${x.n} 人分` : `${nm(x.payer)} 付・${x.n} 人分`;
  const sum = items.reduce((a, x) => a + x.amount, 0);
  return (
    <div className="partlist" data-partlist={part}>
      {items.map(x => {
        const inner = (<>
          <span className="pd">{md(x.date)}</span>
          <span className="pt"><span className="pn">{x.title}</span><span className="ps">{who(x)}</span></span>
          <b className="money">{fmt(x.amount)}</b>
          {/* 🔴 修-12　可以點進編輯才有列尾 `›`（全站列尾同一個：next 16px、裸 icon）；
              不可點的留同寬空位，金額才跟上面那一行對齊 */}
          <span className="chv">{onOpen && <Icon name="next" size={16} />}</span>
        </>);
        return onOpen
          ? <button key={x.id} type="button" className="pl" data-plexp={x.id} onClick={() => onOpen(x.id)}>{inner}</button>
          : <div key={x.id} className="pl">{inner}</div>;
      })}
      <div className="pl pltot"><span className="pt">{items.length} 筆加起來</span>
        <b className="money">{fmt(sum)}</b><span className="chv" /></div>
    </div>
  );
}

export default function SettleBreakdown({ t, tx, net, breakdownOf, onOpenExpense }: SettleBreakdownProps) {
  /* 實-12　每張卡**一次只開一行**，各卡獨立。狀態放在這裡（不放在 query 資料裡），
     所以存檔後重抓資料不會把展開的那一行收起來。 */
  const [open, setOpen] = useState<Record<string, PartKey | null>>({});
  return (
    <div className="gap">
      {t.members.map((m, i) => {
        const v = net[m.id] ?? 0;
        const b = breakdownOf(m.id);
        const mine = tx.filter(x => x.from === m.id || x.to === m.id);
        /* 差額 ＝ 第一行 − 第二行 − 第三行。**三行真的加得起來**，
           不是把結果印出來就算數——這一頁存在的理由就是讓人能自己對一遍。 */
        const diff = b.fronted - b.shared - b.each + b.sponsor + b.sponsorHeld + (b.settled ?? 0);
        /* 一行：筆數 ≥ 1 整列可點，右邊 20px chevron；筆數 0 不可點、沒有箭頭但留同寬空位讓金額對齊 */
        const row = (part: PartKey, label: string, n: number, value: number,
                     fmt: (v: number) => string, cls = '', tail: ReactNode = null) => {
          const inner = (<><span>{label}</span><i>{n} 筆</i>
            <b className="money">{fmt(value)}</b>{tail}</>);
          if (!n) return <div className={`partrow ${cls}`} data-part={part}>{inner}<span className="chv" /></div>;
          const on = open[m.id] === part;
          /* 明細照那一行的正負號：一起分的／各付各的是「分到的」，畫成負的 */
          const itemFmt = part === 'shared' || part === 'each' ? (v: number) => fmt(-v) : fmt;
          return (<>
            <button type="button" className={`partrow ${cls}`} data-part={part} aria-expanded={on}
              onClick={() => setOpen(o => ({ ...o, [m.id]: o[m.id] === part ? null : part }))}>
              {inner}<span className="chv"><Icon name="down" size={20} /></span>
            </button>
            {on && <PartList t={t} part={part} items={b.items?.[part] ?? []} fmt={itemFmt} onOpen={onOpenExpense} />}
          </>);
        };
        return (
          <div className="netcard" key={m.id}
            data-settle-row data-member={m.id}
            data-shared={b.shared} data-self={b.self} data-each={b.each}
            data-fronted={b.fronted} data-paid={b.paid} data-sponsor={b.sponsor}
            data-sponsorheld={b.sponsorHeld} data-diff={diff}>
            <div className="netrow">
              <Avatar emoji={m.emoji} name={m.name} index={i} />
              <span className="flex-1 text-body font-semibold">{m.name}</span>
              <span className="money"
                style={{ color: v > 0 ? 'var(--in)' : v < 0 ? 'var(--out)' : 'var(--gr)' }}>
                {v > 0 ? `可以拿回 ${money(v)}` : v < 0 ? `要給出 ${money(-v)}` : '剛好打平'}
              </span>
            </div>
            {mine.length > 0 && (
              <div className="netwho">
                {mine.map(x => (
                  <div key={`${x.from}>${x.to}`}>
                    {/* 🔴 Rozi 2026-09-08：「我只要它出現 NING 就可以了」。
                        `memberLabel()` 會在沒有 emoji 時退回名字第一個字，
                        於是句子裡印成「N NING」。**句子裡的成員只寫名字**；
                        卡片標題那一行仍然放識別圖（那裡是在標示這張卡是誰的）。 */}
                    {x.from === m.id
                      ? <>給 {t.members.find(y => y.id === x.to)!.name}{' '}
                          <span className="money inline">{money(x.amount)}</span></>
                      : <>{t.members.find(y => y.id === x.from)!.name} 給你{' '}
                          <span className="money inline">{money(x.amount)}</span></>}
                  </div>
                ))}
              </div>
            )}
            {/* 🔴 AC-1　順序固定，**筆數 0 的行照樣顯示**（Rozi 拍板）：
                整行為 0 時仍要出現，使用者才看得懂這一欄在講什麼。 */}
            <div className="detailparts">
              {row('fronted', '他幫大家先付的', b.frontedN, b.fronted, signedAmt)}
              {row('shared', '一起分的', b.sharedN, -b.shared, signedAmt)}
              {row('each', '各付各的', b.eachN, -b.each, signedAmt)}
              {/* 🔴 只在**這趟有贊助時**才出現（0 筆整行不顯示）——與另外四行的規則
                  不同，這是刻意的：大部分行程沒有贊助，多一行 0 是雜訊。
                  金額顯示成正數並帶 `+`，那是替你抵掉的錢。 */}
              {b.sponsorN > 0 && row('sponsor', '贊助折抵', b.sponsorN, b.sponsor, plusAmt)}
              {/* 🔴 實作-AD-2（B 案）：**只有收下贊助的那個人**才有這一行。
                  併進「贊助折抵」的話 Ning 會顯示 −$37,500，看不出那 5 萬是代收的。 */}
              {b.sponsorHeldN > 0 && row('sponsorHeld', '代收要發出去', b.sponsorHeldN, b.sponsorHeld, signedAmt)}
              {b.settled ? <div className="partrow" data-part="settled"><span>之前已經付清</span><i />
                <b className="money">{signedAmt(b.settled)}</b><span className="chv" /></div> : null}
              <div className="partsline" />
              <div className="partrow diffline"><span>差額</span><i />
                <b className="money">{signedAmt(diff)}</b><span className="chv" /></div>
              {/* 🔴 AC-1／AC-3　「自己買給自己的」**不在算式內**：放在差額下面、
                  灰字、縮排，右邊標「不進結算」。
                  Rozi：「不然很容易被理解這筆帳也要被扣掉」。 */}
              {row('self', '自己買給自己的', b.selfN, b.self, signedAmt, 'selfline', <em>不進結算</em>)}
            </div>
          </div>
        );
      })}
    </div>
  );
}
