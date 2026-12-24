import { describe, it, expect, vi, beforeEach } from 'vitest';

/* 只有兩張表的小後端。`gate` 可以讓某一次寫入晚點才到 */
const db = vi.hoisted(() => ({
  exp: new Map<string, Record<string, unknown>>(), splits: new Map<string, Record<string, unknown>>(),
  gate: null as null | ((table: string, op: string) => Promise<void> | undefined),
}));
vi.mock('@/lib/supabaseClient', () => ({
  supabase: { from: (table: string) => {
    const at = table === 'expenses' ? db.exp : db.splits;
    let op = '', body: Record<string, unknown>[] = [], id = '';
    const run = async () => {
      await db.gate?.(table, op);
      if (op === 'insert' && body.some(r => at.has(r.id as string))) return { data: null, error: new Error('duplicate key') };
      if (op === 'insert' || op === 'upsert') for (const r of body) at.set(r.id as string, { ...at.get(r.id as string), ...r });
      if (op === 'update' && at.has(id)) at.set(id, { ...at.get(id), ...body[0] });
      if (op === 'delete') for (const [k, r] of at) if (r.expense_id === id) at.delete(k);
      return { data: op === 'update' ? (at.has(id) ? [1] : []) : body, error: null };
    };
    const q: Record<string, unknown> = { then: (a: never, b: never) => run().then(a, b) };
    for (const m of ['insert', 'upsert', 'update', 'delete']) q[m] = (b?: never) => { op = m; body = [b ?? []].flat(); return q; };
    for (const m of ['select', 'single']) q[m] = () => q;
    q.eq = (_: string, v: string) => { id = v; return q; };
    return q;
  } },
}));
import { writeExpense } from './expenseWrite';

const c = (twd: number, who: string[] = ['a', 'b']) => ({ row: { twd }, splitRows: who.map(m => ({ member_id: m })), sent: String(twd) });
const state = (id: string) => ({ ...db.exp.get(id), who: [...db.splits.values()].filter(s => s.expense_id === id).map(s => s.member_id).sort().join('') });
/** 第 n 次碰到這個動作時卡住，回傳放行的函式 */
function hold(table: string, op: string, nth = 1) {
  let go = () => {}, n = 0;
  const p = new Promise<void>(r => { go = r; });
  db.gate = (t, o) => t === table && o === op && ++n === nth ? p : undefined;
  return go;
}
const tick = () => new Promise(r => setTimeout(r));

describe('寫一筆消費：重按、改過、晚到', () => {
  beforeEach(() => { db.exp.clear(); db.splits.clear(); db.gate = null; });

  it('同樣內容重按，一筆、每人一份', async () => {
    const go = hold('expense_splits', 'insert');
    const first = writeExpense('x1', c(900), { create: true }).catch(() => {});
    await tick(); await writeExpense('x1', c(900), { create: true });
    go(); await first;
    expect(state('x1')).toMatchObject({ twd: 900, who: 'ab' });
  });

  it('較早的那次比較晚到，不可以蓋掉後來存好的，也不可以多留人', async () => {
    db.gate = () => Promise.reject(new Error('斷線'));
    await writeExpense('x2', c(900, ['a']), { create: true }).catch(() => {});
    const go = hold('expenses', 'upsert');
    const slow = writeExpense('x2', c(900, ['a']), { create: true });
    await tick(); await writeExpense('x2', c(950, ['b']), { create: true });
    go(); expect(await slow).toMatchObject({ sent: '950' });
    expect(state('x2')).toMatchObject({ twd: 950, who: 'b' });
  });

  it('兩次交錯、較早的先結束，最後仍是後按的那次', async () => {
    db.exp.set('x3', { id: 'x3', twd: 1 });
    const go = hold('expense_splits', 'delete', 2);
    const second = writeExpense('x3', c(900, ['a']));
    const third = writeExpense('x3', c(950, ['b']));
    await second; go(); await third;
    expect(state('x3')).toMatchObject({ twd: 950, who: 'b' });
  });

  it('刪掉之後，晚到的那次不可以把它救回來', async () => {
    await writeExpense('x4', c(900), { create: true });
    const go = hold('expenses', 'upsert');
    const slow = writeExpense('x4', c(900), { create: true });
    await tick(); await writeExpense('x4', 'deleted');
    go(); expect(await slow).toBe('deleted');
    expect(db.exp.get('x4')?.deleted_at).toBeTruthy();
  });

  it('後來那次失敗、較早那次成功：分帳要齊全，內容是較早那次', async () => {
    const go = hold('expenses', 'insert');
    const first = writeExpense('x5', c(900), { create: true });
    await tick(); db.gate = (t, o) => t === 'expenses' && o === 'upsert' ? Promise.reject(new Error('斷線')) : undefined;
    await expect(writeExpense('x5', c(950), { create: true })).rejects.toThrow('斷線');
    db.gate = null; go(); expect(await first).toMatchObject({ sent: '900' });
    expect(state('x5')).toMatchObject({ twd: 900, who: 'ab' });
  });
});
