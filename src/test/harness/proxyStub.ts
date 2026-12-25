/* 代購的假資料與假資料庫函式（`?px=`）。
     `?px=1`　　每一種狀態各一筆
     `?px=long`　同一組，通訊錄的人名字很長、人很多
     `?px=paid`　收過錢的：阿明收了一部分，小華的那一件拿掉了要退，👨‍👩‍👧 都結清了
     `?px=book`　沒有代購，只有通訊錄（從零開始記一筆代購）
   名字都是假的。 */
import { splitProxies, type ProxyItem } from '@/lib/proxy';
import type { ExpenseProxyItem, ExpenseWithSplits } from '@/types/database';

type Row = Record<string, unknown>;
export const pxMode = new URLSearchParams(location.search).get('px');
export const pxOn = pxMode != null;
const long = pxMode === 'long';

export const pxPeople: Row[] = !pxOn ? [] : [
  { id: 'p-ming', name: long ? '住在隔壁巷子的阿明叔叔一家' : '阿明', emoji: long ? '' : '🐻' },
  { id: 'p-hua', name: '小華', emoji: '' }, { id: 'p-zwj', name: '👨‍👩‍👧', emoji: '' },
  ...(long ? ['大姑', '二姑', '辦公室的雅婷', '樓下早餐店老闆娘', '國中同學小君', '表妹', '表妹的室友'].map((name, i) => ({ id: `p-l${i}`, name, emoji: '' })) : []),
].map((p, i) => ({ owner_id: 'u1', sort_order: i, created_at: '2026-03-01', user_id: null, ...p, ...(new URLSearchParams(location.search).get('members') === 'noemoji' ? { emoji: '' } : {}) }));

let n = 0;
const it = (o: Partial<ExpenseProxyItem> & { p?: string }): ExpenseProxyItem => {
  const { p, ...rest } = o, who = pxPeople.find(x => x.id === p);
  return { id: `px${++n}`, expense_id: '', sort_order: n, buyer_member_id: null, for_member_id: null, outside: Boolean(p) || Boolean(o.outside), amount_foreign: null, amount_twd: null, cash: false, ...rest,
    expense_proxy_names: who ? { person_id: who.id as string, name: who.name as string, emoji: who.emoji as string, typed_by: 'u1' } : null };
};
type Mk = (o: Row) => ExpenseWithSplits;
export function pxExpenses(mk: Mk, M: string[]): ExpenseWithSplits[] {
  if (!pxOn || pxMode === 'book') return [];
  const one = (o: Row, items: ExpenseProxyItem[]) => { const e = mk(o); return { ...e, expense_proxy_items: items.map(i => ({ ...i, expense_id: e.id })) }; };
  const own = (id: string) => ({ parts: [id], individual_member_id: id, payer_member_id: id });
  return [
    one({ title: '百貨公司', category_emoji: '🛍️', expense_date: '2026-03-15', foreign_amount: 120000, twd_amount: 2520, ...own(M[0]) },
      [it({ p: 'p-ming', amount_foreign: 30000 }), it({ for_member_id: M[1], amount_foreign: 20000, cash: true })]),
    one({ title: '免稅店香水', category_emoji: '🛍️', expense_date: '2026-03-15', foreign_amount: 90000, twd_amount: 1890, ...own(M[0]) }, [it({ p: 'p-hua', cash: true })]),
    /* 幫 Robin 買、跟著行程結算 */
    ...(pxMode === 'paid' ? [one({ title: '超市泡麵', category_emoji: '🛍️', expense_date: '2026-03-16', foreign_amount: 22000, twd_amount: 462, ...own(M[0]) }, [it({ for_member_id: M[1], amount_foreign: 20000 })])] : []),
    /* 我的，缺幫誰 */
    one({ title: '藥妝店面膜', category_emoji: '🛍️', expense_date: '2026-03-16', foreign_amount: 40000, twd_amount: 840, ...own(M[0]) }, [it({})]),
    /* 我的，缺台幣 */
    one({ title: '超市零食', category_emoji: '🛍️', expense_date: '2026-03-16', foreign_amount: 15000, twd_amount: null, twd_pending: true, ...own(M[0]) }, [it({ p: 'p-ming' })]),
    /* Robin 整單付，其中一件是 Sam 幫別人買的，金額還不知道 */
    one({ title: '唐吉訶德', category_emoji: '🛍️', expense_date: '2026-03-17', foreign_amount: 60000, twd_amount: 1260, payer_member_id: M[1] },
      [it({ buyer_member_id: M[2], amount_foreign: null })]),
    /* Robin 付，幫我買的＋我幫別人買的（看不到名字的那種） */
    one({ title: '化妝品專櫃', category_emoji: '💄', expense_date: '2026-03-17', foreign_amount: 80000, twd_amount: 1680, ...own(M[1]) },
      [it({ for_member_id: M[0], amount_foreign: 25000 }), it({ outside: true, amount_foreign: 10000 }), it({ p: 'p-ming', buyer_member_id: M[0], amount_foreign: 20000 })]),
  ];
}

