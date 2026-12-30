/* 代購怎麼算：規格表的每一種情境逐筆對金額，前端預覽和結算引擎用同一組帳算，結果要一樣 */
import { describe, it, expect } from 'vitest';
import { calc, tripSummary, settleTrip } from '@/lib/summary';
import { paidBefore, type PastSettlement } from '@/lib/proxy';
import { runSettlement } from '../../supabase/functions/_shared/settlement-engine';
import type { ExpenseProxyItem, ExpenseWithSplits, TripWithMembers } from '@/types/database';

const M = ['mei', 'ming', 'rozi'] as const;               // 小美付錢、阿明、旅伴
const trip = { id: 't', name: 'ZZ', start_date: '2026-12-01', end_date: '2026-12-05', status: 'active', kind: 'trip', currency: 'JPY', settlement_mode: 'direct', hub_member_id: null,
  cash_rate_twd: null, cash_rate_foreign: null, trip_members: M.map((id, i) => ({ id, name: id, emoji: '', sort_order: i })) } as unknown as TripWithMembers;
let k = 0;
const item = (o: Partial<ExpenseProxyItem> = {}): ExpenseProxyItem => ({ id: `i${++k}`, expense_id: 'e', buyer_member_id: null, for_member_id: null, outside: false, amount_foreign: null, amount_twd: null, cash: false, sort_order: k, ...o });
const exp = (items: ExpenseProxyItem[] | undefined, o: Partial<ExpenseWithSplits> = {}, on: readonly string[] = M) => ({ id: `e${++k}`, title: 'ZZ', category_emoji: '', expense_date: '2026-12-02', created_at: '2026-12-02', payer_member_id: 'mei',
  foreign_amount: 10000, twd_amount: 2100, twd_pending: o.twd_amount === null, expense_type: 'shared', individual_member_id: null, split_fill_currency: 'TWD', settled_on_spot: false, is_sponsor: false,
  expense_splits: on.map(m => ({ member_id: m, is_participating: true, split_amount: null, split_amount_foreign: null, split_pending: false })), expense_proxy_items: items, ...o }) as unknown as ExpenseWithSplits;
/** 兩邊各算一次，比過一樣才回傳 */
function both(list: ExpenseWithSplits[], past: PastSettlement[] = []) {
  const S = tripSummary(trip, list, 'active'), F = settleTrip(S, list, trip, { past });
  const B = runSettlement(trip.trip_members, list.filter(e => e.twd_amount != null).map(e => ({ ...e, twd_amount: e.twd_amount!, proxies: e.expense_proxy_items })) as never,
    list.flatMap(e => e.expense_splits.map(s => ({ ...s, expense_id: e.id }))) as never, F.paid);
  const fmt = (t: { from: string; to: string; amount: number }) => `${t.from}→${t.to} ${t.amount}`;
  expect(B.items.map(i => fmt({ from: i.from_member_id, to: i.to_member_id, amount: i.amount })).sort()).toEqual(F.tx.map(fmt).sort());
  expect(Object.values(F.net).reduce((a, b) => a + b, 0)).toBeCloseTo(0, 6);
  expect(Object.values(S.per).reduce((a, b) => a + b, 0)).toBeCloseTo(S.total, 6);
  return { S, net: F.net, tx: F.tx.map(fmt).sort() };
}
const cost = (e: ExpenseWithSplits) => calc(e, trip, trip.trip_members).shares;

describe('規格表：小美付 ¥10,000／$2,100，一起分 3 人，其中一件是阿明幫的', () => {
  it('金額還不知道：先照原本的分法，每人 700', () => {
    const r = both([exp([item({ buyer_member_id: 'ming' })])]);
    expect(r.tx).toEqual(['ming→mei 700', 'rozi→mei 700']); expect(r.net.mei).toBe(1400);
  });
  it('填 ¥3,000、幫沒同行的人：那一件 630 算阿明的，剩下每人 490；阿明另外去收 630', () => {
    const e = exp([item({ buyer_member_id: 'ming', outside: true, amount_foreign: 3000 })]), r = both([e]);
    expect(r.tx).toEqual(['ming→mei 1120', 'rozi→mei 490']);
    expect(r.S.total).toBe(1470); expect(r.S.outsideTotal).toBe(630); expect(r.S.per).toEqual({ mei: 490, ming: 490, rozi: 490 });
  });
  it('託買的是同行的旅伴：旅伴認 630，阿明只出自己的 490', () => {
    expect(both([exp([item({ buyer_member_id: 'ming', for_member_id: 'rozi', amount_foreign: 3000 })])]).tx).toEqual(['ming→mei 490', 'rozi→mei 1120']);
  });
  it('阿明自己要的：跟幫外人一樣是 1,120，但算這趟的花費', () => {
    const r = both([exp([item({ buyer_member_id: 'ming', for_member_id: 'ming', amount_foreign: 3000 })])]);
    expect(r.tx).toEqual(['ming→mei 1120', 'rozi→mei 490']); expect(r.S.total).toBe(2100); expect(r.S.per.ming).toBe(1120);
  });
  it('兩個人各幫別人買：阿明 630、小美 420，剩下每人 350', () => {
    const e = exp([item({ buyer_member_id: 'ming', outside: true, amount_foreign: 3000 }), item({ outside: true, amount_foreign: 2000 })]);
    expect(cost(e)).toEqual({ mei: 770, ming: 980, rozi: 350 });
    expect(both([e]).tx).toEqual(['ming→mei 980', 'rozi→mei 350']);
  });
  it('付清之後才補 ¥3,000：只多轉差額，之前付的不再要一次', () => {
    const it0 = item({ buyer_member_id: 'ming' }), before = both([exp([it0])]);
    const past: PastSettlement[] = [{ created_at: '2026-12-10', settlement_items: before.tx.map(t => { const [p, a] = t.split(' '), [f, g] = p.split('→'); return { from_member_id: f, to_member_id: g, amount: +a, is_cleared: true }; }) }];
    const after = both([exp([{ ...it0, outside: true, amount_foreign: 3000 }])], past);
    expect(after.net).toEqual({ mei: 210, ming: -420, rozi: 210 });
    expect(after.tx).toEqual(['ming→mei 210', 'ming→rozi 210']);
  });
});

