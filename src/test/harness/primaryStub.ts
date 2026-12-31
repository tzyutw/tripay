/* 正卡紀錄的假資料與假資料庫函式（`?p2=1&pc=`）。人名、店名、金額都是編的。
     `?pc=1`　　日常、大阪、副卡帳單裡各有幾筆跟帳單上的像同一筆
     `?pc=long` 同一組，名字很長
     `?pc=none` 日常和旅遊都空的
     `?pc=done` 11 月已經匯入過（含後來在日常刪掉、改過金額、改成跟小美分的）
   規則照 supabase/migrations/070_primary_card.sql，規則本身由 supabase/tests/070_正卡紀錄.cjs 驗。 */
import { DEFAULTS } from '@/lib/household/categories';
import { localToday } from '@/lib/tripDays';
import type { SavePrimary } from '@/lib/primaryCard/api';

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;
const mode = new URLSearchParams(location.search).get('pc'), long = mode === 'long';
export const pcOn = mode !== null;
/* 帳單上沒印年份，讀的時候照今天推；假資料用同一年才對得起來 */
const Y = localToday() >= `${localToday().slice(0, 4)}-11-16` ? +localToday().slice(0, 4) : +localToday().slice(0, 4) - 1, d = (md: string) => `${Y}-${md}`, YM = `${Y}-11`, AT = `${Y}-11-16T00:00:00Z`;
const ST = `st-c-main-${YM}`, me = 'h-rozi', mei = 'h-mei';
export const pcBill = ST;
let T: Tables = {};

const entry = (id: string, date: string, category: string | null, title: string, amount: number, x: { half?: boolean; source?: string } = {}): Row => ({
  id, kind: 'out', entry_date: date, category, category_emoji: DEFAULTS.out.find(c => c.name === category)?.emoji ?? '', title, amount, payer_member_id: me, split_mode: x.half ? 'split' : 'self', source: x.source ?? 'manual', created_by: 'u1', created_at: AT, updated_at: AT,
  household_shares: x.half ? [me, mei].map(member_id => ({ member_id, amount: amount / 2, fixed: false, repaid: 0, waived: 0, scope: 'home' })) : [{ member_id: me, amount, fixed: false, repaid: 0, waived: 0, scope: 'personal' }],
});
const expense = (id: string, trip_id: string, date: string, title: string, f: number | null, w: number | null, payer: string, x: Row = {}): Row => ({
  id, trip_id, title, category_emoji: '🧾', category_emoji_manual: false, expense_date: date, foreign_amount: f, twd_amount: w, exchange_rate: null, foreign_pending: f === null, twd_pending: w === null, twd_from_rate: false, payment_method: 'credit_card', payment_label: null, note: null,
  payer_member_id: payer, expense_type: 'shared', individual_member_id: null, settled_on_spot: false, is_sponsor: false, split_fill_currency: 'TWD', deleted_at: null, card_id: null, created_by: 'u1', updated_by: null, version: 1, created_at: AT, updated_at: AT, expense_splits: [], expense_proxy_items: [], ...x });
const prow = (pos: number, kind: string, title: string, md: string, amount: number, x: Row = {}): Row => ({ id: `r${pos}`, card_id: 'c-main', ym: YM, pos, raw: title, title, bill_date: d(md), book_date: d(md), post_date: d(md), amount, frn: null, kind, refs: [], trip_id: null, place: '', plan: null, added: false, filled: false, ...x });

/** 跟旅遊那邊的 `?members=noemoji` 同一個開關 */
const em = (e: string) => new URLSearchParams(location.search).get('members') === 'noemoji' ? '' : e;

