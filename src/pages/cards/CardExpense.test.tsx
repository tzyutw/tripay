/* 帳單的「記一筆」：哪張卡、記進哪個月、算誰的；改既有的一筆不會動到沒改的東西 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { cleanup, screen, waitFor, fireEvent } from '@testing-library/react';
import { render } from '@/test/utils';
import { bootStub, rows, stub, knowSelf } from '@/test/stubSupabase';

vi.mock('@/lib/supabaseClient', () => ({ get supabase() { return stub(); } }));
import ExpenseListPage from '@/pages/ExpenseListPage';
import BillsPage from './BillsPage';
import ExpenseFormSheet from '@/components/ExpenseFormSheet';
import type { TripWithMembers } from '@/types/database';
import { draftSaved, snapshot } from '@/lib/expenseDraft';
import { NO_BILL } from '@/lib/cardExpense';
import { billRow, fetchStatements, ymOf } from '@/lib/cards';

const SEP = 'st-c-main-2026-09';
const text = () => (document.body.textContent ?? '').replace(/\s+/g, '');
const btn = (n: string | RegExp) => screen.getByRole('button', { name: n });
const press = (n: string | RegExp) => fireEvent.click(btn(n));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const settle = () => waitFor(() => { expect(document.querySelector('.spin, .animate-spin')).toBeNull(); expect(text().length).toBeGreaterThan(10); });
const go = async (route: string, prep = () => {}) => {
  await bootStub('p2=1'); prep();
  render(<Routes><Route path="/bills" element={<BillsPage />} /><Route path="/trips/:id" element={<ExpenseListPage />} /></Routes>, { route });
  await settle();
};
const form = () => screen.findByText('哪張卡？');
const saved = () => waitFor(() => expect(screen.queryByText('哪張卡？')).toBeNull());
const live = () => rows().expenses.filter(e => !e.deleted_at);
const bills = async () => new Map((await fetchStatements('c-main')).map(s => [ymOf(s), billRow(s)]));
const owes = async (ym: string) => Object.fromEntries((await bills()).get(ym)!.owes.map(o => [o.member.name, o.amount]));
const personOf = (id: unknown) => rows().trip_members.find(m => m.id === id)?.person_id;
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); vi.spyOn(console, 'error').mockImplementation(() => {}); });

const add = async (card: RegExp, date: string, amt = '500') => {
  press(/^記一筆$/); await form(); press(card);
  type('花費', '晴天超市'); type(/台幣/, amt); type('記在', date);
};

describe('新的一筆', () => {
  it.each([['2026-08-15', '2026-08'], ['2026-08-16', '2026-09']])('%s 記進 %s；付款人是主卡人、只算持卡人', async (date, ym) => {
    await go('/bills'); const before = (await owes(ym)).小美 ?? 0;
    await add(/5521/, date);
    expect(text()).toContain(`記在${+ym.slice(5)}月帳單`);
    press('記下來'); await saved();
    const e = live().find(x => x.title === '晴天超市')!;
    expect(e).toMatchObject({ trip_id: `st-c-main-${ym}`, card_id: 'c-mei', twd_amount: 500, twd_pending: false, foreign_amount: null, is_sponsor: false, settled_on_spot: false, expense_type: 'shared', payment_method: 'credit_card' });
    expect([personOf(e.payer_member_id), personOf(e.individual_member_id)]).toEqual(['p-rozi', 'p-mei']);
    expect(rows().expense_splits.filter(s => s.expense_id === e.id).map(s => personOf(s.member_id))).toEqual(['p-mei']);
    expect((await owes(ym)).小美).toBe(before + 500);
  });
  it('那個月還沒有帳單：自動建一份，下個月不用自己開', async () => {
    await go('/bills'); const n = rows().trips.length;
    await add(/5521/, '2026-11-20'); expect(text()).toContain('記在12月帳單');
    press('記下來'); await saved();
    expect(rows().trips).toHaveLength(n + 1);
    expect(await owes('2026-12')).toEqual({ 小美: 500 });
  });
  /* 帳單、成員、主卡人，第 4 次是消費＋分帳一起（024 之後沒有第 5 次） */
  it.each([1, 2, 3, 4].flatMap(n => [[n, false], [n, true]] as [number, boolean][]))('斷在第 %i 次寫入（寫進去了但沒收到回應：%s），再按一次只會有一筆、一份帳單', async (n, lost) => {
    await go('/bills', knowSelf); const bills0 = rows().trips.length;
    await add(/5521/, '2026-11-20');
    type Call = (...a: unknown[]) => unknown;
    const db = stub() as unknown as { from: (t: string) => Record<string, Call>; rpc: Call }, { from, rpc } = db;
    let k = 0, cut = false;
    const drop = (f: Call): Call => (...a) => {
      if (++k !== n) return f(...a);
      cut = true;
      if (!lost) throw new Error('Failed to fetch');
      const r = f(...a) as Promise<unknown>, th = r.then.bind(r);
      r.then = ((ok: never, no: never) => th(() => { throw new Error('Failed to fetch'); }).then(ok, no)) as never;
      return r;
    };
    db.from = t => {
      const c = from(t);
      for (const op of ['insert', 'update', 'upsert']) c[op] = drop(c[op].bind(c));
      return c;
    };
    db.rpc = drop(rpc);
    press('記下來'); await waitFor(() => expect(cut).toBe(true));
    /* 有的步驟回應丟了，會自己重查接著做完，表單直接關掉 */
    await waitFor(() => { const b = screen.queryByRole('button', { name: '記下來' }); if (b) expect(b).toBeEnabled(); expect(screen.queryByText('存檔中…')).toBeNull(); });
    db.from = from; db.rpc = rpc;
    if (screen.queryByRole('button', { name: '記下來' })) press('記下來');
    await saved();
    expect(rows().trips).toHaveLength(bills0 + 1);
    expect(live().filter(e => e.title === '晴天超市')).toHaveLength(1);
    expect(await owes('2026-12')).toEqual({ 小美: 500 });
  });
  it('不用還：算進帳單，不算他要還的；取消後回到算持卡人的', async () => {
    await go('/bills'); const before = await owes('2026-09'), total = (await bills()).get('2026-09')!.total;
    await add(/5521/, '2026-09-01'); press('不用還');
    expect(text()).not.toContain('分帳方式');
    press('不用還'); expect(btn(/^小美$|小美$/)).toHaveClass('on');
    press('不用還'); press('記下來'); await saved();
    expect(await owes('2026-09')).toEqual(before);
    expect((await bills()).get('2026-09')!.total).toBe(total + 500);
  });
  it('一起分：各出一半', async () => {
    await go('/bills'); const before = await owes('2026-09');
    await add(/5521/, '2026-09-01', '600'); fireEvent.click(screen.getByRole('tab', { name: '一起分' })); press('記下來'); await saved();
    expect(await owes('2026-09')).toEqual({ 小美: before.小美 + 200, 小明: before.小明 + 200 });
  });
  it('結算過的月份先提醒', async () => {
    await go('/bills', () => { rows().trips.find(t => t.id === SEP)!.status = 'settled'; });
    await add(/5521/, '2026-09-01');
    await waitFor(() => expect(text()).toContain('9月帳單已經結算過了'));
  });
  it('看不到旅遊才有的欄位；旅遊的記一筆沒有「哪張卡」', async () => {
    await go(`/trips/${SEP}`); press(/^記一筆$/); await form();
    for (const w of ['誰付的', '怎麼付的', '當場就清了', '贊助', '填一邊']) expect(text()).not.toContain(w);
    expect(screen.queryAllByLabelText(/TWD/)).toHaveLength(0);
  });
  it('旅遊的記一筆照舊', async () => {
    await go('/trips/t1'); press(/^記一筆$/);
    await screen.findByText('誰付的？');
    expect(text()).not.toContain('哪張卡'); expect(text()).toContain('贊助／回饋');
  });
});

