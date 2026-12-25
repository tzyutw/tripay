/* 最近的變動、改到同一筆：把資料庫的列翻成人話 */
import { describe, expect, it } from 'vitest';
import { describeChanges, whenText } from './tripLog';
import { amountOf, diffFacts, facts, nameOfMember, type FactsCtx, type Row } from './expenseFacts';
import type { AuditRow } from './admin/audit';

const NAMES: Record<string, string> = { a: 'Rozi', b: '小美', c: '丁丁' };
const ctx: FactsCtx = { currency: 'KRW', members: ['a', 'b', 'c'], name: id => NAMES[id] ?? '移除的成員' };
const base: Row = { title: '計程車', twd_amount: 320, foreign_amount: null, expense_date: '2026-03-16', payer_member_id: 'a', settled_on_spot: false,
  payment_method: 'cash', payment_label: null, category_emoji: '🚕', is_sponsor: false, note: null, expense_type: 'shared', individual_member_id: null,
  split_fill_currency: 'TWD', deleted_at: null, twd_from_rate: false };
const sp = (ids: string[], amt: (number | null)[] = []) => ids.map((member_id, i) => ({ member_id, is_participating: true, split_amount: amt[i] ?? null, split_amount_foreign: null }));
let n = 0;
const row = (o: Partial<AuditRow>): AuditRow => ({ id: ++n, at: '2026-03-16T10:00:00Z', actor: 'u1', table_name: 'expenses', op: 'UPDATE', row_id: 'e1', trip_id: 't', expense_id: 'e1', old_row: null, new_row: null, ...o } as AuditRow);
const up = (o: Row, z: Row, x: Partial<AuditRow> = {}) => row({ old_row: { ...base, ...o } as never, new_row: { ...base, ...z } as never, ...x });
const log = (rows: AuditRow[], gone: string[] = []) => describeChanges(rows, gone, ctx, () => null);

describe('比兩份差在哪裡', () => {
  const d = (x: Row, y: Row, s: Row[] = sp(['a', 'b', 'c']), t: Row[] = s) => diffFacts(facts({ ...base, ...x }, s, ctx), facts({ ...base, ...y }, t, ctx));
  it('一樣就沒有', () => expect(d({}, { version: 9, updated_at: 'x', exchange_rate: 1 })).toEqual([]));
  it('金額、付錢的人', () => expect(d({}, { twd_amount: 350, payer_member_id: 'b' })).toEqual([{ field: '台幣', a: '$ 320', b: '$ 350' }, { field: '付錢', a: 'Rozi', b: '小美' }]));
  it('人數一樣、人不一樣，要看得出來', () => expect(d({}, {}, sp(['a', 'b']), sp(['c', 'a']))).toEqual([{ field: '分給', a: '一起分 · Rozi、小美', b: '一起分 · Rozi、丁丁' }]));
  it('排的順序不同不算改', () => expect(d({}, {}, sp(['a', 'b']), sp(['b', 'a']))).toEqual([]));
  it('各付各的只列金額不同的人', () => expect(d({ expense_type: 'individual' }, { expense_type: 'individual' }, sp(['a', 'b'], [100, 200]), sp(['a', 'b'], [100, 250]))).toEqual([{ field: '小美', a: '$ 200', b: '$ 250' }]));
  it('舊帳的付款代號跟名稱是同一件事', () => expect(d({ payment_method: 'credit_card' }, { payment_method: 'credit_card', payment_label: 'credit_card' })).toEqual([]));
  it('同名的兩個人：付款人、各付各的金額換了都要看得出來', () => {
    const name = nameOfMember([{ id: 'a', name: '小美', emoji: '🐱' }, { id: 'b', name: '小美', emoji: '🐶' }, { id: 'c', name: '丁丁' }]);
    expect([name('a'), name('b'), name('c'), name('x')]).toEqual(['小美（🐱）', '小美（🐶）', '丁丁', '移除的成員']);
    const f = (r: Row, amt: number[]) => facts({ ...base, expense_type: 'individual', ...r }, sp(['a', 'b'], amt), { ...ctx, name });
    expect(diffFacts(f({}, [200, 300]), f({ payer_member_id: 'b' }, [50, 300])).map(d => d.field)).toEqual(['付錢', '小美（🐱）']);
    const same = nameOfMember([{ id: 'a', name: '小美' }, { id: 'b', name: '小美' }]);
    expect(same('a')).not.toBe(same('b'));
  });
  it('沒填跟 0 不一樣', () => expect(d({ twd_amount: null }, { twd_amount: 0 })).toEqual([{ field: '台幣', a: '還沒填', b: '$ 0' }]));
  it('只有外幣就寫外幣', () => expect(amountOf({ ...base, twd_amount: null, foreign_amount: 12000 }, 'KRW')).toBe('₩ 12,000'));
});

