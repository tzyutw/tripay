/* S-09 卡片管理。寫入一律看樁裡的資料真的變成什麼，不只看畫面。 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { render } from '@/test/utils';
import { bootStub, rows, setFail, stub, writes, knowSelf } from '@/test/stubSupabase';
import { periodFor } from '@/lib/statement';

vi.mock('@/lib/supabaseClient', () => ({ get supabase() { return stub(); } }));
import { MSG_REHOME_HALF, MSG_REHOME_ROW } from '@/lib/messages';
import { openStatement } from '@/lib/cards';
import type { Card, Person } from '@/types/database';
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

beforeEach(() => { localStorage.clear(); vi.spyOn(console, 'error').mockImplementation(() => {}); });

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
  it('結算過的月份整個不動：不搬出也不搬進，存完要說', async () => {
    await show('p2=1', () => { rows().trips.find(t => t.end_date === '2026-09-15' && t.card_id === 'c-main')!.status = 'settled'; });
    const before = bills()['2026-09'];
    openCard('玉山主卡'); type(/結帳日/, '5'); press('存起來'); await listed();
    expect(bills()['2026-09']).toEqual(before);
    /* 8/15 那筆照 5 號結帳會落到 9 月，但 9 月結算過了，留在 8 月才有人去收 */
    expect(bills()['2026-08'].ids).toEqual(['e-0815']);
    expect(await screen.findByText('存好了。結算過的 1 個月維持原樣')).toBeInTheDocument();
  });
  it('本來就是空的月份留著', async () => {
    await show('p2=1', () => { rows().expenses.find(e => e.id === 'e-costco')!.expense_date = '2026-02-10'; });
    openCard('好市多聯名卡全家共用帳戶'); type(/結帳日/, '20'); press('存起來'); await listed();
    expect(rows().trips.filter(t => t.card_id === 'c-home').map(t => t.end_date).sort()).toEqual(['2026-02-20', '2026-03-20']);
  });

  /** 讓第 n 次寫入斷線（從那一次起都斷），回傳「接回網路」 */
  const cutAt = (n: number) => {
    const db = stub() as unknown as { from: (t: string) => Record<string, unknown> };
    const orig = db.from; let k = 0;
    db.from = t => { const c = orig(t);
      for (const op of ['insert', 'update', 'delete']) { const f = c[op] as (...a: unknown[]) => unknown;
        c[op] = (...a: unknown[]) => { if (++k >= n) throw new Error('Failed to fetch'); return f(...a); }; }
      return c; };
    return { count: () => k, back: () => { db.from = orig; } };
  };
  const shape = () => ({ bills: bills(), owners: rows().trips.filter(t => t.card_id === 'c-main').map(t => `${t.end_date}:${t.owner_member_id !== null}`).sort() });

  it('斷在任何一步，再存一次的結果都跟一次做完一樣；改填別的日子也一樣', async () => {
    const run = async (cut: number | null, second: string) => {
      document.body.innerHTML = ''; localStorage.clear();
      await show('p2=1', () => { rows().expenses.find(e => e.id === 'e-sb')!.expense_date = '2026-06-30'; });
      const who = whoIn();
      if (cut !== null) {
        const net = cutAt(cut);
        openCard('玉山主卡'); type(/結帳日/, '5'); press('存起來');
        await waitFor(() => expect(document.querySelector('.btnrow .btn:last-child:disabled')).toBeNull());
        net.back();
        if (net.count() < cut) return null;                       // 已經超過最後一次寫入，沒有斷到
        expect(rows().cards.find(c => c.id === 'c-main')!.statement_day).toBe(15);
        type(/結帳日/, second); press('存起來'); await listed();
      } else { openCard('玉山主卡'); type(/結帳日/, second); press('存起來'); await listed(); }
      checkMembers(who); expect(whoIn()).toEqual(who);
      expect(localStorage.length).toBe(0);
      return shape();
    };
    for (const second of ['5', '10', '15']) {
      const want = second === '15' ? null : await run(null, second);
      let n = 1;
      for (; ; n++) {
        const got = await run(n, second);
        if (!got) break;
        if (want) expect(got, `斷在第 ${n} 次、再填 ${second}`).toEqual(want);
        else expect(Object.fromEntries(Object.entries(got.bills).map(([k, v]) => [k, v.ids])), `斷在第 ${n} 次、改回 15`).toEqual({
          '2026-08': ['e-0815'], '2026-09': ['e-book', 'e-crf', 'e-gas', 'e-px', 'e-sb'] });
      }
      expect(n).toBeGreaterThan(10);                              // 真的每一步都斷過
    }
  }, 60000);
  it('斷線時說清楚東西還在、怎麼接著做；列表上也看得到還沒做完', async () => {
    await show(); const net = cutAt(4);
    openCard('玉山主卡'); type(/結帳日/, '5'); press('存起來');
    expect(await screen.findByText(MSG_REHOME_HALF)).toBeInTheDocument();
    net.back(); press('取消');
    expect(screen.getByText(MSG_REHOME_ROW)).toBeInTheDocument();
    openCard('玉山主卡'); press('存起來'); await listed();        // 結帳日沒改（15），也要把搬到一半的搬回來
    await waitFor(() => expect(screen.queryByText(MSG_REHOME_ROW)).toBeNull());
  });
});

describe('打開某個月的帳單', () => {
  it('補上主卡人之後，回傳的那份也帶著主卡人，不是只有資料庫裡有', async () => {
    knowSelf();
    const card = rows().cards.find(c => c.id === 'c-main') as unknown as Card;
    const go = () => openStatement(card, '2027-01', rows().cards as unknown as Card[], rows().people as unknown as Person[]);
    const made = await go();
    const inDb = () => rows().trips.find(t => t.id === made.st.id)!;
    expect(made.made).toBe(true);
    expect(made.st.owner_member_id).toBeTruthy();
    expect(made.st.owner_member_id).toBe(inDb().owner_member_id);
    inDb().owner_member_id = null;                      // 上次建到一半就斷線
    const again = await go();
    expect(again.made).toBe(false);
    expect(again.st.owner_member_id).toBe(made.st.owner_member_id);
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