describe('存到一半斷線又關掉', () => {
  it('新加的持卡人已經補進帳單、帳還沒寫進去：重開之後還是只算他', async () => {
    await go(`/trips/${SEP}`, () => {
      rows().people.push({ ...rows().people[0], id: 'p-new', name: '阿新', emoji: '' });
      rows().cards.push({ ...rows().cards.find(c => c.id === 'c-mei')!, id: 'c-new', last4: '7777', nickname: '阿新的副卡', holder_person_id: 'p-new' });
    });
    const before = await owes('2026-09');
    await add(/7777/, '2026-09-10', '900');
    const db = stub() as unknown as { rpc: (...a: unknown[]) => unknown }, rpc = db.rpc;
    db.rpc = () => { throw new Error('Failed to fetch'); };
    press('記下來'); await waitFor(() => expect(rows().trip_members.some(m => m.trip_id === SEP && m.person_id === 'p-new')).toBe(true));
    await waitFor(() => expect(btn('記下來')).toBeEnabled()); db.rpc = rpc;
    press('關閉'); await saved(); press(/^記一筆$/); await form();
    expect(btn(/^阿?\s*阿新$/)).toHaveClass('on');
    press('記下來'); await saved();
    expect(await owes('2026-09')).toEqual({ ...before, 阿新: 900 });
  });
});

