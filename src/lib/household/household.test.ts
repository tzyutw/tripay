/* 日常記帳的算法。數字都是編的。 */
import { describe, it, expect } from 'vitest';
import { evaluate, press, pretty } from './calc';
import { categoriesOf } from './categories';
import {
  billText, canWaive, invitable, mayDeleteEntry, categorySums, cost, defaultRest, draftOf, draftShares, findDuplicate, isOver, leftWith, maybeSame, monthList, monthSum,
  needsWho, netWith, openWith, recentTitles, settlementsWith, settlePlan, spaced, splitAmounts, toggleWho, withMode, withPayer,
  type Draft, type Payer,
  duesWith, netAll, oldDuesWith, settledText, waitingWith, restText } from './ledger';
import { applySettle } from './api';
import type { TripDue, HEntry, HMember, Household, HShare } from './types';

let n = 0;
const sh = (member_id: string, amount: number, o: Partial<HShare> = {}): HShare =>
  ({ member_id, amount, fixed: false, repaid: 0, waived: 0, scope: 'personal', ...o });
const en = (o: Partial<HEntry> & { household_shares: HShare[] }): HEntry => ({
  id: `e${++n}`, kind: 'out', entry_date: '2026-12-05', category: '房租', category_emoji: '🏠', title: '房租', amount: 18000,
  payer_member_id: 'me', split_mode: 'split', created_by: 'u', created_at: `2026-12-05T00:00:${String(n % 60).padStart(2, '0')}Z`,
  updated_at: 'x', ...o,
});
const rent = () => en({ household_shares: [sh('me', 9000, { scope: 'home' }), sh('mei', 9000)] });
const power = () => en({ title: '電費', amount: 1860, payer_member_id: 'mei', household_shares: [sh('me', 930, { scope: 'home' }), sh('mei', 930)] });
const ticket = () => en({ title: '高鐵票', amount: 1490, split_mode: 'lend', household_shares: [sh('me', 0), sh('mei', 1490)] });
const M = (id: string, name: string): HMember => ({ id, name, emoji: '', user_id: null, sort_order: 0 });

