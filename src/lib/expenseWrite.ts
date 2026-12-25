/* 把一筆消費寫進資料庫：主檔＋分帳。新增、編輯、刪除都走這裡。
 *
 * 主檔和分帳由資料庫的函式一次寫完（024 的 save_expense）：全部成功或全部不做，
 * 存到一半斷線不會剩下一筆沒有人分的帳。
 *
 * 由來：訊號慢時使用者會再按一次，中間可能還改過金額或換過人。兩次同時在路上的話，
 * 誰晚到誰贏：先按的會蓋掉後按的，刪掉的會被救回來，分帳會混到兩次的人。
 * 做法：**同一筆一次只送一個**，後按的排在後面；排隊中又按了新的，舊的就不用送了。
 */
import { supabase } from '@/lib/supabaseClient';
import { newId, splitId } from '@/lib/expenseDraft';
import type { Expense, ExpenseProxyItem, ExpenseSplit } from '@/types/database';

export interface ExpenseWrite {
  /** 輪到這一次才算；帳單會連網路找那個月的帳單，先找再排隊的話順序就亂了 */
  rows: () => Promise<{ row: Record<string, unknown>; splitRows: Record<string, unknown>[]; /** 代購件。沒給＝不動 */ proxies?: Record<string, unknown>[] }>;
  /** 送出當時的表單內容，用來判斷草稿能不能清 */
  sent: string;
  /** 打開來改的時候是第幾版。有給的話，中間別人改過就不寫、丟 `ExpenseClash` */
  version?: number;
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

/* 這支手機是誰、第幾次送。送出後放棄的那次可能更晚才到，資料庫靠這兩個認出來、不讓它蓋掉後來的。
   用時間當次數，關掉 App 重開也接得下去 */
const DEVICE = 'tripay.device';
let device = '', lastSeq = 0;
function thisDevice(): string {
  if (device) return device;
  try {
    device = localStorage.getItem(DEVICE) || newId();
    localStorage.setItem(DEVICE, device);
  } catch { device ||= newId(); }
  return device;
}
const nextSeq = () => (lastSeq = Math.max(Date.now(), lastSeq + 1));

/** 資料庫裡現在的那一筆（連分帳） */
export type CurrentExpense = Expense & { expense_splits: ExpenseSplit[]; expense_proxy_items?: ExpenseProxyItem[] };
interface Reply { status: 'saved' | 'stale' | 'conflict' | 'deleted'; seq?: number; current?: CurrentExpense }

/** 沒有存：打開之後別人改過（current 是現在的樣子），或被刪掉了 */
export class ExpenseClash extends Error {
  constructor(readonly kind: 'conflict' | 'deleted', readonly current: CurrentExpense | null) { super(`存檔沒有生效：別人先動過這一筆（${kind}）`); }
}

async function inOrder(send: (p_seq: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<Reply | null> {
  const ask = async (seq: number) => {
    const { data, error } = await send(seq);
    if (error) throw error;
    return data as Reply | null;
  };
  const r = await ask(nextSeq());
  /* 手機時間曾經調快過又調回來：上次的次數在未來，照它往後接，不然這筆會一直存不進去 */
  if (r?.status !== 'stale' || (r.seq ?? 0) <= Date.now() + 60_000) return r;
  lastSeq = r.seq as number;
  return ask(nextSeq());
}

async function apply(id: string, c: Content, create: boolean, signal: AbortSignal): Promise<void> {
  let send: (p_seq: number) => PromiseLike<{ data: unknown; error: unknown }>;
  const who = { p_id: id, p_writer: thisDevice() };
  if (c === 'deleted') {
    send = p_seq => supabase.rpc('delete_expense', { ...who, p_seq }).abortSignal(signal);
  } else {
    const { row, splitRows, proxies } = await c.rows();
    if (signal.aborted) throw new Error('Failed to fetch（等太久）');
    const p_splits = splitRows.map(r => ({ ...r, id: splitId(id, r.member_id as string) }));
    send = p_seq => supabase.rpc('save_expense', { ...who, p_seq, p_create: create, p_row: row, p_splits, ...(c.version == null ? {} : { p_version: c.version }), ...(proxies ? { p_proxies: proxies } : {}) }).abortSignal(signal);
  }
  const r = await inOrder(send);
  if (c !== 'deleted' && (r?.status === 'conflict' || r?.status === 'deleted')) throw new ExpenseClash(r.status, r.current ?? null);
  if (r?.status !== 'saved') throw new Error(`${c === 'deleted' ? '刪除' : '存檔'}沒有生效（${r?.status ?? '沒有回應'}），請重試或回報`);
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
 * @returns 最後留在資料庫裡的內容。排隊中被後按的取代時，等的是後按的那次
 */
export async function writeExpense(
  id: string, content: Content, { create = false } = {},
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
    await withGiveUp(signal => apply(id, content, create, signal));
    t.saved = content === 'deleted' ? null : content.sent;
    return content;
  };
  t.last = t.tail.then(job).finally(() => { t.busy--; });
  t.tail = t.last.catch(() => {});
  let kept = await t.last;
  while (!kept) kept = await t.last;
  return kept;
}

/** 把刪掉的那筆救回來。分帳的人已經不在這趟了，資料庫會丟 `splits_gone` */
export async function restoreExpense(id: string): Promise<void> {
  const r = await inOrder(async p_seq => supabase.rpc('restore_expense', { p_id: id, p_writer: thisDevice(), p_seq }));
  if (r?.status !== 'saved') throw new Error(`還原沒有生效（${r?.status ?? '沒有回應'}）`);
}
