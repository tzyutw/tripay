/* 把一筆消費寫進資料庫：主檔＋分帳。新增、編輯、刪除都走這裡。
 *
 * 由來：訊號慢時使用者會再按一次，中間可能還改過金額或換過人。兩次同時在路上的話，
 * 誰晚到誰贏：先按的會蓋掉後按的，刪掉的會被救回來，分帳會混到兩次的人。
 * 做法：**同一筆一次只送一個**，後按的排在後面；排隊中又按了新的，舊的就不用送了。
 */
import { supabase } from '@/lib/supabaseClient';
import { splitId } from '@/lib/expenseDraft';

export interface ExpenseWrite {
  /** 輪到這一次才算；裡面會連網路問登入的人，先問再排隊的話順序就亂了 */
  rows: () => Promise<{ row: Record<string, unknown>; splitRows: Record<string, unknown>[] }>;
  /** 送出當時的表單內容，用來判斷草稿能不能清 */
  sent: string;
}
type Content = ExpenseWrite | 'deleted';

/** 送出這麼久還沒有結果就當作丟了，讓後面排隊的先走 */
const GIVE_UP_MS = 30_000;

interface Line {
  /** 按了幾次 */
  n: number;
  /** 前面還有沒有人 */
  busy: number;
  tail: Promise<unknown>;
  last: Promise<Content | null>;
  /** 最近一次存成功的內容；之後又動過就清空 */
  saved: string | null;
}
/* 放模組層級：關掉表單再打開，前一次還在路上的也要排進來 */
const lines = new Map<string, Line>();

async function apply(
  id: string, c: Content, create: boolean, again: boolean, signal: AbortSignal,
): Promise<void> {
  if (c === 'deleted') {
    const { data, error } = await supabase.from('expenses')
      .update({ deleted_at: new Date().toISOString() }).eq('id', id).select().abortSignal(signal);
    if (error) throw error;
    if (!data || data.length !== 1) throw new Error('刪除沒有生效（影響 0 列），請重試或回報');
    return;
  }
  const { row, splitRows: people } = await c.rows();
  if (signal.aborted) throw new Error('Failed to fetch（等太久）');
  const clearSplits = async () => {
    const { error } = await supabase.from('expense_splits')
      .delete().eq('expense_id', id).select().abortSignal(signal);
    if (error) throw error;
  };
  const expenses = supabase.from('expenses');
  if (create) {
    /* 第一次用新增，之後用「有就更新、沒有就新增」：前一次可能其實存進去了 */
    const { error } = await (again
      ? expenses.upsert({ id, ...row, deleted_at: null })
      : expenses.insert({ id, ...row })).select().abortSignal(signal).single();
    if (error) throw error;
    if (again) await clearSplits();
  } else {
    await clearSplits();
    const { error } = await expenses.update(row).eq('id', id).abortSignal(signal);
    if (error) throw error;
  }
  const splitRows = people.map(r => ({ ...r, id: splitId(id, r.member_id as string), expense_id: id }));
  if (splitRows.length) {
    const q = supabase.from('expense_splits');
    const { error } = await (again ? q.upsert(splitRows) : q.insert(splitRows)).abortSignal(signal);
    if (error) throw error;
  }
}

async function withGiveUp(run: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { ctl.abort(); reject(new Error('Failed to fetch（等太久）')); }, GIVE_UP_MS);
  });
  await Promise.race([run(ctl.signal), late]).finally(() => clearTimeout(timer));
}

/**
 * @param create 新增的那一筆（編號由手機先產生）；false＝編輯或刪除既有的
 * @param again  上次開 App 時就送出過，不確定有沒有成功
 * @returns 最後留在資料庫裡的內容。排隊中被後按的取代時，等的是後按的那次
 */
export async function writeExpense(
  id: string, content: Content, { create = false, again = false } = {},
): Promise<Content> {
  const t: Line = lines.get(id)
    ?? { n: 0, busy: 0, tail: Promise.resolve(), last: Promise.resolve(null), saved: null };
  lines.set(id, t);
  const mine = ++t.n, waited = t.busy > 0;
  t.busy++;
  const job = async (): Promise<Content | null> => {
    if (mine < t.n) return null;
    /* 排隊時前一次已經把同樣的內容存好了，不必再寫。
       沒排隊就一定要寫：中間可能有別支手機改過 */
    if (waited && content !== 'deleted' && t.saved === content.sent) return content;
    t.saved = null;
    await withGiveUp(signal => apply(id, content, create, again || mine > 1, signal));
    t.saved = content === 'deleted' ? null : content.sent;
    return content;
  };
  t.last = t.tail.then(job).finally(() => { t.busy--; });
  t.tail = t.last.catch(() => {});
  let kept = await t.last;
  while (!kept) kept = await t.last;
  return kept;
}