describe('每個人各出多少', () => {
  it('平分的零頭歸付錢的人', () => {
    expect(splitAmounts(100, 'a', ['a', 'b', 'c'])).toEqual({ a: 34, b: 33, c: 33 });
    expect(splitAmounts(100, 'b', ['a', 'b', 'c'])).toEqual({ a: 33, b: 34, c: 33 });
  });
  it('有填的照填，沒填的平分剩下的', () => {
    expect(splitAmounts(1000, 'a', ['a', 'b', 'c'], { b: 300 })).toEqual({ a: 350, b: 300, c: 350 });
  });
  it('全部都填但沒分完，剩的歸付錢的人', () => {
    expect(splitAmounts(1000, 'a', ['a', 'b'], { a: 100, b: 300 })).toEqual({ a: 700, b: 300 });
  });
  it('填 0 也算有填', () => { expect(splitAmounts(500, 'a', ['a', 'b'], { b: 0 })).toEqual({ a: 500, b: 0 }); });
  it('任何分法加起來都等於總額', () => {
    for (const amt of [1, 2, 7, 100, 999, 18001]) for (const ids of [['a', 'b'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd', 'e']])
      expect(Object.values(splitAmounts(amt, 'a', ids)).reduce((x, y) => x + y, 0)).toBe(amt);
  });
});

describe('付多少算多少，家人還了再扣', () => {
  it('付 18,000 就算 18,000；還了 9,000 剩 9,000', () => {
    const e = rent();
    expect(cost(e, 'me')).toBe(18000);
    e.household_shares[1].repaid = 9000;
    expect(cost(e, 'me')).toBe(9000);
    expect(cost(e, 'mei')).toBe(9000);
  });
  it('別人付的，等我還了才算', () => {
    const e = power();
    expect(cost(e, 'me')).toBe(0);
    e.household_shares[0].repaid = 930;
    expect(cost(e, 'me')).toBe(930);
    expect(cost(e, 'mei')).toBe(930);
  });
  it('說好不用補的零頭還是我付的', () => {
    const e = rent(); Object.assign(e.household_shares[1], { repaid: 8990, waived: 10 });
    expect(cost(e, 'me')).toBe(9010);
    expect(leftWith(e, 'me', 'mei')).toBe(0);
  });
  it('一個月：家用＋個人＝總數，收入不混進來，還款扣在那筆帳的月份', () => {
    const a = rent(), b = en({ title: '便當', amount: 110, split_mode: 'self', household_shares: [sh('me', 110)] }),
      c = en({ kind: 'in', title: '薪水', amount: 45000, split_mode: 'self', household_shares: [sh('me', 45000)] }),
      d = en({ entry_date: '2026-11-30', amount: 500, split_mode: 'self', household_shares: [sh('me', 500)] });
    a.household_shares[1].repaid = 9000;
    const m = monthSum([a, b, c, d], 'me', '2026-12');
    expect(m).toMatchObject({ paid: 9110, home: 9000, personal: 110, income: 45000, back: { mei: 9000 } });
    expect(m.all).toHaveLength(3);
    /* 各類加起來減掉還款，等於總數 */
    expect(categorySums(m.out, 'me').reduce((x, y) => x + y.total, 0) - 9000).toBe(m.paid);
  });
  it('家用個人各自標：同一筆，小美那邊是個人', () => {
    const e = rent();
    expect(monthSum([e], 'me', '2026-12').home).toBe(18000);
    e.household_shares[1].repaid = 9000;
    expect(monthSum([e], 'mei', '2026-12')).toMatchObject({ home: 0, personal: 9000 });
  });
});

describe('跟家人的帳', () => {
  it('互相抵掉；兩邊看到同一個數字、方向相反', () => {
    const L = [rent(), power(), ticket()];
    expect(netWith(openWith(L, 'me', 'mei'), 'me', 'mei')).toBe(9560);
    expect(netWith(openWith(L, 'mei', 'me'), 'mei', 'me')).toBe(-9560);
  });
  it('三個人分、別人付的，我只欠付錢的那位', () => {
    const e = en({ amount: 900, payer_member_id: 'mei', household_shares: [sh('mei', 300), sh('me', 300), sh('ming', 300)] });
    expect(leftWith(e, 'me', 'mei')).toBe(-300);
    expect(leftWith(e, 'me', 'ming')).toBe(0);
    expect(leftWith(e, 'mei', 'ming')).toBe(300);
  });
  const total = (p: ReturnType<typeof settlePlan>, L: HEntry[], me: string) =>
    p.items.reduce((a, i) => a + (L.find(e => e.id === i.entry_id)!.payer_member_id === me ? 1 : -1) * i.repaid, 0);
  const apply = (p: ReturnType<typeof settlePlan>, L: HEntry[]) => p.items.forEach(i => {
    const e = L.find(x => x.id === i.entry_id)!, s = e.household_shares.find(x => x.amount - x.repaid - x.waived === i.left && x.member_id !== e.payer_member_id)!;
    s.repaid += i.repaid; s.waived += i.waived;
  });
  it('剛好結清：每筆歸零，分回去的加起來等於轉帳金額', () => {
    const L = [rent(), power(), ticket()], p = settlePlan(L, 'me', 'mei', 9560, 'off');
    expect(p).toMatchObject({ net: 9560, amount: 9560, gap: 0 });
    expect(total(p, L, 'me')).toBe(9560);
    apply(p, L);
    expect(openWith(L, 'me', 'mei')).toHaveLength(0);
  });
  it('少轉 10 元、不用補：記在最大那筆，全部結清', () => {
    const L = [rent(), power(), ticket()], p = settlePlan(L, 'me', 'mei', 9550, 'off');
    expect(p.items.find(i => i.waived)).toEqual({ entry_id: L[0].id, left: 9000, repaid: 8990, waived: 10 });
    expect(total(p, L, 'me')).toBe(9550);
    apply(p, L);
    expect(openWith(L, 'me', 'mei')).toHaveLength(0);
  });
  it('先還一部分、留到下次：剩下的還在', () => {
    const L = [rent(), power(), ticket()], p = settlePlan(L, 'me', 'mei', 300, 'keep');
    expect(total(p, L, 'me')).toBe(300);
    apply(p, L);
    expect(netWith(openWith(L, 'me', 'mei'), 'me', 'mei')).toBe(9260);
  });
  it('多轉的：不用找就結清，留到下次就變成我欠對方', () => {
    for (const [rest, after] of [['off', 0], ['keep', -40]] as const) {
      const L = [rent(), power(), ticket()], p = settlePlan(L, 'me', 'mei', 9600, rest);
      expect(total(p, L, 'me')).toBe(9600);
      apply(p, L);
      expect(netWith(openWith(L, 'me', 'mei'), 'me', 'mei')).toBe(after);
    }
  });
  it('我欠對方：轉帳金額是負的', () => {
    const L = [power()], p = settlePlan(L, 'me', 'mei', 930, 'off');
    expect(p).toMatchObject({ net: -930, amount: -930 });
    expect(p.items).toEqual([{ entry_id: L[0].id, left: 930, repaid: 930, waived: 0 }]);
  });
  it('剛好互相抵掉：不用轉，兩筆都結清', () => {
    const L = [en({ amount: 200, household_shares: [sh('me', 100), sh('mei', 100)] }), en({ amount: 200, payer_member_id: 'mei', household_shares: [sh('me', 100), sh('mei', 100)] })];
    const p = settlePlan(L, 'me', 'mei', 0, 'off');
    expect(p).toMatchObject({ net: 0, amount: 0, gap: 0 });
    apply(p, L);
    expect(openWith(L, 'me', 'mei')).toHaveLength(0);
  });
  it('差 10 元內當零頭，更多就留到下次', () => { expect([10, -10, 11, -11].map(defaultRest)).toEqual(['off', 'off', 'keep', 'keep']); });
  it('結過的：從兩邊看方向相反，零頭都寫「不用補」', () => {
    const s = { id: 's', from_member_id: 'mei', to_member_id: 'me', amount: 9550, settled_on: '2026-12-23', created_at: 'x',
      household_settlement_items: [{ entry_id: 'a', member_id: 'mei', repaid: 10480, waived: 10 }, { entry_id: 'b', member_id: 'me', repaid: 930, waived: 0 }], household_settlement_trips: [] };
    expect(settlementsWith([s], 'me', 'mei')[0]).toMatchObject({ amount: 9550, waived: 10, count: 2 });
    expect(settlementsWith([s], 'mei', 'me')[0]).toMatchObject({ amount: -9550, waived: 10 });
    expect(settlementsWith([s], 'me', 'ming')).toEqual([]);
  });
  it('貼到 LINE 的文字', () => {
    const L = [rent(), { ...power(), entry_date: '2026-12-15' }, { ...ticket(), entry_date: '2026-12-16' }];
    expect(billText(L, M('me', 'Rozi'), M('mei', '小美'), '2026-12-23')).toBe(
      '小美和 Rozi 的帳（到 12/23）\n12/5 房租 18,000 ÷ 2 ＝ $9,000\n扣 12/15 電費 1,860 ÷ 2 ＝ $930\n12/16 高鐵票 $1,490\n小美要給 Rozi $9,560');
    expect(billText(L, M('mei', '小美'), M('me', 'Rozi'), '2026-12-23').split('\n').pop()).toBe('小美要給 Rozi $9,560');
  });
  it('中文名字前後不留空格', () => { expect(spaced('小美')).toBe('小美'); expect(spaced('Ann')).toBe(' Ann '); });
});

describe('記一筆', () => {
  const d = (o: Partial<Draft> = {}): Draft => ({ newId: 'n', kind: 'out', date: '2026-12-23', expr: '', title: '', category: '其他', emoji: '',
    auto: true, payer: 'me', mode: 'self', who: [], fix: {}, scope: 'personal', scopeSet: false, ...o });
  it('別人付的就沒有「自己出」，付錢的人一定在裡面', () => {
    expect(withPayer(d(), 'me', 'mei')).toMatchObject({ payer: 'mei', mode: 'split', who: ['mei'] });
    expect(toggleWho(withPayer(d(), 'me', 'mei'), 'mei').who).toEqual(['mei']);
  });
  it('幫人先付只選一個人；別人幫我付不用選', () => {
    expect(withMode(d({ mode: 'split', who: ['mei', 'ming'] }), 'me', 'lend').who).toEqual(['mei']);
    expect(needsWho(d({ mode: 'lend' }), 'me')).toBe(true);
    expect(needsWho(d({ mode: 'lend', payer: 'mei' }), 'me')).toBe(false);
  });
  it('送出去的每一種都有我、有付錢的人、加起來等於總額', () => {
    const cases = [d(), d({ kind: 'in' }), d({ mode: 'split', who: ['mei', 'ming'] }), d({ mode: 'split', who: ['mei'], fix: { mei: 7 } }),
      d({ mode: 'lend', who: ['mei'] }), d({ mode: 'lend', payer: 'mei' }), withPayer(d({ who: ['ming'] }), 'me', 'mei')];
    for (const c of cases) {
      const s = draftShares(c, 'me', 101);
      expect(s.reduce((a, x) => a + x.amount, 0)).toBe(101);
      expect(s.map(x => x.member_id)).toEqual(expect.arrayContaining(['me', c.payer]));
      expect(new Set(s.map(x => x.member_id)).size).toBe(s.length);
    }
  });
  it('打開舊的再存，內容不變', () => {
    for (const e of [rent(), power(), ticket(), en({ amount: 1000, household_shares: [sh('me', 700), sh('mei', 300, { fixed: true })] }),
      en({ amount: 640, payer_member_id: 'mei', split_mode: 'lend', household_shares: [sh('mei', 0), sh('me', 640)] })]) {
      const back = draftShares(draftOf(e, 'me'), 'me', e.amount);
      expect(Object.fromEntries(back.map(s => [s.member_id, s.amount]))).toEqual(Object.fromEntries(e.household_shares.map(s => [s.member_id, s.amount])));
    }
  });
  it('退款（負的）：分法跟正的一樣，只是每個人都變號；存了再打開還是一樣', () => {
    const d = { ...draftOf(rent(), 'me'), payer: 'me', mode: 'split' as const, who: ['mei', 'ming'], fix: {} }, plus = draftShares(d, 'me', 101), minus = draftShares(d, 'me', -101);
    expect(minus.map(s => s.amount)).toEqual(plus.map(s => -s.amount)); expect(minus.reduce((a, s) => a + s.amount, 0)).toBe(-101);
    const fixed = draftShares({ ...d, fix: { mei: 20 } }, 'me', -101), e = { ...rent(), amount: -101, split_mode: 'split' as const, household_shares: fixed.map(s => ({ ...s, repaid: 0, waived: 0, scope: 'home' as const })) };
    expect(fixed.find(s => s.member_id === 'mei')!.amount).toBe(-20); expect(draftShares(draftOf(e, 'me'), 'me', -101)).toEqual(fixed);
    expect(draftShares({ ...d, mode: 'lend', who: ['mei'] }, 'me', -50).map(s => s.amount)).toEqual([0, -50]);
  });
  it('填的超過總額要擋；拿掉的人填過的不算', () => {
    expect(isOver(d({ mode: 'split', who: ['mei'], fix: { mei: 101 } }), 'me', 100)).toBe(true);
    expect(isOver(d({ mode: 'split', who: ['mei'], fix: { ming: 101 } }), 'me', 100)).toBe(false);
  });
  it('常用名稱：同類別、不重複、新的在前', () => {
    const L = [['A', '2026-12-01'], ['B', '2026-12-03'], ['A', '2026-12-02'], ['房租', '2026-12-05']]
      .map(([title, entry_date]) => en({ title, entry_date, household_shares: [sh('me', 1)] }));
    expect(recentTitles(L, d({ auto: false, category: '房租' })).map(e => e.title)).toEqual(['B', 'A']);
    expect(recentTitles(L, d({ auto: false, category: '午餐' }))).toEqual([]);
  });
});

describe('計算機', () => {
  const type = (s: string) => [...s].reduce((x, k) => press(x, k), '');
  it.each([['120+80×2', 280], ['100÷3', 33], ['5−8', -3], ['12+', 12], ['', 0], ['8÷0', 0], ['1.005×100', 101], ['0.5', 1]])('%s ＝ %d', (x, v) => expect(evaluate(x)).toBe(v));
  it('連按運算子只留最後一個；開頭按運算子沒反應', () => { expect(type('+5+×3')).toBe('5×3'); });
  it('前面不會多一個 0，小數點只有一個', () => { expect(type('007')).toBe('7'); expect(type('1..5')).toBe('1.5'); expect(type('.5')).toBe('0.5'); });
  it('最多 9 位數', () => { expect(type('12345678901')).toBe('123456789'); });
  it('千分位', () => { expect(pretty('12000+3.5')).toBe('12,000 + 3.5'); });
});

describe('月份、類別、可能記過了', () => {
  it('路線從第一筆到這個月，跨年、中間空的也在', () => {
    expect(monthList([en({ entry_date: '2025-11-30', household_shares: [] })], '2026-02-01', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(monthList([], '2026-02-01', '2026-02')).toEqual(['2026-02']);
  });
  it('自己加的在前面；拿掉的不出現；「其他」拿不掉', () => {
    const L = categoriesOf([{ kind: 'out', name: '寵物', emoji: '', scope: 'home', hidden: false }, { kind: 'out', name: '酒類', emoji: '🍷', scope: 'personal', hidden: true },
      { kind: 'out', name: '其他', emoji: '', scope: 'personal', hidden: true }], 'out').map(c => c.name);
    expect(L[0]).toBe('寵物');
    expect(L).not.toContain('酒類');
    expect(L).toContain('其他');
  });
  it('同金額、前後 3 天內才問；國外的差 8% 以內也問', () => {
    const c = (o = {}) => [{ date: '2026-12-20', twd: 1000, foreign: false, what: 'x', where: 'y', by: '', ...o }];
    expect(findDuplicate(1000, '2026-12-23', c())).toBeTruthy();
    expect(findDuplicate(1000, '2026-12-24', c())).toBeFalsy();
    expect(findDuplicate(1001, '2026-12-20', c())).toBeFalsy();
    expect(findDuplicate(1050, '2026-12-20', c({ foreign: true }))).toBeTruthy();
    expect(findDuplicate(1100, '2026-12-20', c({ foreign: true }))).toBeFalsy();
  });
  it('付的人確定不同就不拿來問；認不出來的照樣問；前面那筆不是，後面那筆還是問得到', () => {
    const c = (what: string, payer?: Payer) => ({ date: '2026-12-20', twd: 1000, foreign: false, what, where: 'y', by: '', payer });
    const me = { person: 'p-me', name: 'Rozi', me: true }, mei = { person: 'p-mei', name: '小美', me: false };
    const names = (by: Payer, ...L: ReturnType<typeof c>[]) => maybeSame(by, L).map(x => x.what);
    expect(names(me, c('我付的', me), c('小美付的', mei), c('不知道誰付的'))).toEqual(['我付的', '不知道誰付的']);
    expect(names(mei, c('我付的', me), c('小美付的', mei), c('阿明付的', { person: 'p-ming', name: '阿明', me: false }))).toEqual(['小美付的']);
    expect(names({ ...mei, person: null }, c('沒連通訊錄', { person: null, name: '美美', me: false })), '兩邊名字不同但對不出是誰').toEqual(['沒連通訊錄']);
    expect(names(me, c('行程沒標哪位是自己', { person: null, name: '老婆' })), '不知道是不是我').toEqual(['行程沒標哪位是自己']);
    expect(names(mei, c('通訊錄有兩個小美', { person: 'p-mei2', name: '小美 ', me: false })), '同名不同編號').toEqual(['通訊錄有兩個小美']);
    expect(names(mei, c('哪位是你標錯了', { person: 'p-mei', name: '美美', me: true })), '同編號').toEqual(['哪位是你標錯了']);
    expect(findDuplicate(1000, '2026-12-20', maybeSame(me, [c('小美付的', mei), c('我付的', me)]))?.what).toBe('我付的');
  });
});

describe('審查時找到的', () => {
  const back = (repaid: number) => { const e = rent(); return { ...e, household_shares: e.household_shares.map(s => s.member_id === 'mei' ? { ...s, repaid } : s) }; };
  it('還過一部分，貼到 LINE 的算式對得起來', () => {
    expect(billText([back(3000)], M('me', 'Rozi'), M('mei', '小美'), '2026-12-23')).toContain('＝ $9,000，已經還 $3,000，還剩 $6,000');
  });
  it('多還了就寫多還，而且算在另一邊', () => {
    expect(billText([back(9500)], M('me', 'Rozi'), M('mei', '小美'), '2026-12-23')).toMatch(/已經還 \$9,500，多還 \$500\nRozi 要給小美 \$500$/);
  });
  it('沒分完的帳，之後把金額改小不會卡住', () => {
    const s = draftShares({ ...draftOf(rent(), 'me'), fix: { me: 100, mei: 300 } }, 'me', 5000);
    expect(s).toEqual([{ member_id: 'me', amount: 4700, fixed: false }, { member_id: 'mei', amount: 300, fixed: true }]);
  });
  it('差很多時，只有吃虧的人能說不用補', () => {
    expect([canWaive(9000, 500), canWaive(-9000, 500), canWaive(-9000, 10), canWaive(9000, -500), canWaive(-9000, -500)]).toEqual([true, false, true, false, true]);
  });
  it('存好、打開、再存，每個人的份都不變', () => {
    const d = { ...draftOf(rent(), 'me'), who: ['mei', 'ming'] };
    for (const fix of [{ me: 100 }, { me: 0 }, { mei: 300 }, { me: 100, mei: 300, ming: 5 }] as Record<string, number>[]) {
      const once = draftShares({ ...d, fix }, 'me', 5001);
      const saved = { ...rent(), amount: 5001, household_shares: once.map(s => ({ ...s, repaid: 0, waived: 0, scope: 'home' as const })) };
      expect(draftShares(draftOf(saved, 'me'), 'me', 5001).map(s => s.amount)).toEqual(once.map(s => s.amount));
    }
  });
  it('只還一部分時，沒還到的那筆不送', () => {
    const small = { ...rent(), id: 'small', amount: 200, household_shares: rent().household_shares.map(s => ({ ...s, amount: 100 })) };
    const items = settlePlan([rent(), small], 'me', 'mei', 50, 'keep').items;
    expect(items.length).toBeGreaterThan(0);
    expect(items.every(i => i.repaid || i.waived)).toBe(true);
  });
  it('說好不用找的，算式也對得起來', () => {
    const e = rent(), x = { ...e, amount: 20000, household_shares: e.household_shares.map(s => ({ ...s, amount: 10000, ...(s.member_id === 'mei' ? { repaid: 9005, waived: -5 } : {}) })) };
    expect(billText([x], M('me', 'Rozi'), M('mei', '小美'), '2026-12-23')).toContain('＝ $10,000，已經還 $9,005，多的 $5 不用找，還剩 $1,000');
  });
});

describe('加入和解除之後', () => {
  const home = (mei: string | null, extra: Partial<HMember>[] = []): Household => ({ me: 'me', owner: 'me', entries: [], settlements: [], categories: [], dues: [],
    members: [{ ...M('me', 'Rozi'), user_id: 'u-me' }, { ...M('mei', '小美'), user_id: mei }, ...extra.map((x, i) => ({ ...M(`x${i}`, `x${i}`), ...x }))] });
  const hers = en({ payer_member_id: 'mei', created_by: 'u-mei', household_shares: [sh('mei', 50), sh('me', 50)] });
  it('小美付、小美記的：她在的時候我刪不掉，解除之後刪得掉', () => {
    expect(mayDeleteEntry(home('u-mei'), hers)).toBe(false);
    expect(mayDeleteEntry(home(null), hers)).toBe(true);
    expect(mayDeleteEntry(home(null, [{ user_id: 'u-dad' }]), { ...hers, created_by: 'u-dad' })).toBe(false);
  });
  it('別人帶來的不能邀；自己帶走的可以', () => {
    const H = home(null, [{ name: '同學', brought_by: 'u-mei' }, { name: '媽媽', brought_by: 'u-me' }, { name: '爸爸', user_id: 'u-dad' }]);
    expect(invitable(H).map(m => m.name)).toEqual(['小美', '媽媽']);
  });
});

describe('旅遊、副卡、日常一起結（051）', () => {
  const due = (o: Partial<TripDue> = {}): TripDue => ({ member_id: 'mei', trip_id: 't1', name: '釜山', kind: 'trip', date: '2026-12-05', mine: true, left: 8949, paid: 0, old: false, ...o });
  const H = (o: Partial<Household> = {}): Household => ({ me: 'me', owner: 'me', entries: [], settlements: [], categories: [], dues: [], members: [M('me', 'Rozi'), M('mei', '小美')], ...o });
  it('以前的、還沒結算的都不算進去，別的家人的也不算', () => {
    const h = H({ dues: [due(), due({ trip_id: 't2', old: true }), due({ trip_id: 't3', left: null }), due({ trip_id: 't4', member_id: 'ming' })] });
    expect([duesWith(h, 'mei'), oldDuesWith(h, 'mei'), waitingWith(h, 'mei')].map(L => L.map(d => d.trip_id))).toEqual([['t1'], ['t2'], ['t3']]);
    expect(duesWith(H({ dues: null }), 'mei')).toEqual([]);
  });
  it('一趟有兩位家人只算一筆；結清過也不能把還沒結算的說成都結清了', () => {
    const wait = H({ dues: [due({ left: null }), due({ left: null, member_id: 'ming' })] }), old = H({ dues: [due({ old: true }), due({ old: true, member_id: 'ming' })] });
    for (const done of [false, true]) expect(restText(wait, ['mei', 'ming'], done)).toBe('1 筆旅遊或副卡還沒結算');
    expect([restText(old, ['mei', 'ming']), restText(old, ['mei', 'ming'], true)]).toEqual(['開始記日常之前還有 1 筆', '都結清了']);
    expect([restText(H(), ['mei']), restText(H(), ['mei'], true)]).toEqual(['', '都結清了']);
  });
  it('日常我欠 930、旅遊他欠 8,949：淨額 8,019，兩邊各自付清', () => {
    const L = [power()], p = settlePlan(L, 'me', 'mei', 8019, 'off', [due()]);
    expect(p).toMatchObject({ net: 8019, amount: 8019, gap: 0, trips: [{ trip_id: 't1', left: 8949, repaid: 8949, waived: 0 }] });
    expect(p.items).toEqual([{ entry_id: L[0].id, left: 930, repaid: 930, waived: 0 }]);
  });
  it('差額先記在日常的帳上，旅遊盡量一次付清', () => {
    const L = [rent()], owe = leftWith(L[0], 'me', 'mei'), p = settlePlan(L, 'me', 'mei', owe + 8949 - 100, 'keep', [due()]);
    expect(p.items[0].repaid).toBe(owe - 100); expect(p.trips[0].repaid).toBe(8949);
  });
  it('任何金額、任何方向：每一筆拆出來加起來＝實際轉的錢，沒有一塊錢不見', () => {
    for (let i = 0; i < 400; i++) {
      const L = [rent(), power(), ticket()].slice(0, i % 4), T = [due({ left: (i * 37) % 900 + 1 }), due({ trip_id: 't2', left: -((i * 53) % 2100) - 1 })].slice(0, i % 3);
      if (!L.length && !T.length) continue;
      const net = netAll(L, T, 'me', 'mei'), sent = Math.max(net ? 1 : 0, Math.abs(net) + (i % 7) * 40 - 120), rest = i % 2 ? 'off' as const : 'keep' as const, p = settlePlan(L, 'me', 'mei', sent, rest, T);
      const sign = (id: string) => (L.find(e => e.id === id)!.payer_member_id === 'me' ? 1 : -1);
      expect(p.items.reduce((a, x) => a + sign(x.entry_id) * x.repaid, 0) + p.trips.reduce((a, x) => a + x.repaid, 0)).toBe(p.amount);
      const waived = p.items.reduce((a, x) => a + sign(x.entry_id) * x.waived, 0) + p.trips.reduce((a, x) => a + x.waived, 0);
      expect(Math.abs(waived)).toBe(rest === 'off' ? Math.abs(p.gap) : 0);
    }
  });
  it('結清紀錄：從兩邊看方向相反；抵掉的寫扣；金額加起來對得上', () => {
    const s = { id: 's', from_member_id: 'mei', to_member_id: 'me', amount: 8000, settled_on: '2026-12-24', created_at: 'x', household_settlement_items: [],
      household_settlement_trips: [{ trip_id: 't1', name: '釜山', kind: 'trip' as const, on_date: '2026-12-05', dir: 1 as const, repaid: 8900, waived: 5 }, { trip_id: null, name: '11 月帳單', kind: 'statement' as const, on_date: '2026-11-30', dir: -1 as const, repaid: 900, waived: 0 }] };
    expect(settlementsWith([s], 'me', 'mei')[0]).toMatchObject({ amount: 8000, waived: 5, count: 2, trips: 2 });
    expect(settlementsWith([s], 'mei', 'me')[0]).toMatchObject({ amount: -8000, waived: 5 });
    expect(settledText(s, H())).toBe('12/24 結清\n扣 11/30 11 月帳單（副卡帳單） $900\n12/5 釜山（旅遊） $8,905\n零頭 $5 不用補\n小美轉給 Rozi $8,000');
  });
  it('貼到 LINE：旅遊一趟一行，付過一部分的說付過多少', () => {
    expect(billText([], M('me', 'Rozi'), M('mei', '小美'), '2026-12-24', [due({ left: 51, paid: 8949 })])).toBe('小美和 Rozi 的帳（到 12/24）\n12/5 釜山（旅遊） $51，之前付過 $8,949\n小美要給 Rozi $51');
  });
  it('結完不等重讀：付清的從畫面拿掉，付一部分的留下差額，紀錄的方向對', () => {
    const h = H({ dues: [due(), due({ trip_id: 't2', left: -900 })] }), T = duesWith(h, 'mei'), p = settlePlan([], 'me', 'mei', 8000, 'keep', T);
    const n = applySettle(h, { other: 'mei', on: '2026-12-24', plan: p, newId: 's' }, 's');
    expect(n.dues!.map(d => [d.trip_id, d.left, d.paid])).toEqual([['t1', 49, 8900]]);
    expect(n.settlements[0].household_settlement_trips.map(t => t.dir * t.repaid)).toEqual([8900, -900]);
  });
});
