/* 兩個人把同一筆各記了一次：同一天、同樣的金額、不是我記的。
   存檔前問一次就好，要不要記由使用者決定。 */
import type { ExpenseWithSplits } from '@/types/database';
import type { ExpenseCalc } from '@/lib/summary';

export interface Amounts {
  foreign: number | null;
  twd: number | null;
  /** 台幣是用匯率算出來的，不是人填的 */
  fromRate: boolean;
}

/** 兩位小數以內當作一樣：0.1＋0.2 要等於 0.3 */
const num = (v: unknown): number | null => (v == null || v === '' ? null : Math.round(Number(v) * 100) / 100);

/** 主檔有寫就用主檔；總額空白但每個人都填了，用加起來的那個 */
export const amountsOf = (row: { foreign_amount?: unknown; twd_amount?: unknown; twd_from_rate?: unknown; is_sponsor?: unknown }, c: ExpenseCalc): Amounts => {
  /* 贊助在資料庫是負的，加總出來的沒有帶負號 */
  const sum = (v: number | null) => (v == null ? null : num(row.is_sponsor ? -Math.abs(v) : v));
  return {
    foreign: num(row.foreign_amount) ?? sum(c.forTotalEff), twd: num(row.twd_amount) ?? sum(c.twdTotal),
    fromRate: Boolean(row.twd_from_rate) || c.twdFromRate,
  };
};

/** 哪一種錢一樣。沒填和 0 不算一樣 */
export function sameAmount(a: Amounts, b: Amounts): 'FOR' | 'TWD' | null {
  if (a.foreign && a.foreign === b.foreign) return 'FOR';
  /* 外幣不一樣，只是換算後四捨五入成同一個台幣：不是同一筆 */
  if (a.foreign && b.foreign && (a.fromRate || b.fromRate)) return null;
  return a.twd && a.twd === b.twd ? 'TWD' : null;
}

/** 別人記的那一筆，和跟我一樣的那個金額（畫面只給看這個，兩邊才對得起來） */
export interface Twin { e: ExpenseWithSplits; same: { foreign_amount: number | null } | { twd_amount: number | null } }

export function findTwins(
  mine: { id: string; date: string; amounts: Amounts }, rows: ExpenseWithSplits[],
  { me, apart, calcOf }: { me: string; apart: ReadonlySet<string>; calcOf: (e: ExpenseWithSplits) => ExpenseCalc },
): Twin[] {
  return rows.flatMap(e => {
    if (e.id === mine.id || e.deleted_at || e.expense_date !== mine.date || !e.created_by || e.created_by === me || apart.has(e.id)) return [];
    const by = sameAmount(mine.amounts, amountsOf(e, calcOf(e)));
    return by ? [{ e, same: by === 'FOR' ? { foreign_amount: mine.amounts.foreign } : { twd_amount: mine.amounts.twd } }] : [];
  });
}
