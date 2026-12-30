/* 修-11（Rozi 2026-12-20）「給誰多少」用凍結值還是即時值——**分享頁與結算頁共用這一支**，不准各寫一份。
 *
 * 由來：「釜山慶生🎉」12/15 確認過一次結算，之後補記一筆 2,400 並按了「重新計算」
 * （行程回到 active）。但兩頁的判斷是「歷史上有過 confirmed 就用凍結值」，
 * 於是 Xiu 卡片右上角「要給出 $8,949」（即時、對的），下面卻寫「給 Ning $8,469」（舊的），
 * 照分享頁轉帳會少給 480。`reopen-settlement` 只改行程狀態、不動那筆 confirmed，所以凍結值永遠還在。
 *
 * 規則：
 *   行程是 settled／archived 且有 confirmed 結算 → 用凍結值（tx 與由它反推的淨額）。
 *     confirmed 但 0 筆轉帳（大家剛好打平）也算凍結——之後補記一筆才會出現「帳有變動」
 *   `items` 傳 null／undefined ＝ 沒有 confirmed 結算
 *   其他（planned／active，包含「重新計算」之後）→ 一律即時值
 */
import type { PastSettlement } from './proxy';
import type { Tx } from './summary';

export interface FrozenItem { from_member_id: string; to_member_id: string; amount: number; via_household?: boolean }

export interface SettlementView {
  /** 這一次顯示的是凍結值 */
  frozen: boolean;
  tx: Tx[];
  net: Record<string, number>;
  /** 已結算、但現在的帳跟凍結值任一人差 > 1 元 */
  stale: boolean;
}

export function settlementView(
  status: string,
  items: FrozenItem[] | null | undefined,
  live: { tx: Tx[]; net: Record<string, number> },
  memberIds: string[],
): SettlementView {
  const frozen = (status === 'settled' || status === 'archived') && items != null;
  if (!frozen) return { frozen: false, tx: live.tx, net: live.net, stale: false };
  const its = items!;
  const net: Record<string, number> = {};
  for (const id of memberIds) {
    net[id] = its.reduce((a, i) =>
      a + (i.to_member_id === id ? i.amount : 0) - (i.from_member_id === id ? i.amount : 0), 0);
  }
  const tx = its.map(i => ({ from: i.from_member_id, to: i.to_member_id, amount: i.amount }));
  const stale = memberIds.some(id => Math.abs((live.net[id] ?? 0) - (net[id] ?? 0)) > 1);
  return { frozen, tx, net, stale };
}

/** 即時值要扣掉哪幾次已經付清的。`L` 由新到舊。
 *  已結算的行程要跟最近那一次用同一個算法：它只算差額，就扣更早的；它是全額，就一毛都不扣 */
export function pastFor(status: string, L: PastSettlement[]): { past: PastSettlement[]; carry?: boolean } {
  if (!(status === 'settled' || status === 'archived') || !L.length) return { past: L };
  return L[0].carries ? { past: L.slice(1), carry: true } : { past: [], carry: false };
}

/** 日常那次改回還沒之後，兩個人剛好抵掉：上面列的那筆不用轉（兩個方向都算） */
export const skipIdsOf = (rows: { from: string; to: string; left: number | null; undone?: boolean }[] | null | undefined): string[] =>
  (Array.isArray(rows) ? rows : []).flatMap(r => r.undone && r.left === 0 ? [`${r.from}>${r.to}`, `${r.to}>${r.from}`] : []);
/** 標過付清、但在日常那邊還要再給的那幾筆（`付的人>收的人`）。left 正＝from 還要給 to、負＝to 要給 from。
 *  看差額的方向，不看之前付過誰：重算後方向可能反過來。多收的那一筆不算（錢確實付了），由說明那句講要退 */
export const partIdsOf = (rows: { from: string; to: string; left: number | null }[] | null | undefined): string[] =>
  (Array.isArray(rows) ? rows : []).flatMap(r => !r.left ? [] : r.left > 0 ? [`${r.from}>${r.to}`] : [`${r.to}>${r.from}`]);
