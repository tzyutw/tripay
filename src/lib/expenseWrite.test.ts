import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/* 小後端：跟資料庫的 save_expense／delete_expense 一樣，一次寫完，晚到的（次數比較小）不算。
   `gate` 可以讓某一次寫入晚點才到 */
const db = vi.hoisted(() => ({
  exp: new Map<string, Record<string, unknown>>(), splits: new Map<string, Record<string, unknown>[]>(),
  seq: new Map<string, number>(), sent: [] as Record<string, unknown>[],
  gate: null as null | ((fn: string) => Promise<void> | undefined),
}));
vi.mock('@/lib/supabaseClient', () => ({
  supabase: { rpc: (fn: string, a: Record<string, never>) => {
    const run = async () => {
      db.sent.push(a);
      await db.gate?.(fn);
      const id = a.p_id as string, k = `${id}${a.p_writer as string}`, was = db.seq.get(k) ?? 0;
      if ((a.p_seq as number) < was) return { data: { status: 'stale', seq: was }, error: null };
      if (!db.exp.has(id) && !a.p_create) return { data: null, error: new Error('expense_not_found') };
      if (fn === 'delete_expense') db.exp.set(id, { ...db.exp.get(id), deleted_at: 'x' });
      else {
        const now = db.exp.get(id);
        if (now && a.p_version != null && a.p_version !== now.version) return { data: { status: now.deleted_at ? 'deleted' : 'conflict', version: now.version, current: now }, error: null };
        if (now?.deleted_at && !a.p_create) return { data: { status: 'deleted' }, error: null };
        db.exp.set(id, { ...db.exp.get(id), ...(a.p_row as object), deleted_at: null }); db.splits.set(id, a.p_splits);
      }
      db.seq.set(k, a.p_seq);
      return { data: { status: 'saved' }, error: null };
    };
    const q = { abortSignal: () => q, then: (x: never, y: never) => run().then(x, y) };
    return q;
  } },
}));
import { ExpenseClash, writeExpense } from './expenseWrite';

const c = (twd: number, who: string[] = ['a', 'b']) =>
  ({ rows: async () => ({ row: { twd }, splitRows: who.map(m => ({ member_id: m })) }), sent: `${twd}${who}` });
const state = (id: string) => ({ ...db.exp.get(id), who: (db.splits.get(id) ?? []).map(s => s.member_id).sort().join('') });
/** 下一次碰到這個動作時卡住，回傳放行（或讓它斷線）的函式 */
function hold(fn: string) {
  let end: (e?: Error) => void = () => {}, used = false;
  const p = new Promise<void>((ok, no) => { end = e => e ? no(e) : ok(); });
  db.gate = f => !used && f === fn ? (used = true, p) : undefined;
  return end;
}
const tick = () => new Promise(r => setTimeout(r));
const cut = new Error('斷線');

