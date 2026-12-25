/* 後台的版面量測靶（只在 `vite --mode harness` 的開發伺服器下用，不進正式建置）。
 * `?route=/admin/trips/t1` 指定要量哪一頁；`&data=none` 什麼都沒有、`&data=trips` 一般長度的濟州島／釜山行程；`&data=old` 資料庫還沒更新；
 * `&view=crash|report|readfail|settings` 看前台的「整頁壞掉」「回報問題」「讀不到」「管理者的設定頁（有紅點）」。
 * 假資料刻意塞長字串、沒 emoji 的成員、
 * 外幣、沒填完的帳、長錯誤訊息——**塞爆版面的那幾種都要有**。 */
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ToastProvider } from '@/contexts/ToastContext';
import '@/index.css';
import '@/map-theme.css';
import { baseTrip, demoExpenses, mk, M, cardBook, homeBook, cardExpenses, homeExpenses, deletedExpense, dailyHouse, dailyEntry,
  reportRow, guestRow } from '@/test/fixtures/adminFixture';

const LONG = '超級無敵長的行程名稱用來測試會不會把畫面撐開到左右可以滑動的程度';
const trips = [
  { ...baseTrip, name: LONG, last_activity_at: new Date(Date.now() - 3 * 3600e3).toISOString(),
    deleted_expense_count: 3, recent_error_count: 2,
    trip_members: baseTrip.trip_members.map((m, i) => i === 3
      ? { ...m, name: '名字超級長的表姊夫的大舅子', emoji: '' } : m) },
  ...[1, 2, 3].map(i => ({ ...baseTrip, id: `t${i + 1}`, name: `ZZ 第 ${i + 1} 趟`,
    status: i === 1 ? 'settled' : i === 2 ? 'archived' : 'active',
    start_date: i === 3 ? '2027-01-01' : baseTrip.start_date,
    trip_members: baseTrip.trip_members.map(m => ({ ...m, trip_id: `t${i + 1}` })),
    last_activity_at: new Date(Date.now() - i * 86400e3).toISOString(),
    deleted_expense_count: 0, recent_error_count: 0 })),
  { ...cardBook, name: '12 月帳單' }, homeBook,
];
const expenses = [
  ...demoExpenses(),
  mk({ title: '一個品項名稱非常非常非常長而且中間沒有任何空白的帳目AAAAAAAAAAAAAAAAAAAAAAAAAAAA',
       foreign_amount: 123456789, twd_amount: 2876543, payment_label: 'LinePay 超長自訂付款方式名稱', payer_member_id: M[3] }),
  ...cardExpenses(), ...homeExpenses(),
];
const users = [
  { id: 'u1', email: 'owner-with-a-really-long-address@example.test', display_name: 'Rozi',
    created_at: '2026-07-01T00:00:00Z', last_sign_in_at: new Date().toISOString(),
    last_active_at: new Date().toISOString(), is_admin: true },
  { id: 'u2', email: 'mei@example.test', display_name: '小美本人', created_at: '2026-07-02T00:00:00Z',
    last_sign_in_at: '2026-11-01T00:00:00Z', last_active_at: '2026-11-02T00:00:00Z', is_admin: false },
];
const now = Date.now();
const audit = [
  { id: 3, at: new Date(now - 60e3).toISOString(), actor: 'u2', table_name: 'expenses', op: 'UPDATE',
    row_id: 'e1', trip_id: 't1', expense_id: 'e1',
    old_row: { title: '機票 ×4', twd_amount: 28400, note: null },
    new_row: { title: '機票 ×4', twd_amount: 28500, note: '一段很長很長很長很長很長很長很長很長很長很長很長很長很長很長很長的備註' } },
  { id: 2, at: new Date(now - 3600e3).toISOString(), actor: 'u1', table_name: 'trip_members', op: 'DELETE',
    row_id: 'mx', trip_id: 't1', expense_id: null, old_row: { name: '被移除的阿姨' }, new_row: null },
  { id: 1, at: new Date(now - 7200e3).toISOString(), actor: 'u2', table_name: 'expense_splits', op: 'DELETE',
    row_id: 's1', trip_id: 't1', expense_id: 'e1',
    old_row: { member_id: M[2], is_participating: true, split_amount: null }, new_row: null },
];
const extras = {
  deleted_expenses: [deletedExpense(), deletedExpense({ id: 'd2', title: LONG + '的晚餐', twd_amount: 12345678 }),
    { ...deletedExpense({ id: 'd3', trip_id: 't2', title: '' }), deleted_by: null }],
  cards: [{ id: 'card1', nickname: '小美的副卡', last4: '0000' }],
  reports: [reportRow(), reportRow({ id: 'r2', trip_id: null, screen: '設定', message: LONG + LONG }),
    reportRow({ id: 'r3', message: '已經好了的那件', handled_at: '2026-12-24T01:00:00Z' })],
};
const errors = [
  { id: 1, at: new Date(now - 30e3).toISOString(), occurred_at: new Date(now - 600e3).toISOString(),
    user_id: 'u2', trip_id: 't1', screen: '記帳頁', path: '/trips/t1', kind: 'save',
    message: 'new row violates row-level security policy for table "expense_splits" · code=42501 · ' + 'x'.repeat(200),
    user_agent: 'Mozilla/5.0', app_version: 'abc1234' },
  { id: 2, at: new Date(now - 90e3).toISOString(), occurred_at: null, user_id: 'u1', trip_id: null,
    screen: '行程列表', path: '/', kind: 'sync', message: 'Failed to fetch', user_agent: 'x', app_version: 'abc' },
];
const snapshot = { audit_started_at: new Date(now - 86400e3).toISOString(), trips, expenses, settlements: [], users };

