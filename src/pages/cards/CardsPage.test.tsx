/* S-09 卡片管理。寫入一律看樁裡的資料真的變成什麼，不只看畫面。 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { render } from '@/test/utils';
import { bootStub, rows, setFail, stub, writes } from '@/test/stubSupabase';
import { periodFor } from '@/lib/statement';

vi.mock('@/lib/supabaseClient', () => ({ get supabase() { return stub(); } }));
import CardsPage from './CardsPage';

const show = async (q = 'p2=1', prep = () => {}) => {
  await bootStub(q); prep();
  render(<CardsPage />, { route: '/cards' });
  await waitFor(() => expect(document.querySelector('.spin')).toBeNull());
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: RegExp, v: string) => fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value: v } });
const openCard = (nick: string) => fireEvent.click(screen.getByText(nick));
const listed = () => waitFor(() => expect(screen.getByText('卡片管理')).toBeInTheDocument());
const text = () => document.body.textContent ?? '';
const bills = () => Object.fromEntries(rows().trips.filter(t => t.kind === 'statement' && t.card_id === 'c-main').map(t => [
  (t.end_date as string).slice(0, 7), { span: `${t.start_date}～${t.end_date}`, ids: rows().expenses.filter(e => e.trip_id === t.id).map(e => e.id).sort() }]));

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));

/** 每一筆的付款人、只算誰、分給誰都要是「它現在那一份帳單」裡的人，而且還是原來那個人 */
function checkMembers(before: Map<string, string>) {
  const m = new Map(rows().trip_members.map(x => [x.id, x]));
  const p2 = rows().expenses.filter(e => String(e.trip_id) !== 't1');
  expect(p2.length).toBeGreaterThan(0);
  for (const e of p2) {
    const ids = [e.payer_member_id, e.individual_member_id, ...rows().expense_splits.filter(s => s.expense_id === e.id).map(s => s.member_id)].filter(Boolean);
    for (const id of ids) expect(m.get(id)?.trip_id, `${e.id} 指到別份帳單的人`).toBe(e.trip_id);
    expect(ids.map(id => m.get(id)!.person_id).join()).toBe(before.get(e.id as string));
  }
}
const whoIn = () => new Map(rows().expenses.filter(e => e.trip_id !== 't1').map(e => {
  const person = new Map(rows().trip_members.map(x => [x.id, x.person_id]));
  return [e.id as string, [e.payer_member_id, e.individual_member_id, ...rows().expense_splits.filter(s => s.expense_id === e.id).map(s => s.member_id)]
    .filter(Boolean).map(id => person.get(id)).join()];
}));

describe('S-09 列表與表單', () => {
  it('副卡排在自己的主卡底下；沒有末四碼的卡不補任何遮罩', async () => {
    await show();
    const g = [...document.querySelectorAll('.cardgrp')];
    expect(g).toHaveLength(2);
    expect(g[0].querySelectorAll('.subs .rowb:not(.addsub)')).toHaveLength(3);
    expect(g[1].querySelectorAll('.subs .rowb:not(.addsub)')).toHaveLength(0);
    expect(g[0].textContent).toContain('主卡 · 每月 15 號結帳');
    expect(g[1].textContent).toContain('主卡 · 每月月底結帳');
    expect(text()).not.toMatch(/\*{2,}|•{2,}/);
  });
  it('加主卡：結帳日留空＝月底', async () => {
    await show();
    press('加一張主卡'); type(/暱稱/, ' ZZ 主卡 '); press('存起來'); await listed();
    expect(rows().cards.find(c => c.nickname === 'ZZ 主卡')).toMatchObject({
      owner_id: 'u1', is_primary: true, parent_card_id: null, statement_day: 31, last4: null, holder_person_id: 'p-rozi' });
  });
  it('加副卡：掛在那張主卡底下，沒有結帳日可填，一定要選是誰的', async () => {
    await show();
    fireEvent.click(document.querySelectorAll('.addsub')[1]);
    expect(text()).toContain('主卡：好市多聯名卡');
    expect(screen.queryByRole('textbox', { name: /結帳日/ })).toBeNull();
    type(/暱稱/, 'ZZ 副卡'); press('存起來');
    expect(screen.getByRole('alert')).toHaveTextContent('選一下這是誰的卡');
    press(/小魚/); type(/末四碼/, '1234'); press('存起來'); await listed();
    expect(rows().cards.find(c => c.nickname === 'ZZ 副卡')).toMatchObject({
      is_primary: false, parent_card_id: 'c-home', holder_person_id: 'p-yu', last4: '1234' });
  });
  it.each([
    [/結帳日/, '0', '結帳日要在 1 到 31 號之間'], [/結帳日/, '32', '結帳日要在 1 到 31 號之間'], [/結帳日/, 'abc', '結帳日要在 1 到 31 號之間'],
    [/末四碼/, '123', '末四碼要是 4 個數字'], [/末四碼/, '12a4', '末四碼要是 4 個數字'], [/暱稱/, '  ', '幫這張卡取個名字'],
  ])('擋下 %s 填「%s」，一筆都沒寫', async (label, v, msg) => {
    await show(); openCard('玉山主卡'); type(label, v); press('存起來');
    expect(screen.getByRole('alert')).toHaveTextContent(msg);
    expect(writes()).toEqual([]);
  });
  it('只改暱稱：帳單與消費一筆都不動', async () => {
    await show(); openCard('玉山主卡'); type(/暱稱/, 'ZZ'); press('存起來'); await listed();
    expect(writes()).toEqual(['update:cards']);
  });
});

