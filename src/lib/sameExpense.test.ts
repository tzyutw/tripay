import { describe, expect, it } from 'vitest';
import { amountsOf, findTwins, sameAmount, type Amounts } from './sameExpense';
import { calc } from './summary';
import type { ExpenseWithSplits } from '@/types/database';

const A = (foreign: number | null, twd: number | null, fromRate = false): Amounts => ({ foreign, twd, fromRate });

describe('同樣的金額', () => {
  it.each([
    ['台幣一樣', A(null, 500), A(null, 500), 'TWD'],
    ['外幣一樣、台幣都還沒填', A(12000, null), A(12000, null), 'FOR'],
    ['外幣一樣、台幣一邊手填一邊換算', A(12000, 280), A(12000, 276, true), 'FOR'],
    ['一邊只填台幣，另一邊外幣換算出來剛好一樣', A(null, 276), A(12000, 276, true), 'TWD'],
    ['都填了外幣又不一樣，只是換算後四捨五入相同', A(12000, 276, true), A(12010, 276, true), null],
    ['外幣差一點、台幣都是照帳單手填的', A(12000, 280), A(12050, 280), 'TWD'],
    ['都沒填', A(null, null), A(null, null), null],
    ['都是 0', A(0, 0), A(0, 0), null],
    ['花費和贊助', A(null, 500), A(null, -500), null],
  ])('%s', (_n, a, b, want) => { expect(sameAmount(a, b)).toBe(want); expect(sameAmount(b, a)).toBe(want); });
});

describe('別人記的同一筆', () => {
  const trip = { cash_rate_twd: null, cash_rate_foreign: null };
  const e = (o: object) => ({ id: 'x', created_by: 'mei', expense_date: '2026-03-14', deleted_at: null, twd_amount: 500, foreign_amount: null,
    expense_type: 'shared', split_fill_currency: 'TWD', individual_member_id: null, payer_member_id: 'a', expense_splits: [], ...o }) as unknown as ExpenseWithSplits;
  const run = (o: object, apart: string[] = [], amounts = A(null, 500)) => findTwins({ id: 'mine', date: '2026-03-14', amounts }, [e(o)],
    { me: 'rozi', apart: new Set(apart), calcOf: x => calc(x, trip, [{ id: 'a' }, { id: 'b' }] as never) }).length;
  it('同一天、同金額、別人記的才算', () => {
    expect(run({})).toBe(1);
    expect(run({ created_by: 'rozi' }), '自己記的').toBe(0);
    expect(run({ created_by: null }), '不知道誰記的').toBe(0);
    expect(run({ expense_date: '2026-03-15' }), '不同天').toBe(0);
    expect(run({ twd_amount: 501 }), '不同金額').toBe(0);
    expect(run({ deleted_at: '2026-03-14' }), '刪掉的').toBe(0);
    expect(run({}, ['x']), '問過說不是的').toBe(0);
    expect(run({ id: 'mine' }), '就是這一筆').toBe(0);
  });
  it('總額空白、每個人都填了外幣：用加起來的比', () => {
    const o = { twd_amount: null, expense_type: 'individual', split_fill_currency: 'FOR',
      expense_splits: ['a', 'b'].map(member_id => ({ member_id, is_participating: true, split_amount: null, split_amount_foreign: 6000 })) };
    expect(run(o, [], A(12000, null))).toBe(1);
    const cents = { ...o, expense_splits: [0.1, 0.2].map((v, i) => ({ member_id: 'ab'[i], is_participating: true, split_amount: null, split_amount_foreign: v })) };
    expect(run(cents, [], A(0.3, null)), '小數加總').toBe(1);
    expect(run({ ...o, is_sponsor: true }, [], A(12000, null)), '贊助不等於花費').toBe(0);
    expect(amountsOf(e(o), calc(e(o), trip, [{ id: 'a' }, { id: 'b' }] as never)).foreign).toBe(12000);
  });
});
