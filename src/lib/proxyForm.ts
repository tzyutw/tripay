/* 「記一筆」裡的代購：表單狀態、檢查、要寫進資料庫的樣子。純函式，畫面在 `ProxyBlock.tsx`。
   ⚠️ 用到表單的地方都先過 `withProxy()`：開了代購，分帳方式只剩「一起分」和「算付款人自己的」 */
import { newId } from '@/lib/expenseDraft';
import { parseAmount, formatAmount, roundWholeAmount } from '@/lib/amount';
import { currencyName, decimalsFor } from '@/lib/currencyTable';
import { splitProxies, type ProxySplit } from '@/lib/proxy';
import type { FormState } from '@/components/ExpenseFormSheet';
import type { ExpenseProxyItem, ExpenseWithSplits } from '@/types/database';

/** 幫誰：同行的成員、自己通訊錄的人、別人幫的（我看不到是誰）、還沒填 */
export type ProxyWho =
  | { kind: 'member'; id: string }
  | { kind: 'person'; id: string; name: string; emoji: string; /** 剛打的，存檔時才加進通訊錄 */ fresh?: boolean }
  | { kind: 'hidden' };
export interface ProxyDraft { id: string; who: ProxyWho | null; /** 誰幫的，空的＝付款人 */ by: string | null; amt: string; cash: boolean;
  /** 存的是另一種幣別（行程後來改過幣別）：沒改過金額就照比例換，不能把數字直接當成現在的幣別 */ was?: { amt: string; foreign: number | null; twd: number | null } }
export interface ProxyForm { on: boolean; /** 剩下的怎麼分 */ rest: 'all' | 'own'; items: ProxyDraft[]; /** 一件都沒點就存時用的編號，重送才會是同一件 */ spare?: string }

export const NO_PROXY: ProxyForm = { on: false, rest: 'own', items: [] };
export const blankItem = (): ProxyDraft => ({ id: newId(), who: null, by: null, amt: '', cash: false });
export const buyerOf = (i: ProxyDraft, payer: string | null) => i.by ?? payer;
/** 填 0 跟沒填一樣：存進去都是還沒填 */
export const noAmt = (i: ProxyDraft) => !parseAmount(i.amt);
/** 別人幫的、金額還不知道 */
export const isUnknown = (i: ProxyDraft, payer: string | null) => noAmt(i) && buyerOf(i, payer) !== payer;

/** 開了代購，分帳就只看「剩下的怎麼分」 */
export function withProxy(f: FormState): FormState {
  if (!f.px?.on) return f;
  return { ...f, onSpot: false, sponsor: false, ...(f.px.rest === 'own' ? { kind: 'single' as const, single: f.payer } : { kind: 'shared' as const }) };
}

/** 填的金額是哪一種：有外幣的行程用外幣，台幣行程用台幣 */
const inTwd = (cur: string) => cur === 'TWD';
/** 另一種幣別的金額照這一筆的比例換過來。整筆少了一邊就換不了 */
function turn(w: { foreign: number | null; twd: number | null }, toTwd: boolean, foreign: number | null, twd: number | null, dec: number): number | null {
  const a = toTwd ? w.foreign : w.twd, from = toTwd ? foreign : twd, to = toTwd ? twd : foreign;
  return a && from && to ? Math.round(a * to / from * 10 ** dec) / 10 ** dec : null;
}
/** 開了但一件都沒有＝先記一件還沒填的 */
export const withSpare = (f: FormState): FormState => f.px?.on && !f.px.items.length ? { ...f, px: { ...f.px, items: [{ ...blankItem(), id: f.px.spare ?? newId() }] } } : f;
/** 消費換了新編號（變成另一筆），件的編號也要一起換 */
export const renewIds = (f: FormState): FormState => f.px ? { ...f, px: { ...f.px, spare: newId(), items: f.px.items.map(i => ({ ...i, id: newId() })) } } : f;
/** `known`：資料庫裡那一筆現在有的件。看不到名字的件如果已經不在了，就補不回來是誰，改成還沒填幫誰 */
export const dropHidden = (f: FormState, known: Set<string>): FormState => f.px ? { ...f, px: { ...f.px, items: f.px.items.map(i => i.who?.kind === 'hidden' && !known.has(i.id) ? { ...i, who: null } : i) } } : f;
export function proxyItems(f: FormState, cur: string): ExpenseProxyItem[] {
  if (!f.px?.on) return [];
  const dec = decimalsFor(cur);
  return f.px.items.map((i, sort_order) => {
    const a = parseAmount(dec ? i.amt : roundWholeAmount(i.amt)) || null, w = i.was && i.was.amt === i.amt ? i.was : null;
    const swap = w && turn(w, inTwd(cur), parseAmount(f.forAmt), parseAmount(f.twdAmt), dec);
    return {
      id: i.id, expense_id: '', sort_order, cash: i.cash, buyer_member_id: i.by === f.payer ? null : i.by,
      for_member_id: i.who?.kind === 'member' ? i.who.id : null, outside: i.who?.kind === 'person' || i.who?.kind === 'hidden',
      ...(w && !swap ? { amount_foreign: w.foreign, amount_twd: w.twd } : { amount_foreign: inTwd(cur) ? null : swap || a, amount_twd: inTwd(cur) ? swap || a : null }),
      expense_proxy_names: i.who?.kind === 'person' ? { person_id: i.who.id, name: i.who.name, emoji: i.who.emoji, typed_by: null } : null,
    };
  });
}