/** 接在副卡的假資料後面 */
export function pcSeed(rows: Tables) {
  T = rows;
  rows.household_members = [{ id: me, name: 'Rozi', emoji: em('🐵'), user_id: 'u1', sort_order: 0, person_id: 'p-rozi' }, { id: mei, name: long ? '住在隔壁巷子的小美阿姨👨‍👩‍👧' : '小美', emoji: '', user_id: null, sort_order: 1, person_id: 'p-mei' }];
  rows.households = [{ id: 'hh', owner_id: 'u1' }];
  rows.household_entries = []; rows.primary_card_rows = [];
  if (mode === 'none') return;
  const name = long ? '2026 大阪賞楓然後轉車去京都再回來的那一趟🍁' : '大阪賞楓';
  const m = [['pc1', 'Rozi', '🐵', 'p-rozi'], ['pc2', '小美', '🐱', 'p-mei'], ['pc3', '阿明', '', null]].map(([id, n, emoji, person_id], i) => ({ id, trip_id: 'pc-osaka', name: n, emoji: em(emoji as string), person_id, user_id: i ? null : 'u1', sort_order: i, linked_profile_id: null, role: null, created_at: AT }));
  rows.trip_members.push(...m, ...['p-rozi', 'p-mei'].map((p, i) => ({ id: `${ST}~${p}`, trip_id: ST, name: i ? '小美' : 'Rozi', emoji: em(i ? '🐱' : '🐵'), person_id: p, user_id: null, sort_order: i, linked_profile_id: null, role: null, created_at: AT })));
  const trip = { owner_id: 'u1', emoji: '🍁', share_token: 'tok-pc', collab_enabled: false, cover_path: null, settlement_mode: 'direct', hub_member_id: null, payment_methods: null, cash_rate_twd: null, cash_rate_foreign: null, tone_seq: null, status: 'active', created_at: AT, updated_at: AT };
  rows.trips.push({ ...trip, id: 'pc-osaka', name, currency: 'JPY', kind: 'trip', card_id: null, start_date: d('10-21'), end_date: d('10-25'), owner_member_id: 'pc1', trip_members: m },
    { ...trip, id: ST, name: '11 月帳單', emoji: '💳', currency: 'TWD', kind: 'statement', card_id: 'c-main', start_date: d('10-16'), end_date: d('11-15'), owner_member_id: `${ST}~p-rozi`, share_token: 'tok-pcst' });
  const split = (e: string, who: string) => ({ id: `${e}-${who}`, expense_id: e, member_id: who, is_participating: true, split_amount: null, split_amount_foreign: null, split_pending: false, created_at: AT }), all3 = (e: string) => m.map(x => split(e, x.id as string));
  rows.expenses.push(expense('pc-ramen', 'pc-osaka', d('10-22'), '道頓堀晚餐', 8400, 1789, 'pc1', { expense_splits: all3('pc-ramen') }),
    expense('pc-drug', 'pc-osaka', d('10-23'), '藥妝', 12600, null, 'pc1', { expense_splits: all3('pc-drug'), expense_proxy_items: [{ id: 'pcx', expense_id: 'pc-drug', sort_order: 0, buyer_member_id: null, for_member_id: null, outside: true, amount_foreign: 6300, amount_twd: null, cash: false, expense_proxy_names: { person_id: 'p-hua', name: '阿華👨‍👩‍👧', emoji: '', typed_by: 'u1' } }] }),
    expense('pc-lamp', ST, d('11-06'), '檯燈', null, 650, `${ST}~p-rozi`, { card_id: 'c-mei', individual_member_id: `${ST}~p-mei`, expense_splits: [split('pc-lamp', `${ST}~p-mei`)] }));
  rows.household_entries = [entry('pc-washer', d('09-10'), '購物', '洗衣機', 18000), entry('pc-market', d('10-16'), '日用品', '超市買菜', 1286, { half: true }), entry('pc-coffee', d('10-18'), '飲品', '咖啡', 165),
    entry('pc-box', d('11-05'), '購物', '收納箱', 980), entry('pc-pillow', d('11-05'), '購物', '枕頭套', 600)];
  if (mode !== 'done') return;
  const mine = (id: string, md: string, cat: string | null, title: string, amount: number, half = false) => rows.household_entries.push(entry(id, d(md), cat, title, amount, { half, source: 'card_import' }));
  mine('pc-moon', '10-20', '購物', 'MOON線上購物', 2380); mine('pc-back', '10-28', '購物', 'MOON線上購物退款', -680); mine('pc-gym', '11-12', '運動', '健身房', 900); mine('pc-yung', '11-14', null, 'YUNG SHENG TRADING', 880); mine('pc-water', '11-13', '水電雜費', '青山水電費', 2140, true);
  rows.primary_card_rows = [prow(0, 'had', '晴天超市-大安店', '10-16', 1286, { refs: ['pc-market'], place: '日常「超市買菜」' }), prow(1, 'daily', 'MOON線上購物', '10-20', 2380, { refs: ['pc-moon'] }), prow(2, 'daily', 'MOON線上購物退款', '10-28', -680, { refs: ['pc-back'] }),
    prow(3, 'trip', 'DOTONBORI RAMEN', '10-22', 1789, { refs: ['pc-ramen'], trip_id: 'pc-osaka', place: `${name}「道頓堀晚餐」`, frn: '¥ 8,400' }), prow(4, 'daily', '星光健身年約分期 02/06', '10-03', 1000, { refs: ['pc-gym'] }), prow(5, 'daily', '森林書局', '11-08', 560, { refs: ['pc-gone'] }),
    prow(6, 'daily', 'YUNG SHENG TRADING', '11-14', 880, { refs: ['pc-yung'] }), prow(7, 'bill', '暖暖燈具', '11-06', 650, { refs: ['pc-lamp'], trip_id: ST, place: '11 月帳單「檯燈」' }), prow(8, 'skip', '悠遊卡自動加值', '11-14', 500), prow(9, 'pay', '自動轉帳繳款', '10-30', -9870),
    prow(10, 'had', '巷口麵店', '11-09', 120, { refs: ['pc-nope'], place: '日常「午餐」' }), prow(11, 'daily', '青山水電費', '11-13', 2140, { refs: ['pc-water'] })];
}

