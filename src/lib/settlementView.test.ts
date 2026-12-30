/* 修-11　凍結值還是即時值（分享頁與結算頁共用）＋ money() 負零 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { settlementView, partIdsOf } from './settlementView';
import { money } from './format';

const items = [
  { from_member_id: 'a', to_member_id: 'c', amount: 100 },
  { from_member_id: 'b', to_member_id: 'c', amount: 100 },
];
const live = {
  tx: [{ from: 'a', to: 'c', amount: 200 }, { from: 'b', to: 'c', amount: 200 }],
  net: { a: -200, b: -200, c: 400 },
};
const ids = ['a', 'b', 'c'];

describe('修-11 settlementView', () => {
  it('active（重新計算之後）即使有舊 confirmed → 一律即時值', () => {
    for (const st of ['active', 'planned']) {
      const v = settlementView(st, items, live, ids);
      expect(v.frozen).toBe(false);
      expect(v.tx).toEqual(live.tx);
      expect(v.net).toEqual(live.net);
      expect(v.stale).toBe(false);
    }
  });
  it('settled／archived → 凍結值，淨額由轉帳反推；跟即時差 > 1 → stale', () => {
    for (const st of ['settled', 'archived']) {
      const v = settlementView(st, items, live, ids);
      expect(v.frozen).toBe(true);
      expect(v.tx.map(x => x.amount)).toEqual([100, 100]);
      expect(v.net).toEqual({ a: -100, b: -100, c: 200 });
      expect(v.stale).toBe(true);
    }
  });
  it('settled 且帳沒變 → 不 stale；差 1 元以內也不算', () => {
    const same = { tx: [], net: { a: -100, b: -101, c: 201 } };
    expect(settlementView('settled', items, same, ids).stale).toBe(false);
  });
  it('沒有 confirmed（null）→ 即時值；confirmed 但 0 筆轉帳 → 凍結（之後補記會 stale）', () => {
    expect(settlementView('settled', null, live, ids).frozen).toBe(false);
    expect(settlementView('settled', null, live, ids).tx).toEqual(live.tx);
    const z = settlementView('settled', [], live, ids);
    expect(z.frozen).toBe(true);
    expect(z.tx).toEqual([]);
    expect(z.stale).toBe(true);
    expect(settlementView('settled', [], { tx: [], net: { a: 0, b: 0, c: 0 } }, ids).stale).toBe(false);
  });
  it('兩頁都改走共用函式，不再各自判斷', () => {
    for (const f of ['src/pages/SharePage.tsx', 'src/pages/SettlementPage.tsx']) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).toContain('settlementView(');
      expect(src, f).not.toMatch(/confirmed \?/);
      expect(src, f).not.toMatch(/items\.length > 0/);
    }
  });
});

describe('修-11 money() 負零', () => {
  it('-0.3、-0 不顯示負號；-5 照舊', () => {
    expect(money(-0.3)).not.toContain('-');
    expect(money(-0)).not.toContain('-');
    expect(money(-0.3)).toBe('$ 0');
    expect(money(-5)).toBe('$ -5');
    expect(money(-0.2, { sym: '₩', rate: 1 })).toBe('₩ 0');
    expect(money(0, { sym: '₩', raw: -0.4 })).toBe('₩ 0');
  });
});

describe('partIdsOf：付清過、日常那邊還要再給', () => {
  it('看差額的方向，反過來也抓得到；沒差或讀不到就沒有', () => {
    expect(partIdsOf([{ from: 'b', to: 'a', left: 30 }])).toEqual(['b>a']);
    expect(partIdsOf([{ from: 'b', to: 'a', left: -550 }])).toEqual(['a>b']);
    expect(partIdsOf([{ from: 'b', to: 'a', left: 0 }, { from: 'c', to: 'a', left: null }])).toEqual([]);
    expect(partIdsOf(undefined)).toEqual([]);
  });
});
