/* S-08 通訊錄：加人、改名、擋重複、副標、沒有 emoji 的退路。寫入都看資料真的變成什麼。 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
import { render } from '@/test/utils';
import { bootStub, rows, setFail, stub, writes } from '@/test/stubSupabase';

vi.mock('@/lib/supabaseClient', () => ({ get supabase() { return stub(); } }));
import PeoplePage from './PeoplePage';

const show = async (q = 'p2=1', prep = () => {}) => {
  await bootStub(q); prep();
  render(<PeoplePage />, { route: '/people' });
  await waitFor(() => expect(document.querySelector('.spin')).toBeNull());
};
const names = () => [...document.querySelectorAll('.rowb .trunc')].map(x => x.textContent);
const type = (v: string) => fireEvent.change(screen.getByRole('textbox', { name: '名字' }), { target: { value: v } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));

describe('S-08 通訊錄', () => {
  it('列出每個人與用到幾次；沒有 emoji 顯示名字第一個字', async () => {
    /* 旅遊那一趟的成員還沒連到通訊錄，用名字認得 */
    await show('p2=1', () => { (rows().trips[0].trip_members as { name: string }[])[0].name = 'Rozi'; });
    const row = (n: string) => [...document.querySelectorAll('.rowb')].find(r => r.textContent!.includes(n)) as HTMLElement;
    expect(names()).toHaveLength(4);
    expect(within(row('小明')).getByText('小')).toHaveClass('letter');
    expect(row('小明').textContent).toContain('2 張卡');
    expect(row('Rozi').textContent).toContain('1 趟旅遊 · 2 張卡');
    expect(names()[0]).toBe('Rozi');                    // 趟數多的在前
  });
  it('都沒用到寫「還沒用到」，不留空白', async () => {
    await show('p2=nocard');
    expect([...document.querySelectorAll('.rowb .s')].map(x => x.textContent)).toEqual(Array(4).fill('還沒用到'));
  });
  it('加人：只要名字，emoji 存空字串（不是資料庫預設的 🙂）', async () => {
    await show();
    press('加人'); type('  ZZ 阿嬤 '); press('加進來');
    await waitFor(() => expect(names()).toContain('ZZ 阿嬤'));
    expect(rows().people.find(p => p.name === 'ZZ 阿嬤')).toMatchObject({ emoji: '', owner_id: 'u1' });
  });
  it.each([['', '名字還沒填'], ['小美', '通訊錄裡已經有 小美 了']])('加人名字「%s」：擋下，一個字都沒寫進去', async (v, msg) => {
    await show();
    press('加人'); type(v); press('加進來');
    expect(screen.getByRole('alert')).toHaveTextContent(msg);
    expect(writes()).toEqual([]);
  });
  it('改名：通訊錄變了，已經記過的帳單成員名字不變', async () => {
    await show();
    fireEvent.click(screen.getByText('小美')); type('美美'); press('存起來');
    await waitFor(() => expect(names()).toContain('美美'));
    const m = rows().trip_members.filter(x => x.person_id === 'p-mei');
    expect(m.length).toBeGreaterThan(0);
    expect(m.every(x => x.name === '小美')).toBe(true);
  });
  it('改名改成別人的名字：擋；沒改直接存：可以', async () => {
    await show();
    fireEvent.click(screen.getByText('小美')); type('小明'); press('存起來');
    expect(screen.getByRole('alert')).toHaveTextContent('已經有 小明 了');
    type('小美'); press('存起來');
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  });
  it('存不進去：說出來，表單和打好的字都還在', async () => {
    await show();
    press('加人'); type('ZZ'); setFail('write'); press('加進來');
    await screen.findByText('存不起來，再試一次');
    expect(screen.getByRole('textbox', { name: '名字' })).toHaveValue('ZZ');
  });
  it('讀不到不能說成沒有人', async () => {
    await bootStub('p2=1'); setFail('read');
    render(<PeoplePage />, { route: '/people' });
    await screen.findByText('現在讀不到通訊錄');
    expect(document.body.textContent).not.toContain('還沒有人');
  });
  it('一個人都沒有：告訴他從哪裡加', async () => {
    await show('p2=empty');
    expect(document.body.textContent).toContain('通訊錄還沒有人。');
  });
});