/** 送給 `save_expense` 的那幾列 */
export function proxyRows(f: FormState, cur: string): Record<string, unknown>[] {
  if (!f.px?.on) return [];
  return proxyItems(withSpare(f), cur).map(({ expense_id: _e, expense_proxy_names: n, sort_order: _s, ...i }) => ({ ...i, ...(n ? { person_id: n.person_id } : {}) }));
}

export function fromProxies(e: ExpenseWithSplits, cur: string): ProxyForm {
  const items = [...(e.expense_proxy_items ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  if (!items.length) return NO_PROXY;
  return {
    on: true, rest: e.individual_member_id ? 'own' : 'all',
    items: items.map(i => {
      const n = i.expense_proxy_names, raw = { foreign: i.amount_foreign, twd: i.amount_twd };
      const mine = inTwd(cur) ? raw.twd : raw.foreign, other = mine == null ? raw.twd ?? raw.foreign : null;
      const a = mine ?? (other == null ? null : turn(raw, inTwd(cur), e.foreign_amount, e.twd_amount, decimalsFor(cur)) ?? other), amt = a == null ? '' : formatAmount(String(a), 2);
      return { id: i.id, by: i.buyer_member_id, cash: i.cash, amt, ...(other == null ? {} : { was: { amt, ...raw } }),
        who: i.for_member_id ? { kind: 'member', id: i.for_member_id } : !i.outside ? null
          : n ? { kind: 'person', id: n.person_id, name: n.name, emoji: n.emoji } : { kind: 'hidden' } };
    }),
  };
}

export const PX_OVER = '幫人買的加起來比這筆還多';
/** 只擋真的存不進去、或分不出來的。幫誰、金額空著都可以存 */
export function proxyError(f: FormState, cur: string, twd: number | null): string {
  const L = f.px?.on ? f.px.items : [];
  if (!L.length) return '';
  const typed = L.some(i => !noAmt(i)), name = currencyName(cur), total = inTwd(cur) ? twd : parseAmount(f.forAmt);
  if (L.some(i => isUnknown(i, f.payer)) && L.some(i => noAmt(i) && buyerOf(i, f.payer) === f.payer))
    return '有一件是別人幫的、金額還不知道，你幫買的那幾件要先填金額。';
  if (typed && !total) return inTwd(cur) ? '先填這筆的金額。' : `代購要分給誰多少是用${name}算的，先填${name}。`;
  const now = proxyItems(f, cur), noTwd = now.some(i => i.amount_foreign != null) && now.some(i => i.amount_twd != null);
  if (noTwd) return '先把這筆的外幣和台幣都填上，才分得出代購各是多少。';
  if (typed && splitForm(f, cur, twd)?.over) return `${PX_OVER}，改一下金額。`;
  return '';
}

export function splitForm(f: FormState, cur: string, twd: number | null): ProxySplit<ExpenseProxyItem> | null {
  const L = proxyItems(f, cur);
  return L.length && f.payer ? splitProxies({ payer: f.payer, foreign: parseAmount(f.forAmt), twd }, L) : null;
}

/** 點人：有還沒填的那一件就填進去，沒有才多一件；再點一次拿掉 */
export function togglePerson(px: ProxyForm, who: Exclude<ProxyWho, { kind: 'hidden' }>): ProxyForm {
  const same = (i: ProxyDraft) => i.who?.kind === who.kind && 'id' in i.who && i.who.id === who.id;
  if (px.items.some(same)) return { ...px, items: px.items.filter(i => !same(i)) };
  const at = px.items.findIndex(i => !i.who);
  return { ...px, items: at < 0 ? [...px.items, { ...blankItem(), who }] : px.items.map((i, k) => k === at ? { ...i, who } : i) };
}