describe('改結帳日，每一筆重新落到月份', () => {
  it('15 號改成 5 號：照新的結帳日分，錢和人都不變，搬空的月份收掉', async () => {
    await show(); const who = whoIn();
    openCard('玉山主卡'); type(/結帳日/, '5'); press('存起來'); await listed();
    for (const [ym, b] of Object.entries(bills())) {
      const e = rows().expenses.filter(x => b.ids.includes(x.id));
      expect(e.every(x => periodFor(5, x.expense_date as string).ym === ym), ym).toBe(true);
      expect(b.span).toBe(`${periodFor(5, `${ym}-01`).start}～${periodFor(5, `${ym}-01`).end}`);
    }
    expect(Object.fromEntries(Object.entries(bills()).map(([k, v]) => [k, v.ids]))).toEqual({
      '2026-09': ['e-0815', 'e-gas', 'e-px', 'e-sb'], '2026-10': ['e-book', 'e-crf'] });
    expect(whoIn()).toEqual(who); checkMembers(who);
    expect(rows().cards.find(c => c.id === 'c-main')!.statement_day).toBe(5);
  });
  it('消費日不在那一期裡的（照銀行帳單放進來的）留在原本月份', async () => {
    await show('p2=1', () => { rows().expenses.find(e => e.id === 'e-px')!.expense_date = '2026-07-30'; });
    openCard('玉山主卡'); type(/結帳日/, '5'); press('存起來'); await listed();
    expect(bills()['2026-09'].ids).toContain('e-px');
  });
  it('已經結算過的月份搬空了也留著', async () => {
    await show('p2=1', () => { rows().trips.find(t => t.end_date === '2026-08-15')!.status = 'settled'; });
    openCard('玉山主卡'); type(/結帳日/, '5'); press('存起來'); await listed();
    expect(bills()['2026-08'].ids).toEqual([]);
  });
  it('做到一半失敗：卡還是舊的結帳日；再存一次就接著做完，結果跟一次做完一樣', async () => {
    await show(); const who = whoIn();
    const from = stub() as unknown as { from: (t: string) => Record<string, unknown> };
    const orig = from.from; let n = 0;
    /* 第 3 次改消費時斷線 */
    from.from = t => { const c = orig(t); const up = c.update as (p: unknown) => unknown;
      if (t === 'expenses') c.update = (p: unknown) => { if (++n === 3) throw new Error('Failed to fetch'); return up(p); };
      return c; };
    openCard('玉山主卡'); type(/結帳日/, '5'); press('存起來');
    await screen.findByText('現在連不上網路');
    expect(rows().cards.find(c => c.id === 'c-main')!.statement_day).toBe(15);
    from.from = orig;
    press('存起來'); await listed();
    expect(Object.fromEntries(Object.entries(bills()).map(([k, v]) => [k, v.ids]))).toEqual({
      '2026-09': ['e-0815', 'e-gas', 'e-px', 'e-sb'], '2026-10': ['e-book', 'e-crf'] });
    checkMembers(who);
  });
});

describe('刪除', () => {
  const openDel = async (nick: string) => { await show(); openCard(nick); press('刪除這張卡'); };
  const sure = () => screen.getByRole('button', { name: '刪除' });
  const confirm = (v: string) => fireEvent.change(screen.getByRole('textbox', { name: '輸入刪除兩個字' }), { target: { value: v } });

  it('主卡：寫出幾個月、幾筆、幾張副卡；沒打「刪除」不能按；刪掉後另一張主卡不受影響', async () => {
    await openDel('玉山主卡');
    const dlg = screen.getByRole('dialog');
    expect(dlg).toHaveTextContent('2 個月的帳單、6 筆消費'); expect(dlg).toHaveTextContent('底下 3 張副卡');
    expect(sure()).toBeDisabled(); confirm('刪'); expect(sure()).toBeDisabled(); confirm('刪除');
    fireEvent.click(sure()); await listed();
    expect(rows().cards.map(c => c.id)).toEqual(['c-home']);
    expect(rows().expenses.filter(e => e.trip_id !== 't1').map(e => e.id)).toEqual(['e-costco']);
  });
  it('副卡：先刪它的消費再刪卡，別張卡的消費都在', async () => {
    await openDel('小美的副卡');
    expect(screen.getByRole('dialog')).toHaveTextContent('這張卡在 1 個月裡的 2 筆消費');
    confirm('刪除'); fireEvent.click(sure()); await listed();
    expect(writes()).toEqual(['delete:expenses', 'delete:cards']);
    expect(rows().expenses.filter(e => e.trip_id !== 't1').map(e => e.id).sort()).toEqual(['e-0815', 'e-book', 'e-costco', 'e-crf', 'e-gas']);
  });
  it('資料庫說成功、其實 0 列：要說刪不掉，不能說刪掉了', async () => {
    await openDel('好市多聯名卡全家共用帳戶'); confirm('刪除');
    rows().cards.splice(rows().cards.findIndex(c => c.id === 'c-home'), 1);
    fireEvent.click(sure());
    await screen.findByText('刪不掉，再試一次');
    expect(text()).not.toContain('刪掉了');
  });
  it('存不進去：說出來，表單還在', async () => {
    await show(); openCard('玉山主卡'); setFail('write'); type(/暱稱/, 'ZZ'); press('存起來');
    await screen.findByText('存不起來，再試一次');
    expect(screen.getByRole('textbox', { name: /暱稱/ })).toHaveValue('ZZ');
  });
});
