/* 把一筆消費寫進資料庫：主檔＋分帳。新增、編輯、刪除都走這裡。
 *
 * 由來：訊號慢時使用者會再按一次，中間可能還改過金額或換過人。請求已經在路上，收不回來，
 * 所以**較早按的那次可能比較晚到**，把後來存好的內容蓋回去、把刪掉的救回來，或多留一個人的分帳。
 * 做法：每一次都記得自己是第幾次。寫完發現路上有別次交錯過，就照「最後存成功的那次」再寫一遍。
 */
import { supabase } from '@/lib/supabaseClient';
import { splitId } from '@/lib/expenseDraft';

export interface ExpenseWrite {
  row: Record<string, unknown>;
  splitRows: Record<string, unknown>[];
  /** 送出當時的表單內容，用來判斷草稿能不能清 */
  sent: string;
}
type Content = ExpenseWrite | 'deleted';

interface Track {
  /** 已經送出幾次 */
  n: number;
  /** 其中幾次有結果了（成功或失敗） */
  ended: number;
  /** 最後一次存成功的內容 */
  best: { n: number; content: Content } | null;
}
/* 放模組層級：關掉表單再打開，前一次還在路上的也要算進來 */
const tracks = new Map<string, Track>();

async function apply(id: string, c: Content, create: boolean, again: boolean): Promise<void> {
  const expenses = supabase.from('expenses');
  if (c === 'deleted') {
    const { data, error } = await expenses
      .update({ deleted_at: new Date().toISOString() }).eq('id', id).select();
    if (error) throw error;
    if (!data || data.length !== 1) throw new Error('刪除沒有生效（影響 0 列），請重試或回報');
    return;
  }
  const clearSplits = async () => {
    const { error } = await supabase.from('expense_splits').delete().eq('expense_id', id).select();
    if (error) throw error;
  };
  if (create) {
    /* 第一次用新增，之後用「有就更新、沒有就新增」 */
    const { error } = await (again
      ? expenses.upsert({ id, ...c.row, deleted_at: null })
      : expenses.insert({ id, ...c.row })).select().single();
    if (error) throw error;
    if (again) await clearSplits();
  } else {
    await clearSplits();
    const { error } = await expenses.update(c.row).eq('id', id);
    if (error) throw error;
  }
  const splitRows = c.splitRows.map(r => ({ ...r, id: splitId(id, r.member_id as string), expense_id: id }));
  if (splitRows.length) {
    const q = supabase.from('expense_splits');
    const { error } = await (again ? q.upsert(splitRows) : q.insert(splitRows));
    if (error) throw error;
  }
}

/**
 * @param create 新增的那一筆（編號由手機先產生）；false＝編輯或刪除既有的
 * @param again  上次開 App 時就送出過，不確定有沒有成功
 * @returns 最後留在資料庫裡的內容
 */
export async function writeExpense(
  id: string, content: Content, { create = false, again = false } = {},
): Promise<Content> {
  const t = tracks.get(id) ?? { n: 0, ended: 0, best: null };
  tracks.set(id, t);
  const mine = ++t.n, endedBefore = t.ended;
  try {
    await apply(id, content, create, again || mine > 1);
    if (!t.best || t.best.n < mine) t.best = { n: mine, content };
  } finally {
    const crossed = t.ended > endedBefore;
    t.ended++;
    if (t.best && (t.best.n > mine || crossed)) await apply(id, t.best.content, create, true);
  }
  return t.best!.content;
}
