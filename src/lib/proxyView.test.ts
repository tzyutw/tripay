/* 行程頁、結算上看得到的代購：提醒誰、名字有沒有漏出去、計算依據加不加得起來 */
import { describe, expect, it } from 'vitest';
import { askText, buysOf, proxyShare, proxyTodos, viewerOf } from './proxyView';
import { pastFor } from './settlementView';
import { settleTrip, tripSummary } from './summary';
import { duesSum, type ProxyDue } from './proxyDues';
import { breakdownFor } from '@/pages/SettlementPage';
import type { PastSettlement } from './proxy';
import type { ExpenseProxyItem, ExpenseWithSplits, TripWithMembers } from '@/types/database';

const M = ['a', 'b', 'c'], NAME: Record<string, string> = { a: '小美', b: 'Kai', c: '阿土' };
const trip = { id: 't', name: '大阪', currency: 'JPY', status: 'active', settlement_mode: 'direct', hub_member_id: null, start_date: '2026-11-06', cash_rate_twd: null, cash_rate_foreign: null,
  trip_members: M.map((id, i) => ({ id, name: NAME[id], emoji: '', sort_order: i })) } as unknown as TripWithMembers;
let k = 0;
const item = (o: Partial<ExpenseProxyItem> = {}): ExpenseProxyItem => ({ id: `i${++k}`, expense_id: 'e', buyer_member_id: null, for_member_id: null, outside: false, amount_foreign: null, amount_twd: null, cash: false, sort_order: k, ...o });
const exp = (items: ExpenseProxyItem[], o: Partial<ExpenseWithSplits> = {}) => ({ id: `e${++k}`, title: '唐吉訶德', category_emoji: '', expense_date: '2026-11-07', created_at: '2026-11-07', payer_member_id: 'a',
  foreign_amount: 9000, twd_amount: 1890, twd_pending: o.twd_amount === null, expense_type: 'shared', individual_member_id: null, split_fill_currency: 'TWD', settled_on_spot: false, is_sponsor: false,
  expense_splits: M.map(m => ({ member_id: m, is_participating: true, split_amount: null, split_amount_foreign: null, split_pending: false })), expense_proxy_items: items, ...o }) as unknown as ExpenseWithSplits;
const named = { expense_proxy_names: { person_id: 'p', name: '隔壁阿姨', emoji: '', typed_by: null } };
const as = (id: string | null) => viewerOf(trip, id);

describe('提醒誰來補', () => {
  /* 小美整單付，其中一件是 Kai 幫別人買的，還不知道多少 */
  const L = [exp([item({ buyer_member_id: 'b' })])];
  it('提醒的是幫忙買的那一位，不是付錢的人', () => {
    expect(proxyTodos(L, trip, as('b')).map(t => t.text)).toEqual(['你有 1 筆代購，缺幫誰、金額']);
    expect(proxyTodos(L, trip, as('a')).map(t => [t.who, t.text])).toEqual([['b', 'Kai 有 1 筆代購，缺幫誰、金額']]);
  });
  it('只有一筆、算得出台幣就寫金額；兩筆以上寫缺的合起來', () => {
    expect(proxyTodos([exp([item({ amount_foreign: 3000 })])], trip, as('a'))[0].text).toBe('你有 1 筆代購 $ 630，缺幫誰');
    expect(proxyTodos([...L, exp([item({ buyer_member_id: 'b' })], { twd_amount: null })], trip, as('b'))[0].text).toBe('你有 2 筆代購，缺幫誰、金額、台幣');
  });
  it('當場收了現金的不用補；都填好的不提醒', () => {
    expect(proxyTodos([exp([item({ cash: true }), item({ outside: true, amount_foreign: 100, ...named })])], trip, as('a'))).toEqual([]);
  });
  it('幫忙買的人看不到是誰，就跟沒填一樣要他補；其他人看不出來，不提醒', () => {
    const X = [exp([item({ buyer_member_id: 'b', outside: true, amount_foreign: 3000 })])];
    expect(proxyTodos(X, trip, as('b'))[0].text).toContain('缺幫誰');
    expect(proxyTodos(X, trip, as('a'))).toEqual([]);
  });
  it('傳給旅伴的文字', () => {
    const [t] = proxyTodos(L, trip, as('a'));
    expect(askText(trip, as('a'), 'b', t.list)).toBe('Kai，大阪有代購要你補：\n11/7 唐吉訶德（小美付的），缺幫誰、金額');
  });
});

