/* 記一筆的代購：表單怎麼變成要存的資料、什麼時候擋下來 */
import { describe, expect, it } from 'vitest';
import { blankItem, dropHidden, renewIds, fromProxies, proxyError, proxyRows, togglePerson, withProxy, NO_PROXY, type ProxyDraft, type ProxyForm } from './proxyForm';
import { buildRows, type FormState } from '@/components/ExpenseFormSheet';
import { loadDraft, saveDraft, worthKeeping } from './expenseDraft';
import type { ExpenseWithSplits, TripWithMembers } from '@/types/database';

const members = ['a', 'b', 'c'].map((id, i) => ({ id, name: id, emoji: '', sort_order: i }));
const trip = { id: 't', currency: 'JPY', trip_members: members } as unknown as TripWithMembers;
const it1 = (o: Partial<ProxyDraft> = {}): ProxyDraft => ({ ...blankItem(), ...o });
const ming = { kind: 'person' as const, id: 'p1', name: '阿明', emoji: '' };
const form = (px: Partial<ProxyForm>, o: Partial<FormState> = {}): FormState => ({
  title: '百貨', cat: '🛍️', catManual: false, date: '2026-03-14', forAmt: '10,000', twdAmt: '2,100', forPending: false, twdPending: false, pay: '現金',
  payer: 'a', kind: 'shared', parts: ['a', 'b', 'c'], single: null, indiv: {}, fillCur: 'TWD', indivAlt: {}, indivOwn: false, indivAltOwn: false,
  partsOpen: false, onSpot: false, sponsor: false, note: '', px: { ...NO_PROXY, on: true, ...px }, ...o } as FormState);

describe('代購要存的資料', () => {
  it('沒開代購就沒有件，分帳方式不變', () => {
    const f = form({ on: false });
    expect(proxyRows(f, 'JPY')).toEqual([]);
    expect(withProxy(f)).toBe(f);
  });
  it('幫誰、金額都空的也存得進去：一件都沒點就先記一件，重送是同一件', () => {
    const f = form({ spare: 's1' });
    expect(proxyError(f, 'JPY', 2100)).toBe('');
    expect(proxyRows(f, 'JPY')).toEqual(proxyRows(f, 'JPY'));
    expect(proxyRows(f, 'JPY')).toEqual([{ id: 's1', cash: false, buyer_member_id: null, for_member_id: null, outside: false, amount_foreign: null, amount_twd: null }]);
  });
  it('有外幣的行程存外幣，台幣行程存台幣', () => {
    const f = form({ items: [it1({ who: ming, amt: '3,000' })] });
    expect(proxyRows(f, 'JPY')[0]).toMatchObject({ person_id: 'p1', outside: true, amount_foreign: 3000, amount_twd: null });
    expect(proxyRows(f, 'TWD')[0]).toMatchObject({ amount_foreign: null, amount_twd: 3000 });
  });
  it('剩下的算付款人自己的：消費那一列跟著變', () => {
    const own = buildRows(form({ rest: 'own', items: [it1({ who: ming, amt: '3,000' })] }), trip, members as never, { tripId: 't' });
    expect(own.row).toMatchObject({ expense_type: 'shared', individual_member_id: 'a', twd_amount: 2100, settled_on_spot: false });
    const all = buildRows(form({ rest: 'all', items: [it1({ who: ming, amt: '3,000' })] }, { onSpot: true }), trip, members as never, { tripId: 't' });
    expect(all.row).toMatchObject({ expense_type: 'shared', individual_member_id: null, settled_on_spot: false });
    expect(all.splitRows.filter(s => s.is_participating)).toHaveLength(3);
  });
  it('台幣還沒填就是還沒填，不寫成估計值', () => {
    const r = buildRows(form({ items: [it1({ who: ming, amt: '3,000' })] }, { twdAmt: '' }), trip, members as never, { tripId: 't' });
    expect(r.row).toMatchObject({ foreign_amount: 10000, twd_amount: null, twd_pending: true });
  });
  it('換付款人再換回來，件不變；換成幫忙買的那位時就是付款人自己幫的', () => {
    const f = form({ items: [it1({ who: ming, by: 'b', amt: '3,000' }), it1({ who: { kind: 'member', id: 'c' } })] });
    const was = proxyRows(f, 'JPY'), b = { ...f, payer: 'b' };
    expect(was[0].buyer_member_id).toBe('b');
    expect(proxyRows(b, 'JPY')[0].buyer_member_id).toBeNull();
    expect(proxyRows({ ...b, payer: 'a' }, 'JPY')).toEqual(was);
  });
  it('存好再打開，跟原本一樣；看不到名字的照樣留著', () => {
    const e = { individual_member_id: 'a', expense_proxy_items: [
      { id: 'i2', sort_order: 1, buyer_member_id: 'b', for_member_id: null, outside: true, amount_foreign: 500, amount_twd: null, cash: true, expense_proxy_names: null },
      { id: 'i1', sort_order: 0, buyer_member_id: null, for_member_id: null, outside: true, amount_foreign: 3000, amount_twd: null, cash: false, expense_proxy_names: { person_id: 'p1', name: '阿明', emoji: '', typed_by: null } }] } as unknown as ExpenseWithSplits;
    const px = fromProxies(e, 'JPY');
    expect(px.items.map(i => [i.id, i.who?.kind, i.by, i.amt, i.cash])).toEqual([['i1', 'person', null, '3,000', false], ['i2', 'hidden', 'b', '500', true]]);
    const L = proxyRows(form(px), 'JPY');
    expect(L[1]).toMatchObject({ id: 'i2', outside: true, amount_foreign: 500, cash: true });
    expect('person_id' in L[1], '看不到名字的不能亂送是誰').toBe(false);
  });
});

