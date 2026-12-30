/* 跟沒同行的人的帳：還差多少、收了一部分怎麼分、貼到 LINE 的文字。
   金額都是「我」的角度：正＝對方要給我，負＝收過的要退給對方 */
import { md, gap } from '@/lib/format';
import { getCurrencySymbol } from '@/lib/currencies';
import { formatAmount } from '@/lib/amount';
import { decimalsFor } from '@/lib/currencyTable';
import type { ProxyDue, ProxyPast } from '@/lib/proxyDues';

/** 台幣填好、算得出來的 */
export type ReadyDue = ProxyDue & { left: number };
export const isReady = (d: ProxyDue): d is ReadyDue => d.left != null;
/** 日常的同一位可能對到通訊錄兩個人，光看哪一筆分不開 */
export const dueKey = (d: Pick<ProxyDue, 'person_id' | 'expense_id'>) => `${d.person_id}|${d.expense_id}`;
export const openDues = (L: ProxyDue[]) => L.filter(d => d.left !== 0);
export const duesNet = (L: ProxyDue[]) => L.reduce((a, d) => a + (d.left ?? 0), 0) || 0;
const byOld = (a: ProxyDue, b: ProxyDue) => a.date.localeCompare(b.date) || a.expense_id.localeCompare(b.expense_id);

/** 當地貨幣那一份。台灣國內的行程不用再寫一次 */
export const dueForeign = (d: ProxyDue) =>
  d.foreign == null || d.currency === 'TWD' ? '' : `${getCurrencySymbol(d.currency)} ${formatAmount(String(d.foreign), decimalsFor(d.currency))}`;

export interface ProxyItemPaid { person_id: string; expense_id: string; left: number; repaid: number; waived: number }
export interface ProxyPlan { net: number; /** 正＝比算出來的少 */ gap: number; amount: number; items: ProxyItemPaid[] }
/** 只轉一部分：反方向的先抵掉，再從最舊的開始扣。`off`＝剩下的說好不用補 */
export function planProxy(L: ProxyDue[], transferred: number, rest: 'keep' | 'off'): ProxyPlan {
  const R = L.filter(isReady).filter(d => d.left).sort(byOld), net = duesNet(R), dir = net < 0 ? -1 : 1, short = Math.abs(net) - transferred;
  let have = transferred + R.filter(d => d.left * dir < 0).reduce((a, d) => a + Math.abs(d.left), 0);
  const items = R.map(d => {
    const { person_id, expense_id, left } = d;
    if (!net || left * dir < 0) return { person_id, expense_id, left, repaid: left, waived: 0 };
    const x = Math.min(have, Math.abs(left));
    have -= x;
    return { person_id, expense_id, left, repaid: x * dir || 0, waived: rest === 'off' ? (Math.abs(left) - x) * dir || 0 : 0 };
  }).filter(i => i.repaid || i.waived);
  return { net, gap: net ? short : 0, amount: net ? transferred * dir || 0 : 0, items };
}

const n = (v: number) => Math.abs(v).toLocaleString('en-US');
/** 一筆代購那一行：有外幣寫外幣；付過一部分、或多付要退的，說清楚數字怎麼來。`dir` -1＝整張是我要給對方 */
export function dueLine(d: ReadyDue, trip: boolean, dir: 1 | -1 = 1): string {
  const f = dueForeign(d);
  return `${d.left * dir < 0 ? '扣 ' : ''}${md(d.date)} ${trip ? `${d.trip} ` : ''}${d.title || '沒有寫名稱'}${f ? ` ${f}` : ''} $${n(d.left)}`
    + (d.left < 0 ? '，之前多付的' : d.got ? `，之前付過 $${n(d.got)}` : '');
}
/** 對方沒有 App 也看得懂：一行一筆，最後一句說誰給誰多少 */
export function proxyBill(name: string, L: ProxyDue[], today: string): string {
  const R = L.filter(isReady).sort(byOld), net = duesNet(R), trips = [...new Set(R.map(d => d.trip))];
  return [
    gap(`${trips.length === 1 ? trips[0] : ''}幫${name}買的（到 ${md(today)}）`),
    ...R.map(d => dueLine(d, trips.length > 1)),
    net > 0 ? `一共要給我 $${n(net)}` : net < 0 ? `我要給你 $${n(net)}` : '互相抵掉，不用轉',
  ].join('\n');
}

/** 一位一列：日常裡的同一位合成一列 */
export interface OwedPerson { key: string; person_id: string; member_id: string | null; name: string; emoji: string; open: ProxyDue[] }
export function owedPeople(L: ProxyDue[], past: ProxyPast[]): OwedPerson[] {
  const by = new Map<string, OwedPerson>(), seen = new Set<string>();
  for (const d of openDues(L)) {
    const key = d.member_id ?? d.person_id, p = by.get(key) ?? { key, person_id: d.person_id, member_id: d.member_id, name: d.name, emoji: d.emoji, open: [] };
    p.open.push(d); by.set(key, p); seen.add(d.person_id);
  }
  for (const s of past) if (!seen.has(s.person_id)) {
    seen.add(s.person_id); by.set(s.person_id, { key: s.person_id, person_id: s.person_id, member_id: null, name: s.person_name, emoji: s.person_emoji, open: [] });
  }
  return [...by.values()].sort((a, b) => Number(b.open.length > 0) - Number(a.open.length > 0));
}
/** 「要還你，3 筆還沒結，1 筆台幣還沒填」 */
export function owedText(net: number, open: number, pending: number): string {
  return open ? `${net > 0 ? '要還你' : net < 0 ? '你要給' : open > pending ? '互相抵掉了' : '先記著了'}，${open} 筆還沒結${pending ? `，${pending} 筆台幣還沒填` : ''}` : '都結清了';
}
/** 結清一次之後，馬上從畫面上扣掉（資料庫重讀之前） */
export const afterSettle = (L: ProxyDue[], items: ProxyItemPaid[]): ProxyDue[] => L.map(d => {
  const i = items.find(x => dueKey(x) === dueKey(d));
  return i && d.left != null ? { ...d, got: d.got + i.repaid, left: d.left - i.repaid - i.waived || 0 } : d;
});
