/* 後台畫面測試。
 *   - 守門：不是管理者、或資料庫還沒套 migration → 直接回行程列表
 *   - 要處理的／行程／人／紀錄 每一區都有東西；副卡與家用不混進行程列表
 *   - **不能改內容**：走一圈沒有任何寫入、不直接查資料表；
 *     會寫入的只有「救回來」與「處理好了」，而且只送編號（Rozi 2026-12-24）
 *   - **結算與家人手機一致**：同一份資料，結算頁畫出來的轉帳金額＝後台畫出來的
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import { render, supabaseWrites } from '@/test/utils';
import { baseTrip, demoExpenses, mk, M, cardBook, homeBook, cardExpenses, homeExpenses, deletedExpense, dailyHouse,
  reportRow, guestRow } from '@/test/fixtures/adminFixture';

const st = vi.hoisted(() => ({
  isAdmin: true as boolean | 'error',
  snapshot: null as unknown,
  audit: [] as unknown[],
  errors: [] as unknown[],
  extras: {} as Record<string, unknown[]> | 'missing',
  guests: [] as unknown[],
  houses: [] as unknown[] | 'missing' | 'error',
  restore: 1 as number | 'error',
  rpcCalls: [] as { fn: string; args: unknown }[],
  rows: {} as Record<string, unknown[]>,
}));

vi.mock('@/lib/supabaseClient', async () => {
  const { makeSupabaseMock } = await import('@/test/utils');
  const sb = makeSupabaseMock(new Proxy({}, {
    get: (_, k: string) => st.rows[k] ?? [],
  }) as never);
  sb.rpc = vi.fn((fn: string, args?: unknown) => {
    st.rpcCalls.push({ fn, args });
    if (fn === 'admin_check')
      return Promise.resolve(st.isAdmin === 'error'
        ? { data: null, error: { message: 'function admin_check does not exist' } }
        : { data: st.isAdmin, error: null });
    if (!st.isAdmin || st.isAdmin === 'error')
      return Promise.resolve({ data: null, error: { message: 'forbidden', code: '42501' } });
    if (fn === 'admin_snapshot') return Promise.resolve({ data: st.snapshot, error: null });
    if (fn === 'admin_audit') return Promise.resolve({ data: st.audit, error: null });
    if (fn === 'admin_errors') return Promise.resolve({ data: st.errors, error: null });
    if (fn === 'admin_extras') return Promise.resolve(st.extras === 'missing'
      ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } } : { data: st.extras, error: null });
    if (fn === 'admin_guest_errors') return Promise.resolve(st.extras === 'missing'
      ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } } : { data: st.guests, error: null });
    if (fn === 'admin_household') return Promise.resolve(st.houses === 'missing' ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
      : st.houses === 'error' ? { data: null, error: { message: 'boom' } } : { data: st.houses, error: null });
    if (fn === 'admin_restore_expense' || fn === 'admin_restore_household_entry') return Promise.resolve(st.restore === 'error'
      ? { data: null, error: { message: 'boom' } } : { data: st.restore, error: null });
    if (fn.startsWith('admin_set_')) return Promise.resolve({ data: 1, error: null });
    return Promise.resolve({ data: null, error: null });
  }) as never;
  return { supabase: sb };
});

import AdminPage from './AdminPage';
import SettlementPage from '@/pages/SettlementPage';
import { supabase } from '@/lib/supabaseClient';

const TRIP_OK = { ...baseTrip, id: 't2', name: 'ZZ 沒問題的一趟',
  trip_members: baseTrip.trip_members.map(m => ({ ...m, trip_id: 't2' })),
  last_activity_at: '2026-11-04T00:00:00Z', deleted_expense_count: 0, recent_error_count: 0 };
const TRIP_BAD = { ...baseTrip, last_activity_at: '2026-10-01T00:00:00Z',
  deleted_expense_count: 2, recent_error_count: 1 };

function snapshot(expenses = demoExpenses()) {
  return {
    audit_started_at: '2026-11-05T00:00:00Z',
    trips: [TRIP_OK, TRIP_BAD],
    expenses: [...expenses, mk({ id: 'ok1', trip_id: 't2', title: '便當', twd_amount: 400 })],
    settlements: [],
    users: [
      { id: 'u1', email: 'owner@example.test', display_name: 'Rozi', created_at: '2026-07-01T00:00:00Z',
        last_sign_in_at: '2026-11-05T00:00:00Z', last_active_at: '2026-11-05T00:00:00Z', is_admin: true },
      { id: 'u2', email: 'mei@example.test', display_name: '小美本人', created_at: '2026-07-02T00:00:00Z',
        last_sign_in_at: '2026-11-01T00:00:00Z', last_active_at: '2026-11-02T00:00:00Z', is_admin: false },
    ],
  };
}

const show = (route: string) => render(
  <Routes>
    <Route path="/" element={<div>家人的行程列表</div>} />
    <Route path="/admin/*" element={<AdminPage />} />
  </Routes>, { route });

let baseTripOverride: unknown = null;
beforeEach(() => {
  baseTripOverride = null;
  st.isAdmin = true; st.snapshot = snapshot(); st.audit = []; st.errors = []; st.rpcCalls = [];
  st.extras = {}; st.guests = []; st.restore = 1; st.houses = [dailyHouse()];
  st.rows = {};
  supabaseWrites.length = 0;
});

describe('守門', () => {
  it('不是管理者：打 /admin 會被送回行程列表，而且拿不到快照', async () => {
    st.isAdmin = false;
    show('/admin');
    await screen.findByText('家人的行程列表');
    expect(st.rpcCalls.map(c => c.fn)).toEqual(['admin_check']);
  });
  it('資料庫還沒套 migration（函式不存在）：一樣回行程列表，不會白畫面', async () => {
    st.isAdmin = 'error';
    show('/admin/trips/t1');
    await screen.findByText('家人的行程列表');
  });
});

describe('行程', () => {
  it('有異常的排最上面，寫出幾個問題；其他欄位都在', async () => {
    show('/admin/trips');
    await screen.findByText('全部 2 趟');
    const rows = document.querySelectorAll('button.exprow');
    expect(rows[0].textContent).toContain('ZZ 濟州島四寶團');
    expect(rows[1].textContent).toContain('ZZ 沒問題的一趟');
    expect(rows[0].textContent).toContain('3 個問題');
    expect(rows[1].textContent).not.toContain('個問題');
    expect(rows[0].textContent).toContain('旅途中');
    expect(rows[0].textContent).toContain('10 筆帳');
    expect(rows[0].textContent).toContain('刪掉 2 筆');
    expect(rows[0].textContent).toContain('最後動作');
  });
});

describe('行程詳情', () => {
  it('成員：建立者／有帳號／沒有帳號（由建立者代記），沒帳號不算異常', async () => {
    show('/admin/trips/t1');
    await screen.findByText('成員 4 人');
    const txt = document.body.textContent!;
    expect(txt).toContain('行程建立者（owner@example.test）');
    expect(txt).toContain('記了 10 筆');                // Rozi 是建立者那一列
    expect(txt).toContain('有帳號（mei@example.test）');
    expect(screen.getAllByText('沒有帳號（由建立者代記）')).toHaveLength(2);
    expect(txt).not.toContain('最後使用 —');
    expect(screen.queryByText(/沒有帳號.*問題|問題.*沒有帳號/)).toBeNull();
    expect(screen.getByText('阿 阿明')).toBeInTheDocument();   // 沒 emoji → 名字第一個字
  });

  it('健康檢查：白話寫出哪一筆、什麼問題', async () => {
    show('/admin/trips/t1');
    await screen.findByText('3 個問題');
    expect(screen.getByText(/小美 被算成 −\$10,965/)).toBeInTheDocument();
    expect(screen.getByText('問題 · 3/15 城山日出峰門票')).toBeInTheDocument();
    expect(screen.getByText(/但這趟還沒設現金匯率，換不成台幣/)).toBeInTheDocument();
    expect(screen.getByText('問題 · 3/14 計程車')).toBeInTheDocument();
  });

  it('帳目：時間、誰記的、品項、金額＋幣別、付款方式、誰付的、分給誰各多少；可依成員篩選', async () => {
    show('/admin/trips/t1');
    await screen.findByText('帳 · 10 筆');
    const card = screen.getByText(/黑豬肉晚餐/).closest('.exprow') as HTMLElement;
    const t = card.textContent!;
    expect(t).toContain('KRW 108,000');
    expect(card.querySelector('.money')!.textContent).toBe('$2,480');
    expect(t).toContain('阿明 付的');
    expect(t).toContain('信用卡');
    expect(t).toContain('Rozi 記於');
    expect(t).toContain('分給 4 人：Rozi $620、小美 $620、阿明 $620、小魚 $620');

    fireEvent.click(within(screen.getByRole('group', { name: '依成員篩選' })).getByText('小魚'));
    await screen.findByText('帳 · 7 筆');
    expect(screen.queryByText(/紀念品/)).toBeNull();     // 只算小美的那筆不見了
  });

  it('「誰記的」資料裡沒有記錄者（或不是已知帳號）時，顯示行程建立者', async () => {
    st.snapshot = snapshot([...demoExpenses(), mk({ id: 'x1', title: '沒記錄者的帳', twd_amount: 100,
      created_by: null }), mk({ id: 'x2', title: '記錄者不明的帳', twd_amount: 100, created_by: 'ghost' })]);
    show('/admin/trips/t1');
    for (const t of ['沒記錄者的帳', '記錄者不明的帳']) {
      const card = (await screen.findByText(new RegExp(t))).closest('.exprow')!;
      expect(card.textContent).toContain('Rozi 記於');
    }
  });

  it('結算結果在、操作紀錄寫明從哪天開始', async () => {
    show('/admin/trips/t1');
    await screen.findByText('結算（跟家人手機上看到的相同）');
    expect(screen.getByText(/還沒結算，家人看到的是即時試算/)).toBeInTheDocument();
    expect(screen.getAllByText(/紀錄從 11\/5 08:00 開始，之前的沒有。/).length).toBeGreaterThan(0);
  });
});

describe('結算與家人手機上一模一樣', () => {
  const amountsOnSettlementPage = async () => {
    st.rows = { trips: [baseTripOverride ?? baseTrip], expenses: demoExpenses(), settlements: st.rows.settlements ?? [] };
    const r = render(<SettlementPage />, { route: '/trips/t1/settlement', path: '/trips/:id/settlement' });
    await waitFor(() => expect(document.querySelectorAll('[data-tx]').length).toBeGreaterThan(0));
    const got = [...document.querySelectorAll('[data-tx]')].map(x =>
      x.querySelector('.money')!.textContent!.replace(/[^\d]/g, '')).map(Number).sort((a, b) => a - b);
    r.unmount();
    return got;
  };
  const amountsInAdmin = async () => {
    const r = show('/admin/trips/t1');
    const sec = await screen.findByRole('region', { name: '結算' });
    const got = [...sec.querySelectorAll('.exprow')].filter(d => (d.textContent ?? '').includes('→'))
      .map(d => Number(d.querySelector('.money')!.textContent!.replace(/[^\d]/g, '')))
      .sort((a, b) => a - b);
    r.unmount();
    return got;
  };

  it('還沒結算：轉帳金額逐筆相同', async () => {
    const a = await amountsOnSettlementPage();
    const b = await amountsInAdmin();
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it('已結算、還有人沒付清：兩邊都顯示凍結的那份', async () => {
    const items = [
      { id: 'i1', settlement_id: 's1', from_member_id: M[3], to_member_id: M[0], amount: 20220, is_cleared: true, cleared_at: null },
      { id: 'i2', settlement_id: 's1', from_member_id: M[2], to_member_id: M[0], amount: 17740, is_cleared: false, cleared_at: null },
    ];
    const settlement = { id: 's1', trip_id: 't1', status: 'confirmed', created_at: '2026-03-20', settlement_items: items };
    st.rows = { settlements: [settlement] };
    const settledTrip = { ...baseTrip, status: 'settled' };
    baseTripOverride = settledTrip;
    (st.snapshot as { settlements: unknown[]; trips: unknown[] }).settlements = [settlement];
    (st.snapshot as { trips: unknown[] }).trips = [TRIP_OK, { ...TRIP_BAD, status: 'settled' }];
    const a = await amountsOnSettlementPage();
    const b = await amountsInAdmin();
    expect(a).toEqual([17740, 20220]);
    expect(b).toEqual(a);
  });

  it('有已確認結算、但行程沒標已結算（例如重新開啟後）：兩邊都回到即時試算', async () => {
    const items = [{ id: 'i1', settlement_id: 's1', from_member_id: M[3], to_member_id: M[0],
                     amount: 1, is_cleared: false, cleared_at: null }];
    const settlement = { id: 's1', trip_id: 't1', status: 'confirmed', created_at: '2026-03-20', settlement_items: items };
    st.rows = { settlements: [settlement] };
    (st.snapshot as { settlements: unknown[] }).settlements = [settlement];
    const a = await amountsOnSettlementPage();
    const b = await amountsInAdmin();
    expect(a).not.toContain(1);
    expect(b).toEqual(a);
  });
});

describe('紀錄與人', () => {
  it('誰改了什麼：誰、什麼時間、改前改後、哪一趟', async () => {
    st.audit = [{ id: 1, at: '2026-11-05T03:00:00Z', actor: 'u2', table_name: 'expenses', op: 'UPDATE',
      row_id: 'e1', trip_id: 't1', expense_id: 'e1',
      old_row: { title: '拉麵', twd_amount: 1000 }, new_row: { title: '拉麵', twd_amount: 1200 } }];
    show('/admin/log');
    await screen.findByText('小美本人 修改「拉麵」');
    const t = document.body.textContent!;
    expect(t).toContain('11/5 11:00 · 旅遊「ZZ 濟州島四寶團」');
    expect(t).toContain('台幣金額：1,000 改成 1,200');
    expect(t).toContain('紀錄從 11/5 08:00 開始');
  });

  it('改行程、按結算、刪整趟：各一則，看得懂', async () => {
    const at = (m: number) => `2026-11-05T03:${String(m).padStart(2, '0')}:00Z`;
    const base = { op: 'UPDATE', row_id: 't1', trip_id: 't1', expense_id: null, actor: 'u2', table_name: 'trips' };
    st.audit = [
      { ...base, id: 1, at: at(1), old_row: { name: 'ZZ 濟州島四寶團', end_date: '2026-03-17' }, new_row: { name: 'ZZ 濟州島四寶團', end_date: '2026-03-18' } },
      { ...base, id: 2, at: at(20), table_name: 'settlements', row_id: 's1', op: 'UPDATE', old_row: { status: 'draft' }, new_row: { status: 'confirmed', created_by: 'u2' } },
      { ...base, id: 3, at: at(20), old_row: { name: 'ZZ 濟州島四寶團', status: 'active' }, new_row: { name: 'ZZ 濟州島四寶團', status: 'settled' } },
      { ...base, id: 4, at: at(40), row_id: 'gone', trip_id: 'gone', op: 'DELETE', old_row: { name: 'ZZ 測試用的' }, new_row: null },
    ];
    show('/admin/log');
    await screen.findByText('小美本人 刪掉整趟「ZZ 測試用的」');
    expect(screen.getByText('小美本人 按了結算「ZZ 濟州島四寶團」')).toBeInTheDocument();
    expect(screen.getByText('小美本人 改行程「ZZ 濟州島四寶團」')).toBeInTheDocument();
    expect(document.body.textContent).toContain('回程日：2026-03-17 改成 2026-03-18');
    expect(document.querySelectorAll('.exprow')).toHaveLength(3);
  });

  it('出錯的：時間、誰、哪個行程、哪個畫面、錯誤訊息；離線的寫明什麼時候才送到', async () => {
    st.errors = [{ id: 1, at: '2026-11-05T03:10:00Z', occurred_at: '2026-11-05T03:00:00Z', user_id: 'u2',
      trip_id: 't1', screen: '記帳頁', path: '/trips/t1', kind: 'save', message: 'Failed to fetch',
      user_agent: 'x', app_version: 'abc' }];
    const r = show('/admin/log?k=err');
    await screen.findByText('存檔失敗');
    expect(document.body.textContent).toContain('小美本人 · 11/5 11:00 · 記帳頁 · 旅遊「ZZ 濟州島四寶團」');
    r.unmount();
    show('/admin/case/error/1');
    await screen.findByText('Failed to fetch');
    expect(document.body.textContent).toContain('當時離線，11/5 11:10 才送到');
  });

  it('人：開了幾趟、記了幾筆、最後使用 → 點進去看開的行程＋最近動作', async () => {
    show('/admin/people');
    await screen.findByText('2 個人');
    expect(screen.getByText('Rozi').closest('button')!.textContent).toContain('開了 2 趟 · 記了 11 筆');
    expect(screen.getByText('小美本人').closest('button')!.textContent).toContain('開了 0 趟 · 記了 0 筆 · 日常 5 筆');
    fireEvent.click(screen.getByText('小美本人'));
    await screen.findByText('沒有開過行程');
    expect(screen.getByText('mei@example.test')).toBeInTheDocument();
    expect(screen.getByText('別人開的，有這個人 · 2 趟')).toBeInTheDocument();
    await waitFor(() => expect(st.rpcCalls).toContainEqual(
      { fn: 'admin_audit', args: { p_trip: null, p_actor: 'u2', p_limit: 20 } }));
  });
});

describe('副卡和日常分開列', () => {
  beforeEach(() => {
    const s = snapshot();
    st.snapshot = { ...s, trips: [{ ...TRIP_OK, owner_id: 'u2' }, cardBook, homeBook],
      expenses: [mk({ id: 'ok1', trip_id: 't2', title: '便當', twd_amount: 400 }), ...cardExpenses(), ...homeExpenses()] };
    st.extras = { cards: [{ id: 'card1', nickname: '小美的副卡', last4: '0000' }] };
  });

  it('行程列表剛好 1 趟，帳單與家用不在裡面', async () => {
    show('/admin/trips');
    await screen.findByText('全部 1 趟');
    expect(document.querySelectorAll('button.exprow')).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/12 月帳單|12 月家用/);
  });

  it('點一個人：旅遊、副卡、日常各一區，名稱與金額看得到每一筆', async () => {
    show('/admin/people/u2');
    await screen.findByText('ZZ 沒問題的一趟');
    expect(document.body.textContent).not.toMatch(/12 月帳單|12 月家用/);
    fireEvent.click(screen.getByRole('tab', { name: '副卡' }));
    const card = await screen.findByRole('region', { name: '12 月帳單' });
    expect(screen.queryByRole('region', { name: '12 月家用' })).toBeNull();
    expect([...card.querySelectorAll('.exprow')].map(r => [r.querySelector('.t')!.textContent, r.querySelector('.a')!.textContent]))
      .toEqual([['超市', '$1,350'], ['高鐵', '$1,490']]);
    expect(card.querySelector('.tot')!.textContent).toBe('這期刷了$2,840');
    expect(card.textContent).toContain('小美的副卡 0000');
    fireEvent.click(screen.getByRole('tab', { name: '日常' }));
    await screen.findByRole('region', { name: /12 月日常$/ });
    expect(screen.queryByRole('region', { name: '12 月帳單' })).toBeNull();
    expect(screen.queryByText('ZZ 沒問題的一趟')).toBeNull();
  });
});

describe('日常', () => {
  const rows = (el: Element) => [...el.querySelectorAll('.exprow')].map(r => [r.querySelector('.t')!.textContent, r.querySelector('.a')?.textContent]);
  const open = async (who = 'u2') => { show(`/admin/people/${who}?k=home`); return screen.findByRole('region', { name: /12 月日常$/ }); };

  it('一個月一區：金額、誰付的、怎麼分、家用個人、收入、誰記的；總數跟他手機上同一個算法', async () => {
    const dec = await open(), nov = screen.getByRole('region', { name: /11 月日常$/ });
    expect(rows(dec)).toEqual([['買菜', '$865'], ['咖啡', '$120'], ['獎金', '$3,000']]);
    expect(dec.querySelector('.statcard')!.textContent).toBe('實際付了$985收入 $3,000');
    expect(dec.textContent).toContain('12/20 · 小美 付的 · 食材 · 家用');
    expect(dec.textContent).toContain('分給 2 人：Rozi $432、小美 $433');
    expect(dec.textContent).toContain('12/5 · 收入');
    expect(dec.textContent).toContain('小美本人 記於 12/20 12:00');
    /* 電費 1,860，Rozi 還過 930 */
    expect(nov.querySelector('.tot')!.textContent).toBe('實際付了$1,570');
    expect(nov.textContent).toContain('先幫忙付：外婆 $640');
    expect(nov.textContent).toContain('Rozi $930（還了 $930）');
    expect(nov.textContent, '結清不是有人改內容').not.toContain('最後動過');
  });
  it('只列跟這個人有關的：別人自己的帳要點那個人才看得到', async () => {
    await open(); expect(document.body.textContent).not.toContain('Rozi 自己的書');
    document.body.innerHTML = '';
    const dec = await open('u1');
    expect(rows(dec).map(r => r[0]).sort()).toEqual(['Rozi 自己的書', '買菜']);
    expect(document.body.textContent).not.toContain('獎金');
  });
  it('還沒結的、結清紀錄看得到誰給誰', async () => {
    await open(); const t = document.body.textContent!;
    expect(rows(document.body).slice(0, 2)).toEqual([['Rozi → 小美', '$432'], ['外婆 → 小美', '$640']]);
    expect(t).toContain('日常還沒結的（旅遊和副卡另外算）');
    expect(t).toContain('結清紀錄 · 1 次');
    expect(t).toContain('12/1 · 日常 1 筆 · 旅遊或副卡 1 個');
  });
  it('刪掉的：看得到誰刪的；問的時候說誰要還誰多少；只送編號', async () => {
    await open();
    expect(screen.getByText('刪掉的 · 1 筆')).toBeInTheDocument();
    expect(document.body.textContent).toContain('$301 · Rozi在 12/23 21:40 刪掉');
    fireEvent.click(screen.getByRole('button', { name: '救回衛生紙' }));
    const dlg = screen.getByRole('dialog');
    expect(dlg.textContent).toContain('$301 會回到日常的 12/20');
    expect(dlg.textContent).toContain('Rozi要給小美的 $150 會回到還沒結的帳');
    expect(st.rpcCalls.some(c => c.fn.startsWith('admin_restore'))).toBe(false);
    fireEvent.click(within(dlg).getByRole('button', { name: '救回來' }));
    await screen.findByText('救回來了');
    expect(st.rpcCalls.filter(c => c.fn.startsWith('admin_restore'))).toEqual([{ fn: 'admin_restore_household_entry', args: { p_entry: 'dd1' } }]);
    expect(supabaseWrites).toEqual([]);
  });
  it('超過三個月的先收著，按「再往前看」才列', async () => {
    const more = ['2026-10', '2026-09', '2025-12'].map((m, i) => ({ ...dailyHouse().entries[1], id: `old${i}`, title: `舊的${m}`, entry_date: `${m}-01` }));
    st.houses = [dailyHouse({ more })];
    await open();
    expect(document.body.textContent).toContain('舊的2026-10'); expect(document.body.textContent).not.toContain('舊的2026-09');
    fireEvent.click(screen.getByRole('button', { name: '再往前看' }));
    expect(screen.getByRole('region', { name: /2025 年 12 月日常$/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '再往前看' })).toBeNull();
  });
  it('資料庫還沒更新、沒記過、讀不到：三種說法不一樣', async () => {
    st.houses = 'missing'; let r = show('/admin/people/u2?k=home'); await screen.findByText('日常的帳還看不到'); r.unmount();
    st.houses = []; r = show('/admin/people/u2?k=home'); await screen.findByText('沒有記過日常'); r.unmount();
    st.houses = 'error'; show('/admin/people/u2?k=home'); await screen.findByText('讀不到後台的資料');
  });
  it('紀錄：付清寫誰給誰多少、哪一趟；日常救回寫得出是誰救的', async () => {
    const base = { op: 'UPDATE', row_id: 'x', expense_id: null, at: '2026-12-24T03:00:00Z' };
    const it_ = { from_member_id: M[1], to_member_id: M[0], amount: 1200 };
    st.audit = [
      { ...base, id: 1, actor: 'u1', table_name: 'settlement_items', trip_id: 't1', old_row: { ...it_, is_cleared: false }, new_row: { ...it_, is_cleared: true } },
      { ...base, id: 2, actor: 'u1', table_name: 'household_entries', trip_id: null, old_row: { title: '衛生紙', amount: 301, deleted_at: '2026-12-23T13:40:00Z' }, new_row: { title: '衛生紙', amount: 301, deleted_at: null } },
    ];
    show('/admin/log');
    const pay = (await screen.findByText('Rozi 標記付清「小美 → Rozi $1,200」')).closest('.exprow')!;
    expect(pay.textContent).toContain('旅遊「ZZ 濟州島四寶團」');
    expect(screen.getByText('Rozi 救回「衛生紙 $301」').closest('.exprow')!.textContent).toContain('· 日常');
  });
});

