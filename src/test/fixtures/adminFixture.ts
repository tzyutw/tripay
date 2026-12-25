/* 後台測試用的假資料。成員與帳目沿用 SettlementPage.test.tsx 的濟州島 demo，
   另外補幾筆「有問題的帳」讓健康檢查有東西可抓（CLAUDE.md：假資料要涵蓋 fallback 與空值路徑）。 */
import type { ExpenseWithSplits, TripWithMembers } from '@/types/database';

export const M = ['m0', 'm1', 'm2', 'm3'];
export const members = [
  { emoji: '🐵', name: 'Rozi' }, { emoji: '🐱', name: '小美' },
  { emoji: '', name: '阿明' }, { emoji: '🐟', name: '小魚' },
].map((m, i) => ({
  id: M[i], trip_id: 't1', name: m.name, emoji: m.emoji, sort_order: i,
  linked_profile_id: null, person_id: null, user_id: i === 1 ? 'u2' : null, role: null,
  created_at: '2026-03-01',
}));

export const baseTrip = {
  id: 't1', owner_id: 'u1', name: 'ZZ 濟州島四寶團', emoji: '✈️', currency: 'KRW',
  start_date: '2026-03-14', end_date: '2026-03-18', status: 'active', kind: 'trip',
  share_token: 'tok', owner_member_id: M[0], collab_enabled: false, card_id: null,
  cover_path: null, settlement_mode: 'direct', hub_member_id: null,
  payment_methods: ['現金', '信用卡'], cash_rate_twd: null, cash_rate_foreign: null,
  tone_seq: 0, created_at: '2026-03-01', updated_at: '2026-03-01', trip_members: members,
} as unknown as TripWithMembers;

let seq = 0;
export function mk(o: Record<string, unknown>): ExpenseWithSplits {
  seq += 1;
  const id = (o.id as string) ?? `e${seq}`;
  const parts = (o.parts as string[]) ?? M;
  const indiv = (o.indiv as Record<string, number>) ?? {};
  return {
    id, trip_id: 't1', created_by: 'u1', title: '', category_emoji: '➕',
    expense_date: '2026-03-14', foreign_amount: null, twd_amount: null, exchange_rate: null,
    foreign_pending: false, twd_pending: false, payment_method: 'cash',
    expense_type: 'shared', settled_on_spot: false, is_sponsor: false, note: null, twd_from_rate: false,
    split_fill_currency: 'TWD', individual_member_id: null, payment_label: null,
    category_emoji_manual: false, updated_by: null, card_id: null, deleted_at: null,
    created_at: new Date(2026, 0, seq).toISOString(), updated_at: new Date(2026, 0, seq).toISOString(),
    payer_member_id: M[0],
    ...o,
    expense_splits: parts.map(mid => ({
      id: `s${seq}-${mid}`, expense_id: id, member_id: mid, is_participating: true,
      split_amount: (indiv[mid] ?? null) as number | null,
      split_amount_foreign: null as number | null,
      split_pending: !(mid in indiv), created_at: '2026-03-01',
    })),
  } as unknown as ExpenseWithSplits;
}

/** 結算頁測試同一組：可以正常算出轉帳 */
export function demoExpenses(): ExpenseWithSplits[] {
  return [
    mk({ title: '機票 ×4', expense_date: '2026-02-10', twd_amount: 28400, payment_method: 'credit_card', payer_member_id: M[0] }),
    mk({ title: '黑豬肉晚餐', foreign_amount: 108000, twd_amount: 2480, payment_method: 'credit_card', payer_member_id: M[2] }),
    mk({ title: '藥妝店', expense_date: '2026-03-15', foreign_amount: 45000, twd_amount: 1035,
         payment_method: 'credit_card', expense_type: 'individual', indiv: { [M[0]]: 12000, [M[1]]: 18000 },
         payer_member_id: M[1] }),
    mk({ title: '城山日出峰門票', expense_date: '2026-03-15', foreign_amount: 20000, payer_member_id: M[3] }),
    mk({ title: '紀念品', twd_amount: 860, parts: [M[1]], individual_member_id: M[1], payer_member_id: M[1] }),
    mk({ title: '幫小美買的藥', twd_amount: 500, parts: [M[1]], individual_member_id: M[1], payer_member_id: M[0] }),
    mk({ title: '阿明的計程車', twd_amount: 300, parts: [], expense_type: 'personal', payer_member_id: M[2] }),
    mk({ title: '機場接送', twd_amount: 1600, payer_member_id: M[0], settled_on_spot: true }),
    mk({ title: '計程車', payer_member_id: M[0] }),
    mk({ title: '爸爸贊助', twd_amount: 50000, payer_member_id: M[0], is_sponsor: true }),
  ];
}

/* ── 副卡帳單與家用：確認它們不會混進行程列表 ──
   家用的種類名稱還沒定（資料庫還沒有），這裡用一個「不認得的種類」代表。 */
const solo = (tripId: string) => [{ ...members[1], id: `${tripId}-m`, trip_id: tripId }];
const book = (id: string, name: string, kind: string, o: Record<string, unknown> = {}) => ({
  ...baseTrip, id, name, kind, owner_id: 'u2', currency: 'TWD', owner_member_id: `${id}-m`,
  start_date: '2026-12-01', end_date: '2026-12-31', trip_members: solo(id),
  last_activity_at: '2026-12-20T00:00:00Z', deleted_expense_count: 0, recent_error_count: 0, ...o,
});
export const cardBook = book('c1', '12 月帳單', 'statement', { card_id: 'card1' });
export const homeBook = book('h1', '12 月家用', 'household');
export const cardExpenses = () => [
  mk({ id: 'ce1', trip_id: 'c1', title: '超市', twd_amount: 1350, expense_date: '2026-12-18', payer_member_id: 'c1-m',
       parts: ['c1-m'], created_by: 'u2', payment_method: 'credit_card', card_id: 'card1' }),
  mk({ id: 'ce2', trip_id: 'c1', title: '高鐵', twd_amount: 1490, expense_date: '2026-12-15', payer_member_id: 'c1-m',
       parts: ['c1-m'], created_by: 'u2', payment_method: 'credit_card', card_id: 'card1' }),
];
export const homeExpenses = () => [
  mk({ id: 'he1', trip_id: 'h1', title: '買菜', twd_amount: 865, expense_date: '2026-12-20', payer_member_id: 'h1-m',
       parts: ['h1-m'], created_by: 'u2' }),
];

/** 刪掉的一筆：u2 刪的，三個人分 */
export const deletedExpense = (o: Record<string, unknown> = {}) => ({
  ...mk({ id: 'd1', title: '鰻魚飯三人份', category_emoji: '🍣', twd_amount: 3360, expense_date: '2026-03-15',
          payer_member_id: M[1], parts: [M[0], M[1], M[2]], deleted_at: '2026-12-23T13:40:00Z', ...o }),
  deleted_by: 'u2' as string | null,
});

export const reportRow = (o: Record<string, unknown> = {}) => ({
  id: 'r1', at: '2026-12-24T00:55:00Z', occurred_at: '2026-12-24T00:55:00Z', user_id: 'u2', trip_id: 't1',
  screen: '記帳頁', message: '我昨天記的鰻魚飯不見了，是不是我按錯？', app_version: 'abc1234', handled_at: null, ...o,
});
export const guestRow = (o: Record<string, unknown> = {}) => ({
  id: 1, first_at: '2026-12-23T01:00:00Z', last_at: '2026-12-23T02:00:00Z', hits: 3, screen: '登入',
  kind: 'other', message: '登不進去：access_denied', app_version: 'abc1234', handled_at: null, ...o,
});
