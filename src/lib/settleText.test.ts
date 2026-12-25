import { describe, it, expect } from 'vitest';
import { settleText } from './settleText';
import { MSG_SETTLE_CHANGED } from './messages';

const members = [['a', '小美', '🐱'], ['b', '王小明', null]].map(([id, name, emoji], i) => ({ id, name, emoji, sort_order: i }));
const trip = (status = 'active') => ({ id: 't', name: '釜山', currency: 'KRW', start_date: '2026-03-14', end_date: '2026-03-18',
  status, settlement_mode: 'direct', hub_member_id: null, cash_rate_twd: null, cash_rate_foreign: null, trip_members: members }) as never;
const exp = (o = {}) => ({ id: 'e', title: '晚餐', expense_type: 'shared', payer_member_id: 'a', twd_amount: 1000, foreign_amount: null,
  twd_pending: false, foreign_pending: true, settled_on_spot: false, is_sponsor: false, individual_member_id: null, split_fill_currency: 'TWD',
  expense_date: '2026-03-14', created_at: '2026-03-14T00:00:00Z',
  expense_splits: ['a', 'b'].map(member_id => ({ member_id, is_participating: true, split_amount: null, split_amount_foreign: null })), ...o });
const old = [{ created_at: '2026-03-20', settlement_items: [{ from_member_id: 'b', to_member_id: 'a', amount: 300 }] }] as never;

describe('複製文字摘要', () => {
  it('還沒結算：用現在的帳，並寫明', () => {
    expect(settleText(trip(), [exp()] as never, null)).toBe('釜山 還沒結算，目前是：\n王小明 付給 🐱 小美：$ 500');
  });
  it('按過重新計算：不可以再用上一次的金額', () => {
    const t = settleText(trip(), [exp()] as never, old);
    expect(t).toContain('$ 500'); expect(t).not.toContain('300'); expect(t).toContain('還沒結算');
  });
  it('已結算、帳又改過：與分享頁一樣給結算那次的金額，並提醒', () => {
    expect(settleText(trip('settled'), [exp()] as never, old)).toBe(`釜山 結算\n王小明 付給 🐱 小美：$ 300\n${MSG_SETTLE_CHANGED}`);
  });
  it('有幾筆沒有台幣金額要說出來', () => {
    const t = settleText(trip(), [exp(), exp({ id: 'e2', twd_amount: null, foreign_amount: 9000, twd_pending: true })] as never, null);
    expect(t).toContain('還有 1 筆沒有台幣金額，沒算進來');
  });
  it('打平與沒有消費', () => {
    expect(settleText(trip('settled'), [] as never, [{ created_at: '2026-03-20', settlement_items: [] }])).toBe('釜山 結算\n大家剛好打平');
    expect(settleText(trip(), [] as never, null)).toBe('釜山 還沒有消費紀錄');
  });
});
