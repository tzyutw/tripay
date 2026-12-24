import { describe, it, expect, vi, afterEach } from 'vitest';
import { clearDraft, draftSaved, loadDraft, newId, saveDraft, snapshot, splitId, worthKeeping } from './expenseDraft';
import type { FormState } from '@/components/ExpenseFormSheet';

const base: FormState = {
  title: '', emoji: '➕', emojiManual: false, date: '2026-03-14', forAmt: '', twdAmt: '', pay: '現金',
  payer: null, kind: 'shared', parts: ['a', 'b', 'c'], single: null, indiv: {}, fillCur: 'TWD',
  partsOpen: false, onSpot: false, sponsor: false, note: '',
};
const M = ['a', 'b', 'c'];
const form = (o: Partial<FormState>): FormState => ({ ...base, ...o });
const put = (o: Partial<FormState>, sent = false) => saveDraft('t', { id: 'x', sent: sent ? snapshot(form(o)) : null, f: form(o) });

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
    expect(loadDraft('t', base, M, [{ id: 'x', expense_splits: [1] }])?.sent).toBeTruthy();
    expect(loadDraft('t', base, M, [{ id: 'x', expense_splits: [1, 2, 3] }])).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('送出後又改過的，就算那筆已經存好也要留著', () => {
    const sent = snapshot(form({ title: '麵', twdAmt: '900' }));
    saveDraft('t', { id: 'x', sent, f: form({ title: '麵', twdAmt: '950' }) });
    draftSaved('t', 'x', sent);
    expect(loadDraft('t', base, M, [{ id: 'x', expense_splits: [1, 2, 3] }])?.f.twdAmt).toBe('950');
  });

  it('存好而且沒改過就清掉；只是把名單打開不算改過', () => {
    saveDraft('t', { id: 'x', sent: snapshot(form({ title: '麵' })), f: form({ title: '麵', partsOpen: true }) });
    draftSaved('t', 'x', snapshot(form({ title: '麵' })));
    expect(localStorage.length).toBe(0);
  });

  it('分帳編號：同一筆同一人永遠相同，換人或換筆就不同，而且是合格的編號', () => {
    const [e1, e2, m1, m2] = [newId(), newId(), newId(), newId()];
    expect(splitId(e1, m1)).toBe(splitId(e1, m1));
    expect(new Set([splitId(e1, m1), splitId(e1, m2), splitId(e2, m1), splitId(e2, m2)]).size).toBe(4);
    expect(splitId(e1, m1)).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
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