describe('要處理的', () => {
  it('1 則回報＋1 趟有問題＋1 筆錯誤＝3 件', async () => {
    st.extras = { reports: [reportRow(), reportRow({ id: 'r9', message: '處理過的', handled_at: '2026-12-24T01:00:00Z' })] };
    st.errors = [{ id: 1, at: '2026-11-05T03:00:00Z', occurred_at: null, user_id: 'u2', trip_id: null, screen: '記帳頁',
      kind: 'save', message: 'x', app_version: 'a' }];
    show('/admin');
    await screen.findByText('我昨天記的鰻魚飯不見了，是不是我按錯？');
    expect(document.querySelectorAll('button.exprow')).toHaveLength(3);
    expect(screen.getByRole('button', { name: '要處理的3' })).toBeInTheDocument();
    expect(screen.queryByText('處理過的')).toBeNull();
    fireEvent.click(screen.getByText('看處理好的 1 件'));
    await screen.findByText('處理過的');
  });

  it('沒登入的人遇到的錯誤也列出來，寫幾次、不寫是誰', async () => {
    (st.snapshot as { trips: unknown[] }).trips = [TRIP_OK];
    st.guests = [guestRow()];
    show('/admin');
    await screen.findByText('畫面出錯');
    expect(document.body.textContent).toContain('還沒登入的人 · 12/23 10:00 · 登入 · 3 次');
    expect(screen.getByRole('button', { name: '要處理的1' })).toBeInTheDocument();
  });

  it('按「處理好了」：只送種類與編號，回到清單', async () => {
    st.extras = { reports: [reportRow()] };
    show('/admin/case/report/r1');
    fireEvent.click(await screen.findByRole('button', { name: '處理好了' }));
    await waitFor(() => expect(st.rpcCalls).toContainEqual(
      { fn: 'admin_set_handled', args: { p_kind: 'report', p_id: 'r1', p_handled: true } }));
    await screen.findByText('家人回報');
  });

  it('都沒有：說目前沒有要處理的', async () => {
    (st.snapshot as { trips: unknown[] }).trips = [TRIP_OK];
    show('/admin');
    await screen.findByText('目前沒有要處理的');
  });

  it('資料庫還沒套新的變更：後台照常打開，只是沒有回報和刪掉的帳', async () => {
    st.extras = 'missing';
    show('/admin/trips/t1');
    await screen.findByText('帳 · 10 筆');
    expect(screen.queryByText(/^刪掉的/)).toBeNull();
  });
});