describe('改既有的一筆', () => {
  const COLS = ['trip_id', 'card_id', 'payer_member_id', 'individual_member_id', 'twd_amount', 'twd_pending', 'expense_type', 'is_sponsor', 'expense_date', 'settled_on_spot', 'title'];
  const pic = (id: string) => ({ e: COLS.map(k => (rows().expenses.find(e => e.id === id) as unknown as Record<string, unknown>)[k]), s: rows().expense_splits.filter(s => s.expense_id === id).map(s => [s.member_id, s.split_amount, s.is_participating]) });

  it('每一種帳原樣存檔，金額、算誰的、哪個月都不變', async () => {
    await bootStub('p2=1');
    const ids = rows().expenses.filter(e => e.card_id).map(e => [e.id, e.trip_id]);
    expect(ids.length).toBeGreaterThan(5);
    for (const [id, trip] of ids as [string, string][]) {
      document.body.innerHTML = '';
      await go(`/trips/${trip}?expense=${id}`); await form();
      await waitFor(() => expect((screen.getByLabelText('花費') as HTMLInputElement).value).not.toBe(''));
      const was = pic(id); press('記下來'); await saved();
      expect(pic(id)).toEqual(was);
    }
  });
  const imported = (p: object) => { const e = rows().expenses.find(x => x.title === '星巴克')!; Object.assign(e, p); return e.id as string; };
  it('退款原樣存檔還是負的，還是算持卡人的', async () => {
    let id = '', m = '';
    await go(`/trips/${SEP}?expense=e-sb`, () => {
      id = imported({ twd_amount: -300 }); m = rows().trip_members.find(x => x.trip_id === SEP && x.person_id === 'p-mei')!.id as string;
      const s = rows().expense_splits.filter(x => x.expense_id === id); s[0].member_id = m;
      rows().expenses.find(x => x.id === id)!.expense_splits = s;
    });
    await form(); await waitFor(() => expect(text()).toContain('退款，會從要還的金額裡扣掉'));
    expect((screen.getByLabelText(/台幣/) as HTMLInputElement).value).toBe('300');
    const was = pic(id); press('記下來'); await saved(); expect(pic(id)).toEqual(was);
  });
  it('匯入的帳消費日在期間外：改名稱不會被搬走；手動記的改日期會搬到對的月份', async () => {
    await go(`/trips/${SEP}?expense=e-sb`, () => imported({ expense_date: '2026-08-10' })); await form();
    await waitFor(() => expect(screen.getByLabelText('花費')).toHaveValue('星巴克'));
    type('花費', '改過'); press('記下來'); await saved();
    expect(live().find(e => e.title === '改過')!.trip_id).toBe(SEP);
  });
  it('匯入的帳改日期：留在銀行那一期', async () => {
    await go(`/trips/${SEP}?expense=e-sb`, () => imported({ payment_label: '帳單' })); await form();
    await waitFor(() => expect(screen.getByLabelText('花費')).toHaveValue('星巴克'));
    type('記在', '2026-08-10'); expect(text()).toContain('記在9月帳單'); press('記下來'); await saved();
    expect(live().find(x => x.id === 'e-sb')).toMatchObject({ trip_id: SEP, payment_label: '帳單', expense_date: '2026-08-10' });
  });
  it('手動記的改了日期，搬到對的月份，人也跟著換', async () => {
    await go(`/trips/${SEP}?expense=e-sb`); await form();
    await waitFor(() => expect(screen.getByLabelText('花費')).toHaveValue('星巴克'));
    type('記在', '2026-08-10'); press('記下來'); await saved();
    const e = live().find(x => x.id === 'e-sb')!;
    expect(e.trip_id).toBe('st-c-main-2026-08');
    const ms = new Set(rows().trip_members.filter(m => m.trip_id === e.trip_id).map(m => m.id));
    expect([e.payer_member_id, ...rows().expense_splits.filter(s => s.expense_id === e.id).map(s => s.member_id)].every(i => ms.has(i as string))).toBe(true);
  });
});

