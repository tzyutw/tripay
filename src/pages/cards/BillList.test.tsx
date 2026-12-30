/* S-10 帳單列表、首頁「帳單」那一格，以及列表上「誰要還多少」怎麼算 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
import { render } from '@/test/utils';
import { bootStub, rows, setFail, stub } from '@/test/stubSupabase';

vi.mock('@/lib/supabaseClient', () => ({ get supabase() { return stub(); } }));
import { MSG_READ_FAIL_BILLS_T } from '@/lib/messages';
import BillsPage from './BillsPage';
import TripListPage from '@/pages/TripListPage';

const ready = () => waitFor(() => expect(document.querySelector('.spin, .animate-spin')).toBeNull());
const bills = async (q = 'p2=1', prep = () => {}) => { await bootStub(q); prep(); render(<BillsPage />, { route: '/bills' }); await ready(); };
const row = (span: RegExp) => screen.getByRole('button', { name: span });
const text = () => (document.body.textContent ?? '').replace(/\s+/g, '');
const sep = () => rows().trips.find(t => t.kind === 'statement' && t.card_id === 'c-main' && t.end_date === '2026-09-15')!;
const mem = (person: string) => rows().trip_members.find(m => m.trip_id === sep().id && m.person_id === person)!.id;

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));

describe('S-10 帳單列表', () => {
  it('9 月帳單：小美要還 2,080、小明要還 2,300，總共 5,360（不用還的 980 也算進去）', async () => {
    await bills();
    const r = row(/8\/16/);
    expect(r).toHaveTextContent('9 月帳單');
    expect(r.textContent).toMatch(/小美 要還 \$ ?2,080/);
    expect(r.textContent).toMatch(/小明 要還 \$ ?2,300/);
    expect(within(r).getAllByText(/要還/)).toHaveLength(2);
    expect(r.textContent).toMatch(/\$ ?5,360$/);
    const real = rows().expenses.filter(e => e.trip_id === sep().id).reduce((a, e) => a + (e.twd_amount as number), 0);
    expect(real).toBe(5360);
  });
  it('每張主卡一段，段內由新到舊', async () => {
    await bills();
    expect([...document.querySelectorAll('.cardsec')].map(e => e.textContent)).toEqual([
      expect.stringContaining('玉山主卡'), expect.stringContaining('好市多聯名卡')]);
    const main = document.querySelector('section')!;
    expect([...main.querySelectorAll('.stmtrow .t')].map(e => e.textContent)).toEqual(['9 月帳單', '8 月帳單']);
  });
  it('結算後照結算時的金額；收到小美的錢，就只剩小明', async () => {
    await bills('p2=1', () => {
      sep().status = 'settled';
      rows().settlements.push({ id: 's1', trip_id: sep().id, status: 'confirmed', created_at: '2026-09-20' });
      const it = (from: string, amount: number, is_cleared: boolean) => ({ id: from, settlement_id: 's1', from_member_id: mem(from), to_member_id: mem('p-rozi'), amount, is_cleared });
      rows().settlement_items.push(it('p-mei', 2080, true), it('p-ming', 2300, false));
    });
    expect(row(/8\/16/).textContent).toMatch(/小明 要還 \$ ?2,300/);
    expect(row(/8\/16/)).not.toHaveTextContent('小美');
  });
  it('全部收到：寫「都還清了」，不再說誰要還', async () => {
    await bills('p2=1', () => {
      sep().status = 'settled';
      rows().settlements.push({ id: 's1', trip_id: sep().id, status: 'confirmed', created_at: '2026-09-20' });
      /* 金額要跟帳算出來的一樣（小美 2,080、小明 2,300），不一樣就是結算後又改了帳 */
      for (const [p, amount] of [['p-mei', 2080], ['p-ming', 2300]] as const)
        rows().settlement_items.push({ id: p, settlement_id: 's1', from_member_id: mem(p), to_member_id: mem('p-rozi'), amount, is_cleared: true });
    });
    await waitFor(() => expect(row(/8\/16/)).toHaveTextContent('都還清了'));
    expect(row(/8\/16/)).not.toHaveTextContent('要還');
  });
  it.each([
    ['還差的在日常那邊', [60], '還差 $ 60', /都還清了|多收了/],
    ['一個還欠、一個多付：分開講，不互抵成還清', [500, -500], '還差 $ 500多收了 $ 500', /都還清了/],
  ])('全部付清但%s', async (_n, lefts, want, not) => {
    await bills('p2=1', () => {
      const sb = stub() as unknown as { rpc: (fn: string, a?: unknown) => unknown }, real = sb.rpc.bind(sb);
      sb.rpc = (fn, a) => fn === 'household_trip_dues' ? Promise.resolve({ data: lefts.map(left => ({ trip_id: sep().id, left })), error: null }) : real(fn, a);
      sep().status = 'settled';
      rows().settlements.push({ id: 's1', trip_id: sep().id, status: 'confirmed', created_at: '2026-09-20' });
      for (const [p, amount] of [['p-mei', 2080], ['p-ming', 2300]] as const)
        rows().settlement_items.push({ id: p, settlement_id: 's1', from_member_id: mem(p), to_member_id: mem('p-rozi'), amount, is_cleared: true });
    });
    await waitFor(() => expect(row(/8\/16/).textContent).toContain(want));
    expect(row(/8\/16/).textContent).not.toMatch(not);
  });
  it('付清之後帳又變了：不說還清了，說要重新計算', async () => {
    await bills('p2=1', () => {
      sep().status = 'settled';
      rows().settlements.push({ id: 's1', trip_id: sep().id, status: 'confirmed', created_at: '2026-09-20' });
      for (const [p, amount] of [['p-mei', 2080], ['p-ming', 2000]] as const)
        rows().settlement_items.push({ id: p, settlement_id: 's1', from_member_id: mem(p), to_member_id: mem('p-rozi'), amount, is_cleared: true });
    });
    expect(row(/8\/16/)).not.toHaveTextContent('都還清了');
    expect(row(/8\/16/)).toHaveTextContent('結算後帳有變動，要重新計算');
  });
  it('金額還沒填的那筆要講，不然總數看起來像完整的', async () => {
    await bills('p2=1', () => { rows().expenses.find(e => e.id === 'e-px')!.twd_amount = null; });
    expect(row(/8\/16/)).toHaveTextContent('有 1 筆還沒算清楚');
  });
  it('刪掉的消費不算', async () => {
    await bills('p2=1', () => { rows().expenses.find(e => e.id === 'e-px')!.deleted_at = '2026-09-01'; });
    expect(row(/8\/16/).textContent).not.toMatch(/5,360/);
  });
  it('還沒有卡：帶去加卡；有卡沒帳單：說怎麼會有', async () => {
    await bills('p2=nocard');
    expect(text()).toContain('還沒有卡片。'); expect(screen.getByRole('button', { name: '加一張卡' })).toBeInTheDocument();
    document.body.innerHTML = '';
    await bills('p2=nobill');
    expect(text()).toContain('還沒有帳單。'); expect(text()).not.toContain('還沒有卡片。');
  });
  it('讀不到不能說成「還沒有帳單」', async () => {
    await bootStub('p2=1'); setFail('read'); render(<BillsPage />);
    await waitFor(() => expect(text()).toContain(MSG_READ_FAIL_BILLS_T.replace(/\s+/g, '')));
    expect(text()).not.toContain('還沒有');
  });
});

