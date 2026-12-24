/* 第 1 張單　量測靶端出來的副卡資料對不對，以及樁的新增／修改／刪除是不是真的動到資料。
   樁錯了，後面每一張單的「畫面全對」都是假的。 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fx from './phase2-fixtures.json';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let sb: any;
const boot = async (q: string) => {
  window.history.replaceState(null, '', `/harness.html?${q}`);
  vi.resetModules();
  await import('./installStub');
  sb = (window as unknown as { __SUPABASE_STUB__: unknown }).__SUPABASE_STUB__;
};
const get = async (q: PromiseLike<{ data: unknown; error: unknown }>) => {
  const r = await q; expect(r.error).toBeNull(); return r.data as Record<string, any>[];
};
const statement = async (end: string) =>
  (await get(sb.from('trips').select('*').eq('kind', 'statement'))).find(s => s.end_date === end)!;

describe('?p2=1 的假資料', () => {
  beforeEach(() => boot('screen=s01&p2=1'));

  it('9 月帳單剛好是基準那 5 筆，8/15 那筆在 8 月', async () => {
    const sep = await statement('2026-09-15');
    expect(sep.name).toBe('9 月帳單');
    expect([sep.start_date, sep.end_date]).toEqual(fx.benchmark.period);
    expect(sep.expenses.map((e: any) => e.id).sort()).toEqual([...fx.benchmark.expenseIds].sort());
    expect((await statement('2026-08-15')).expenses.map((e: any) => e.id)).toEqual([fx.benchmark.outsideId]);
  });
  it('結帳日 31 的那張：2 月帳單是 2/1–2/28；3 月是空的', async () => {
    const feb = await statement('2026-02-28');
    expect([feb.start_date, feb.end_date]).toEqual(fx.benchmark.feb31.period);
    expect((await statement('2026-03-31')).expenses).toEqual([]);
  });
  it('成員＝主卡人＋副卡持卡人、同一人兩張卡只算一次，而且都連著通訊錄', async () => {
    const m = (await statement('2026-09-15')).trip_members;
    expect(m.map((x: any) => x.person_id)).toEqual(['p-rozi', 'p-mei', 'p-ming']);
    const e = (await statement('2026-09-15')).expenses.find((x: any) => x.id === 'e-crf');
    expect(e.expense_splits).toHaveLength(3);
    expect(e.payer_member_id).toBe(m[0].id);
  });
  it('人、卡、帳單、成員都能新增與修改，讀回來是新的', async () => {
    await get(sb.from('people').insert({ owner_id: 'u1', name: 'ZZ', emoji: '' }).select());
    const zz = (await get(sb.from('people').select('*').eq('name', 'ZZ')))[0];
    expect(zz.emoji).toBe('');
    expect(await get(sb.from('people').update({ name: 'ZZ2' }).eq('id', zz.id).select())).toHaveLength(1);
    expect(await get(sb.from('people').select('*').eq('name', 'ZZ2'))).toHaveLength(1);
    const { data: c } = await sb.from('cards').insert({ owner_id: 'u1', nickname: 'ZZ 卡', is_primary: true }).select().single();
    expect(c.statement_day).toBe(31);
    const { data: t } = await sb.from('trips').insert({ kind: 'statement', card_id: c.id, start_date: '2026-10-01', end_date: '2026-10-31' }).select().single();
    await get(sb.from('trip_members').insert({ trip_id: t.id, name: 'ZZ', person_id: zz.id }).select());
    expect((await get(sb.from('trips').select('*').eq('id', t.id)))[0].trip_members[0].person_id).toBe(zz.id);
  });
  it('同一張卡同一個月建第二份會被擋（唯一索引 23505），資料不會多一份', async () => {
    const before = (await get(sb.from('trips').select('*'))).length;
    const r = await sb.from('trips').insert({ kind: 'statement', card_id: 'c-main', start_date: '2026-08-16', end_date: '2026-09-15' }).select().single();
    expect(r.error.code).toBe('23505');
    expect((await get(sb.from('trips').select('*'))).length).toBe(before);
  });
  it('刪主卡：副卡、帳單、消費、分帳一起不見，另一張主卡不受影響', async () => {
    expect(await get(sb.from('cards').delete().eq('id', 'c-main').select())).toHaveLength(1);
    expect((await get(sb.from('cards').select('*'))).map(c => c.id)).toEqual(['c-home']);
    const sts = await get(sb.from('trips').select('*').eq('kind', 'statement'));
    expect(new Set(sts.map(s => s.card_id))).toEqual(new Set(['c-home']));
    expect((await get(sb.from('expenses').select('*').in('id', fx.benchmark.expenseIds)))).toEqual([]);
    expect((await get(sb.from('expense_splits').select('*'))).map(s => s.expense_id)).toEqual(['e-costco']);
  });
  it('只刪副卡：消費還在、卡被清空（資料庫真的是這樣，畫面要自己先刪消費）', async () => {
    await get(sb.from('cards').delete().eq('id', 'c-mei').select());
    expect((await get(sb.from('expenses').select('*').eq('id', 'e-px')))[0].card_id).toBeNull();
  });
});

describe('沒帶 ?p2= 的旅遊畫面', () => {
  it('一份帳單、一張卡、一個通訊錄的人都沒有', async () => {
    await boot('screen=s01');
    expect((await get(sb.from('trips').select('*'))).map(t => t.id)).toEqual(['t1']);
    for (const t of ['people', 'cards', 'expense_splits']) expect(await get(sb.from(t).select('*'))).toEqual([]);
    expect((await get(sb.from('expenses').select('*'))).every(e => e.trip_id === 't1')).toBe(true);
  });
});
