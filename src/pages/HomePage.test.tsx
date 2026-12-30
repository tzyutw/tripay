/* 第一次打開是選擇頁，之後用左上角選單切換，再打開回到上次用的那一個（Rozi 2026-12-29） */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { HOMES, lastHome, rememberHome, seedHome } from '@/lib/home';
import { sessionKey } from '@/lib/storedSession';
import HomeBar from '@/components/shared/HomeBar';

/* 列表頁自己有測試，這裡只看「到了哪一頁」 */
vi.mock('./TripListPage', async () => {
  const { useSearchParams } = await import('react-router-dom');
  const { default: Bar } = await import('@/components/shared/HomeBar');
  return { default: function Stub() { return <Bar value={useSearchParams()[0].get('tab') === 'bill' ? 'bill' : 'trip'} />; } };
});
import HomePage from './HomePage';

function Where() { const l = useLocation(); return <output>{l.pathname + l.search}</output>; }
function Trip() { const go = useNavigate(); return <button onClick={() => go('/')}>返回</button>; }
/** 關掉 App 再打開 */
const open = (route = '/') => { cleanup(); render(
  <MemoryRouter initialEntries={[route]}><Where /><Routes>
    <Route path="/" element={<HomePage />} /><Route path="/daily" element={<HomeBar value="daily" />} />
    <Route path="/trips/1" element={<Trip />} /><Route path="/settings" element={<p>設定頁</p>} />
  </Routes></MemoryRouter>); };
const at = () => document.querySelector('output')!.textContent;
const picking = () => screen.queryByRole('heading', { name: '你想先記什麼？' }) !== null;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const signIn = (id: string) => localStorage.setItem(sessionKey(import.meta.env.VITE_SUPABASE_URL as string),
  JSON.stringify({ access_token: 'a', refresh_token: 'r', user: { id } }));

/* 存不了時的備援記在變數裡，跨測試清不掉，所以每一條用不同的帳號 */
let n = 0;
beforeEach(() => { localStorage.clear(); signIn(`u${++n}`); });
afterEach(() => { vi.restoreAllMocks(); });

describe('主功能選擇頁', () => {
  it.each(HOMES.map(h => [h.name, h] as const))('第一次打開選「%s」：進到那裡，再打開直接到那裡、不再問', (name, h) => {
    open(); expect(picking()).toBe(true); expect(document.querySelectorAll('.door')).toHaveLength(3);
    fireEvent.click([...document.querySelectorAll('.door')].find(d => d.textContent!.includes(h.desc))!);
    expect(picking()).toBe(false); expect(at()).toBe(h.path); expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    open(); expect(picking()).toBe(false); expect(at()).toBe(h.path);
  });
  it('上次用日常的人，從行程按返回仍然回到行程列表，不會被帶去日常', () => {
    rememberHome('daily'); open('/trips/1'); press('返回');
    expect(at()).toBe('/'); expect(screen.getByRole('heading', { name: '旅遊' })).toBeInTheDocument();
  });
  it('網址指名帳單就到帳單，不問也不帶走', () => {
    open('/?tab=bill'); expect(picking()).toBe(false); expect(at()).toBe('/?tab=bill');
    rememberHome('daily'); open('/?tab=bill'); expect(at()).toBe('/?tab=bill');
  });
  it('同一支手機換另一個帳號，新的人看得到選擇頁；換回來還記得', () => {
    rememberHome('daily'); signIn(`other${n}`); open(); expect(picking()).toBe(true);
    signIn(`u${n}`); open(); expect(at()).toBe('/daily');
  });
  it('手機不給存（無痕模式）：選完進得去，不會一直跳回選擇頁', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('存不了'); });
    open(); fireEvent.click(document.querySelector('.door')!); expect(picking()).toBe(false);
  });
  it('存到看不懂的值就當作沒選過', () => { localStorage.setItem(`tripay.home.u${n}`, 'xx'); expect(lastHome()).toBeNull(); });
  it('接受邀請會記下來，但不蓋掉自己選過的', () => {
    seedHome('daily'); expect(lastHome()).toBe('daily'); seedHome('bill'); expect(lastHome()).toBe('daily');
  });
});

describe('左上角選單', () => {
  it('三個主功能加設定，標出現在這一個；換過去會記住', () => {
    rememberHome('trip'); open(); press('選單');
    const menu = within(screen.getByRole('dialog', { name: '選單' }));
    expect(menu.getAllByRole('button').map(b => b.querySelector('.t')?.textContent ?? b.getAttribute('aria-label')))
      .toEqual(['關閉', '旅遊', '日常', '帳單', '設定']);
    expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(menu.getByRole('button', { name: /^旅遊/ })).toHaveAttribute('aria-current', 'page');
    press(/^日常/); expect(at()).toBe('/daily'); expect(screen.queryByRole('dialog')).toBeNull(); expect(lastHome()).toBe('daily');
    press('選單'); press(/^帳單/); expect(at()).toBe('/?tab=bill');
    press('選單'); press(/^旅遊/); expect(at()).toBe('/'); expect(lastHome()).toBe('trip');
  });
  it('關閉、點旁邊、Esc 都關得掉，底層恢復可以捲；設定進得去', () => {
    rememberHome('trip'); open();
    const ways = [() => press('關閉'), () => fireEvent.click(document.querySelector('.homemenu .scrim')!), () => fireEvent.keyDown(document.body, { key: 'Escape' })];
    for (const close of ways) {
      press('選單'); expect(document.body.style.overflow).toBe('hidden');
      close(); expect(screen.queryByRole('dialog')).toBeNull(); expect(document.body.style.overflow).toBe('');
    }
    press('選單'); press('設定'); expect(at()).toBe('/settings'); expect(lastHome()).toBe('trip');
  });
});
