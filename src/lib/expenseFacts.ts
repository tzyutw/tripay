/* 一筆帳攤成「欄位 → 給人看的字」，拿來比兩份差在哪裡。
   「兩個人改到同一筆」和「最近的變動」共用：同一筆帳兩個地方講的要一樣。
   吃的是資料庫的整列（或要送去存的那一列），不是表單。 */
import { money } from '@/lib/format';
import { getCurrencySymbol } from '@/lib/currencies';
import type { ExpenseProxyItem } from '@/types/database';
import { payLabel } from '@/lib/admin/audit';

export type Row = Record<string, unknown>;
export interface FactsCtx {
  /** 成員編號 → 名字 */
  name: (id: string) => string;
  /** 這趟現在的成員，照順序 */
  members: string[];
  currency: string;
}
export type Facts = Map<string, string>;

/** 成員編號 → 名字。同名的後面加表情，表情也一樣就加第幾位：不然付款人換成同名的另一位會看起來沒有變 */
export function nameOfMember(members: { id: string; name: string; emoji?: string | null }[]): (id: string) => string {
  const out = new Map(members.map((m, i) => {
    const twins = members.filter(x => x.name === m.name);
    if (twins.length < 2) return [m.id, m.name] as const;
    return [m.id, `${m.name}（${m.emoji && twins.filter(x => x.emoji === m.emoji).length === 1 ? m.emoji : `第 ${i + 1} 位`}）`] as const;
  }));
  return id => out.get(id) ?? '移除的成員';
}

const NONE = '還沒填';
const n = (v: unknown): number | null => (v == null || v === '' ? null : Number(v));
const day = (v: unknown) => { const [, m, d] = String(v ?? '').split('-'); return d ? `${+m}/${+d.slice(0, 2)}` : NONE; };

/** splits 給 null＝這次沒有動到分帳，也不知道內容，只看主檔 */
export function facts(row: Row, splits: Row[] | null, ctx: FactsCtx, proxies?: ExpenseProxyItem[]): Facts {
  const sym = getCurrencySymbol(ctx.currency), out: Facts = new Map();
  const twd = (v: unknown) => { const x = n(v); return x == null ? NONE : money(x); };
  const forc = (v: unknown) => { const x = n(v); return x == null ? NONE : `${sym} ${x.toLocaleString('en-US', { maximumFractionDigits: 2 })}`; };
  const who = (v: unknown) => (v ? ctx.name(String(v)) : '還沒選');
  out.set('花費', String(row.title ?? '') || '沒有寫');
  out.set('台幣', twd(row.twd_amount));
  out.set('外幣', forc(row.foreign_amount));
  out.set('日期', day(row.expense_date));
  out.set('付錢', row.settled_on_spot ? '當場就清了' : who(row.payer_member_id));
  /* 舊帳沒有自訂名稱，改過一次會把 credit_card 這種代號存進名稱裡：都翻成同一個字 */
  out.set('怎麼付', payLabel(String(row.payment_label || row.payment_method || '')));
  out.set('類別', String(row.category_emoji ?? ''));
  out.set('贊助', row.is_sponsor ? '是' : '不是');
  out.set('備註', String(row.note ?? '') || '沒有');

  const on = splits?.filter(s => s.is_participating) ?? null, ids = on?.map(s => String(s.member_id));
  const all = ids && ids.length === ctx.members.length && ctx.members.every(m => ids.includes(m));
  const each = row.expense_type === 'individual';
  /* 名字照成員的順序排，兩邊同樣的人才會是同樣的字 */
  const names = ids && [...ids].sort((a, b) => ctx.members.indexOf(a) - ctx.members.indexOf(b)).map(ctx.name).join('、');
  out.set('分給', row.individual_member_id ? `只算 ${who(row.individual_member_id)}`
    : row.expense_type === 'personal' ? '自己的'
    : (each ? '各付各的' : '一起分') + (!ids ? '' : all ? ` · ${ids.length} 人` : ` · ${names}`));
  if (each && on) for (const s of on) {
    const f = row.split_fill_currency === 'FOR';
    out.set(ctx.name(String(s.member_id)), f ? forc(s.split_amount_foreign) : twd(s.split_amount));
  }
  if (proxies) out.set('代購', [...proxies].sort((a, b) => a.sort_order - b.sort_order).map(i => {
    const by = i.buyer_member_id && i.buyer_member_id !== row.payer_member_id ? ctx.name(i.buyer_member_id) : '';
    const to = i.for_member_id ? ctx.name(i.for_member_id) : i.outside ? i.expense_proxy_names?.name ?? '別人' : '';
    const a = i.amount_foreign != null ? forc(i.amount_foreign) : i.amount_twd != null ? twd(i.amount_twd) : '';
    return [`${by}${to ? `幫${to}買` : `${by ? '的' : ''}代購，還沒填幫誰`}`, a, i.cash ? '收了現金' : ''].filter(Boolean).join(' ');
  }).join('、') || '沒有');
  return out;
}

export interface Diff { field: string; a: string; b: string }
/** 只留不一樣的。只有一邊有的（換了分法、多一個人）不列，「分給」那一行已經講了 */
export function diffFacts(a: Facts, b: Facts): Diff[] {
  return [...a].filter(([field, v]) => b.has(field) && b.get(field) !== v).map(([field, v]) => ({ field, a: v, b: b.get(field)! }));
}

/** 清單上那一行的金額：有台幣看台幣，沒有就看外幣 */
export function amountOf(row: Row, currency: string): string {
  const t = n(row.twd_amount), f = n(row.foreign_amount);
  return t != null ? money(t) : f != null ? `${getCurrencySymbol(currency)} ${f.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : NONE;
}