describe('最近的變動', () => {
  it('一次存檔合成一則，由新到舊', () => {
    const L = log([row({ op: 'INSERT', new_row: base as never }), row({ op: 'INSERT', table_name: 'expense_splits', row_id: 's1', new_row: sp(['a'])[0] as never }),
      up({}, { twd_amount: 350 }, { at: '2026-03-16T11:00:00Z', actor: 'u2' })]);
    expect(L.map(e => [e.kind, e.actor, e.amount])).toEqual([['edit', 'u2', '$ 350'], ['new', 'u1', '$ 320']]);
    expect(L[0].changes).toEqual([{ field: '台幣', a: '$ 320', b: '$ 350' }]);
  });
  it('只動分帳也看得到', () => {
    const at = '2026-03-16T12:00:00Z', del = sp(['a', 'b', 'c']).map(s => row({ at, table_name: 'expense_splits', op: 'DELETE', old_row: s as never })), ins = sp(['a', 'b']).map(s => row({ at, table_name: 'expense_splits', op: 'INSERT', new_row: s as never }));
    expect(log([up({ version: 1 }, { version: 2 }, { at }), ...del, ...ins])[0].changes).toEqual([{ field: '分給', a: '一起分 · 3 人', b: '一起分 · Rozi、小美' }]);
  });
  it('以前分三步寫的，差一兩秒也併成一則', () => {
    const del = sp(['a', 'b', 'c']).map(s => row({ at: '2026-03-16T12:00:01Z', table_name: 'expense_splits', op: 'DELETE', old_row: s as never })), ins = sp(['a', 'b']).map(s => row({ at: '2026-03-16T12:00:02Z', table_name: 'expense_splits', op: 'INSERT', new_row: s as never }));
    const L = log([up({}, { twd_amount: 1 }, { at: '2026-03-16T12:00:00Z' }), ...del, ...ins]);
    expect(L).toHaveLength(1);
    expect(L[0].changes.map(c => c.field)).toEqual(['台幣', '分給']);
  });
  it('看得到的都沒變就不列', () => expect(log([up({ version: 1 }, { version: 2 })])).toEqual([]));
  it('只有最後一次刪、而且現在還是刪掉的，才能還原', () => {
    const gone = (at: string, back = false) => up({ deleted_at: back ? at : null }, { deleted_at: back ? null : at }, { at });
    const rows = [gone('2026-03-16T10:00:00Z'), gone('2026-03-16T10:01:00Z', true), gone('2026-03-16T10:02:00Z')];
    expect(log(rows, ['e1']).map(e => [e.kind, e.restorable])).toEqual([['del', true], ['back', false], ['del', false]]);
    expect(log(rows, []).some(e => e.restorable)).toBe(false);
  });
  it('刪掉馬上還原，兩則都在', () => {
    expect(log([up({}, { deleted_at: 'x' }), up({ deleted_at: 'x' }, {}, { at: '2026-03-16T10:00:01Z' })]).map(e => e.kind)).toEqual(['back', 'del']);
  });
  it('設匯率補算很多筆，收成一則', () => {
    const L = log(['e1', 'e2', 'e3'].map(id => up({ twd_amount: null }, { twd_amount: 5, twd_from_rate: true }, { expense_id: id, row_id: id })));
    expect(L.map(e => [e.kind, e.count])).toEqual([['rate', 3]]);
  });
  it('時間', () => {
    const now = new Date(2026, 11, 25, 9, 0).getTime();
    expect([0, 5, 120, 60 * 24 * 400].map(m => whenText(new Date(now - m * 60_000).toISOString(), now))).toEqual(['剛剛', '5 分鐘前', '今天 07:00', '2025/11/20 09:00']);
  });
});
