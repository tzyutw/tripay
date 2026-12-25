/* 代購收錢：收一部分、退錢、貼到 LINE 的加總。數字都是編的。 */
import { describe, expect, it } from 'vitest';
import { afterSettle, duesNet, owedPeople, owedText, planProxy, proxyBill } from './proxyLedger';
import type { ProxyDue, ProxyPast } from './proxyDues';
import { billText, netAll, proxiesWith, settledText, settlementsWith, settlePlan } from './household/ledger';
import { applySettle } from './household/api';
import type { HMember, Household } from './household/types';

const due = (expense_id: string, left: number | null, o: Partial<ProxyDue> = {}): ProxyDue => ({
  person_id: 'p1', name: '阿明', emoji: '', member_id: null, expense_id, trip_id: 't1', trip: '大阪', title: `東西${expense_id}`, date: `2026-03-1${expense_id}`, currency: 'JPY', foreign: 3000, got: 0, left, gone: false, ...o });
/** 明細裡每一行的 $，扣的算負 */
const lineSum = (text: string) => text.split('\n').slice(1, -1).reduce((a, l) => a + (l.startsWith('扣 ') ? -1 : 1) * Number(l.match(/\$([\d,]+)/)![1].replace(/,/g, '')), 0);
const L = [due('3', 500), due('1', 630), due('2', -200, { got: 200, gone: true })];

describe('收錢', () => {
  it('剛好：每一筆都收齊', () => {
    const p = planProxy(L, 930, 'keep');
    expect([p.net, p.gap, p.amount]).toEqual([930, 0, 930]);
    expect(afterSettle(L, p.items).map(d => d.left)).toEqual([0, 0, 0]);
  });
  it('只收一部分：先抵掉要退的，再從最舊的扣，剩下的留著', () => {
    const p = planProxy(L, 500, 'keep'), after = afterSettle(L, p.items);
    expect(p.items.map(i => [i.expense_id, i.repaid, i.waived])).toEqual([['1', 630, 0], ['2', -200, 0], ['3', 70, 0]]);
    expect(p.items.reduce((a, i) => a + i.repaid, 0)).toBe(500);
    expect([duesNet(after), after.find(d => d.expense_id === '3')!.got]).toEqual([430, 70]);
  });
  it('不用補：每一筆都補平', () => {
    for (const x of [0, 1, 500, 929]) {
      const p = planProxy(L, x, 'off');
      expect(p.items.reduce((a, i) => a + i.repaid, 0)).toBe(x);
      expect(p.items.every(i => i.repaid + i.waived === i.left)).toBe(true);
      expect(duesNet(afterSettle(L, p.items))).toBe(0);
    }
  });
  it('整張是我要退：金額是負的', () => {
    const B = [due('1', -630, { got: 630, gone: true }), due('2', 100)], p = planProxy(B, 300, 'keep');
    expect([p.net, p.gap, p.amount]).toEqual([-530, 230, -300]);
    expect(p.items.reduce((a, i) => a + i.repaid, 0)).toBe(-300);
    expect(duesNet(afterSettle(B, p.items))).toBe(-230);
  });
  it('互相抵掉：不用轉，兩筆都結掉', () => {
    const p = planProxy([due('1', 300), due('2', -300)], 0, 'keep');
    expect([p.amount, p.gap, p.items.length]).toEqual([0, 0, 2]);
  });
  it('多給的看得出來，台幣還沒填的不送', () => {
    expect(planProxy([...L, due('4', null)], 1000, 'keep').gap).toBe(-70);
    expect(planProxy([...L, due('4', null)], 930, 'keep').items).toHaveLength(3);
  });
});

describe('複製明細', () => {
  it('每一行加起來＝畫面上的金額', () => {
    for (const A of [L, [due('1', 400, { got: 230 })], [due('1', -630, { got: 630 }), due('2', 100)], [...L, due('4', null)]]) expect(lineSum(proxyBill('阿明', A, '2026-04-01'))).toBe(duesNet(A));
  });
  it('只有一趟寫在標題，兩趟寫在每一行', () => {
    expect(proxyBill('阿明', L, '2026-04-01')).toBe(['大阪幫阿明買的（到 4/1）', '3/11 東西1 ¥ 3,000 $630', '扣 3/12 東西2 ¥ 3,000 $200，之前多付的', '3/13 東西3 ¥ 3,000 $500', '一共要給我 $930'].join('\n'));
    expect(proxyBill('阿明', [due('1', 1), due('2', 1, { trip: '釜山' })], '2026-04-01')).toMatch(/^幫阿明買的（到 4\/1）\n3\/11 大阪 東西1/);
  });
  it('我要退、互相抵掉各有一句', () => {
    expect(proxyBill('阿明', [due('1', -5, { got: 5 })], '2026-04-01')).toMatch(/我要給你 \$5$/);
    expect(proxyBill('阿明', [due('1', 5), due('2', -5)], '2026-04-01')).toMatch(/互相抵掉，不用轉$/);
  });
});