describe('什麼時候擋', () => {
  it('加起來超過整筆就擋，剛好就放行', () => {
    const f = (a: string, b: string) => form({ items: [it1({ who: ming, amt: a }), it1({ amt: b })] });
    expect(proxyError(f('6,000', '4,001'), 'JPY', 2100)).toBe('幫人買的加起來比這筆還多，改一下金額。');
    expect(proxyError(f('6,000', '4,000'), 'JPY', 2100)).toBe('');
  });
  it('填了代購金額、外幣總額空著：先填外幣', () => {
    expect(proxyError(form({ items: [it1({ amt: '100' })] }, { forAmt: '' }), 'JPY', 2100)).toBe('代購要分給誰多少是用日圓算的，先填日圓。');
  });
  it('有一件別人幫的還不知道多少，自己那幾件要先填', () => {
    const L = [it1({ who: ming }), it1({ by: 'b' })];
    expect(proxyError(form({ items: L }), 'JPY', 2100)).toContain('你幫買的那幾件要先填金額');
    expect(proxyError(form({ items: [{ ...L[0], amt: '100' }, L[1]] }), 'JPY', 2100)).toBe('');
    expect(proxyError(form({ items: [L[1]] }), 'JPY', 2100)).toBe('');
  });
});

describe('點人', () => {
  it('先填進還沒填的那一件，再點一次拿掉', () => {
    const blank = it1({ amt: '500' }), one = togglePerson({ on: true, rest: 'own', items: [blank] }, ming);
    expect(one.items).toEqual([{ ...blank, who: ming }]);
    expect(togglePerson(one, { kind: 'member', id: 'b' }).items).toHaveLength(2);
    expect(togglePerson(one, ming).items).toEqual([]);
  });
  it('打到一半的代購會留著，下次打開還在', () => {
    const f = form({ items: [it1({ who: { ...ming, fresh: true }, amt: '3,000' })] }, { title: '', forAmt: '', twdAmt: '' });
    expect(worthKeeping(f)).toBe(true);
    saveDraft('t', { id: 'x', sent: null, f });
    expect(loadDraft('t', form({ on: false }), ['a', 'b', 'c'], [])?.f.px).toEqual(f.px);
  });
});

describe('審查抓到的', () => {
  it('填 0 等於沒填，不能繞過「你幫買的要先填金額」', () => {
    expect(proxyError(form({ items: [it1({ who: ming }), it1({ by: 'b', amt: '0' })] }), 'JPY', 2100)).toContain('要先填金額');
  });
  it('行程改過幣別：照比例換；少一邊換不了就原樣留著，不當成新幣別', () => {
    const e = { foreign_amount: 10000, twd_amount: 2000, expense_proxy_items: [{ id: 'x', sort_order: 0, buyer_member_id: null, for_member_id: null, outside: false, amount_foreign: null, amount_twd: 500, cash: false }] } as unknown as ExpenseWithSplits;
    expect(fromProxies(e, 'JPY').items[0].amt).toBe('2,500');
    const px = fromProxies({ ...e, foreign_amount: null }, 'JPY');
    expect(proxyRows(form(px, { forAmt: '', twdAmt: '2,000' }), 'JPY')[0]).toMatchObject({ amount_foreign: null, amount_twd: 500 });
    expect(proxyRows(form(px, { forAmt: '10,000', twdAmt: '2,000' }), 'JPY')[0], '補了總額也還是那 500 台幣').toMatchObject({ amount_foreign: null, amount_twd: 500 });
    expect(proxyRows(form(fromProxies(e, 'JPY'), { forAmt: '12,000' }), 'JPY')[0], '打開時換好就固定，改總額不會跟著變').toMatchObject({ amount_foreign: 2500, amount_twd: null });
  });
  it('換成新的一筆時件的編號全換；看不到名字又不在了的，改成還沒填幫誰', () => {
    const f = form({ spare: 's', items: [it1({ id: 'h', who: { kind: 'hidden' }, amt: '100' }), it1({ who: ming })] }), g = renewIds(f);
    expect(g.px!.items.map(i => i.id).filter(id => f.px!.items.some(i => i.id === id))).toEqual([]);
    expect(g.px!.spare).not.toBe('s');
    expect(proxyRows(dropHidden(f, []), 'JPY')[0]).toMatchObject({ outside: false, amount_foreign: 100 });
    expect(proxyRows(dropHidden(f, [{ id: 'h', outside: false } as never]), 'JPY')[0], '對方改成自己要的').toMatchObject({ outside: false });
    expect(proxyRows(dropHidden(f, [{ id: 'h', outside: true } as never]), 'JPY')[0]).toMatchObject({ outside: true });
  });
  it('外幣整數的件存檔前四捨五入', () => expect(proxyRows(form({ items: [it1({ amt: '150.6' })] }), 'JPY')[0].amount_foreign).toBe(151));
});
