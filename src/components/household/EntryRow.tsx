/* 日常的一列帳。版面沿用旅遊的 .exprow。 */
import type { HEntry, Household } from '@/lib/household/types';
import { myShare, scopeOf, spaced, type View } from '@/lib/household/ledger';
import { useSwiped } from '@/lib/primaryCard/api';
import { CatIcon, FaceName, memberOf, twd } from './bits';

export const SCOPE = { home: '家用', personal: '個人' } as const;

function howPaid(e: HEntry, H: Household): string {
  const names = e.household_shares.filter(s => s.member_id !== e.payer_member_id).map(s => memberOf(H, s.member_id).name).join('、');
  if (e.payer_member_id !== H.me) return `付了 ${twd(e.amount)}，你的份 ${twd(myShare(e, H.me))}`;
  return e.split_mode === 'self' ? '' : e.split_mode === 'split' ? `跟${spaced(names)}一起分` : `幫${spaced(names)}先付`;
}

/* view＝首頁現在看哪一種：看個人時，自己付自己出的不用再寫是誰；已經分成兩邊就不用每筆標 */
export default function EntryRow({ e, H, onOpen, sub, view = 'all' }: { e: HEntry; H: Household; onOpen: (id: string) => void; sub?: boolean; view?: View }) {
  const inc = e.kind === 'in', v = inc || e.payer_member_id === H.me ? e.amount : 0;
  const by = e.created_by ? H.members.find(m => m.user_id === e.created_by) : undefined;
  const how = inc ? '' : howPaid(e, H), swiped = useSwiped()?.has(e.id);
  return (
    <button className={`exprow ${sub ? 'sub' : 'rt-row'}`} onClick={() => onOpen(e.id)}>
      <span className="ic"><CatIcon emoji={e.category_emoji} name={e.category ?? ''} /></span>
      <span className="mid">
        <span className="t">{e.title}</span>
        <span className="s">
          {inc ? <span className="pill gr">收入</span> : !(view === 'personal' && e.payer_member_id === H.me && e.split_mode === 'self') && <><FaceName H={H} id={e.payer_member_id} />{view === 'all' && <span className="pill gr">{SCOPE[scopeOf(e, H.me)]}</span>}</>}
          {by && by.id !== H.me && <span className="pill gr">{spaced(by.name)}記的</span>}
          {swiped && <span className="pill gr">刷卡</span>}
          {how && <span className="pill gr">{how}</span>}
        </span>
      </span>
      <span className="a"><span className={`money${inc ? ' inc' : v ? '' : ' z'}`}>{inc ? '+ ' : ''}{twd(v)}</span></span>
    </button>
  );
}