describe('救回刪掉的帳', () => {
  it('看得到誰什麼時候刪的；確認後只送編號；別的都不送', async () => {
    st.extras = { deleted_expenses: [deletedExpense()] };
    show('/admin/trips/t1');
    await screen.findByText('刪掉的 · 1 筆');
    expect(document.body.textContent).toContain('$3,360 · 小美本人在 12/23 21:40 刪掉');
    fireEvent.click(screen.getByRole('button', { name: '救回鰻魚飯三人份' }));
    const dlg = screen.getByRole('dialog');
    expect(dlg.textContent).toContain('$3,360 會回到Rozi的「ZZ 濟州島四寶團」。');
    expect(dlg.textContent).not.toContain('已經結算過');
    expect(st.rpcCalls.some(c => c.fn === 'admin_restore_expense')).toBe(false);   // 還沒確認就不能送
    fireEvent.click(within(dlg).getByRole('button', { name: '救回來' }));
    await screen.findByText('救回來了');
    expect(st.rpcCalls.filter(c => c.fn === 'admin_restore_expense'))
      .toEqual([{ fn: 'admin_restore_expense', args: { p_expense: 'd1' } }]);
    expect(supabaseWrites).toEqual([]);
  });

  it('已結算的行程：先警告', async () => {
    (st.snapshot as { trips: unknown[] }).trips = [{ ...TRIP_BAD, status: 'settled' }];
    st.extras = { deleted_expenses: [deletedExpense()] };
    show('/admin/trips/t1');
    fireEvent.click(await screen.findByRole('button', { name: '救回鰻魚飯三人份' }));
    expect(screen.getByRole('dialog').textContent).toContain('這趟已經結算過，救回來之後誰給誰多少會變，記得跟大家說一聲。');
  });

  it.each([['error', '沒有救回來，等一下再按一次'], [0, '這筆已經在帳裡了']] as const)('資料庫回 %s：照實說', async (v, msg) => {
    st.restore = v;
    st.extras = { deleted_expenses: [deletedExpense()] };
    show('/admin/trips/t1');
    fireEvent.click(await screen.findByRole('button', { name: '救回鰻魚飯三人份' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '救回來' }));
    await screen.findByText(msg);
    expect(screen.queryByText('救回來了')).toBeNull();
  });
});

describe('不能改內容', () => {
  it('把後台每一頁都走過、每個篩選與分頁都按過：沒有任何一次寫入，也沒有直接查資料表', async () => {
    st.extras = { deleted_expenses: [deletedExpense()], reports: [reportRow()] };
    for (const route of ['/admin', '/admin/done', '/admin/case/report/r1', '/admin/trips', '/admin/trips/t1',
                         '/admin/log', '/admin/log?k=err', '/admin/errors', '/admin/people', '/admin/people/u2', '/admin/people/u2?k=home']) {
      const r = show(route);
      await waitFor(() => expect(document.querySelector('[data-admin]')).not.toBeNull());
      await waitFor(() => expect(document.querySelector('.spin')).toBeNull());
      for (const b of [...document.querySelectorAll('button.chip, [role=tab]')]) fireEvent.click(b);
      r.unmount();
    }
    expect(supabaseWrites).toEqual([]);
    expect(supabase.from).not.toHaveBeenCalled();
    expect(new Set(st.rpcCalls.map(c => c.fn)))
      .toEqual(new Set(['admin_check', 'admin_snapshot', 'admin_audit', 'admin_errors', 'admin_extras', 'admin_guest_errors', 'admin_household']));
  });
});
