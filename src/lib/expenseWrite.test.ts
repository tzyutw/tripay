import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
    for (const m of ['select', 'single', 'abortSignal']) q[m] = () => q;
    q.eq = (_: string, v: string) => { id = v; return q; };
    return q;
  } },
}));
import { writeExpense } from './expenseWrite';

const c = (twd: number, who: string[] = ['a', 'b']) =>
  ({ rows: async () => ({ row: { twd }, splitRows: who.map(m => ({ member_id: m })) }), sent: `${twd}${who}` });
const state = (id: string) => ({ ...db.exp.get(id), who: [...db.splits.values()].filter(s => s.expense_id === id).map(s => s.member_id).sort().join('') });
/** 下一次碰到這個動作時卡住，回傳放行（或讓它斷線）的函式 */
function hold(table: string, op: string) {
  let end: (e?: Error) => void = () => {}, used = false;
  const p = new Promise<void>((ok, no) => { end = e => e ? no(e) : ok(); });
  db.gate = (t, o) => !used && t === table && o === op ? (used = true, p) : undefined;
  return end;
}
const tick = () => new Promise(r => setTimeout(r));
const cut = new Error('斷線');

describe('寫一筆消費：重按、改過、晚到', () => {
  beforeEach(() => { db.exp.clear(); db.splits.clear(); db.gate = null; });
  afterEach(() => vi.useRealTimers());

  it('同樣內容重按：前一次存好了就不再寫一次', async () => {
    const go = hold('expense_splits', 'insert');
    const first = writeExpense('x1', c(900), { create: true });
    await tick(); const second = writeExpense('x1', c(900), { create: true });
    const gate = db.gate!; let writes = 0;
    db.gate = (t, o) => { writes++; return gate(t, o); };
    go(); await first; await second;
    expect(writes).toBe(0);
    expect(state('x1')).toMatchObject({ twd: 900, who: 'ab' });
  });

  it('先按的還在路上就改內容再按：以後按的為準，人也不會混在一起', async () => {
    const go = hold('expense_splits', 'insert');
    const first = writeExpense('x2', c(900, ['a']), { create: true });
    await tick(); const second = writeExpense('x2', c(950, ['b']), { create: true });
    go(); await first; await second;
    expect(state('x2')).toMatchObject({ twd: 950, who: 'b' });
  });

  it('排隊中又按了新的：中間那次不送，拿到的是最後那次的結果', async () => {
    const go = hold('expenses', 'insert');
    const first = writeExpense('x3', c(900), { create: true });
    await tick();
    const mid = writeExpense('x3', c(920), { create: true }), last = writeExpense('x3', c(950), { create: true });
    go(); await first;
    expect([(await mid) as object, (await last) as object]).toEqual([expect.objectContaining({ sent: '950a,b' }), expect.objectContaining({ sent: '950a,b' })]);
    expect(state('x3')).toMatchObject({ twd: 950, who: 'ab' });
  });

  it('先按的斷線，後按的照樣存', async () => {
    const go = hold('expenses', 'insert');
    const first = writeExpense('x4', c(900), { create: true }).catch(e => e);
    await tick(); const second = writeExpense('x4', c(900), { create: true });
    go(cut); expect(await first).toBe(cut); await second;
    expect(state('x4')).toMatchObject({ twd: 900, who: 'ab' });
  });

  it('刪除排在存檔後面，不會被救回來', async () => {
    db.exp.set('x5', { id: 'x5', twd: 1 });
    const go = hold('expenses', 'update');
    const edit = writeExpense('x5', c(900));
    await tick(); const del = writeExpense('x5', 'deleted');
    go(); await edit; expect(await del).toBe('deleted');
    expect(db.exp.get('x5')?.deleted_at).toBeTruthy();
  });

  it('沒排隊時內容一樣也要寫：中間可能有別支手機改過', async () => {
    db.exp.set('x6', { id: 'x6', twd: 1 });
    await writeExpense('x6', c(900));
    db.exp.set('x6', { id: 'x6', twd: 1000 });
    await writeExpense('x6', c(900));
    expect(state('x6')).toMatchObject({ twd: 900, who: 'ab' });
  });

  it('先按的一直沒有結果，30 秒後讓後按的先走', async () => {
    vi.useFakeTimers();
    hold('expenses', 'insert');
    const first = writeExpense('x7', c(900), { create: true }).catch(e => e as Error);
    await vi.advanceTimersByTimeAsync(15_000);
    const second = writeExpense('x7', c(950), { create: true });
    await vi.advanceTimersByTimeAsync(15_000);
    expect((await first as Error).message).toContain('Failed to fetch'); await second;
    expect(state('x7')).toMatchObject({ twd: 950, who: 'ab' });
  });
});
