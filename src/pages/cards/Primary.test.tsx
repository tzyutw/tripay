/* 正卡紀錄：匯入時記進日常、帳單頁的「你自己的正卡」。規格的①～⑬，帳單和假資料都是編的（primaryStub.ts） */
import { readFileSync } from 'fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, fireEvent } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { render } from '@/test/utils';
import { bootStub, rows, setFail, stub, writes } from '@/test/stubSupabase';
import ImportPage from './ImportPage';
import PrimaryPage from './PrimaryPage';
import DailyPage from '@/pages/daily/DailyPage';

vi.mock('@/lib/supabaseClient', () => ({ get supabase() { return stub(); } }));
const BILL = readFileSync('src/test/fixtures/bills/正卡示範帳單.txt', 'utf8'), MAIN = BILL.slice(0, BILL.indexOf('11/03 11/05'));
const text = () => (document.body.textContent ?? '').replace(/\u00a0/g, ' ');
const press = (n: string | RegExp, k = 0) => fireEvent.click(screen.getAllByRole('button', { name: n })[k]);
type E = { id: string; title: string; amount: number; entry_date: string; source: string; category: string | null; household_shares: { amount: number; scope: string }[] };
type R = { kind: string; amount: number; refs: string[]; title: string; ym: string };
const entries = () => rows().household_entries as unknown as E[], links = () => rows().primary_card_rows as unknown as R[];
const imported = () => entries().filter(e => e.source === 'card_import'), sum = (L: { amount: number }[]) => L.reduce((a, x) => a + x.amount, 0);
const ST = () => (rows().trips.find(t => t.name === '11 月帳單') as { id: string }).id;
const billRows = () => rows().expenses.filter(e => e.trip_id === ST() && !e.deleted_at) as unknown as { twd_amount: number }[];