type Answer = { data: unknown; error: { code: string; message: string } | null };
const ok = (data: unknown): Answer => ({ data, error: null }), no = (code: string): Answer => ({ data: null, error: { code, message: code } });
const saved = new Set<string>();
const PC: Record<string, (a: Row) => Answer> = {
  ensure_household: () => ok('hh'), household_trip_dues: () => ok([]), my_proxy_dues: () => ok([]),
  save_household_entry: a => {
    const p = a.p as Row, old = T.household_entries.find(e => e.id === p.id), { id: _i, new_id, updated_at: _u, scope, shares, ...rest } = p, at = new Date().toISOString();
    if ((shares as Row[]).reduce((s, x) => s + Number(x.amount), 0) !== p.amount) return no('HH003');
    const next = { source: 'manual', created_by: 'u1', created_at: at, ...old, ...rest, id: old?.id ?? new_id, updated_at: at, household_shares: (shares as Row[]).map(s => ({ repaid: 0, waived: 0, ...s, scope })) };
    if (old) Object.assign(old, next); else T.household_entries.push(next);
    return ok({ id: next.id, updated_at: at });
  },
  delete_household_entry: a => { T.household_entries = T.household_entries.filter(e => e.id !== a.p_entry); return ok(null); },
  save_primary_bill: a => {
    const p = a.p as SavePrimary, R = T.primary_card_rows;
    if (saved.has(p.save_id)) return ok({ status: 'again' });
    if (R.filter(r => r.card_id === p.card_id).length !== p.seen) return no('HH001');
    const n = { daily: 0, trip: 0, filled: 0 };
    for (const r of p.rows) {
      const { entry: e, add, fill, ...row } = r; let refs = r.refs;
      if (e) { refs = [e.id]; n.daily++; T.household_entries.push({ ...entry(e.id, r.book_date, e.category, e.title, r.amount, { source: 'card_import' }), category_emoji: e.emoji, household_shares: [{ member_id: me, amount: r.amount, fixed: false, repaid: 0, waived: 0, scope: e.scope }] }); }
      if (add) { refs = [add.id]; n.trip++; T.expenses.push(expense(add.id, r.trip_id!, r.bill_date, add.title, add.foreign, r.amount, 'pc1', { category_emoji: add.emoji, individual_member_id: add.side === 'mine' ? 'pc1' : null })); }
      if (fill) { n.filled++; Object.assign(T.expenses.find(x => x.id === refs[0])!, { twd_amount: r.amount, twd_pending: false }); }
      R.push({ ...row, refs, card_id: p.card_id, ym: p.ym, added: Boolean(add), filled: fill });
    }
    saved.add(p.save_id);
    return ok({ status: 'saved', ...n });
  },
  primary_row_to_daily: a => {
    const r = T.primary_card_rows.find(x => x.id === a.p_row), e = a.p_entry as Row;
    if (!r) return no('42501');
    if (r.kind === 'daily' && T.household_entries.some(x => x.id === (r.refs as string[])[0])) return ok({ status: 'again' });
    T.household_entries.push({ ...entry(e.id as string, r.book_date as string, e.category as string, e.title as string, r.amount as number, { source: 'card_import' }), category_emoji: e.emoji });
    Object.assign(r, { kind: 'daily', refs: [e.id], trip_id: null, place: '', plan: null, filled: false });
    return ok({ status: 'saved', unfilled: 0 });
  },
  drop_primary_bill: a => {
    const hit = T.primary_card_rows.filter(r => r.card_id === a.p_card && r.ym === a.p_ym), kept = hit.filter(r => r.kind === 'daily' && T.household_entries.some(e => e.id === (r.refs as string[])[0] && e.split_mode !== 'self'));
    const gone = new Set(hit.filter(r => r.kind === 'daily' && !kept.includes(r)).flatMap(r => r.refs as string[])), before = T.household_entries.length;
    T.household_entries = T.household_entries.filter(e => !gone.has(e.id as string)); T.primary_card_rows = T.primary_card_rows.filter(r => !hit.includes(r) || kept.includes(r));
    return ok({ entries: before - T.household_entries.length, rows: hit.length - kept.length, kept: kept.length });
  },
};
export const isPc = (fn: string) => pcOn && fn in PC;
export const pcReads = (fn: string) => ['ensure_household', 'household_trip_dues', 'my_proxy_dues'].includes(fn);
export const pcRpc = (fn: string, a: Row) => PC[fn](a);