describe('寫一筆消費：重按、改過、晚到', () => {
  beforeEach(() => { db.exp.clear(); db.splits.clear(); db.seq.clear(); db.sent.length = 0; db.gate = null; });
  afterEach(() => vi.useRealTimers());

  it('同樣內容重按：前一次存好了就不再寫一次', async () => {
    const go = hold('save_expense');
    const first = writeExpense('x1', c(900), { create: true });
    await tick(); const second = writeExpense('x1', c(900), { create: true });
    const gate = db.gate!; let writes = 0;
    db.gate = f => { writes++; return gate(f); };
    go(); await first; await second;
    expect(writes).toBe(0);
    expect(state('x1')).toMatchObject({ twd: 900, who: 'ab' });
  });

  it('先按的還在路上就改內容再按：以後按的為準，人也不會混在一起', async () => {
    const go = hold('save_expense');
    const first = writeExpense('x2', c(900, ['a']), { create: true });
    await tick(); const second = writeExpense('x2', c(950, ['b']), { create: true });
    go(); await first; await second;
    expect(state('x2')).toMatchObject({ twd: 950, who: 'b' });
  });

  it('排隊中又按了新的：中間那次不送，拿到的是最後那次的結果', async () => {
    const go = hold('save_expense');
    const first = writeExpense('x3', c(900), { create: true });
    await tick();
    const mid = writeExpense('x3', c(920), { create: true }), last = writeExpense('x3', c(950), { create: true });
    go(); await first;
    expect([(await mid) as object, (await last) as object]).toEqual([expect.objectContaining({ sent: '950a,b' }), expect.objectContaining({ sent: '950a,b' })]);
    expect(state('x3')).toMatchObject({ twd: 950, who: 'ab' });
  });

  it('先按的斷線，後按的照樣存', async () => {
    const go = hold('save_expense');
    const first = writeExpense('x4', c(900), { create: true }).catch(e => e);
    await tick(); const second = writeExpense('x4', c(900), { create: true });
    go(cut); expect(await first).toBe(cut); await second;
    expect(state('x4')).toMatchObject({ twd: 900, who: 'ab' });
  });

  it('刪除排在存檔後面，不會被救回來', async () => {
    db.exp.set('x5', { id: 'x5', twd: 1 });
    const go = hold('save_expense');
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
    hold('save_expense');
    const first = writeExpense('x7', c(900), { create: true }).catch(e => e as Error);
    await vi.advanceTimersByTimeAsync(15_000);
    const second = writeExpense('x7', c(950), { create: true });
    await vi.advanceTimersByTimeAsync(15_000);
    expect((await first as Error).message).toContain('Failed to fetch'); await second;
    expect(state('x7')).toMatchObject({ twd: 950, who: 'ab' });
  });

  it('放棄的那次後來才到：不會蓋掉後按的', async () => {
    vi.useFakeTimers();
    const go = hold('save_expense');
    const first = writeExpense('x8', c(900, ['a']), { create: true }).catch(e => e as Error);
    await vi.advanceTimersByTimeAsync(30_000); await first;
    await writeExpense('x8', c(950, ['b']), { create: true });
    go(); await vi.advanceTimersByTimeAsync(10);
    expect(state('x8')).toMatchObject({ twd: 950, who: 'b' });
  });

  it('消費和分帳同一次送出，次數一次比一次大，認得是同一支手機', async () => {
    await writeExpense('x9', c(900), { create: true }); await writeExpense('x9', c(950)); await writeExpense('x9', 'deleted');
    expect(db.sent).toHaveLength(3);
    expect(db.sent[0]).toMatchObject({ p_create: true, p_row: { twd: 900 }, p_splits: [{ member_id: 'a' }, { member_id: 'b' }] });
    const seq = db.sent.map(a => a.p_seq as number);
    expect(seq[0] < seq[1] && seq[1] < seq[2]).toBe(true);
    expect(new Set(db.sent.map(a => a.p_writer)).size).toBe(1);
  });

  it('改一筆別支手機已經刪掉的：說沒存成功，不假裝存好', async () => {
    db.exp.set('y1', { id: 'y1', twd: 1, deleted_at: 'x' });
    await expect(writeExpense('y1', c(900))).rejects.toThrow('沒有生效');
    expect(db.exp.get('y1')).toMatchObject({ twd: 1, deleted_at: 'x' });
  });

  it('打開之後別人改過：不寫，把現在那一份交出來；帶著新的版本再存就過', async () => {
    db.exp.set('y3', { id: 'y3', twd: 5, version: 2 });
    const e = await writeExpense('y3', { ...c(900), version: 1 }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ExpenseClash);
    expect(e).toMatchObject({ kind: 'conflict', current: { twd: 5, version: 2 } });
    expect(state('y3')).toMatchObject({ twd: 5 });
    await writeExpense('y3', { ...c(900), version: 2 });
    expect(state('y3')).toMatchObject({ twd: 900 });
  });
  it('沒給版本就不送版本', async () => {
    await writeExpense('y4', c(900), { create: true });
    expect(db.sent[0]).not.toHaveProperty('p_version');
  });

  it('手機時間曾經調快又調回來：照樣存得進去', async () => {
    await writeExpense('y2', c(900), { create: true });
    const k = [...db.seq.keys()].find(x => x.startsWith('y2'))!;
    db.seq.set(k, Date.now() + 86_400_000);
    await writeExpense('y2', c(950));
    expect(state('y2')).toMatchObject({ twd: 950 });
  });
});