async function read(bill = BILL) {
  press(/^貼上文字/); fireEvent.change(screen.getByLabelText('明細'), { target: { value: bill } }); press('讀這些明細');
  await waitFor(() => expect(text()).toMatch(/記在哪個月|好像記過|這是哪張卡/));
}
async function open(q = 'p2=1&pc=1', bill = BILL, before?: () => void) {
  await bootStub(q); before?.();
  render(<ImportPage />, { route: '/bills/import' });
  await screen.findByRole('button', { name: /^貼上文字/ }); await read(bill);
}
/** 一路選到確認頁。side：行程沒記的那幾筆 */
async function answer(side = '行程，大家一起分') {
  await waitFor(() => expect(text()).toMatch(/正卡有 \d+ 筆好像記過了|記進日常/));
  while (text().includes('好像記過了')) {
    screen.getAllByRole('button', { name: '是同一筆' }).forEach((b, i) => { if (b.getAttribute('aria-pressed') !== 'true' && screen.getAllByRole('button', { name: '不是' })[i].getAttribute('aria-pressed') !== 'true') fireEvent.click(b); });
    press('選好了');
  }
  if (text().includes('筆還沒記')) { screen.getAllByRole('button', { name: side }).forEach(b => fireEvent.click(b)); press('選好了'); }
  await waitFor(() => expect(text()).toContain('記在哪個月'));
}
const go = async () => { press(/^沒錯，記進/); await waitFor(() => expect(text()).toContain('記好了')); };
beforeEach(() => { window.scrollTo = () => {}; vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('匯入時記正卡', () => {
  it('預設不記：正卡寫「這次不記」，只記附卡，日常一筆都沒動，也沒有打開日常', async () => {
    await open(); const e0 = entries().length;
    expect(text()).toContain('16 筆，$ 17,634，這次不記');
    expect(text()).toContain('$ 1,556');
    await go();
    expect([entries().length, links().length, writes().filter(w => w.includes('primary') || w.includes('household'))]).toEqual([e0, 0, []]);
  });
  it('按「也要記」：問完、記進日常，每一筆都有去處，加起來等於帳單的正卡小計；家人要還的不變', async () => {
    await open(); const manual = JSON.stringify(entries()), trips0 = rows().expenses.filter(e => e.trip_id === 'pc-osaka').length;
    press('也要記'); await waitFor(() => expect(text()).toContain('正卡有 7 筆好像記過了'));
    expect(screen.getByRole('button', { name: '還有 3 筆沒選' })).toBeDisabled();                       // 洗衣機分期、木木家居、暖暖燈具；同一天同金額的先選好
    await answer();
    expect(text()).toContain('$ 1,556');                                                              // 家人要還的
    expect(text()).toContain('記進日常 7 筆，其他 9 筆不用再記，1 筆還沒分類');
    expect(text()).toMatch(/10 月實際付了.*\$ 1,451 → \$ 3,151/); expect(text()).toMatch(/11 月實際付了.*\$ 1,580 → \$ 6,070/);
    await go();
    expect(text()).toContain('日常多了 7 筆'); expect(text()).toContain('大阪賞楓補了 2 筆'); expect(text()).toContain('補上台幣');
    const by = (k: string) => sum(links().filter(r => r.kind === k));
    expect(by('daily') + by('had') + by('trip') + by('bill') + by('skip')).toBe(17634);
    expect([sum(imported()), by('daily'), imported().length]).toEqual([6190, 6190, 7]);
    expect(JSON.stringify(entries().filter(e => e.source === 'manual'))).toBe(manual);
    expect(rows().expenses.filter(e => e.trip_id === 'pc-osaka').length).toBe(trips0 + 2);
    expect(rows().expenses.find(e => e.id === 'pc-drug')).toMatchObject({ twd_amount: 2684 });
    expect(imported().find(e => e.title.includes('退款'))!.amount).toBe(-680);
    expect(imported().find(e => e.title.includes('健身'))!.entry_date).toMatch(/-11-12$/);
    expect(sum(billRows().map(e => ({ amount: Number(e.twd_amount) })))).toBe(650 + 1556);              // 正卡沒有寫進副卡帳單
    expect(imported().find(e => e.title.includes('水電'))!.household_shares[0].scope).toBe('home');
  });
  it('同一份再匯一次：這張卡自動帶，新增 0 筆', async () => {
    await open(); press('也要記'); await answer(); await go(); const n = [entries().length, links().length];
    press('再匯入一份'); await read(); await waitFor(() => expect(text()).toContain('之前都記過了'));
    expect(screen.getByRole('button', { name: '這些都記過了' })).toBeDisabled(); expect([entries().length, links().length]).toEqual(n);
  });
  it('說「不是」就記進日常；行程沒記的也可以只記日常', async () => {
    await open(); press('也要記'); await waitFor(() => expect(text()).toContain('好像記過了'));
    screen.getAllByRole('button', { name: '不是' }).forEach(b => fireEvent.click(b)); press('選好了');
    await answer('記進日常'); expect(text()).toContain('記進日常 16 筆'); await go();
    expect(sum(imported())).toBe(17634); expect(rows().expenses.find(e => e.id === 'pc-drug')!.twd_amount).toBeNull();
  });
  it('看每一筆、改類別、不要記；同一家店一起改；選錯了可以回去重選', async () => {
    await open(); press('也要記'); await answer(); press(/你自己的正卡/);
    expect(text()).toContain('繳上期帳單，不是消費 · 1 筆');
    press(/ＹＵＮＧ|YUNG/); press(/^🛍️?購物|購物$/); press('改好了'); expect(text()).not.toContain('還沒分類 ·');
    press(/青山水電費/); press('這筆不要記'); expect(text()).toContain('不記的 · 1 筆');
    press(/MOON線上購物10/); expect(text()).toContain('同一家店的另外 1 筆'); press('個人'); press('改好了');
    press(/暖暖燈具/); await waitFor(() => expect(text()).toContain('正卡有 1 筆好像記過了')); press('不是'); press('選好了');
    await waitFor(() => expect(text()).toContain('記在哪個月')); await go();
    expect(sum(imported())).toBe(6190 - 2140 + 650); expect(links().find(r => r.title.includes('水電'))!.kind).toBe('skip');
  });
  it('其實存進去了、只是沒等到回應：再按一次不會變兩份', async () => {
    await open(); press('也要記'); await answer(); setFail('lost'); press(/^沒錯，記進/);
    await waitFor(() => expect(text()).toContain('再按一次')); const n = [entries().length, links().length]; expect(n[1]).toBe(17);
    setFail(null); await go(); expect([entries().length, links().length]).toEqual(n);
  });
  it('存不進去：正卡一筆都沒寫，說再按一次；再按就好', async () => {
    await open(); press('也要記'); await answer(); const e0 = entries().length; setFail('write'); press(/^沒錯，記進/);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('再按一次')); expect([entries().length, links().length]).toEqual([e0, 0]);
    setFail(null); await waitFor(() => expect(screen.getByRole('button', { name: /^沒錯/ })).toBeEnabled()); await go(); expect(sum(imported())).toBe(6190);
  });
  it('另一支手機剛匯入過：擋下、重讀，不會記兩份', async () => {
    await open(); press('也要記'); await answer(); rows().primary_card_rows.push({ id: 'z', card_id: 'c-main', ym: '2020-01', pos: 0, raw: 'z', title: 'z', bill_date: '2020-01-01', book_date: '2020-01-01', post_date: '2020-01-01', amount: 1, frn: null, kind: 'skip', refs: [], trip_id: null, place: '', plan: null, added: false, filled: false });
    press(/^沒錯，記進/); await waitFor(() => expect(text()).toContain('已經重新讀過')); expect(imported()).toHaveLength(0);
    await go(); expect(sum(imported())).toBe(6190);
  });
  it('家人的主卡、還不知道你是誰：沒有「也要記」', async () => {
    for (const f of [() => { rows().cards.find(c => c.id === 'c-main')!.holder_person_id = 'p-mei'; }, () => { rows().household_members[0].person_id = 'p-mei'; }]) {
      await bootStub('p2=1&pc=1'); f(); const { unmount } = render(<ImportPage />, { route: '/bills/import' });
      await screen.findByRole('button', { name: /^貼上文字/ }); await read(MAIN); expect(text()).toContain('正卡'); expect(screen.queryAllByRole('button', { name: '也要記' })).toHaveLength(0); unmount();
    }
  });
  it('只有正卡的帳單：走得完，那個月的帳單頁也有', async () => {
    await open('p2=1&pc=none', MAIN); expect(text()).toContain('要記你自己刷的，按「也要記」'); expect(screen.getByRole('button', { name: /^沒錯/ })).toBeDisabled();
    press('也要記'); await answer(); await go();
    expect(sum(imported())).toBe(17634); expect(rows().trips.filter(t => t.name === '11 月帳單')).toHaveLength(1); expect(text()).not.toContain('家人的新記了');
  });
  it('那個月結算過了：附卡都記過的話，正卡還是可以記', async () => {
    await open(); await go(); rows().trips.find(t => t.id === ST())!.status = 'settled';
    press('再匯入一份'); await read(); press('也要記'); await answer(); const n = billRows().length;
    press(/^沒錯，記進/); await waitFor(() => expect(text()).toContain('已經結算過了'));                 // 剛剛才在別處結算，這時才知道
    await waitFor(() => expect(screen.getByRole('button', { name: /^沒錯/ })).toBeEnabled()); await go(); expect([sum(imported()), billRows().length]).toEqual([6190, n]);
  });
  it('正卡少讀一筆：對不上就不能記，可以說正卡這次不記', async () => {
    await open('p2=1&pc=1', BILL.replace('木木家居 1,580', '木木家居 1,080')); expect(text()).toContain('記在哪個月');      // 不記正卡就不用管
    press('也要記'); await waitFor(() => expect(text()).toContain('正卡的消費還少 $ 500')); expect(text()).toContain('帳單上寫正卡刷了');
    press('正卡這次不記'); expect(text()).toContain('這次不記'); expect(screen.getByRole('button', { name: /^沒錯/ })).toBeEnabled();
  });
});

describe('帳單頁的「你自己的正卡」', () => {
  const page = async () => { await bootStub('p2=1&pc=done'); render(<Routes><Route path="/trips/:id/main" element={<PrimaryPage />} /><Route path="*" element={<p>別頁</p>} /></Routes>, { route: `/trips/${ST()}/main` }); await screen.findByText('11 月帳單上的正卡'); };
  const of = (r: R[]) => sum(r.filter(x => x.kind !== 'pay'));
  it('總數等於帳單上的；在日常改過、刪掉的照現在的樣子說', async () => {
    await page(); expect(text()).toContain(`$ ${of(links()).toLocaleString('en-US')}`);
    expect(text()).toContain('日常改成 $ 900'); expect(text()).toContain('日常那筆後來刪掉了，沒有算到'); expect(text()).toContain('日常「午餐」後來刪掉了，沒有算到'); expect(text()).toContain('−$ 680');
  });
  it('說錯了：不是同一筆，記進日常；連按兩下也只有一筆', async () => {
    await page(); const n = entries().length; press(/晴天超市/); const b = screen.getByRole('button', { name: '不是同一筆，記進日常' });
    await act(async () => { fireEvent.click(b); fireEvent.click(b); }); await waitFor(() => expect(text()).toContain('記進日常了'));
    expect([entries().length, sum(imported().filter(e => e.title.includes('晴天')))]).toEqual([n + 1, 1286]);
  });
  it('把這期從日常拿掉：先說清楚幾筆會留', async () => {
    await page(); press(/把這期從日常拿掉/); expect(text()).toContain('拿掉匯入時記進日常的 4 筆。跟家人分的、結清過的 1 筆會留著。');
    press('拿掉'); await waitFor(() => expect(imported().map(e => e.id)).toEqual(['pc-water']));
  });
  it('在日常打開退款：看得到負的，改了還是負的；跟家人分也對', async () => {
    await bootStub('p2=1&pc=done'); render(<Routes><Route path="/daily/*" element={<DailyPage />} /></Routes>, { route: '/daily/e/pc-back' });
    await waitFor(() => expect(screen.getByRole('status', { name: '金額' }).textContent).toBe('−$ 680'));
    fireEvent.change(screen.getByRole('textbox', { name: '名稱' }), { target: { value: '退貨' } }); press('記下來');
    await waitFor(() => expect(entries().find(e => e.id === 'pc-back')).toMatchObject({ title: '退貨', amount: -680, household_shares: [{ amount: -680 }] }));
  });
  it('讀不到、存不了：說得出來', async () => {
    await page(); setFail('write'); press(/悠遊卡/); press('記進日常'); await waitFor(() => expect(text()).toMatch(/沒有存到|存不|再/)); expect(links().find(r => r.title.includes('悠遊'))!.kind).toBe('skip');
  });
});