describe('首頁的旅遊與帳單', () => {
  const home = async (route: string) => { await bootStub('p2=1'); render(<TripListPage />, { route }); await ready(); };
  it('旅遊那格：沒有任何帳單混進來', async () => {
    await home('/');
    expect(screen.getByRole('heading', { name: '旅遊' })).toBeInTheDocument();
    expect(text()).toContain('記新的一趟');
    expect(text()).not.toContain('月帳單');
  });
  it('切到帳單：看得到每個月，一個金額都沒有；旅遊的東西不在', async () => {
    await home('/');
    fireEvent.click(screen.getByRole('button', { name: '選單' })); fireEvent.click(screen.getByRole('button', { name: /^帳單/ })); await ready();
    expect(screen.getAllByText('9 月帳單').length).toBeGreaterThan(0);
    expect(text()).toMatch(/·\d筆/);
    expect(text()).not.toMatch(/\$|要還|還清/);
    expect(text()).not.toContain('記新的一趟');
    expect(document.querySelector('.homemap')).toBeNull();
  });
  it('網址帶著 ?tab=bill 打開就停在帳單（從某個月返回時靠這個）', async () => {
    await home('/?tab=bill');
    expect(screen.getByRole('heading', { name: '帳單' })).toBeInTheDocument();
  });
});