describe('另一邊已經記過同一筆', () => {
  const daily = (date = '2026-08-20', amount = 500) => Object.assign(rows(), {
    household_members: [{ id: 'h-rozi', name: 'Rozi', user_id: 'u1', person_id: 'p-rozi' }],
    household_entries: [{ id: 'd1', kind: 'out', entry_date: date, title: '買菜', amount, payer_member_id: 'h-rozi', household_shares: [] }],
  });
  const read = () => new Promise(r => setTimeout(r, 50));
  it('日常記過：先問；不用再記就不會多一筆，是另一筆就照記、而且只問一次', async () => {
    await go('/bills', () => daily()); const n = live().length;
    await add(/5521/, '2026-08-20'); await read(); press('記下來');
    await screen.findByText('這筆好像記過了');
    expect(text()).toContain('日常裡有一筆8/20的「買菜」，也是$500，Rozi付的。');
    expect(live()).toHaveLength(n);
    press('不用再記'); await saved(); expect(live()).toHaveLength(n);
    await add(/5521/, '2026-08-20'); await read(); press('記下來'); await screen.findByText('這筆好像記過了');
    press('是另一筆'); await saved(); expect(live()).toHaveLength(n + 1);
  });
  it('改了日期馬上存：等日常讀完再問，等的時候改不了也關不掉', async () => {
    await go('/bills', () => daily()); const n = live().length;
    await add(/5521/, '2026-08-20'); press('記下來');
    const box = btn('存檔中…').closest('[inert]'); expect(box).not.toBeNull(); expect(live()).toHaveLength(n);
    await screen.findByText('這筆好像記過了'); expect(document.querySelector('[inert]')).toBeNull(); expect(live()).toHaveLength(n);
    press('是另一筆'); await saved(); expect(live()).toHaveLength(n + 1);
  });
  it('等的時候前一次才存好：不清空表單，只有一筆、內容沒變', async () => {
    await go('/bills', () => daily('2026-08-20', 999)); const n = live().length;
    await add(/5521/, '2026-08-20'); press('記下來'); expect(document.querySelector('[inert]')).not.toBeNull();
    const d = JSON.parse(Object.entries(localStorage).find(([, v]) => String(v).includes('晴天超市'))![1] as string);
    draftSaved(NO_BILL, d.id, snapshot(d.f)); await saved();
    expect(live()).toHaveLength(n + 1); expect(live().filter(e => e.title === '晴天超市' && e.twd_amount === 500)).toHaveLength(1);
  });
  it('等的時候用手機的返回離開：照存，不會悄悄不見', async () => {
    await go('/bills', () => daily()); const n = live().length;
    await add(/5521/, '2026-08-20'); press('記下來'); expect(live()).toHaveLength(n); cleanup();
    await waitFor(() => expect(live()).toHaveLength(n + 1)); await read(); await read(); expect(live()).toHaveLength(n + 1);
  });
  it('日常記的是小美付的：她欠帳單、你欠日常，剛好對，不問直接存', async () => {
    await go('/bills', () => { daily(); rows().household_members.push({ id: 'h-mei', name: '小美', user_id: null, person_id: 'p-mei' }); rows().household_entries[0].payer_member_id = 'h-mei'; });
    const n = live().length; await add(/5521/, '2026-08-20'); await read(); press('記下來'); await saved(); expect(live()).toHaveLength(n + 1);
  });
  it('日常的你換了名字、沒連通訊錄：認不出是別人，照樣問', async () => {
    await go('/bills', () => { daily(); Object.assign(rows().household_members[0], { name: '老婆', person_id: null }); });
    await add(/5521/, '2026-08-20'); await read(); press('記下來'); await screen.findByText('這筆好像記過了');
  });
  it('旅伴在別人開的行程裡記：自己付的才問，開行程的人付的直接存', async () => {
    for (const [who, asked] of [[1, true], [0, false]] as const) {
      await bootStub('as=xiaomei'); const t = rows().trips.find(x => x.kind === 'trip')!, mates = rows().trip_members.filter(m => m.trip_id === t.id);
      Object.assign(t, { owner_member_id: mates[0].id });
      Object.assign(rows(), { household_members: [{ id: 'h', name: '另一個名字', user_id: 'u2', person_id: 'p-x' }],
        household_entries: [{ id: 'd1', kind: 'out', entry_date: '2026-08-20', title: '買菜', amount: 517, payer_member_id: 'h', household_shares: [] }] });
      const n = live().length, v = render(<ExpenseFormSheet tripId={t.id as string} trip={{ ...t, trip_members: mates } as unknown as TripWithMembers} onClose={() => {}} />);
      await read(); type('花費', '買菜'); fireEvent.change(document.getElementById('e-twd')!, { target: { value: '517' } });
      const pay = [...document.querySelectorAll('.fld')].find(x => x.textContent?.includes('誰付的？'))!;
      fireEvent.click([...pay.querySelectorAll('.chip')].find(c => c.textContent?.includes(mates[who].name as string))!);
      const date = document.querySelector('input[type=date]') as HTMLInputElement; fireEvent.change(date, { target: { value: '2026-08-20' } });
      await read(); await read(); press('記下來');
      if (asked) { await screen.findByText('這筆好像記過了'); expect(live()).toHaveLength(n); } else await waitFor(() => expect(live()).toHaveLength(n + 1));
      v.unmount();
    }
  });
  it('差 4 天、金額不一樣、日常讀不到：直接存', async () => {
    for (const prep of [() => daily('2026-08-16'), () => daily('2026-08-20', 501), () => {}]) {
      await go('/bills', prep); const n = live().length;
      await add(/5521/, '2026-08-20'); await read(); press('記下來'); await saved();
      expect(live()).toHaveLength(n + 1); document.body.innerHTML = '';
    }
  });
});