describe('一位一列', () => {
  it('日常的同一位合成一列，結清的排後面', () => {
    const past = [{ id: 's', person_id: 'p9', person_name: '小華', person_emoji: '', amount: 1, settled_on: '2026-03-01', created_at: '', household_settlement_id: null, proxy_payments: [] }] as ProxyPast[];
    const P = owedPeople([due('1', 5, { member_id: 'm' }), due('2', 6, { member_id: 'm', person_id: 'p2' }), due('3', 0, { person_id: 'p3' })], past);
    expect(P.map(p => [p.key, p.open.length])).toEqual([['m', 2], ['p9', 0]]);
  });
  it('每一種說法', () => {
    expect([owedText(5, 3, 1), owedText(-5, 1, 0), owedText(0, 2, 0), owedText(0, 1, 1), owedText(0, 0, 0)])
      .toEqual(['要還你，3 筆還沒結，1 筆台幣還沒填', '你要給，1 筆還沒結', '互相抵掉了，2 筆還沒結', '先記著了，1 筆還沒結，1 筆台幣還沒填', '都結清了']);
  });
});

describe('跟日常一起結', () => {
  const M = (id: string, name: string, user_id: string | null = null): HMember => ({ id, name, emoji: '', user_id, sort_order: 0 });
  const H = (proxies: ProxyDue[]): Household => ({ me: 'me', owner: 'me', entries: [], settlements: [], categories: [], members: [M('me', '小君', 'u1'), M('mei', '小美')], proxies,
    dues: [{ member_id: 'mei', trip_id: 't8', name: '宜蘭', kind: 'trip', date: '2026-03-01', mine: true, left: -1000, paid: 0, old: false }] });
  const h = H([due('1', 630, { member_id: 'mei' }), due('2', 90, { member_id: null }), due('3', null, { member_id: 'mei' })]), P = proxiesWith(h, 'mei');
  it('只算這一位、台幣填好的，跟旅遊互抵', () => {
    expect(P.map(d => d.expense_id)).toEqual(['1']);
    expect(netAll([], h.dues!, 'me', 'mei', P)).toBe(-370);
  });
  it('明細加總＝畫面金額，送出去的加總＝轉帳金額', () => {
    const text = billText([], h.members[0], h.members[1], '2026-04-01', h.dues!, P), p = settlePlan([], 'me', 'mei', 370, 'keep', h.dues!, P);
    expect(lineSum(text)).toBe(370);
    expect([...p.trips, ...p.proxies].reduce((a, i) => a + i.repaid, 0)).toBe(-370);
    expect(p.amount).toBe(-370);
  });
  it('結過的那一次：筆數、方向、明細都有代購', () => {
    const plan = settlePlan([], 'me', 'mei', 370, 'keep', h.dues!, P), after = applySettle(h, { other: 'mei', on: '2026-04-01', plan, newId: 'n' }, 'n');
    expect(proxiesWith(after, 'mei')).toEqual([]);
    const [v] = settlementsWith(after.settlements, 'me', 'mei', after.members);
    expect([v.count, v.proxies, v.amount, v.waived]).toEqual([2, 1, -370, 0]);
    const t = settledText(after.settlements[0], after);
    expect(t).toContain('扣 3/11 東西1（代購） $630');
    expect(lineSum(t)).toBe(370);
    /* 換小美看；收代購錢的那一位解除連結、或換了帳號之後，一樣是「扣」 */
    for (const members of [[M('me', '小君', 'u1'), M('mei', '小美', 'u2')], [M('me', '小君', null), M('mei', '小美', 'u2')], [M('me', '小君', 'u9'), M('mei', '小美')], [M('me', '小君', 'u9'), M('mei', '小美', 'u2')]])
      expect(lineSum(settledText(after.settlements[0], { ...after, me: 'mei', members }))).toBe(370);
  });
  it('代購收和退剛好抵掉：每一筆的「扣」結清前後一樣', () => {
    const g = { ...h, proxies: [due('1', 500, { member_id: 'mei' }), due('2', -500, { member_id: 'mei' })] }, Q = proxiesWith(g, 'mei');
    const cut = (t: string) => t.split('\n').filter(l => l.includes('東西')).map(l => l.startsWith('扣 '));
    const before = cut(billText([], g.members[0], g.members[1], '2026-04-01', g.dues!, Q));
    const plan = settlePlan([], 'me', 'mei', 1000, 'keep', g.dues!, Q), after = applySettle(g, { other: 'mei', on: '2026-04-01', plan, newId: 'n' }, 'n');
    expect(before).toEqual([true, false]);
    for (const members of [g.members, [M('me', '小君', 'u1'), M('mei', '小美', 'u2')]])
      expect(cut(settledText(after.settlements[0], { ...after, members }))).toEqual(before);
  });
});