/* 平常的樣子：濟州島跟釜山各有帳、有類別圖示；釜山已結算、有一筆刪掉後少了一個人 */
const EMOJI: [RegExp, string][] = [[/機票/, '✈️'], [/晚餐|超市|買菜|湯/, '🍜'], [/計程車|接送|高鐵/, '🚕'], [/門票|纜車/, '🎟️'], [/藥|紀念品/, '🛍️']];
const NAMES = ['濟州島', '釜山', '名古屋', '日月潭'];
const daily = {
  ...snapshot,
  trips: trips.map((t, i) => ({ ...t, name: NAMES[i] ?? t.name, trip_members: i === 0 ? baseTrip.trip_members : t.trip_members })),
  expenses: [
    ...demoExpenses(), ...cardExpenses(), ...homeExpenses(),
    mk({ id: 'b1', trip_id: 't2', title: '松島海上纜車門票', twd_amount: 1480, expense_date: '2026-03-15' }),
    mk({ id: 'b2', trip_id: 't2', title: '豬肉湯飯', foreign_amount: 36000, twd_amount: 830, expense_date: '2026-03-14', payer_member_id: M[1] }),
  ].map(e => ({ ...e, category_emoji: EMOJI.find(([k]) => k.test(e.title))?.[1] ?? e.category_emoji })),
};
const dailyExtras = {
  ...extras,
  deleted_expenses: [deletedExpense(), { ...deletedExpense({ id: 'd3', trip_id: 't2' }), lost_members: ['阿明'] }],
  reports: [reportRow()],
};
/* 日常：平常的樣子，以及塞爆版面的（長品項、長名字、大金額、好幾個月） */
const bigHouse = () => {
  const s = dailyHouse().entries[0].household_shares;
  return dailyHouse({ grandma: 'Grandma 住在台中的外婆和她的好朋友們一起', more: [
    dailyEntry('dl1', '一個品項名稱非常非常非常長而且中間沒有任何空白的帳AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 987654321,
      ['h-mei', 'h-me', 'h-ama'].map(m => ({ ...s[0], member_id: m, amount: 329218107 }))),
    dailyEntry('dl2', LONG, 999999999, [{ ...s[0], amount: 1 }, { ...s[1], amount: 999999998 }], { deleted_at: new Date(Date.now()).toISOString() }),
    ...['2026-10', '2026-09', '2026-08'].map((m, i) => dailyEntry(`dm${i}`, '房租', 18000, [s[0]], { entry_date: `${m}-05`, created_by: null })),
  ] });
};
const params = new URLSearchParams(location.search);
const none = params.get('data') === 'none', usual = params.get('data') === 'trips', view = params.get('view');
const ok = (data: unknown) => Promise.resolve({ data, error: null });
(window as unknown as { __SUPABASE_STUB__: unknown }).__SUPABASE_STUB__ = {
  rpc: (fn: string) => {
    if (fn === 'admin_check') return ok(true);
    if (fn === 'admin_snapshot') return ok(none ? { ...snapshot, trips: [], expenses: [], users: users.slice(0, 1) } : usual ? daily : snapshot);
    if (fn === 'admin_household') return params.get('data') === 'old' ? Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'x' } }) : ok(none ? [] : usual ? [dailyHouse()] : [bigHouse()]);
    if (none) return ok(fn === 'admin_extras' ? {} : []);
    if (fn === 'admin_audit') return ok(audit);
    if (fn === 'admin_errors') return ok(errors);
    if (fn === 'admin_extras') return ok(usual ? dailyExtras : extras);
    if (fn === 'admin_guest_errors') return ok([guestRow()]);
    if (fn === 'admin_restore_expense' || fn.startsWith('admin_set_')) return ok(1);
    return ok(null);
  },
  from: () => { throw new Error('後台不應該直接查資料表'); },
  auth: { getSession: () => ok({ session: { user: { id: 'u1' } } }),
          getUser: () => ok({ user: { id: 'u1', email: users[0].email, user_metadata: { full_name: 'Rozi' } } }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
};

const { default: AdminPage } = await import('@/pages/admin/AdminPage');
const { default: ErrorBoundary } = await import('@/components/ErrorBoundary');
const { default: ReportSheet } = await import('@/components/ReportSheet');
const { default: SettingsPage } = await import('@/pages/SettingsPage');
const { default: ReadError } = await import('@/components/shared/ReadError');
const Boom = () => { throw new Error('量測用：故意壞掉'); };
const front = view === 'crash' ? <ErrorBoundary><Boom /></ErrorBoundary>
  : view === 'report' ? <ReportSheet onClose={() => {}} />
  : view === 'settings' ? <MemoryRouter><SettingsPage /></MemoryRouter>
  : view === 'readfail' ? <ReadError title="讀不到這趟行程" onRetry={() => {}} /> : null;
const route = params.get('route') ?? '/admin';
const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={qc}>
    <ToastProvider>
      {front ? <div data-admin-front>{front}</div> : <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/admin/*" element={<AdminPage />} />
          <Route path="/" element={<div>行程列表</div>} />
        </Routes>
      </MemoryRouter>}
    </ToastProvider>
  </QueryClientProvider>,
);
