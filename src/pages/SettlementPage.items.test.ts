/* 實-12　`breakdownFor()` 的明細清單：每一位成員 × 每一行，
 * 清單筆數＝那一行的筆數、清單金額加總＝那一行的金額（差 0）；金額未定案那一筆不在任何清單。
 * 資料用量測靶的長帳本（`?ledger=long`），跟 harness 上看到的是同一份。 */
import { describe, it, expect, beforeAll } from 'vitest';
import type { ExpenseWithSplits } from '@/types/database';
import type { Breakdown } from './SettlementPage';

type Fx = typeof import('@/test/harness/fixtures');
let fx: Fx;
let breakdownFor: typeof import('./SettlementPage').breakdownFor;

beforeAll(async () => {
  /* fixtures 在模組載入時讀網址參數，所以先換網址再載入 */
  window.history.replaceState({}, '', '/?ledger=long');
  fx = await import('@/test/harness/fixtures');
  ({ breakdownFor } = await import('./SettlementPage'));
});

const ROWS: [keyof Breakdown['items'], keyof Breakdown, keyof Breakdown][] = [
  ['fronted', 'fronted', 'frontedN'], ['shared', 'shared', 'sharedN'], ['each', 'each', 'eachN'],
  ['sponsor', 'sponsor', 'sponsorN'], ['sponsorHeld', 'sponsorHeld', 'sponsorHeldN'], ['self', 'self', 'selfN'],
];

describe('實-12　breakdownFor 的明細清單（長帳本）', () => {
  it('資料真的是長帳本：有人「一起分的」≥ 30 筆、有一筆未定案', () => {
    expect(fx.longLedger).toBe(true);
    const b = breakdownFor(fx.expenses, fx.trip as never, fx.M[0]);
    expect(b.sharedN).toBeGreaterThanOrEqual(30);
    expect(fx.expenses.some(e => e.twd_amount == null)).toBe(true);
  });

  it('每一位成員 × 每一行：筆數相同、加總差 0', () => {
    let checked = 0;
    for (const id of fx.M) {
      const b = breakdownFor(fx.expenses, fx.trip as never, id);
      for (const [k, sumKey, nKey] of ROWS) {
        const L = b.items[k];
        expect(L.length, `${id} ${k} 筆數`).toBe(b[nKey]);
        expect(L.reduce((a, x) => a + x.amount, 0), `${id} ${k} 加總`).toBe(b[sumKey]);
        checked++;
      }
    }
    expect(checked).toBe(fx.M.length * ROWS.length);
  });

  it('金額未定案那一筆不在任何清單', () => {
    const pend = fx.expenses.filter(e => e.twd_amount == null && e.foreign_amount == null) as ExpenseWithSplits[];
    expect(pend.length).toBeGreaterThan(0);
    for (const id of fx.M) {
      const b = breakdownFor(fx.expenses, fx.trip as never, id);
      for (const [k] of ROWS) for (const p of pend) expect(b.items[k].some(x => x.id === p.id)).toBe(false);
    }
  });

  it('排序跟行程頁一樣：日期新到舊、同一天後記的在前', () => {
    const L = breakdownFor(fx.expenses, fx.trip as never, fx.M[0]).items.shared;
    for (let i = 1; i < L.length; i++) {
      const a = L[i - 1], b = L[i];
      expect(a.date > b.date || (a.date === b.date && a.created >= b.created)).toBe(true);
    }
  });

  it('別人付、只算一個人的那一筆：落在那個人的「各付各的」', () => {
    const b = breakdownFor(fx.expenses, fx.trip as never, fx.M[3]);
    expect(b.items.each.some(x => x.title.includes('暈車藥'))).toBe(true);
  });
});