/* ── 假資料庫：跟 060 的 my_proxy_dues／settle_proxy／undo_proxy_settlement 回一樣的形狀 ── */
type Pay = { settlement: string; person: string; expense: string; got: number; waived: number };
const pays: Pay[] = [];
let seeded = false;
const settle = (all: (t: string) => Row[], id: string, person: string, amount: number, on: string, items: { expense_id: string; repaid: number; waived: number }[]) => {
  const w = all('people').find(x => x.id === person);
  pays.push(...items.map(i => ({ settlement: id, person, expense: i.expense_id, got: i.repaid, waived: i.waived })));
  all('proxy_settlements').push({ id, user_id: 'u1', person_id: person, person_name: w?.name ?? '', person_emoji: w?.emoji ?? '', amount, settled_on: on, created_at: `${on}T00:00:00Z`, household_settlement_id: null,
    proxy_payments: items.map(i => ({ expense_id: i.expense_id, got: i.repaid, off: Math.max(0, i.waived), off_back: Math.max(0, -i.waived) })) });
};
/** 收過錢的那幾筆。第一次讀到才放，讓 fixtures 先排好 */
export function pxSeed(all: (t: string) => Row[]) {
  if (seeded || pxMode !== 'paid') return;
  const id = (t: string) => all('expenses').find(e => e.title === t)?.id as string;
  if (!id('百貨公司')) return;
  seeded = true;
  settle(all, 'ps1', 'p-ming', 300, '2026-03-20', [{ expense_id: id('百貨公司'), repaid: 300, waived: 0 }]);
  settle(all, 'ps2', 'p-hua', 500, '2026-03-21', [{ expense_id: id('百貨公司'), repaid: 500, waived: 0 }]);
  settle(all, 'ps3', 'p-zwj', 640, '2026-03-22', [{ expense_id: id('化妝品專櫃'), repaid: 640, waived: 0 }]);
  settle(all, 'ps4', 'p-zwj', -640, '2026-03-23', [{ expense_id: id('化妝品專櫃'), repaid: -640, waived: 0 }]);
}
export const PX_RPC = ['my_proxy_dues', 'settle_proxy', 'undo_proxy_settlement'];
const shape = (e: Row) => ({ payer: e.payer_member_id as string, foreign: e.foreign_amount as number | null, twd: e.twd_amount as number | null });
export function pxRpc(fn: string, a: Row, all: (t: string) => Row[]): { data: unknown; error: { code: string; message: string } | null } {
  pxSeed(all);
  const trip = all('trips')[0], me = trip?.owner_member_id;
  const dues = () => {
    const out = new Map<string, Row>();
    for (const e of all('expenses').filter(x => !x.deleted_at && (x.expense_proxy_items as unknown[] | undefined)?.length)) {
      for (const p of splitProxies(shape(e), e.expense_proxy_items as (ProxyItem & ExpenseProxyItem)[]).parts) {
        const w = p.item.expense_proxy_names;
        if (!w || p.buyer !== me) continue;
        const k = `${w.person_id}|${e.id}`, was = out.get(k), add = p.unknown || p.twd == null ? null : p.item.cash ? 0 : p.twd;
        out.set(k, { person_id: w.person_id, name: w.name, emoji: w.emoji, member_id: null, expense_id: e.id, trip_id: e.trip_id, trip: trip.name, title: e.title, date: e.expense_date, currency: trip.currency,
          foreign: ((was?.foreign as number) ?? 0) + (p.frn ?? 0) || null, due: was ? (was.due == null || add == null ? null : Number(was.due) + add) : add, gone: false });
      }
    }
    for (const p of pays) {
      const k = `${p.person}|${p.expense}`;
      if (out.has(k)) continue;
      const e = all('expenses').find(x => x.id === p.expense), who = all('people').find(x => x.id === p.person);
      out.set(k, { person_id: p.person, name: who?.name, emoji: who?.emoji, member_id: null, expense_id: p.expense, trip_id: e?.trip_id, trip: trip.name, title: e?.title, date: e?.expense_date, currency: trip.currency, foreign: null, due: 0, gone: true });
    }
    return [...out].map(([k, { due, ...d }]): Row & { left: number | null } => {
      const mine = pays.filter(p => `${p.person}|${p.expense}` === k), got = mine.reduce((s, p) => s + p.got, 0), raw = Number(due) - got;
      const off = mine.reduce((s, p) => s + Math.max(0, p.waived), 0), offBack = mine.reduce((s, p) => s + Math.max(0, -p.waived), 0);
      return { ...d, got, left: due == null ? null : raw > 0 ? Math.max(0, raw - off) : Math.min(0, raw + offBack) };
    }).filter(d => d.left !== 0);
  };
  if (fn === 'my_proxy_dues') return { data: dues(), error: null };
  if (fn === 'settle_proxy') {
    const now = dues(), items = a.p_items as { expense_id: string; left: number; repaid: number; waived: number }[];
    if (items.some(i => now.find(d => d.person_id === a.p_person && d.expense_id === i.expense_id)?.left !== i.left)) return { data: null, error: { code: 'HH001', message: 'changed' } };
    if (items.some(i => i.waived && i.repaid + i.waived !== i.left) || items.reduce((s, i) => s + i.repaid, 0) !== a.p_amount) return { data: null, error: { code: 'HH003', message: 'bad items' } };
    settle(all, a.p_new_id as string, a.p_person as string, a.p_amount as number, a.p_on as string, items);
    return { data: a.p_new_id, error: null };
  }
  for (const p of pays.filter(x => x.settlement === a.p_settlement)) pays.splice(pays.indexOf(p), 1);
  const S = all('proxy_settlements');
  S.splice(S.findIndex(s => s.id === a.p_settlement), 1);
  return { data: null, error: null };
}
/** save_expense 收到的代購件存成查詢會讀到的樣子 */
export const savedItems = (id: string, L: Row[], people: Row[], old: Row[]) => L.map((x, sort_order) => {
  const { person_id, ...i } = x, p = people.find(q => q.id === person_id), was = old.find(o => o.id === x.id);
  return { ...i, expense_id: id, sort_order, expense_proxy_names: p ? { person_id, name: p.name, emoji: p.emoji, typed_by: 'u1' } : x.outside ? was?.expense_proxy_names ?? null : null };
});
