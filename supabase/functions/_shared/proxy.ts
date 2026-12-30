/* 代購怎麼算（純函式）。**結算（edge function）和前端共用這一份**，前端從 `src/lib/proxy.ts` 引用。
 * 資料庫 060 的 `proxy_shares()` 是同一套算法的 SQL 版，兩邊用同一組假資料比對（`supabase/tests/060_代購.cjs`）。
 *
 *   台幣＝整筆台幣 × 這件占的比例，四捨五入；零頭跟著剩下的，歸付款人。
 *   沒填金額：付款人自己幫的平分剩下的（只有一件就是整筆）；別人幫的＝還不知道，先不算給任何人。
 *   幫同行的人：算他的。當場給了付款人現金：算付款人的。
 *   幫沒同行的人、或還沒填幫誰：算幫忙買的那一位的，他再自己去收。
 */
export interface ProxyItem {
  id: string;
  /** 誰幫的。空的＝付款人 */
  buyer_member_id: string | null;
  /** 幫同行的誰 */
  for_member_id: string | null;
  /** 幫沒同行的人（是誰不在這裡）。跟 for_member_id 都沒有＝還沒填幫誰 */
  outside: boolean;
  amount_foreign: number | null;
  amount_twd: number | null;
  cash: boolean;
}

export interface ProxyPart<T extends ProxyItem = ProxyItem> {
  item: T;
  buyer: string;
  /** 這一件算誰的 */
  who: string;
  /** 別人幫的、金額還不知道 */
  unknown: boolean;
  /** 空的＝還算不出來（金額不知道，或整筆台幣還沒填） */
  twd: number | null;
  frn: number | null;
}

export interface ProxySplit<T extends ProxyItem = ProxyItem> {
  parts: ProxyPart<T>[];
  /** 剩下的台幣。整筆台幣還沒填就是 null */
  rest: number | null;
  restForeign: number | null;
  /** 全部都是代購，沒有剩下的（rest 只會是零頭） */
  whole: boolean;
  /** 填的加起來比整筆還多 */
  over: boolean;
  /** 幫沒同行的人買的：不算這趟的花費 */
  outsideTwd: number;
}

const cents = (v: number) => Math.round(v * 100);

export function splitProxies<T extends ProxyItem>(
  e: { payer: string; foreign: number | null; twd: number | null }, items: T[],
): ProxySplit<T> {
  const amt = (i: T) => i.amount_foreign ?? i.amount_twd;
  const inForeign = items.some(i => i.amount_foreign != null), inTwd = items.some(i => i.amount_twd != null);
  /* 都沒填金額：只看比例，用哪個幣別都一樣 */
  const base = inForeign ? cents(e.foreign ?? 0) : inTwd ? cents(e.twd ?? 0) : 1;
  const rows = items.map(item => {
    const buyer = item.buyer_member_id ?? e.payer, a = amt(item);
    return { item, buyer, a, unknown: a == null && buyer !== e.payer,
      who: item.for_member_id ? (item.cash ? e.payer : item.for_member_id) : buyer };
  });
  const filled = rows.reduce((s, r) => s + (r.a == null ? 0 : cents(r.a)), 0);
  const blank = rows.filter(r => r.a == null && !r.unknown).length;
  const left = Math.max(0, base - filled);
  const share = (total: number | null, r: { a: number | null; unknown: boolean }) =>
    r.unknown || total == null || !base ? null
      : r.a != null ? total * cents(r.a) / base : total * left / (blank * base);
  const parts = rows.map(({ a, ...r }) => {
    const t = share(e.twd == null ? null : cents(e.twd), { a, unknown: r.unknown });
    return { ...r, twd: t == null ? null : Math.round(t / 100), frn: share(e.foreign, { a, unknown: r.unknown }) };
  });
  const whole = items.length > 0 && (blank > 0 || filled >= base);
  const sum = (k: 'twd' | 'frn') => parts.reduce((s, p) => s + (p[k] ?? 0), 0);
  return {
    parts, whole, over: filled > base,
    rest: e.twd == null ? null : e.twd - sum('twd'),
    restForeign: e.foreign == null ? null : whole ? 0 : e.foreign - sum('frn'),
    outsideTwd: parts.reduce((s, p) => s + (p.item.outside ? p.twd ?? 0 : 0), 0),
  };
}

// ── 付清後才補代購：只轉差額 ─────────────────────────────────────────────────

export interface PastSettlement {
  created_at: string;
  /** 那一次也是只算差額 */
  carries?: boolean;
  settlement_items: { from_member_id: string; to_member_id: string; amount: number; is_cleared: boolean }[];
}
export interface Paid { from: string; to: string; amount: number }

/** 之前確認過的結算裡，兩個人之間已經付清多少。
 *  全額算的那一次付清了，更早的就都包含在裡面，不再往前加；只算差額的要繼續往前加。
 *  資料庫 `household_trip_state()` 是同一條規則 */
export function paidBefore(past: PastSettlement[]): Paid[] {
  const acc = new Map<string, { a: string; b: string; v: number; stop: boolean }>();
  for (const s of [...past].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at))) {
    const here = new Map<string, { a: string; b: string; v: number; ok: boolean }>();
    for (const i of s.settlement_items ?? []) {
      const [a, b] = [i.from_member_id, i.to_member_id].sort(), k = `${a}|${b}`;
      const h = here.get(k) ?? { a, b, v: 0, ok: true };
      h.v += (i.from_member_id === a ? 1 : -1) * Number(i.amount); h.ok &&= i.is_cleared; here.set(k, h);
    }
    for (const [k, h] of here) {
      const p = acc.get(k) ?? { a: h.a, b: h.b, v: 0, stop: false };
      if (p.stop || !h.ok) continue;
      acc.set(k, { ...p, v: p.v + h.v, stop: !s.carries });
    }
  }
  return [...acc.values()].filter(p => p.v).map(p => p.v > 0 ? { from: p.a, to: p.b, amount: p.v } : { from: p.b, to: p.a, amount: -p.v });
}

/** 這次要不要只算差額。只有跟代購有關的行程才這樣；沒有代購的照舊，重新計算就是全額 */
export function usesCarry(hasProxy: boolean, past: PastSettlement[]): boolean {
  const last = [...past].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at))[0];
  return hasProxy || Boolean(last?.carries);
}
export const carriedPaid = (hasProxy: boolean, past: PastSettlement[]): Paid[] => usesCarry(hasProxy, past) ? paidBefore(past) : [];
