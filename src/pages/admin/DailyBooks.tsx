/* 一個人的日常：跟他自己手機上看到的同一批帳、同一個「實際付了」算法（monthSum），
 * 再多出他看不到的：刪掉的、誰什麼時候記的、結清紀錄。只能救回，不能改內容。 */
import { useMemo, useState } from 'react';
import { fmtTime } from '@/lib/admin/model';
import { isSettled, monthSum, netWith, scopeOf, settlementsWith, ymOf } from '@/lib/household/ledger';
import type { HEntry } from '@/lib/household/types';
import { AskRestore } from './AskRestore';
import type { DailyEntry, House } from './data';
import { dailyOf, type Model } from './model';
import { Line, money, None, Sec } from './ui';

const STEP = 3;
const day = (iso: string) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;
export const monthName = (ym: string, now = new Date()) =>
  `${ym.slice(0, 4) === String(now.getFullYear()) ? '' : `${ym.slice(0, 4)} 年 `}${+ym.slice(5)} 月`;

export function DailyBooks({ model, userId }: { model: Model; userId: string }) {
  const [ask, setAsk] = useState<DailyEntry | null>(null), [shown, setShown] = useState(STEP);
  const D = useMemo(() => dailyOf(model, userId), [model, userId]);
  /* 資料庫還沒更新時不能說成「沒有記過」 */
  if (!model.houses) return <None title="日常的帳還看不到" sub="資料庫更新之後才會出現" />;
  if (!D || !D.live.length && !D.gone.length) return <None title="沒有記過日常" />;
  const { house, me, live, gone } = D;
  const name = (id: string) => house.members.find(m => m.id === id)?.name ?? '（已不在名單裡的家人）';
  const months = [...new Set(live.map(e => ymOf(e.entry_date)))].sort().reverse();
  const others = house.members.filter(m => m.id !== me);
  const owes = others.map(m => ({ m, v: netWith(live, me, m.id) })).filter(x => x.v);
  const settled = others.flatMap(m => settlementsWith(house.settlements, me, m.id).map(s => ({ m, s })))
    .sort((a, b) => b.s.on.localeCompare(a.s.on));
  return (
    <>
      {owes.length > 0 && <Sec title="日常還沒結的（旅遊和副卡另外算）" />}
      {owes.map(({ m, v }) => <Line key={m.id} title={v > 0 ? `${m.name} → ${name(me)}` : `${name(me)} → ${m.name}`} right={money(Math.abs(v))} />)}
      {months.slice(0, shown).map(ym => {
        const S = monthSum(live, me, ym), title = `${monthName(ym)}日常`;
        return (
          <section key={ym} aria-label={title}>
            <Sec title={`${title} · ${S.all.length} 筆`} />
            <div className="statcard">
              <div className="tot"><span>實際付了</span><span className="totright"><b className="money">{money(S.paid)}</b></span></div>
              {S.income > 0 && <div className="subline">收入 {money(S.income)}</div>}
            </div>
            {S.all.map(e => <Entry key={e.id} model={model} house={house} me={me} e={e} name={name} />)}
          </section>
        );
      })}
      {months.length > shown && <div className="act"><button className="btn qt" onClick={() => setShown(n => n + STEP)}>再往前看</button></div>}
      {settled.length > 0 && <Sec title={`結清紀錄 · ${settled.length} 次`} />}
      {settled.map(({ m, s }) => (
        <Line key={s.id} title={!s.amount ? `${name(me)}和${m.name}互相抵掉` : s.amount > 0 ? `${m.name} → ${name(me)}` : `${name(me)} → ${m.name}`} right={money(Math.abs(s.amount))}
          sub={[day(s.on), s.count > s.trips && `日常 ${s.count - s.trips} 筆`, s.trips > 0 && `旅遊或副卡 ${s.trips} 個`,
            s.waived !== 0 && `零頭 ${money(Math.abs(s.waived))} ${s.waived > 0 ? '不用補' : '不用找'}`].filter(Boolean).join(' · ')} />
      ))}
      {gone.length > 0 && <Sec title={`刪掉的 · ${gone.length} 筆`} />}
      {gone.map(e => (
        <Line key={e.id} icon={e.category_emoji || '➕'} title={e.title} titleClass="gone"
          sub={`${day(e.entry_date)} · ${money(e.amount)} · ${e.updated_by ? `${model.userName(e.updated_by)}在 ` : ''}${fmtTime(e.deleted_at)} 刪掉`}
          action={<button className="clearbtn" aria-label={`救回${e.title}`} onClick={() => setAsk(e)}>救回來</button>} />
      ))}
      {ask && (
        <AskRestore what={{ daily: true, id: ask.id }} title={ask.title} onClose={() => setAsk(null)}
          body={`${money(ask.amount)} 會回到日常的 ${day(ask.entry_date)}，跟這筆有關的人都會再看到。`}
          warn={backOwed(ask).map(x => `${name(x.id)}要給${name(ask.payer_member_id)}的 ${money(x.v)} 會回到還沒結的帳，記得跟他們說一聲。`)} />
      )}
    </>
  );
}

/** 救回之後，誰還欠付錢的人多少 */
const backOwed = (e: DailyEntry) => e.household_shares.filter(s => s.member_id !== e.payer_member_id)
  .map(s => ({ id: s.member_id, v: s.amount - s.repaid - s.waived })).filter(x => x.v !== 0);

function Entry({ model, house, me, e, name }: { model: Model; house: House; me: string; e: HEntry; name: (id: string) => string }) {
  const income = e.kind === 'in';
  const parts = e.household_shares.filter(s => e.split_mode !== 'lend' || s.member_id !== e.payer_member_id);
  const order = (id: string) => house.members.findIndex(m => m.id === id);
  return (
    <Line icon={e.category_emoji || '➕'} title={e.title} right={money(e.amount)}
      sub={[day(e.entry_date), income ? '收入' : `${name(e.payer_member_id)} 付的`, e.category !== e.title && e.category,
        !income && (scopeOf(e, me) === 'home' ? '家用' : '個人')].filter(Boolean).join(' · ')}
      extra={<>
        {e.split_mode !== 'self' && (
          <span className="s">
            {e.split_mode === 'lend' ? '先幫忙付：' : `分給 ${parts.length} 人：`}
            {[...parts].sort((a, b) => order(a.member_id) - order(b.member_id)).map(s => `${name(s.member_id)} ${money(s.amount)}${s.repaid ? `（還了 ${money(s.repaid)}）` : ''}`).join('、')}
          </span>
        )}
        <span className="s">
          {e.created_by ? model.userName(e.created_by) : '已刪除的帳號'} 記於 {fmtTime(e.created_at)}
          {/* 結清、救回也會更新時間，不一定是有人改內容，所以不說「改過」 */}
          {!isSettled(e) && Date.parse(e.updated_at) - Date.parse(e.created_at) > 1000 && ` · 最後動過 ${fmtTime(e.updated_at)}`}
        </span>
      </>} />
  );
}
