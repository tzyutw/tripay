/* 日常記帳的量測靶（只在 harness 模式的開發伺服器用，不進正式建置）。資料全是編的。
 *   ?route=/daily/family   從哪一頁開始
 *   ?direct=1              從連結直接開到那一頁，沒有上一頁
 *   ?data=empty            一筆都沒有　　?data=long　塞爆版面的名字和金額
 *   ?dues=1               有旅遊和副卡要一起結（兩趟結算好的、一期還沒結算、一趟以前的）　　?dues=only 只有旅遊　　?dues=old|wait 只有以前的／只有還沒結算的　　?dues=down 讀不到
 *   ?px=1　幫小美和沒同行的人代購過（配 dues 一起結）
 *   ?who=ask               推不出哪一位是自己：開日常之前先問
 *   ?as=mei                換成小美的角度　　?joined=0　小美還沒加入
 *   ?route=/daily-invite/demo&inv=ok|move|joined|self|busy|bad|late|anon   點開邀請連結
 *   ?paidby=mei  旅遊那幾筆是小美付的
 *   ?fail=read|write|slow|changed|nearby|late|stuck   讀不到、存不了、第一次很慢才回、家人剛改過、旅遊讀不到、旅遊 1.5 秒才讀到、一直讀不完
 * 樁照 030_household.sql 的規則擋，規則本身由 supabase/tests/030_household_test.sql 驗。 */
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { ToastProvider } from '@/contexts/ToastContext';
import { localToday } from '@/lib/tripDays';
import type { HCategoryRow, HEntry, HMember, Household, HSettlement, Scope, SplitMode, TripDue } from '@/lib/household/types';
import { DEFAULTS } from '@/lib/household/categories';
import { splitAmounts } from '@/lib/household/ledger';
import '@/index.css';
import '@/map-theme.css';

const Q = new URLSearchParams(location.search), as = Q.get('as') === 'mei' ? 'mei' : 'me', long = Q.get('data') === 'long';
let fail = Q.get('fail') ?? '';
const today = localToday(), uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** 往前 n 天 */
const ago = (n: number) => new Date(Date.parse(today) - n * 86_400_000).toISOString().slice(0, 10);

const members: HMember[] = [
  { id: 'me', name: 'Rozi', emoji: '🐵', user_id: 'u-me', sort_order: 0 },
  { id: 'mei', name: '小美', emoji: '🐱', user_id: Q.get('joined') === '0' ? null : 'u-mei', sort_order: 1 },
  { id: 'ming', name: '小明', emoji: '', user_id: null, sort_order: 2 },
  { id: 'pa', name: '👨‍👩‍👧爸媽', emoji: '', user_id: null, sort_order: 3 },
  { id: 'ama', name: long ? 'Grandma 住在台中的外婆和她的好朋友們一起' : '住在台中的外婆', emoji: '', user_id: null, sort_order: 4 },
];
let entries: (HEntry & { deleted?: boolean; updated_by?: string })[] = [];
let settlements: HSettlement[] = [];
const categories: Record<string, HCategoryRow[]> = { 'u-me': [{ kind: 'out', name: '寵物', emoji: '', scope: 'home', hidden: false }], 'u-mei': [] };