describe('消費列的小標籤', () => {
  it('看不到名字的一律寫「別人」', () => {
    const hid = item({ buyer_member_id: 'b', outside: true, amount_foreign: 1 });
    expect(buysOf(exp([hid]), trip, as('a'))).toEqual([{ text: 'Kai 幫別人買', lack: false }]);
    expect(buysOf(exp([{ ...hid, ...named }]), trip, as('b'))[0].text).toBe('你幫隔壁阿姨買');
  });
  it('每一種都講得清楚', () => {
    const t = (o: Partial<ExpenseProxyItem>, me = 'a') => buysOf(exp([item(o)]), trip, as(me))[0];
    expect(t({ for_member_id: 'b', cash: true })).toEqual({ text: '幫 Kai 買，收了現金', lack: false });
    expect(t({ for_member_id: 'b' }, 'b').text).toBe('幫你買');
    expect(t({ for_member_id: 'b', buyer_member_id: 'b' })).toEqual({ text: 'Kai 自己的，金額還沒填', lack: true });
    expect(t({ buyer_member_id: 'b' }).text).toBe('Kai 的代購，還沒填幫誰，金額還沒填');
    expect(t({}).text).toBe('代購，還沒填幫誰');
  });
});

describe('計算依據', () => {
  it('隨機 300 趟：每個人各行加起來等於淨額，含付清過的', () => {
    let seed = 7; const r = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648, Math.floor(seed / 65536) % n), one = <X,>(L: X[]) => L[r(L.length)];
    let seen = 0;
    for (let n = 0; n < 300; n++) {
      const list = Array.from({ length: 1 + r(4) }, () => {
        const total = 1000 + r(9000), n2 = r(4), who = one(M), own = r(2) > 0;
        const items = Array.from({ length: n2 }, () => { const to = one([null, null, ...M]); return item({ buyer_member_id: one([null, ...M]), for_member_id: to, outside: !to && r(2) > 0, amount_foreign: r(4) ? 1 + r(Math.floor(total / 4)) : null, cash: r(4) === 0 }); });
        return exp(items, { payer_member_id: who, foreign_amount: total, twd_amount: r(8) ? Math.round(total * 0.21) : null, individual_member_id: own ? who : null,
          expense_splits: M.map(m => ({ member_id: m, is_participating: own ? m === who : true, split_amount: null, split_amount_foreign: null, split_pending: false })) } as never);
      });
      const past: PastSettlement[] = r(2) ? [{ created_at: '2026-11-08', settlement_items: [{ from_member_id: 'b', to_member_id: 'a', amount: r(500), is_cleared: true }] }] : [];
      const { net, paid } = settleTrip(tripSummary(trip, list, 'active'), list, trip, { past });
      for (const m of M) {
        const b = breakdownFor(list, trip, m, paid);
        expect(b.fronted - b.shared - b.each + b.sponsor + b.sponsorHeld + (b.settled ?? 0)).toBeCloseTo(net[m], 4);
        for (const p of ['fronted', 'shared', 'each', 'self'] as const) expect(b.items[p].reduce((a, x) => a + x.amount, 0)).toBeCloseTo(b[p], 4);
        seen += 1;
      }
    }
    expect(seen).toBe(900);
  });
  it('轉帳裡多少是代購：分成幫他買的、他幫別人買的；當場收現金的不算', () => {
    expect(proxyShare([exp([item({ for_member_id: 'b', amount_foreign: 2000 }), item({ buyer_member_id: 'b', amount_foreign: 3000 }), item({ for_member_id: 'c', amount_foreign: 1000, cash: true }), item({ buyer_member_id: 'c' })])], trip))
      .toEqual({ bought: { b: 420 }, agent: { b: 630 }, unknown: 1 });
  });
  it('已結算：跟那一次同一個算法；重新打開就扣掉所有付清過的', () => {
    const P = (created_at: string, carries: boolean): PastSettlement => ({ created_at, carries, settlement_items: [] }), L = [P('2', true), P('1', false)];
    expect(pastFor('settled', L)).toEqual({ past: [L[1]], carry: true });
    expect(pastFor('settled', [L[1]])).toEqual({ past: [], carry: false });
    expect(pastFor('active', L)).toEqual({ past: L });
  });
});

it('要收回多少：同一個人要收和要退的先互抵，沒填台幣的另外數', () => {
  const d = (person_id: string, left: number | null) => ({ person_id, left }) as ProxyDue;
  expect(duesSum([d('p', 630), d('p', -100), d('q', -50), d('z', null), d('done', 0)])).toEqual({ people: 3, due: 530, back: 50, pending: 1 });
});
