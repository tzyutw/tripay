/* 帳單明細（S-03 帳單版）、結算、分享。旅遊行程同一頁，另有一條確認旅遊的說法一字沒變 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { render } from '@/test/utils';
import { bootStub, rows, stub } from '@/test/stubSupabase';

vi.mock('@/lib/supabaseClient', () => ({ get supabase() { return stub(); } }));
import ExpenseListPage from '@/pages/ExpenseListPage';
import SharePage from '@/pages/SharePage';
import TripListPage from '@/pages/TripListPage';
import BillsPage from './BillsPage';

const SEP = 'st-c-main-2026-09';
const text = () => (document.body.textContent ?? '').replace(/\s+/g, '');
const ready = () => waitFor(() => { expect(document.querySelector('.spin, .animate-spin')).toBeNull(); expect(text().length).toBeGreaterThan(10); });
const open = async (route: string, q = 'p2=1') => {
  await bootStub(q);
  render(<Routes>
    <Route path="/" element={<TripListPage />} /><Route path="/bills" element={<BillsPage />} />
    <Route path="/trips/:id" element={<ExpenseListPage />} /><Route path="/trips/:id/share" element={<ExpenseListPage />} />
    <Route path="/trips/:id/edit" element={<ExpenseListPage />} /><Route path="/share/:token" element={<SharePage />} />
  </Routes>, { route });
  await ready();
};
const tap = async (name: string | RegExp) => { fireEvent.click(screen.getAllByRole('button', { name })[0]); await ready(); };
const TRAVEL = /這趟|行程|旅程|旅途|第\d+天|出發前|下次去哪|出遊|贊助/;

beforeEach(() => { sessionStorage.clear(); vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('帳單明細', () => {
  it('看得到哪張卡、哪幾天、總共多少；沒有任何旅遊的說法、沒有外幣可切', async () => {
    await open(`/trips/${SEP}`);
    await waitFor(() => expect(text()).toContain('玉山主卡3821'));
    expect(text()).toContain('8/16–9/15'); expect(text()).toContain('$5,360'); expect(text()).toContain('9/12（六）');
    expect(text()).not.toMatch(TRAVEL);
    expect(document.querySelector('.curswitch, .herowrap')).toBeNull();
    expect(screen.queryByRole('button', { name: '更多' })).toBeNull();
  });
  it('不用還的那筆照一般支出顯示，不是綠色負數', async () => {
    await open(`/trips/${SEP}`);
    const r = screen.getByRole('button', { name: /星巴克/ });
    expect(r).toHaveTextContent('不用還'); expect(r).toHaveTextContent('$ 180'); expect(r).not.toHaveTextContent('−');
  });
  it('每個人的分擔加起來等於總花費', async () => {
    await open(`/trips/${SEP}`); await tap(/總花費/);
    expect(text()).toMatch(/Rozi\$980.*小美\$2,080.*小明\$2,300/);
    expect(980 + 2080 + 2300).toBe(5360);
  });
  it('這個月還沒有消費', async () => {
    await open('/trips/st-c-home-2026-03');
    expect(text()).toContain('這個月還沒有消費。'); expect(text()).not.toMatch(TRAVEL);
  });
  it.each([['/bills', '帳單'], ['/?tab=bill', '記一筆']])('從 %s 點進去，返回就回到那裡', async from => {
    await open(from); await tap(/8\/16/); await tap('返回');
    expect(screen.getAllByText('8 月帳單').length).toBeGreaterThan(0);
    if (from === '/bills') expect(text()).toContain('要還');
    else expect(screen.getByRole('tab', { name: '帳單' })).toHaveAttribute('aria-selected', 'true');
  });
  it('分享打開又關掉之後，返回仍回到帳單列表', async () => {
    await open('/bills'); await tap(/8\/16/); await tap('分享');
    expect(text()).toContain('複製分享連結'); await tap('取消'); await tap('返回');
    expect(text()).toContain('要還');
  });
  it('直接打編輯行程的網址，不會把帳單打開成行程來改', async () => {
    await open(`/trips/${SEP}/edit`);
    expect(text()).not.toMatch(/編輯行程|去哪/);
  });
});

describe('帳單結算', () => {
  it('結算、逐筆標記付清、封存：金額對，全程沒有旅遊的說法', async () => {
    await open(`/trips/${SEP}`);
    fireEvent.click(screen.getByRole('tab', { name: '結算' })); await ready();
    expect(text()).toMatch(/小明\$2,300/); expect(text()).toMatch(/小美\$2,080/); expect(text()).not.toMatch(TRAVEL);
    await tap('結算這個月');
    await screen.findByText('0 / 2 筆已確認');
    expect(rows().settlement_items.map(i => i.amount).sort()).toEqual([2080, 2300]);
    expect(text()).not.toMatch(TRAVEL);
    await tap('標記付清'); await screen.findByText('1 / 2 筆已確認');
    await tap('標記付清'); await screen.findByText('帳算清楚了');
    expect(text()).toContain('3人一起分'); expect(text()).not.toMatch(TRAVEL);
    await tap('封存帳單');
    await waitFor(() => expect(rows().trips.find(t => t.id === SEP)!.status).toBe('archived'));
    await screen.findByText('這個月封存了');
  });
});

describe('帳單分享頁', () => {
  it('看得到金額和明細；沒有卡號、沒有旅遊的說法', async () => {
    await open(`/share/tok-${SEP}`);
    expect(text()).toContain('9月帳單'); expect(text()).toContain('$5,360'); expect(text()).toMatch(/小美\$2,080/);
    expect(text()).toContain('這份帳單是用Tripay記的我也來記');
    expect(text()).not.toMatch(/3821|5521|0937|玉山/); expect(text()).not.toMatch(TRAVEL);
  });
});

it('旅遊行程照舊：封皮、外幣切換、第幾天、⋯ 都在', async () => {
  await open('/trips/t1');
  expect(document.querySelector('.herowrap')).not.toBeNull(); expect(document.querySelector('.curswitch')).not.toBeNull();
  expect(text()).toMatch(/第\d+天/); expect(screen.getByRole('button', { name: '更多' })).toBeInTheDocument();
});