let seq = 0;
function add(n: number, category: string, title: string, amount: number, payer = 'me', mode: SplitMode = 'self', who: string[] = [], scope?: Scope, fix: Record<string, number> = {}) {
  const inc = mode === 'self' && ['薪水', '獎金'].includes(category), c = DEFAULTS[inc ? 'in' : 'out'].find(x => x.name === category), id = uuid(++seq);
  const s = mode === 'self' ? { [payer]: amount } : mode === 'lend' ? { [payer]: 0, [who[0]]: amount } : splitAmounts(amount, payer, [payer, ...who], fix);
  const at = `${ago(n)}T0${seq % 10}:00:00.000Z`;
  entries.push({ id, kind: inc ? 'in' : 'out', entry_date: ago(n), category, category_emoji: c?.emoji ?? '', title, amount, payer_member_id: payer, split_mode: mode,
    created_by: payer === 'mei' ? 'u-mei' : 'u-me', created_at: at, updated_at: at,
    household_shares: Object.entries(s).map(([member_id, v]) => ({ member_id, amount: v, fixed: fix[member_id] != null, repaid: 0, waived: 0, scope: scope ?? c?.scope ?? 'personal' })) });
}
if (Q.get('data') !== 'empty') {
  add(0, '午餐', '排骨便當', 110); add(0, '飲品', '珍珠奶茶', 60); add(1, '寵物', '貓砂', 480);
  add(3, '點心', '冬至吃湯圓', 901, 'me', 'split', ['mei']); add(4, '購物', '家裡兩雙拖鞋', 1609, 'ming', 'split', ['me'], 'home');
  add(5, '醫療', '幫外婆拿慢性病的藥', 640, 'me', 'lend', ['ama']); add(7, '交通', '幫小美訂高鐵票', 1490, 'me', 'lend', ['mei']);
  add(8, '水電雜費', '電費', 1860, 'mei', 'split', ['me']); add(13, '薪水', '薪水', 45000);
  add(15, '晚餐', '爸爸生日聚餐', 4200, 'me', 'split', ['mei', 'ming'], 'home', { mei: 1000 });
  add(18, '房租', '房租', 18000, 'me', 'split', ['mei']); add(30, '日用品', '好市多', 3480, 'me', 'split', ['mei']);
  add(48, '房租', '房租', 18000, 'me', 'split', ['mei']); add(79, '房租', '房租', 18000, 'me', 'split', ['mei']);
  add(2, '運動', '小美的游泳票', 250, 'mei');
  if (long) {
    add(0, '購物', '一個品項名稱非常非常非常長而且中間沒有任何空白的帳AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 987654321, 'me', 'split', ['mei', 'ming', 'pa', 'ama']);
    add(0, '醫療', 'Prescription', 123456789, 'ama', 'split', ['me']);
  }
  const old = entries.find(e => e.entry_date === ago(79))!, s = old.household_shares.find(x => x.member_id === 'mei')!;
  Object.assign(s, { repaid: 8995, waived: 5 });
  settlements.push({ id: uuid(900), from_member_id: 'mei', to_member_id: 'me', amount: 8995, settled_on: ago(60), created_at: ago(60),
    household_settlement_items: [{ entry_id: old.id, member_id: 'mei', repaid: 8995, waived: 5 }], household_settlement_trips: [] });
}
/* 旅遊和副卡：left 正＝小美要給 Rozi。規則由 supabase/tests/051_合起來結.cjs 驗 */
const D = Q.get('dues'), due = (trip_id: string, name: string, kind: TripDue['kind'], n: number, left: number | null, o: Partial<TripDue> = {}): TripDue =>
  ({ member_id: 'mei', trip_id, name, kind, date: ago(n), mine: true, left, paid: 0, old: false, ...o });
let dues: TripDue[] = !D ? [] : [due('t1', long ? '名字很長的那一趟 2026 釜山慶生加上回程轉機曼谷AAAAAAAAAAAAAAAAAAAA' : '釜山慶生🎉', 'trip', 20, long ? 123456789 : 8949), due('s1', '11 月帳單', 'statement', 25, 860, { mine: as === 'me' }),
  due('t5', '九份一日', 'trip', 40, -51, { paid: 400 }), due('s2', '12 月帳單', 'statement', -6, null, { mine: as === 'me' }), due('t9', '福岡賞櫻', 'trip', 900, 32000, { old: true })];
if (D === 'only') entries = [];
if (D === 'old') dues = dues.filter(d => d.old);
if (D === 'wait') dues = dues.filter(d => d.left === null);
/* 代購：正＝對方要給 Rozi。p-mei 就是日常的小美 */
type Px = NonNullable<Household['proxies']>[number];
const pd = (id: string, title: string, left: number | null, o: Partial<Px> = {}): Px => ({ person_id: 'p-mei', name: '小美', emoji: '🐱', member_id: 'mei', expense_id: id, trip_id: 't1', trip: '釜山慶生🎉',
  title, date: ago(18), currency: 'KRW', foreign: 30000, got: 0, left, gone: false, ...o });
let px: Px[] = !Q.get('px') || as === 'mei' ? [] : [pd('x91', '百貨公司', 630), pd('x92', '免稅店香水', -200, { got: 1200 }), pd('x93', '超市零食', null),
  pd('x94', '藥妝店', 420, { person_id: 'p-hua', name: '小華', emoji: '', member_id: null })];
const paidBy: Record<string, { d: TripDue; repaid: number; waived: number }[]> = {};

const trip = { id: 't1', owner_id: 'u-me', name: '宜蘭兩天一夜', kind: 'trip', currency: 'TWD', start_date: ago(10), end_date: ago(9), owner_member_id: 'tm1', cash_rate_twd: null, cash_rate_foreign: null,
  settlement_mode: 'direct', hub_member_id: null, trip_members: [{ id: 'tm1', name: 'Rozi', emoji: '🐵', sort_order: 0 }, { id: 'tm2', name: '小美', emoji: '🐱', sort_order: 1 }] };
const tripExpense = (id: string, date: string, title: string, twd: number, foreign: number | null = null) => ({ id, trip_id: 't1', trips: trip, title, expense_date: date, twd_amount: twd, foreign_amount: foreign,
  payer_member_id: Q.get('paidby') === 'mei' ? 'tm2' : 'tm1', expense_type: 'shared', individual_member_id: null, is_sponsor: false, settled_on_spot: false, split_fill_currency: 'TWD', category_emoji: '🍜', created_at: `${date}T00:00:00Z`, deleted_at: null,
  expense_splits: ['tm1', 'tm2'].map(m => ({ member_id: m, is_participating: true, split_amount: null, split_amount_foreign: null })) });
const trips = Q.get('data') === 'empty' || as === 'mei' ? [] : [tripExpense('x1', ago(10), '礁溪溫泉', 2300), tripExpense('x2', ago(9), '蔥油餅', 200), tripExpense('x3', ago(1), '拉麵', 1000, 4600)];

const me = members.find(m => m.id === as)!, uid = me.user_id!;
const seen = (e: HEntry & { deleted?: boolean }) => !e.deleted && e.household_shares.some(s => s.member_id === as);
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const no = (code: string) => ({ data: null, error: { code, message: code } });
const ok = (data: unknown) => ({ data: structuredClone(data), error: null });
const calls: { fn: string; args: unknown }[] = [];
Object.assign(window, { __CALLS__: calls, __FAIL__: (f: string) => { fail = f; } });

type P = { id: string | null; new_id: string | null; updated_at: string | null; amount: number; scope: Scope; shares: { member_id: string; amount: number; fixed: boolean }[] } & Omit<HEntry, 'id' | 'household_shares'>;
function save(p: P) {
  const id = p.id ?? p.new_id!, old = entries.find(e => e.id === id), sum = p.shares.reduce((a, s) => a + s.amount, 0), has = (m: string) => p.shares.some(s => s.member_id === m);
  if (sum !== p.amount || p.amount <= 0 || !has(as) || !has(p.payer_member_id) || (p.split_mode === 'self') !== (p.shares.length === 1) || !p.title.trim()) return no('HH003');
  if (p.id && (!old || !seen(old))) return no('42501');
  if (p.id && fail === 'changed') { fail = ''; old!.updated_at = new Date().toISOString(); return no('HH001'); }
  if (p.id && p.updated_at !== old!.updated_at) return no('HH001');
  if (old && p.payer_member_id !== old.payer_member_id && old.payer_member_id !== as && old.created_by !== uid) return no('HH004');
  if (old?.household_shares.some(s => (s.repaid || s.waived) && (p.payer_member_id !== old.payer_member_id || !has(s.member_id)))) return no('HH002');
  const { shares, scope, id: _i, new_id: _n, updated_at: _u, ...rest } = p, now = new Date().toISOString();
  const next: HEntry = { ...rest, id, created_by: old?.created_by ?? uid, created_at: old?.created_at ?? now, updated_at: now,
    household_shares: shares.map(s => { const o = old?.household_shares.find(x => x.member_id === s.member_id);
      return { ...s, repaid: o?.repaid ?? 0, waived: o?.waived ?? 0, scope: o && s.member_id !== as ? o.scope : scope }; }) };
  entries = [...entries.filter(e => e.id !== id), next];
  return ok({ id, updated_at: now });
}
const pxPaid: Record<string, Px[]> = {};
const RPC: Record<string, (a: never) => { data: unknown; error: unknown }> = {
  ensure_household: () => ok('h'),
  add_household_member: ({ p_name, p_emoji }: { p_name: string; p_emoji: string }) => {
    const id = uuid(++seq + 500); members.push({ id, name: p_name.trim(), emoji: p_emoji, user_id: null, sort_order: 9 }); return ok(id); },
  remove_household_member: ({ p_member }: { p_member: string }) => {
    if (entries.some(e => e.household_shares.some(s => s.member_id === p_member))) return no('HH002');
    members.splice(members.findIndex(m => m.id === p_member), 1); return ok(null); },
  save_household_entry: ({ p }: { p: P }) => save(p),
  delete_household_entry: ({ p_entry }: { p_entry: string }) => {
    const e = entries.find(x => x.id === p_entry); if (!e || !seen(e)) return no('42501');
    if (e.household_shares.some(s => s.repaid || s.waived)) return no('HH002'); if (e.payer_member_id !== as && e.created_by !== uid) return no('HH004'); e.deleted = true; return ok(null); },
  settle_household: ({ p_other, p_amount, p_on, p_items, p_new_id, p_trips, p_proxies = [] }: { p_proxies?: { person_id: string; expense_id: string; left: number; repaid: number; waived: number }[] } & { p_other: string; p_amount: number; p_on: string; p_new_id: string; p_items: { entry_id: string; left: number; repaid: number; waived: number }[]; p_trips: { trip_id: string; left: number; repaid: number; waived: number }[] }) => {
    if (settlements.some(s => s.id === p_new_id)) return ok(p_new_id);
    const L = p_items.map(i => { const e = entries.find(x => x.id === i.entry_id)!, debtor = e.payer_member_id === as ? p_other : as; return { i, debtor, s: e.household_shares.find(x => x.member_id === debtor) }; });
    if (fail === 'changed') { fail = ''; return no('HH001'); }
    const flip = as === 'me' ? 1 : -1, T = p_trips.map(i => ({ i, d: dues.find(x => x.trip_id === i.trip_id)! }));
    if (T.some(({ i, d }) => !d || !d.left || d.left * flip !== i.left)) return no('HH001');
    const X = p_proxies.map(i => ({ i, d: px.find(d => d.expense_id === i.expense_id && d.person_id === i.person_id && d.member_id === p_other) }));
    if (X.some(({ i, d }) => !d || d.left !== i.left || (i.waived && i.repaid + i.waived !== i.left))) return no('HH001');
    if (!(L.length + T.length + X.length) || L.some(({ i, s }) => !s || s.amount - s.repaid - s.waived !== i.left)) return no('HH001');
    if (L.reduce((a, { i, debtor }) => a + (debtor === p_other ? i.repaid : -i.repaid), 0) + T.reduce((a, { i }) => a + i.repaid, 0) + X.reduce((a, { i }) => a + i.repaid, 0) !== p_amount) return no('HH003');
    paidBy[p_new_id] = T.map(({ i, d }) => ({ d: { ...d }, repaid: i.repaid * flip, waived: i.waived * flip }));
    dues = dues.map(d => { const p = paidBy[p_new_id].find(x => x.d.trip_id === d.trip_id); return p ? { ...d, left: d.left! - p.repaid - p.waived, paid: d.paid + p.repaid + p.waived, old: false } : d; });
    pxPaid[p_new_id] = structuredClone(X.map(({ d }) => d!));
    px = px.map(d => { const x = X.find(y => y.d === d); return x ? { ...d, got: d.got + x.i.repaid, left: d.left! - x.i.repaid - x.i.waived } : d; });
    for (const { i, s } of L) { s!.repaid += i.repaid; s!.waived += i.waived; }
    const [from, to] = p_amount >= 0 ? [p_other, as] : [as, p_other];
    settlements.push({ id: p_new_id, from_member_id: from, to_member_id: to, amount: Math.abs(p_amount), settled_on: p_on, created_at: new Date().toISOString(),
      household_settlement_items: L.map(({ i, debtor }) => ({ entry_id: i.entry_id, member_id: debtor, repaid: i.repaid, waived: i.waived })),
      household_settlement_trips: T.map(({ i, d }) => { const s = i.left > 0 ? 1 : -1; return { trip_id: d.trip_id, name: d.name, kind: d.kind, on_date: d.date, dir: (i.left > 0) === (p_amount >= 0) ? 1 : -1, repaid: s * i.repaid, waived: s * i.waived }; }),
      proxy_settlements: X.length ? [{ user_id: uid, amount: X.reduce((a, { i }) => a + i.repaid, 0), proxy_payments: X.map(({ i, d }) => ({ title: d!.title, expense_date: d!.date, got: i.repaid, off: Math.max(0, i.waived), off_back: Math.max(0, -i.waived) })) }] : [] });
    return ok(p_new_id); },
  undo_household_settlement: ({ p_settlement }: { p_settlement: string }) => {
    const s = settlements.find(x => x.id === p_settlement); if (!s) return no('42501');
    for (const i of s.household_settlement_items) { const x = entries.find(e => e.id === i.entry_id)!.household_shares.find(y => y.member_id === i.member_id)!; x.repaid -= i.repaid; x.waived -= i.waived; }
    dues = dues.map(d => paidBy[p_settlement]?.find(x => x.d.trip_id === d.trip_id)?.d ?? d);
    px = px.map(d => pxPaid[p_settlement]?.find(x => x.expense_id === d.expense_id) ?? d);
    settlements = settlements.filter(x => x !== s); return ok(null); },
  my_proxy_dues: () => D === 'down' ? no('XX') : ok(px.filter(d => d.left !== 0)),
  household_trip_dues: () => D === 'down' ? no('XX') : ok(dues.filter(d => d.left !== 0 && (as === 'me' || !d.old)).map(d => as === 'me' ? d : { ...d, member_id: 'me', left: d.left && -d.left, paid: -d.paid })),
};
const inv = Q.get('inv') ?? 'ok';
Object.assign(RPC, {
  household_link_state: ({ p_member }: { p_member: string }) => { const u = members.find(m => m.id === p_member)?.user_id; return ok({ linked: Boolean(u), email: u ? 'mei@example.com' : null }); },
  create_household_invite: () => ok(`demo-${++seq}`),
  unlink_household_member: ({ p_member }: { p_member: string }) => { members.find(m => m.id === p_member)!.user_id = null; return ok(true); },
  peek_household_invite: () => ok(inv === 'bad' ? { ok: false } : inv === 'anon' ? { ok: true, owner: 'Rozi', name: null, emoji: null }
    : { ok: true, owner: 'Rozi', name: '小美', emoji: '🐱', state: ['joined', 'self', 'busy'].includes(inv) ? inv : 'ok', moving: inv === 'move' ? 12 : 0, shared: inv === 'move' ? 3 : 0 }),
  accept_household_invite: () => ok(inv !== 'late'),
  my_card_books: () => ok([]),
});
/* 哪一位是你：以前的行程沒標過，成員也沒連到通訊錄 */
const whoAsk = Q.get('who') === 'ask';
if (whoAsk) Object.assign(trip, { owner_member_id: null });
const TABLE: Record<string, () => unknown[]> = {
  households: () => [{ owner_id: 'u-me' }], trips: () => trips.length ? [trip] : [],
  household_members: () => whoAsk && !calls.some(c => c.fn === 'ensure_household') ? [] : members, household_entries: () => entries.filter(seen),
  household_settlements: () => settlements.filter(s => [s.from_member_id, s.to_member_id].includes(as)),
  household_categories: () => categories[uid], proxy_settlements: () => [], expenses: () => trips,
};
const READ_DOWN = { data: null, error: { message: 'Failed to fetch' } };
(window as unknown as { __SUPABASE_STUB__: unknown }).__SUPABASE_STUB__ = {
  rpc: async (fn: string, args: never) => {
    calls.push({ fn, args });
    if (fn === 'ensure_household') { if (fail === 'read') return READ_DOWN; return ok('h'); }
    await wait(60);
    if (fail === 'write') return { data: null, error: { message: 'Failed to fetch' } };
    /* 其實存進去了，只是回應沒等到。讀旅遊那支不算，要留給寫入 */
    if (fail === 'slow' && fn !== 'household_trip_dues' && fn !== 'my_proxy_dues') { fail = ''; RPC[fn](args); return { data: null, error: { message: 'Failed to fetch（逾時）' } }; }
    return RPC[fn](args);
  },
  from: (t: string) => {
    let rows: Record<string, unknown>[] | null = null, page: [number, number] | null = null;
    const q: Record<string, unknown> = {
      then: (res: (v: unknown) => unknown) => {
        if (t === 'expenses' && (fail === 'late' || fail === 'stuck')) return new Promise(r => setTimeout(r, fail === 'late' ? 1500 : 60_000)).then(() => ({ data: rows, error: null })).then(res);
        if ((fail === 'read' && t !== 'expenses') || (fail === 'nearby' && t === 'expenses')) return Promise.resolve(READ_DOWN).then(res);
        const all = rows ?? ((TABLE[t]?.() ?? []) as Record<string, unknown>[]);
        return Promise.resolve(ok(page ? all.slice(page[0], page[1] + 1) : all)).then(res);
      },
      upsert: (row: HCategoryRow & { user_id: string }) => {
        calls.push({ fn: 'upsert ' + t, args: row });
        if (fail === 'write') return Promise.resolve(READ_DOWN);
        const { user_id: _u, ...r } = row; categories[uid] = [...categories[uid].filter(c => c.kind !== r.kind || c.name !== r.name), r]; return Promise.resolve(ok(null)); },
      gte: (k: string, v: string) => { rows = (rows ?? (TABLE[t]?.() ?? []) as Record<string, unknown>[]).filter(r => String(r[k]) >= v); return q; },
      lte: (k: string, v: string) => { rows = (rows ?? (TABLE[t]?.() ?? []) as Record<string, unknown>[]).filter(r => String(r[k]) <= v); return q; },
      range: (a: number, b: number) => { page = [a, b]; return q; },
    };
    q.update = (row: Record<string, unknown>) => { calls.push({ fn: 'update ' + t, args: row }); if (fail === 'write') { rows = null; q.then = (res: (v: unknown) => unknown) => Promise.resolve(READ_DOWN).then(res); } else if (t === 'trips') Object.assign(trip, row); return q; };
    q.eq = (k: string, v: string) => { if (t === 'trips' && k === 'kind') rows = (TABLE.trips() as Record<string, unknown>[]).filter(r => r.kind === v); return q; };
    for (const m of ['select', 'is', 'order', 'abortSignal', 'retry', 'in', 'not', 'limit']) q[m] = () => q;
    return q;
  },
  auth: { getSession: async () => ({ data: { session: inv === 'anon' ? null : { user: { id: uid, email: 'mei@example.com' } } }, error: null }), signOut: async () => ({ error: null }) },
};

const { default: DailyPage } = await import('@/pages/daily/DailyPage');
const { default: OwedPage } = await import('@/pages/owed/OwedPage');
const { default: TripListPage } = await import('@/pages/TripListPage');
const { default: InvitePage } = await import('@/pages/cards/InvitePage');
/* __BACK__：手機的返回手勢，不經過畫面上的按鈕 */
function Where() { const l = useLocation(), go = useNavigate(); Object.assign(window, { __AT__: l.pathname + l.search, __KEY__: l.key, __BACK__: () => go(-1) }); return null; }
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ToastProvider>
      <MemoryRouter initialEntries={Q.get('route') ? [...(Q.has('direct') ? [] : ['/daily']), Q.get('route')!] : ['/daily']}>
        <Where />
        <Routes><Route path="/daily/*" element={<DailyPage />} /><Route path="/owed/*" element={<OwedPage />} /><Route path="/" element={<TripListPage />} /><Route path="/daily-invite/:code" element={<InvitePage kind="daily" />} /><Route path="*" element={<div>別的頁面</div>} /></Routes>
      </MemoryRouter>
    </ToastProvider>
  </QueryClientProvider>,
);
