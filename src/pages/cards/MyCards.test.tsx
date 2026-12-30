/* 小美看自己的副卡、邀請與解除。看得到什麼由資料庫函式決定（在 020／021 的測試驗），這裡驗畫面 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { render } from '@/test/utils';
import { bootStub, stub } from '@/test/stubSupabase';

vi.mock('@/lib/supabaseClient', () => ({ get supabase() { return stub(); } }));
import TripListPage from '@/pages/TripListPage';
import { lastHome } from '@/lib/home';
import { forgetInvite, inviteUrl, owes, pendingInvite, pendingInvitePath, rememberInvite, used } from '@/lib/myCards';
import { myBooks } from '@/test/harness/myCardsRows';
import InvitePage from './InvitePage';
import MyCardsPage from './MyCardsPage';
import PeoplePage from './PeoplePage';
import PersonAccountPage from './PersonAccountPage';

const text = () => (document.body.textContent ?? '').replace(/\s+/g, '');
const press = (n: string | RegExp) => fireEvent.click(screen.getByRole('button', { name: n }));
const ready = () => waitFor(() => { expect(document.querySelector('.spin')).toBeNull(); expect(text().length).toBeGreaterThan(5); });
const open = async (route: string, q = 'p2=1') => {
  cleanup();
  await bootStub(q);
  render(<Routes>
    <Route path="/" element={<TripListPage />} /><Route path="/my-cards" element={<MyCardsPage />} /><Route path="/people" element={<PeoplePage />} />
    <Route path="/people/:id/account" element={<PersonAccountPage />} /><Route path="/card-invite/:code" element={<InvitePage />} />
  </Routes>, { route });
  await ready();
};
beforeEach(() => { localStorage.clear(); window.scrollTo = () => {}; vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('我的副卡', () => {
  it('整年 39,788＝各月加總；沒還的 15,558＝11 月加 12 月要還的', async () => {
    await open('/my-cards', 'mine=1');
    expect(text()).toContain('2026年刷了$39,788');
    expect(text()).toContain('$15,558');
    expect(text()).toContain('11、12月的，含一起分的$800');
    const ms = myBooks('1')[0].months;
    expect(ms.reduce((a, m) => a + used(m), 0)).toBe(39788);
    expect(ms.filter(m => !m.paid).map(owes)).toEqual([7040, 8518]);
    const shown = [...document.querySelectorAll('.stmtrow > .money')].map(e => Number((e.textContent ?? '').replace(/\D/g, '')));
    expect(shown).toHaveLength(10);
    expect(shown.reduce((a, b) => a + b, 0)).toBe(39788);
  });
  const month = (o: object) => ({ ym: '2026-11', paid: false, rows: [{ date: '2026-11-05', title: '超市', amt: 1000, owe: 1000 }], share: [], ...o });
  const show = async (o: object) => {
    cleanup(); await bootStub('p2=1');
    const book = [{ ...myBooks('1')[0], months: [month(o)] }];
    vi.spyOn(stub() as unknown as { rpc: () => Promise<unknown> }, 'rpc').mockResolvedValue({ data: book, error: null });
    const page = async (route: string) => { cleanup(); render(<Routes><Route path="/my-cards" element={<MyCardsPage />} /></Routes>, { route }); await ready(); return text(); };
    return [await page('/my-cards'), await page('/my-cards?who=p-mei&month=2026-11')];
  };
  it('還了一部分：只剩還沒還的', async () => {
    const [l, d] = await show({ total: 1000, left: 30 });
    expect(l).toContain('要還$30');
    expect(d).toContain('這個月要還Rozi$30');
    expect(d).toContain('已經還了的，扣掉$970');
  });
  it('還清之後又補記：還是寫當時還的金額，補記的另外列', async () => {
    const [l, d] = await show({ paid: true, total: 500, left: 0 });
    expect(l).toContain('還清了');
    expect(d).toContain('已經還Rozi$500');
    expect(d).toContain('算好之後才改的，還沒算進來$500');
  });
  it('退款比刷的多：寫對方要還你，不是還清了', async () => {
    const [l, d] = await show({ rows: [{ date: '2026-11-05', title: '退', amt: -300, owe: -300 }], total: -300, left: -300 });
    expect(l).toContain('Rozi要還你$300');
    expect(l).not.toContain('還清了');
    expect(d).toContain('這個月Rozi要還你$300');
  });
  it('每個月點進去：明細加總對得上，沒有任何可以改帳的按鈕', async () => {
    for (const mm of myBooks('1')[0].months) {
      await open('/my-cards', 'mine=1');
      press(new RegExp(`^${Number(mm.ym.slice(5))} 月帳單`));
      await waitFor(() => expect(text()).toContain(`你的副卡刷了${mm.rows.length}筆$${used(mm).toLocaleString()}`));
      expect(text()).toContain(`${mm.paid ? '已經還Rozi' : '這個月要還Rozi'}$${owes(mm).toLocaleString()}`);
      expect(screen.getAllByRole('button').map(b => b.getAttribute('aria-label'))).toEqual(['返回']);
      expect(document.querySelectorAll('input, select, textarea')).toHaveLength(0);
    }
  });
  it('不用還的有標、從要還的扣掉；一起分的只列自己那一份', async () => {
    await open('/my-cards', 'mine=1');
    press(/^9 月帳單/);
    await waitFor(() => expect(text()).toContain('不用你還的，扣掉$180'));
    expect(text()).toContain('已經還Rozi$1,280');
    await open('/my-cards', 'mine=1');
    press(/^11 月帳單/);
    await waitFor(() => expect(text()).toContain('一起分的，你要出$800'));
  });
  it('跨年的分開算，可以切換；還沒還的不分年', async () => {
    await open('/my-cards', 'mine=two');
    expect(text()).toContain('2026年刷了$39,788');
    press('2025 年');
    expect(text()).toContain('2025年刷了$700');
    expect(text()).toContain('$15,558');
  });
  it('首頁「帳單」那一格有連上才出現入口，不放金額，也不說「還沒有卡片」；旅遊那一格沒有', async () => {
    await open('/?tab=bill', 'mine=1');
    await waitFor(() => expect(text()).toContain('我的副卡Rozi幫你記的'));
    expect(text()).not.toMatch(/\$/);
    expect(text()).not.toContain('還沒有卡片'); expect(text()).toContain('加一張自己的卡');
    await open('/', 'mine=1');
    await waitFor(() => expect(text()).toContain('濟州島四寶團'));
    expect(text()).not.toContain('我的副卡');
    await open('/?tab=bill', '');
    expect(text()).toContain('還沒有卡片');
    expect(text()).not.toContain('我的副卡');
  });
});

describe('邀請', () => {
  it('還沒登入：只寫誰邀的，沒有名字、金額、店名；代碼記著等登入回來', async () => {
    await open('/card-invite/abc', 'inv=anon');
    expect(text()).toContain('Rozi邀你看自己的副卡');
    expect(text()).not.toMatch(/小美|\$|超市/);
    expect(pendingInvite()).toBe('abc');
  });
  it('登入後先問是不是本人；按了才連上，直接看到自己的帳', async () => {
    await open('/card-invite/abc', 'inv=ok&mine=1');
    expect(text()).toContain('你是小美嗎？');
    expect(text()).toContain('mei@example.com');
    expect(text()).not.toMatch(/\$|超市/);
    expect(lastHome()).toBeNull();
    press('我是小美');
    await waitFor(() => expect(text()).toContain('$39,788'));
    expect(lastHome(), '從邀請進來的人，下次打開不會再問').toBe('bill');
    expect(pendingInvite()).toBeNull();
  });
  it('不是我：不連上，可以換帳號', async () => {
    await open('/card-invite/abc', 'inv=ok&mine=1');
    press('不是我');
    expect(text()).toContain('沒有連上');
    expect(text()).not.toMatch(/\$|超市/);
  });
  it.each(['bad', 'late'])('連結失效（%s）：說原因和怎麼辦', async inv => {
    await open('/card-invite/abc', `inv=${inv}`);
    if (inv === 'late') press('我是小美');
    await waitFor(() => expect(text()).toContain('這條連結不能用了'));
  });
  it('登入回來接得回原本那條：副卡和日常各回各的', () => {
    rememberInvite('abc'); expect(pendingInvitePath()).toBe('/card-invite/abc');
    rememberInvite('daily-invite/abc'); expect(pendingInvitePath()).toBe('/daily-invite/abc');
    forgetInvite(); expect(pendingInvitePath()).toBeNull();
  });
  it('邀請網址同時帶著代碼和「用外部瀏覽器打開」', () => {
    const u = new URL(inviteUrl('abc'));
    expect(u.searchParams.get('openExternalBrowser')).toBe('1');
    expect(u.pathname.endsWith('/card-invite/abc')).toBe(true);
  });
});

describe('你這邊', () => {
  it('通訊錄：有副卡的人才有入口；複製連結；連上後看得到帳號、能解除', async () => {
    const copy = vi.fn(async (_: string) => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: copy }, configurable: true });
    await open('/people');
    press(/小美/);
    await waitFor(() => expect(text()).toContain('讓小美自己看副卡'));
    press(/讓小美自己看副卡/);
    await waitFor(() => expect(text()).toContain('把連結傳給小美'));
    press('複製邀請連結');
    await waitFor(() => expect(text()).toContain('複製好了'));
    expect(copy.mock.calls[0][0]).toContain('/card-invite/demo-code');
    await open('/people/p-mei/account', 'p2=1&linked=1');
    expect(text()).toContain('小美已經連上了');
    expect(text()).toContain('mei@example.com');
    press('解除連結');
    await waitFor(() => expect(text()).toContain('已經解除連結'));
  });
});
