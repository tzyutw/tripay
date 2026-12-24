import { describe, it, expect, vi, afterEach } from 'vitest';
import { clearDraft, loadDraft, newId, saveDraft, worthKeeping } from './expenseDraft';
import type { FormState } from '@/components/ExpenseFormSheet';

const base: FormState = {
  title: '', emoji: '➕', emojiManual: false, date: '2026-03-14', forAmt: '', twdAmt: '', pay: '現金',
  payer: null, kind: 'shared', parts: ['a', 'b', 'c'], single: null, indiv: {}, fillCur: 'TWD',
  partsOpen: false, onSpot: false, sponsor: false, note: '',
};
const M = ['a', 'b', 'c'];
const form = (o: Partial<FormState>): FormState => ({ ...base, ...o });
const put = (o: Partial<FormState>, sent = false) => saveDraft('t', { id: 'x', sent, f: form(o) });

describe('記一筆的草稿', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('只選了付款人不算有東西，打了品名、金額、備註或各自金額才留', () => {
    expect(worthKeeping(form({ payer: 'a' }))).toBe(false);
    for (const o of [{ title: '麵' }, { twdAmt: '9' }, { forAmt: '9' }, { note: '記' }, { indiv: { a: '9' } }])
      expect(worthKeeping(form(o)), JSON.stringify(o)).toBe(true);
  });

  it('一趟一份，別趟看不到', () => {
    put({ title: '麵' });
    expect(loadDraft('t', base, M, [])?.f.title).toBe('麵');
    expect(loadDraft('t2', base, M, [])).toBeNull();
  });

  it('中途被移除的成員要拿掉', () => {
    put({ title: '麵', payer: 'c', kind: 'single', single: 'c' });
    const f = loadDraft('t', base, ['a', 'b'], [])!.f;
    expect([f.payer, f.kind, f.single, f.parts]).toEqual([null, 'shared', null, ['a', 'b']]);
  });

  it('送出過而且清單上已經有了 → 不再拿出來；分帳沒存齊的留著補', () => {
    put({ title: '麵' }, true);
    expect(loadDraft('t', base, M, [{ id: 'x', expense_splits: [1] }])?.sent).toBe(true);
    expect(loadDraft('t', base, M, [{ id: 'x', expense_splits: [1, 2, 3] }])).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('慢送成功的那一次，不可以清掉後來新打的', () => {
    put({ title: '新的' });
    clearDraft('t', '舊的編號');
    expect(loadDraft('t', base, M, [])?.f.title).toBe('新的');
  });

  it('舊手機沒有 randomUUID 也產得出合格的編號', () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array<ArrayBuffer>) => real.getRandomValues(a) });
    expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