describe('其他情境', () => {
  it('台幣還沒填：不算進轉帳，也不寫成 0', () => {
    const e = exp([item({ outside: true, amount_foreign: 3000 })], { twd_amount: null });
    expect(both([e]).tx).toEqual([]); expect(calc(e, trip, trip.trip_members).proxy!.parts[0]).toMatchObject({ twd: null, frn: 3000 });
  });
  it('小美幫沒同行的人買整筆：大家都不用給，也不算這趟花費', () => {
    const r = both([exp([item({ outside: true })], {}, ['mei'])]);
    expect(r.tx).toEqual([]); expect([r.S.total, r.S.outsideTotal]).toEqual([0, 2100]);
  });
  it('幫誰還沒填：算這趟的花費', () => expect(both([exp([item()], {}, ['mei'])]).S.total).toBe(2100));
  it('幫旅伴買、當場給了現金：不用再給', () => expect(both([exp([item({ for_member_id: 'rozi', cash: true })], {}, ['mei'])]).tx).toEqual([]));
  it('付款人幫旅伴買 X：付款人多拿 X、旅伴多付 X', () => expect(both([exp([item({ for_member_id: 'rozi', amount_foreign: 3000 })], {}, ['mei'])]).net).toEqual({ mei: 630, ming: 0, rozi: -630 }));
  it('幾件都沒填金額：平分，除不盡的歸付款人', () => expect(cost(exp([item({ for_member_id: 'ming' }), item({ for_member_id: 'rozi' }), item({ outside: true })], { foreign_amount: null, twd_amount: 100 }))).toEqual({ mei: 34, ming: 33, rozi: 33 }));
  it('換付款人：沒寫誰幫的那件跟著換，換回來一模一樣', () => {
    const e = exp([item({ outside: true, amount_foreign: 3000 })]), a = both([e]).tx;
    expect(both([{ ...e, payer_member_id: 'rozi' }]).net.rozi).toBe(1470 - 490);
    expect(both([{ ...e, payer_member_id: 'mei' }]).tx).toEqual(a);
  });
  it('填的比整筆多：算得出來是超過', () => expect(calc(exp([item({ amount_foreign: 6000 }), item({ amount_foreign: 4001 })]), trip, trip.trip_members).proxy!.over).toBe(true));
  it('沒有代購件：陣列是空的、欄位不存在，算出來都跟原本一樣', () => {
    const a = exp(undefined, { twd_amount: 1000 }), b = { ...a, expense_proxy_items: [] };
    expect(cost(b)).toEqual(cost(a)); expect(cost(a)).toEqual({ mei: 334, ming: 333, rozi: 333 }); expect(both([b]).tx).toEqual(both([a]).tx);
  });
  it('隨機 500 筆：分攤加起來＝整筆、前後端轉帳一樣', () => {
    let s = 7; const R = (n: number) => (s = (s * 1103515245 + 12345) % 2147483648, Math.floor(s / 65536) % n);
    for (let n = 0; n < 500; n++) {
      const f = 100 + R(20000), t = 50 + R(5000); let room = f;
      const e = exp(Array.from({ length: 1 + R(4) }, () => {
        const a = R(3) ? 1 + R(Math.max(1, Math.floor(room / 2))) : null; if (a) room -= a;
        const kind = R(3);
        return item({ buyer_member_id: R(2) ? M[R(3)] : null, for_member_id: kind === 1 ? M[R(3)] : null, outside: kind === 2, amount_foreign: a, cash: !R(4) });
      }), { foreign_amount: f, twd_amount: t, payer_member_id: M[R(3)] }, M.slice(0, 1 + R(3)));
      expect(Object.values(cost(e)).reduce<number>((a, b) => a + (b ?? 0), 0)).toBe(t); both([e]);
    }
  });
});

describe('已經付清多少', () => {
  const st = (d: string, amount: number, is_cleared: boolean, carries = false, [f, g] = ['ming', 'mei']): PastSettlement => ({ created_at: d, carries, settlement_items: [{ from_member_id: f, to_member_id: g, amount, is_cleared }] });
  const P = (...s: PastSettlement[]) => paidBefore(s).map(p => `${p.from}→${p.to} ${p.amount}`);
  it('全額付清兩次：只算最近那一次', () => expect(P(st('2026-12-01', 300, true), st('2026-12-02', 500, true))).toEqual(['ming→mei 500']));
  it('先全額、再付差額：加起來', () => expect(P(st('2026-12-01', 300, true), st('2026-12-02', 200, true, true))).toEqual(['ming→mei 500']));
  it('差額還沒付：只有前面那次', () => expect(P(st('2026-12-01', 300, true), st('2026-12-02', 200, false, true))).toEqual(['ming→mei 300']));
  it('差額是反方向：抵掉', () => expect(P(st('2026-12-01', 300, true), st('2026-12-02', 100, true, true, ['mei', 'ming']))).toEqual(['ming→mei 200']));
  it('都沒付過：沒有', () => expect(P(st('2026-12-01', 300, false))).toEqual([]));
  it('沒有代購的行程照舊：付清了重新計算還是全額', () => {
    const l = [exp(undefined)]; expect(both(l, [st('2026-12-01', 700, true)]).tx).toEqual(['ming→mei 700', 'rozi→mei 700']);
  });
});
