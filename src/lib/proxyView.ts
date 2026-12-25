/* 行程頁和結算上看得到的代購：每一列的說明、還缺什麼、要傳給旅伴的文字。
   沒同行的人叫什麼，只有打的人和幫他買的人讀得到（資料庫就不給），這裡看不到就寫「別人」 */
import { calc } from '@/lib/summary';
import { md, money, gap } from '@/lib/format';
import type { ProxyPart } from '@/lib/proxy';
import type { ExpenseProxyItem, ExpenseWithSplits, Trip, TripMember } from '@/types/database';

type T = Trip & { trip_members: TripMember[] };
type Part = ProxyPart<ExpenseProxyItem>;
export interface Viewer { /** 我是哪一位；不知道就是 null */ me: string | null; name: (id: string) => string }
export const viewerOf = (trip: T, me: string | null): Viewer => ({ me, name: id => trip.trip_members.find(m => m.id === id)?.name ?? '' });
const you = (v: Viewer, id: string) => (id === v.me ? '你' : v.name(id));
/** 收錢的人看不到是誰，就跟沒填一樣收不到。別人的只知道有沒有填 */
const unnamed = (p: Part, v: Viewer) => !p.item.for_member_id && (!p.item.outside || (p.buyer === v.me && !p.item.expense_proxy_names));
const partsOf = (e: ExpenseWithSplits, trip: T) => calc(e, trip, trip.trip_members).proxy?.parts ?? [];

/** 消費列上的小標籤。`lack`＝還缺資料 */
export interface Buy { text: string; lack: boolean }
export function buysOf(e: ExpenseWithSplits, trip: T, v: Viewer): Buy[] {
  return partsOf(e, trip).map(p => {
    const { item, buyer } = p, to = item.for_member_id, mine = you(v, buyer), other = buyer !== e.payer_member_id;
    const none = !to && !item.outside;
    const text = to && to === buyer ? `${you(v, to)}自己的`
      : none ? `${other ? `${mine}的代購` : '代購'}，還沒填幫誰`
      : to ? `幫${you(v, to)}買${item.cash ? '，收了現金' : ''}`
      : `${other ? `${mine}幫` : '幫'}${item.expense_proxy_names?.name ?? '別人'}買${item.cash ? '，收了現金' : ''}`;
    return { text: gap(text + (p.unknown ? '，金額還沒填' : '')), lack: none || p.unknown };
  });
}

/** 還缺資料的件：提醒幫忙買的那一位 */
export interface Todo { e: ExpenseWithSplits; part: Part; lacks: string[] }
export function proxyTodos(expenses: ExpenseWithSplits[], trip: T, v: Viewer): { who: string; list: Todo[]; text: string }[] {
  const by = new Map<string, Todo[]>();
  for (const e of [...expenses].sort((a, b) => a.expense_date.localeCompare(b.expense_date))) {
    for (const part of partsOf(e, trip)) {
      if (part.item.cash || (!unnamed(part, v) && !part.unknown)) continue;
      const lacks = [unnamed(part, v) && '幫誰', part.unknown && '金額', e.twd_amount == null && '台幣'].filter(x => typeof x === 'string');
      by.set(part.buyer, [...(by.get(part.buyer) ?? []), { e, part, lacks }]);
    }
  }
  return [v.me, ...trip.trip_members.map(m => m.id).filter(id => id !== v.me)].flatMap(who => {
    const list = who ? by.get(who) : undefined;
    if (!who || !list) return [];
    const one = list.length === 1 && list[0].part.twd != null ? ` ${money(list[0].part.twd)}` : '';
    return [{ who, list, text: `${gap(`${you(v, who)}有 ${list.length} 筆代購`)}${one}，缺${[...new Set(list.flatMap(t => t.lacks))].join('、')}` }];
  });
}
/** 傳給旅伴的文字：叫他自己來補 */
export const askText = (trip: T, v: Viewer, who: string, list: Todo[]) => [
  `${v.name(who)}，${trip.name}有代購要你補：`,
  ...list.map(({ e, part, lacks }) => `${md(e.expense_date)} ${e.title || '沒有寫名稱'}（${gap(`${v.name(e.payer_member_id ?? '')}付的`)}）${part.twd == null ? '' : ` ${money(part.twd)}`}，缺${lacks.join('、')}`),
].join('\n');

/** 結算：這個人要轉的錢裡，有多少是別人幫他買的、有多少是他幫沒同行的人買的（他要自己去收） */
export function proxyShare(expenses: ExpenseWithSplits[], trip: T) {
  const bought: Record<string, number> = {}, agent: Record<string, number> = {};
  let unknown = 0;
  for (const e of expenses) for (const p of partsOf(e, trip)) {
    if (p.unknown) { unknown += 1; continue; }
    if (p.twd == null || p.who === e.payer_member_id) continue;
    const to = p.item.for_member_id ? bought : agent;
    to[p.who] = (to[p.who] ?? 0) + p.twd;
  }
  return { bought, agent, unknown };
}
