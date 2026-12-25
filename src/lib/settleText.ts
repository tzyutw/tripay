/* 分享面板的「複製文字摘要」。
 * 誰給誰多少走 `settlementView()`，與分享頁、結算頁同一套；這裡只負責寫成文字。
 * 貼出去就會有人照著轉帳，所以不是最後數字的時候一定要寫明。 */
import type { ExpenseWithSplits, TripWithMembers } from '@/types/database';
import { pastFor, settlementView } from './settlementView';
import type { SettlementWithItems } from './settlements';
import { calc, settleTrip, tripSummary } from './summary';
import { deriveDisplayStatus } from './deriveStatus';
import { money } from './format';
import { MSG_EVEN, MSG_SETTLE_CHANGED } from './messages';

export function settleText(
  trip: TripWithMembers, expenses: ExpenseWithSplits[], done: Pick<SettlementWithItems, 'created_at' | 'carries' | 'settlement_items'>[] | null | undefined,
): string {
  const items = done?.[0]?.settlement_items;
  const live = settleTrip(tripSummary(trip, expenses, deriveDisplayStatus(trip)), expenses, trip, pastFor(trip.status, done ?? []));
  const v = settlementView(trip.status, items, live, trip.trip_members.map(m => m.id));
  const who = (id: string) => {
    const m = trip.trip_members.find(x => x.id === id);
    /* 純文字沒有識別圓圈，沒設 emoji 的人只寫名字 */
    return m ? `${m.emoji ? `${m.emoji} ` : ''}${m.name}` : '（已移除的成員）';
  };
  const lines = v.tx.length
    ? v.tx.map(x => {
      /* 在日常一起結過的：這串字會被照著轉帳，不能讓人再付一次 */
      const paid = v.frozen && items?.some(i => i.via_household && i.from_member_id === x.from && i.to_member_id === x.to);
      return `${who(x.from)} 付給 ${who(x.to)}：${money(x.amount)}${paid ? '（記在日常一起結）' : ''}`;
    })
    : [MSG_EVEN];
  if (v.frozen) return [`${trip.name} 結算`, ...lines, ...(v.stale ? [MSG_SETTLE_CHANGED] : [])].join('\n');

  if (!expenses.length) return `${trip.name} 還沒有消費紀錄`;
  const missing = expenses.filter(e =>
    !e.settled_on_spot && calc(e, trip, trip.trip_members).twdPending).length;
  return [`${trip.name} 還沒結算，目前是：`, ...lines,
    ...(missing ? [`還有 ${missing} 筆沒有台幣金額，沒算進來`] : [])].join('\n');
}
