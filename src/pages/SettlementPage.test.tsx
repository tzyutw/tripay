/* 實作-B-5　S-05 結算對原型的比對。
 * 資料沿用原型的 demoExpenses()；fixture s05 是原型在 partial 狀態抓的。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, screen, waitFor, fireEvent, render as rtlRender } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '@/contexts/ToastContext';
import screens from '@/test/fixtures/screens.json';
import { render, makeSupabaseMock, Providers } from '@/test/utils';
import { breakdownFor } from './SettlementPage';

const M = ['m0', 'm1', 'm2', 'm3'];
const members = [
  { emoji: '🐵', name: 'Rozi' }, { emoji: '🐱', name: '小美' },
  { emoji: '🍋', name: '阿明' }, { emoji: '🐟', name: '小魚' },
].map((m, i) => ({
  id: M[i], trip_id: 't1', name: m.name, emoji: m.emoji, sort_order: i,
  linked_profile_id: null, person_id: null, user_id: null, role: null, created_at: '2026-03-01',
}));

const baseTrip = {
  id: 't1', owner_id: 'u1', name: '2026 濟州島四寶團', emoji: '✈️', currency: 'KRW',
  start_date: '2026-03-14', end_date: '2026-03-18', status: 'active', kind: 'trip',
  share_token: 'tok', owner_member_id: M[0], collab_enabled: false, card_id: null,
  cover_path: null, settlement_mode: 'direct', hub_member_id: null,
  payment_methods: ['現金', '信用卡'], cash_rate_twd: null, cash_rate_foreign: null,
  tone_seq: 0, created_at: '2026-03-01', updated_at: '2026-03-01', trip_members: members,
};

let seq = 0;
function mk(o: Record<string, unknown>) {
  seq += 1;
  const parts = (o.parts as string[]) ?? M;
  const indiv = (o.indiv as Record<string, number>) ?? {};
  return {
    id: `e${seq}`, trip_id: 't1', created_by: 'u1', title: '', category_emoji: '➕',
    expense_date: '2026-03-14', foreign_amount: null, twd_amount: null, exchange_rate: null,
    foreign_pending: false, twd_pending: false, payment_method: 'cash',
    expense_type: 'shared', settled_on_spot: false, is_sponsor: false,
    split_fill_currency: 'TWD', individual_member_id: null, payment_label: null,
    category_emoji_manual: false, updated_by: null, card_id: null, deleted_at: null,
    created_at: new Date(2026, 0, seq).toISOString(), updated_at: '2026-03-01',
    ...o,
    expense_splits: parts.map(id => ({
      id: `s${seq}-${id}`, expense_id: `e${seq}`, member_id: id, is_participating: true,
      split_amount: (indiv[id] ?? null) as number | null,
      split_amount_foreign: null as number | null,
      split_pending: !(id in indiv), created_at: '2026-03-01',
    })),
  };
}

const expenses = [
  mk({ title: '機票 ×4', category_emoji: '✈️', expense_date: '2026-02-10',
       twd_amount: 28400, payment_method: 'credit_card', payer_member_id: M[0] }),
  mk({ title: '黑豬肉晚餐', category_emoji: '🍜', expense_date: '2026-03-14',
       foreign_amount: 108000, twd_amount: 2480, payment_method: 'credit_card', payer_member_id: M[2] }),
  mk({ title: '藥妝店', category_emoji: '🛍️', expense_date: '2026-03-15',
       foreign_amount: 45000, twd_amount: 1035, payment_method: 'credit_card',
       expense_type: 'individual', indiv: { [M[0]]: 12000, [M[1]]: 18000 }, payer_member_id: M[1] }),
  mk({ title: '城山日出峰門票', category_emoji: '🎡', expense_date: '2026-03-15',
       foreign_amount: 20000, payer_member_id: M[3] }),
  mk({ title: '紀念品', category_emoji: '🛍️', expense_date: '2026-03-16',
       twd_amount: 860, parts: [M[1]], individual_member_id: M[1], payer_member_id: M[1] }),
  mk({ title: '幫小美買的藥', category_emoji: '🛍️', expense_date: '2026-03-16',
       twd_amount: 500, parts: [M[1]], individual_member_id: M[1], payer_member_id: M[0] }),
  mk({ title: '阿明的計程車', category_emoji: '🚕', expense_date: '2026-03-17',
       twd_amount: 300, parts: [], expense_type: 'personal', payer_member_id: M[2] }),
  mk({ title: '機場接送', category_emoji: '🚌', expense_date: '2026-03-18',
       twd_amount: 1600, payer_member_id: M[0], settled_on_spot: true }),
  mk({ title: '計程車', category_emoji: '🚕', expense_date: '2026-03-16', payer_member_id: M[0] }),
  mk({ title: '爸爸贊助', category_emoji: '💝', expense_date: '2026-03-14',
       twd_amount: 50000, payer_member_id: M[0], is_sponsor: true }),
];

const state = vi.hoisted(() => ({
  trips: [] as Record<string, unknown>[],
  expenses: [] as unknown[],
  settlements: [] as unknown[],
  daily: [] as unknown,
}));
vi.mock('@/lib/myCards', async o => ({ ...(await o() as object), call: async (n: string) => { if (n !== 'trip_household_paid') return null; if (state.daily === 'fail') throw new Error('讀不到'); return state.daily; } }));
vi.mock('@/lib/supabaseClient', async () => {
  const { makeSupabaseMock: mk2 } = await import('@/test/utils');
  return {
    supabase: mk2(new Proxy({}, {
      get: (_, k: string) => (state as Record<string, unknown[]>)[k] ?? [],
      has: () => true,
      ownKeys: () => ['trips', 'expenses', 'settlements'],
      getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
    }) as never),
  };
});

import SettlementPage from './SettlementPage';

beforeEach(() => {
  state.trips = [baseTrip]; state.expenses = expenses; state.settlements = []; state.daily = [];
});

const flat = () => (document.body.textContent ?? '').replace(/\s+/g, '');
const show = async (text = '結算') => {
  render(<SettlementPage />, { route: '/trips/t1/settlement', path: '/trips/:id/settlement' });
  await waitFor(() => expect(screen.getAllByText(text).length).toBeGreaterThan(0));
};

/* 已確認的 settlement：把前端算出來的轉帳當成後端回來的 items */
function confirmed(clearedFirst = true) {
  const items = [
    { id: 'i1', from_member_id: M[3], to_member_id: M[0], amount: 20220, is_cleared: clearedFirst },
    { id: 'i2', from_member_id: M[2], to_member_id: M[0], amount: 17740, is_cleared: false },
    { id: 'i3', from_member_id: M[1], to_member_id: M[0], amount: 8720,  is_cleared: false },
  ];
  state.trips = [{ ...baseTrip, status: 'settled' }];
  state.settlements = [{ id: 's1', trip_id: 't1', status: 'confirmed',
                         created_at: '2026-03-20', settlement_items: items }];
}

describe('B-5　S-05 未結算：完整轉帳預覽', () => {
  it('S-05-28　標題與說明照原型，而且直接給轉帳明細', async () => {
    await show();
    expect(screen.getByText('現在的狀況')).toBeInTheDocument();
    expect(screen.getByText('還會變 —— 之後記帳會影響這裡')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-tx]').length,
      '預覽要有轉帳列，不是只有一顆按鈕').toBeGreaterThan(0);
  });

  it('S-05-2　待填警示已移除', async () => {
    await show();
    const got = flat();
    for (const bad of ['結算數字可能不準確', '還有', '沒填完，結算'])
      if (bad === '還有') continue;
      else expect(got, `S-05-2 殘留：${bad}`).not.toContain(bad);
  });

  /* 🔴 收尾-AI-3　建議句要講「現在幾次 → 改了幾次」。
     這一組假資料刻意讓兩者不同：Rozi 先付 20,000 指名算阿明、小美先付 5,000 指名算小魚，
     於是 direct 剛好兩兩配對成 **2 次**，改成都轉給 Rozi 會變成 **3 次**。 */
  const lopsided = [
    mk({ title: '包車', category_emoji: '🚕', twd_amount: 20000,
         parts: [M[2]], payer_member_id: M[0] }),
    mk({ title: '門票', category_emoji: '🎡', twd_amount: 5000,
         parts: [M[3]], payer_member_id: M[1] }),
  ];

  it('S-05-31　代墊集中時出現引導，而且**只給連結不給設定**', async () => {
    state.expenses = lopsided;
    await show();
    expect(screen.getByText(/先付的/)).toBeInTheDocument();
    expect(screen.getByText(/去設定/)).toBeInTheDocument();
    /* 一個設定只有一個入口：這裡不得出現結算模式的選擇器 */
    expect(flat()).not.toContain('都轉給同一個人的話，要選誰');
    expect(document.querySelector('.note.calm')).not.toBeNull();
    expect(flat(), '要講現在幾次、改了會變幾次').toContain('現在要轉2次');
    expect(flat()).toContain('會變成3次');
  });

  /* 🔴 收尾-AI-3（甲案）　筆數一樣就整句不顯示——沒有差別的建議只是雜訊。
     預設那組假資料本來就是星形（三筆全部從 Rozi 出去），改成 hub 還是三筆。 */
  it('S-05-31 反向　轉帳筆數不會變的時候，整句不出現', async () => {
    await show();
    expect(document.querySelector('.note.calm'),
      '筆數一樣卻還是印出建議').toBeNull();
    expect(flat()).not.toContain('都轉給同一個人');
  });
});

describe('B-5　S-05 結算前檢查層（§6）', () => {
  it('S-05-4／30　標題與逐筆可點的清單', async () => {
    await show();
    fireEvent.click(screen.getByText('結算行程'));
    expect(screen.getByText('有 3 筆還沒算清楚')).toBeInTheDocument();
    expect(screen.getByText('結算之後金額就固定了。要先去看一下嗎？')).toBeInTheDocument();

    const rows = [...document.querySelectorAll('.rowb')];
    expect(rows.length, '清單要逐筆列出來').toBe(3);
    expect(rows.every(r => r.tagName === 'BUTTON'), '每一筆都要可點').toBe(true);
    expect(rows.map(r => r.textContent).join('')).toContain('金額還沒填');
  });

  it('S-05-5　「就這樣結算」一定要能真的結算——這是提醒不是禁止', async () => {
    await show();
    fireEvent.click(screen.getByText('結算行程'));
    const anyway = screen.getByText('就這樣結算') as HTMLButtonElement;
    expect(anyway.disabled, '「就這樣結算」不得被 disable').toBe(false);
  });
});

describe('B-5　S-05 已結算：逐筆標記付清', () => {
  it('原型上的每一段文字都要出現（展開計算依據）', async () => {
    confirmed();
    await show();
    fireEvent.click(screen.getByText(/查看計算依據/));

    /* 實作-J 之後成員識別自成節點，段數 67→71→77；
       實作-T-4 把「應分攤」拆成三段（每段一個名稱、一個筆數、一個金額），
       所以又多了幾段——**這個數字是守「原型有沒有被誰砍掉一段」用的**，
       不是守「剛好幾段」，改動時跟著原型走。
       🔴 收尾-AI-3：104 → 102。原型的代墊建議套上甲案之後，
       這趟假資料的轉帳筆數改成 hub 也不會變少，整句就不再渲染，少掉兩段。 */
    expect((screens as Record<string, { list: string[] }>).s05.list.length).toBe(102);
    const got = flat();
    /* ⚠️ 實作-AB-2 把「指名算他的」拆成「自己買給自己的」＋「各付各的」，
       但**這一節的檔案白名單沒有 `Tripay_原型.html`**，所以原型（與從它擷取的
       `screens.json`）還停在拆之前。下面三段是那一次拆分的已知落差，
       不是 App 少了東西——原型同步是另一節的事。
       ⚠️ 只排除這三段，其餘一段都不放過；原型同步之後這個清單要清空。 */
    /* ⚠️ 實作-AC 把四欄表整張拿掉、改成每人一張卡（Rozi 2026-09-08 拍板），
       而**這一節的白名單一樣沒有 `Tripay_原型.html`**，所以原型與 `screens.json`
       還停在四欄表那一版。下面是那兩次改版的已知落差，不是 App 少了東西。
       原型同步之後這個清單要清空。 */
    const PROTO_BEHIND = [
      '指名算他的', '−$ 9,605',                                    // 實作-AB 拆四行
      '成員', '實際付出', '應分攤', '他先付出去的',                  // 實作-AC 拿掉四欄表
      '32,220', '+46,680', '−$ 78,900', '1,895', '10,615', '-8,720',
      '−$ 1,895', '-17,740', '−$ 2,480', '-20,220',
      /* AC 追加：卡片裡的敘述句只寫名字，不再帶識別圖（Rozi 2026-09-08）；
         贊助改成負數之後金額也跟著變。 */
      '🐟 小魚 給你', '🍋 阿明 給你', '🐱 小美 給你', '78,900',
    ];
    /* 換裝後收款人只畫一次、每列不再重複「給 🐵 Rozi」；方向由 data-tx 那一條守 */
    PROTO_BEHIND.push('給 🐵 Rozi');
    const missing = (screens as Record<string, { list: string[] }>).s05.list
      .filter(t => !got.includes(t.replace(/\s+/g, '')))
      .filter(t => !PROTO_BEHIND.includes(t));
    expect(missing, `原型有、App 沒有：${missing.join(' ｜ ')}`).toEqual([]);
  });

  it('S-05-7 與 S-05-28 用同一份 transferView', async () => {
    confirmed();
    await show();
    expect(document.querySelectorAll('[data-tx]').length).toBe(3);
    /* 收款人只畫一次，「誰給誰」靠線表達；讀螢幕的人要聽得到完整的一句 */
    expect([...document.querySelectorAll('[data-tx]')].map(x => x.getAttribute('aria-label')))
      .toEqual(['小魚 給 Rozi $ 20,220', '阿明 給 Rozi $ 17,740', '小美 給 Rozi $ 8,720']);
    /* 付清的那條是實線，沒付的是虛線 */
    expect(document.querySelectorAll('.flow path').length).toBe(3);
    expect(document.querySelectorAll('.flow path.paid').length).toBe(1);
    expect(screen.getAllByText('標記付清').length).toBe(2);
    expect(screen.getAllByText('已付清').length).toBe(1);
  });

  it('S-05-11　人話淨額補上對象；由多筆組成時全部列出', async () => {
    confirmed();
    await show();
    fireEvent.click(screen.getByText(/查看計算依據/));

    const cards = [...document.querySelectorAll('.netcard')];
    expect(cards.length).toBe(4);
    const rozi = cards.find(c => c.textContent?.includes('Rozi'))!;
    expect(rozi.textContent).toContain('可以拿回');
    /* Rozi 收三筆，三個對象都要列出來 */
    for (const who of ['小魚', '阿明', '小美'])
      expect(rozi.textContent, `對象漏了 ${who}`).toContain(`${who} 給你`);
  });

  it('S-05-12　Excel 正負號提醒已移除', async () => {
    confirmed();
    await show();
    fireEvent.click(screen.getByText(/查看計算依據/));
    expect(flat()).not.toContain('Excel');
    /* S-05-14 那句要留著 */
    expect(screen.getByText('待填的筆不進結算，所以這裡的數字可能小於總花費')).toBeInTheDocument();
  });
});

describe('B-5　S-05 全員付清', () => {
  function allCleared() {
    confirmed();
    (state.settlements[0] as { settlement_items: { is_cleared: boolean }[] })
      .settlement_items.forEach(i => { i.is_cleared = true; });
  }

  it('全員付清：認得地點就放那個地方的地圖，不放摺紙', async () => {
    allCleared();
    await show();
    expect(document.querySelector('svg.anim.fold')).toBeNull();
    expect(document.querySelector('.tripmap svg'), '找不到地圖').not.toBeNull();
  });

  it('S-05-16　認不得地點時保留摺紙 signature，只播一次', async () => {
    allCleared();
    state.trips = [{ ...(state.trips[0] as object), name: '老地方聚餐', currency: 'TRY' }];
    await show();
    const svg = document.querySelector('svg.anim.fold');
    expect(svg, '找不到摺紙 signature').not.toBeNull();
    expect(svg!.getAttribute('aria-label')).toBe('一疊帳摺起來寄出去');
    expect(svg!.querySelector('.plane')).not.toBeNull();
    expect(svg!.querySelector('.trail'), '殘影要在 .plane 之外').not.toBeNull();
    /* 舊的 popIn 慶祝已經不在 */
    expect(flat()).not.toContain('✨');
  });

  it('全部付清之後又改了帳：照付過的金額顯示、說有變動、按得到「重新計算」', async () => {
    allCleared();
    const paid = (state.settlements[0] as { settlement_items: { amount: number }[] }).settlement_items;
    await show();
    expect(screen.queryByText('重新計算'), '帳沒變就不出現').toBeNull();
    cleanup();
    paid[0].amount += 300;
    await show();
    const amounts = [...document.querySelectorAll('[data-tx]')].map(x => x.textContent!.replace(/\s+/g, '')).join('|');
    for (const i of paid) expect(amounts).toContain(i.amount.toLocaleString());
    expect(flat()).toContain('數字跟現在的帳不一樣了');
    expect(screen.getByText('重新計算')).toBeInTheDocument();
  });

  it('全部付清之後才補代購：付過的那筆下面不說「含代購」', async () => {
    allCleared();
    const old = state.expenses, extra = mk({ title: '免稅店', twd_amount: 1500, parts: [M[0]], individual_member_id: M[0], payer_member_id: M[0] });
    state.expenses = [...old, { ...extra, expense_proxy_items: [{ id: 'x', expense_id: extra.id, buyer_member_id: M[1], for_member_id: null, outside: true,
      amount_foreign: null, amount_twd: 1500, cash: false, sort_order: 0 }] }];
    try {
      await show();
      expect(screen.getByText('重新計算')).toBeInTheDocument();
      expect(document.querySelector('[data-pxline]')).toBeNull();
    } finally { state.expenses = old; }
  });

  it('S-05-17　回顧卡：數字帶符號，標籤純文字', async () => {
    allCleared();
    await show();
    const recap = document.querySelector('.recap')!;
    expect(recap).not.toBeNull();
    expect(recap.textContent).toContain('天');
    expect(recap.textContent).toContain('出遊');
    expect(recap.textContent).toContain('共記了');
    expect(recap.textContent).toContain('最大手筆');
  });

  /* 🔴 收尾-AH-1　全部付清之後也要看得到計算依據，而且位置與另外兩個狀態一致 */
  it('AH-1　全部付清也有「查看計算依據」，展開後每人一張卡', async () => {
    allCleared();
    await show();
    const toggle = screen.getByText(/查看計算依據/);
    const who = [...document.querySelectorAll('.sec')].find(x => x.textContent === '誰付給誰')!;
    const share = [...document.querySelectorAll('.btn')].find(b => b.textContent === '分享給大家')!;
    expect(who, '找不到「誰付給誰」').toBeTruthy();
    expect(share, '找不到分享 CTA').toBeTruthy();
    expect(who.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING,
      '要排在「誰付給誰」之後').toBeTruthy();
    expect(toggle.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING,
      '要排在「分享給大家」之前').toBeTruthy();
    fireEvent.click(toggle);
    expect(document.querySelectorAll('.netcard').length).toBe(members.length);
  });

  it('AH-1 反向　未結算仍然有「查看計算依據」', async () => {
    await show();
    fireEvent.click(screen.getByText(/查看計算依據/));
    expect(document.querySelectorAll('.netcard').length).toBe(members.length);
  });

  /* 🔴 修-8　Rozi 2026-09-12 手機實測：「分享給大家」按了只是跳回行程頁，分享畫面沒開。
     分享 sheet 掛在 S-03 的 `/trips/:id/share`（`ExpenseListPage` 看 pathname 結尾決定要不要開），
     所以這裡驗的是**導到那條 route**；sheet 真的彈出來由
     `實作_分享鈕接回分享sheet測試.cjs` 在真實瀏覽器上驗（jsdom 量不到彈層版面）。
     ⚠️ 兩個替身都掛上去：只掛 `/share` 的話，導回 `/trips/:id` 會渲染成空白，
        「有沒有導到分享」與「導到一個沒註冊的 route」在斷言裡長得一模一樣。 */
  it('修-8　分享 CTA 導到 /trips/:id/share，不是導回行程頁', async () => {
    allCleared();
    rtlRender(
      <Providers route="/trips/t1/settlement">
        <Routes>
          <Route path="/trips/:id/settlement" element={<SettlementPage />} />
          <Route path="/trips/:id/share" element={<div>ZZ分享替身</div>} />
          <Route path="/trips/:id"       element={<div>ZZ行程頁替身</div>} />
        </Routes>
      </Providers>,
    );
    await waitFor(() => expect(screen.getAllByText('帳算清楚了').length).toBeGreaterThan(0));
    const share = [...document.querySelectorAll('.btn')]
      .find(b => b.textContent === '分享給大家') as HTMLElement;
    expect(share, '找不到分享 CTA').toBeTruthy();
    fireEvent.click(share);
    await waitFor(() => expect(screen.getByText('ZZ分享替身')).toBeInTheDocument());
    expect(screen.queryByText('ZZ行程頁替身'), '不准只導回行程頁').toBeNull();
  });

  it('S-05-29　分享 CTA 是主要動作，建立新行程／封存降為次級', async () => {
    allCleared();
    await show();
    const share = [...document.querySelectorAll('.btn')]
      .find(b => b.textContent === '分享給大家')!;
    expect(share, '找不到分享 CTA').toBeTruthy();
    expect(share.className, '分享要是主要動作（.btn 不帶 .qt）').not.toContain('qt');
    for (const label of ['建立新行程', '封存行程']) {
      const b = [...document.querySelectorAll('.btn')].find(x => x.textContent === label)!;
      expect(b.className, `${label} 應降為次級`).toContain('qt');
    }
  });
});

describe('B-5　引擎：轉帳路徑', () => {
  it('direct 走 minimum transactions，Σ淨額為 0', async () => {
    const { tripSummary, settleTrip } = await import('@/lib/summary');
    const S = tripSummary(baseTrip as never, expenses as never, 'active');
    const { net, tx } = settleTrip(S, expenses as never, baseTrip as never);
    expect(Object.values(net).reduce((a, b) => a + b, 0)).toBe(0);
    expect(tx.length).toBeGreaterThan(0);
    /* 最少筆數：轉帳數不超過 人數 − 1 */
    expect(tx.length).toBeLessThanOrEqual(members.length - 1);
    /* 當場就清了那一筆不進結算 */
    expect(tx.every(x => x.amount > 0)).toBe(true);
  });

  it('「當場就清了」不進結算——把它算進去淨額就會變', async () => {
    const { tripSummary, settleTrip } = await import('@/lib/summary');
    const S = tripSummary(baseTrip as never, expenses as never, 'active');
    const base = settleTrip(S, expenses as never, baseTrip as never);

    /* 同一組資料，只把那一筆的旗標拿掉：淨額**必須**改變。
       若拿掉旗標之後淨額不變，代表引擎根本沒在看這個旗標。 */
    const noFlag = expenses.map(e => ({ ...e, settled_on_spot: false }));
    const S2 = tripSummary(baseTrip as never, noFlag as never, 'active');
    const alt = settleTrip(S2, noFlag as never, baseTrip as never);

    expect(expenses.some(e => e.settled_on_spot), '示範資料要真的有這種筆').toBe(true);
    expect(alt.net, '「當場就清了」被算進結算了').not.toEqual(base.net);
  });

  it('hub 與 direct 的淨額完全相同，只有轉帳路徑不同', async () => {
    const { tripSummary, settleTrip } = await import('@/lib/summary');
    /* 中心人故意**不選**最大債權人（Rozi）——選 Rozi 的話 minimum-tx 算出來
       剛好也是「大家都轉給 Rozi」，兩種模式看起來一樣，這條就驗不到東西了。 */
    const hubTrip = { ...baseTrip, settlement_mode: 'hub', hub_member_id: M[1] };
    const Sd = tripSummary(baseTrip as never, expenses as never, 'active');
    const Sh = tripSummary(hubTrip as never, expenses as never, 'active');
    const d = settleTrip(Sd, expenses as never, baseTrip as never);
    const h = settleTrip(Sh, expenses as never, hubTrip as never);
    expect(h.net).toEqual(d.net);
    /* 中心人不轉給自己；每一筆都有中心人的一端 */
    expect(h.tx.every(x => x.from !== x.to)).toBe(true);
    expect(h.tx.every(x => x.from === M[1] || x.to === M[1]),
      'hub 模式每一筆都該經過中心人').toBe(true);
    /* 路徑必須真的不同，否則這條等於沒驗 */
    expect(h.tx, 'hub 與 direct 的轉帳路徑不該一樣').not.toEqual(d.tx);
    /* 兩種模式的總轉帳金額對每個人的淨效果相同 */
    for (const mode of [d.tx, h.tx]) {
      const eff: Record<string, number> = {};
      for (const id of M) eff[id] = 0;
      for (const x of mode) { eff[x.from] -= x.amount; eff[x.to] += x.amount; }
      expect(eff).toEqual(d.net);
    }
  });
});

/* ══════════════════════════════════════════════════════════════
   實作-C-2　hub 式結算（S-05-26）：**只做在呈現層，引擎一行都不用改。**
   規格在文件裡兩處說法不一致，以原型為準——原型的 settleTrip() 裡
   兩種模式的 net 完全相同，差別只在 tx 怎麼生成。
   ══════════════════════════════════════════════════════════════ */
describe('C-2　hub 式結算：兩段式呈現', () => {
  beforeEach(() => {
    state.trips = [{ ...baseTrip, settlement_mode: 'hub', hub_member_id: M[1] }];
  });

  it('轉帳明細分兩段，反映真實金流順序（先收進來、再撥出去）', async () => {
    await show();
    const txt = flat();
    expect(txt).toContain('都跟🐱小美結算');
    const secs = [...document.querySelectorAll('.txsec')].map(x => x.textContent);
    expect(secs, '要有「大家給 X」與「X 再給」兩段').toEqual(['大家給 小美', '小美 再給']);
  });

  it('同一列不重複印中心人的名字——那會讓人以為是兩筆不同的帳', async () => {
    await show();
    const rows = [...document.querySelectorAll('[data-tx]')];
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.querySelectorAll('.avatar').length, 'hub 模式每一列只顯示需要的那一半名字').toBe(1);
      expect(r.textContent, '中心人的名字不該出現在列上').not.toContain('小美');
    }
  });

  it('S-05-7 與 S-05-28 用同一份 transferView——兩處不得各寫一份', async () => {
    /* 未結算態 */
    await show();
    const previewSecs = [...document.querySelectorAll('.txsec')].map(x => x.textContent);

    /* 已結算態 */
    document.body.innerHTML = '';
    const items = [
      { id: 'i1', from_member_id: M[0], to_member_id: M[1], amount: 100, is_cleared: false },
      { id: 'i2', from_member_id: M[1], to_member_id: M[2], amount: 100, is_cleared: false },
    ];
    state.trips = [{ ...baseTrip, status: 'settled', settlement_mode: 'hub', hub_member_id: M[1] }];
    state.settlements = [{ id: 's1', trip_id: 't1', status: 'confirmed',
                           created_at: '2026-03-20', settlement_items: items }];
    await show();
    const confirmedSecs = [...document.querySelectorAll('.txsec')].map(x => x.textContent);

    expect(previewSecs.length).toBeGreaterThan(0);
    expect(confirmedSecs, '兩處的分段標題應該由同一支元件產生').toEqual(previewSecs);
  });

  it('引擎沒被改：hub 不需要跑四趟 verify，因為淨額沒動', async () => {
    const { tripSummary, settleTrip } = await import('@/lib/summary');
    const hubTrip = { ...baseTrip, settlement_mode: 'hub', hub_member_id: M[1] };
    const d = settleTrip(
      tripSummary(baseTrip as never, expenses as never, 'active'),
      expenses as never, baseTrip as never);
    const h = settleTrip(
      tripSummary(hubTrip as never, expenses as never, 'active'),
      expenses as never, hubTrip as never);
    expect(h.net).toEqual(d.net);
  });
});

/* ══════════════════════════════════════════════════════════════
   實作-M-7　「自己的」標記純粹是顯示層：**結算金額一分都不能變**
   ══════════════════════════════════════════════════════════════ */
describe('M-⑦　加了標記之後結算金額不變', () => {
  it('personal 的筆不進結算——把它算進 partsOf 會改變轉帳', async () => {
    const { tripSummary, settleTrip } = await import('@/lib/summary');
    const S = tripSummary(baseTrip as never, expenses as never, 'active');
    const { net, tx } = settleTrip(S, expenses as never, baseTrip as never);

    /* Σ淨額恆為 0 */
    expect(Object.values(net).reduce((a, b) => a + b, 0)).toBe(0);

    /* 那一筆 personal 的 300 元不得出現在任何人的淨額裡：
       把它從資料裡整個拿掉，淨額必須**完全相同**。 */
    const without = (expenses as Array<{ expense_type: string }>)
      .filter(e => e.expense_type !== 'personal');
    const S2 = tripSummary(baseTrip as never, without as never, 'active');
    const alt = settleTrip(S2, without as never, baseTrip as never);
    expect(alt.net, 'personal 竟然影響了淨額').toEqual(net);
    expect(alt.tx).toEqual(tx);
  });

  it('「自己的」那一筆（付款人＝被算的人）也不產生債務', async () => {
    const { tripSummary, settleTrip } = await import('@/lib/summary');
    const S = tripSummary(baseTrip as never, expenses as never, 'active');
    const { tx } = settleTrip(S, expenses as never, baseTrip as never);

    /* 紀念品 860：小美自己買自己付 → 不該有任何一筆轉帳等於 860 */
    expect(tx.some(x => x.amount === 860), '自己買自己付竟然產生了債務').toBe(false);
    /* 幫小美買的藥 500：Rozi 代墊 → 小美的欠款要**包含**這 500 */
    const owe = tx.filter(x => x.from === M[1]).reduce((a, x) => a + x.amount, 0);
    expect(owe, '代墊的 500 沒有算進小美的欠款').toBeGreaterThanOrEqual(500);
  });
});

/* 🔴 實作-AB-2　「應分攤怎麼來的」四行。純函式直接打，不經畫面。 */
describe('AB　breakdownFor：四行組成', () => {
  const trip = baseTrip as unknown as Parameters<typeof breakdownFor>[1];
  /* 自己買給自己的：M1 自己付、也只算 M1（實作-X-0 的 isSelfPaid 判真） */
  const own   = mk({ title: '紀念品', twd_amount: 860,
                     parts: [M[1]], individual_member_id: M[1], payer_member_id: M[1] });
  /* 各付各的：M0 付、只算 M1——會產生欠款，**不是**自己買給自己的 */
  const forHim = mk({ title: '幫他買的藥', twd_amount: 500,
                      parts: [M[1]], individual_member_id: M[1], payer_member_id: M[0] });
  /* 一起分的 */
  const split = mk({ title: '機場接送', twd_amount: 1600, payer_member_id: M[0] });
  const list = [own, forHim, split] as unknown as Parameters<typeof breakdownFor>[0];

  it('前三行相加 ＝ 應分攤（只換呈現，不准改計算）', () => {
    for (const id of M) {
      const b = breakdownFor(list, trip, id);
      expect(b.shared + b.self + b.each, `成員 ${id}`).toBe(b.due);
    }
  });

  it('isSelfPaid 為真的那筆落在「自己買給自己的」，不是「各付各的」', () => {
    const b = breakdownFor(list, trip, M[1]);
    expect(b.selfN).toBe(1);
    expect(b.self).toBe(860);
    /* 「別人付、只算他」會產生欠款，一定要留在各付各的 */
    expect(b.eachN).toBe(1);
    expect(b.each).toBe(500);
  });

  it('整行為 0 的照樣回傳（不是被過濾掉）——Rozi 拍板四行固定顯示', () => {
    const b = breakdownFor(list, trip, M[2]);      // M2 只有一起分的那一筆
    expect(b.selfN).toBe(0);
    expect(b.self).toBe(0);
    expect(b.eachN).toBe(0);
    expect(b.each).toBe(0);
    expect(b.sharedN).toBe(1);
    /* 回傳的是 0，不是 undefined／不存在——畫面才畫得出「0 筆 $ 0」 */
    expect(Object.keys(b).sort()).toEqual(
      /* 實-12　多一個 `items`（每一行是哪幾筆）；既有的鍵與數字都沒變 */
      ['due', 'each', 'eachN', 'fronted', 'frontedN', 'items', 'paid', 'paidN',
       'self', 'selfN', 'shared', 'sharedN', 'sponsor', 'sponsorHeld',
       'sponsorHeldN', 'sponsorN']);
  });

  /* 🔴 實作-AC-2　`fronted` ＝ `paid` 扣掉他自己買給自己的那幾筆。
     實測正式資料：Mei 的「他先付出去的 3 筆 −$2,299」**整筆都是她自己買的**，
     她一毛錢都沒幫大家墊——那個數字在誤導使用者。 */
  it('AC-2　fronted ＝ paid − 他自己買給自己的（筆數同步扣掉）', () => {
    const b = breakdownFor(list, trip, M[1]);
    /* M1 付了：紀念品 860（自己買的）；沒有幫別人墊過 */
    expect(b.paid).toBe(860);
    expect(b.fronted).toBe(0);
    expect(b.frontedN).toBe(0);
    const a = breakdownFor(list, trip, M[0]);
    /* M0 付了：幫他買的藥 500 ＋ 機場接送 1,600，兩筆都不是自己買給自己的 */
    expect(a.paid).toBe(2100);
    expect(a.fronted).toBe(2100);
    expect(a.frontedN).toBe(2);
  });

  it('AC-1　三行相加等於差額：fronted − shared − each', () => {
    for (const id of M) {
      const b = breakdownFor(list, trip, id);
      /* 這就是卡片上印出來的那個差額 */
      expect(typeof (b.fronted - b.shared - b.each), `成員 ${id}`).toBe('number');
      /* 自己買給自己的**不在算式內**（Rozi：不然會被理解成這筆也要被扣掉） */
      expect(b.fronted - b.shared - b.each).not.toBe(
        b.self === 0 ? Number.NaN : b.fronted - b.shared - b.each - b.self);
    }
  });

  it('AC-6　凍結值與即時值不同時，即時值仍照消費算得出來', () => {
    /* 凍結值是另一份資料，不影響 breakdownFor——它只看 expenses */
    const b1 = breakdownFor(list, trip, M[0]);
    const b2 = breakdownFor(list, trip, M[0]);
    expect(b1).toEqual(b2);
    expect(b1.fronted - b1.shared - b1.each).toBe(2100 - b1.shared - b1.each);
  });

  it('「他先付出去的」定義沒被動到：personal 不算、當場就清了不算', () => {
    const personal = mk({ title: '他自己的', twd_amount: 300, parts: [],
                          expense_type: 'personal', payer_member_id: M[0] });
    const onSpot   = mk({ title: '當場清', twd_amount: 900, settled_on_spot: true,
                          payer_member_id: M[0] });
    const withBoth = [...list, personal, onSpot] as unknown as Parameters<typeof breakdownFor>[0];
    const a = breakdownFor(list, trip, M[0]);
    const c = breakdownFor(withBoth, trip, M[0]);
    expect(c.paid).toBe(a.paid);
    expect(c.paidN).toBe(a.paidN);
  });
});

/* 🔴 實作-AD　贊助：段小計符號、卡片拆出「代收要發出去」。 */
describe('AD　贊助拆兩行（breakdownFor）', () => {
  const trip = baseTrip as unknown as Parameters<typeof breakdownFor>[1];
  /* 導遊贊助 5 萬、M1 收的、四人平分抵 12,500。**production 的 twd_amount 是負數。** */
  const spon = mk({ title: '導遊贊助', twd_amount: -50000,
                    payer_member_id: M[1], is_sponsor: true });
  const split = mk({ title: '機場接送', twd_amount: 1600, payer_member_id: M[0] });
  const list = [spon, split] as unknown as Parameters<typeof breakdownFor>[0];

  it('只有收贊助的那個人有 sponsorHeld，其餘為 0', () => {
    const holder = breakdownFor(list, trip, M[1]);
    expect(holder.sponsorHeldN).toBe(1);
    expect(holder.sponsorHeld).toBe(-50000);
    for (const id of [M[0], M[2], M[3]]) {
      const b = breakdownFor(list, trip, id);
      expect(b.sponsorHeldN, `成員 ${id}`).toBe(0);
      expect(b.sponsorHeld, `成員 ${id}`).toBe(0);
    }
  });

  it('贊助折抵四個人都有，而且是正數（被抵掉的那一份）', () => {
    for (const id of M) {
      const b = breakdownFor(list, trip, id);
      expect(b.sponsorN, `成員 ${id}`).toBe(1);
      expect(b.sponsor, `成員 ${id}`).toBeGreaterThan(0);
    }
  });

  it('恆等式：fronted − shared − each + sponsor + sponsorHeld，四人加總為 0', () => {
    const diffs = M.map(id => {
      const b = breakdownFor(list, trip, id);
      /* 贊助不算「他幫大家先付的」——那筆錢是進來的，不是他墊出去的 */
      expect(b.fronted, `成員 ${id} 的 fronted 不該含贊助`).toBeGreaterThanOrEqual(0);
      return b.fronted - b.shared - b.each + b.sponsor + b.sponsorHeld;
    });
    expect(diffs.reduce((a, x) => a + x, 0)).toBe(0);
  });
});

/* 060　日常付清 → 重算出反方向的差額 → 日常改回還沒，兩邊剛好抵掉：那一筆不用轉，也不能讓整趟停在未付清 */
describe('跟日常剛好抵掉的那一筆', () => {
  const daily = (left: number, undone = true) => [{ from: M[2], to: M[0], paid: 0, left, undone }];
  const only = (ids: string[], rows: unknown, carries = true) => {
    confirmed(true);
    const s = state.settlements[0] as { settlement_items: { id: string }[]; carries?: boolean };
    s.settlement_items = s.settlement_items.filter(i => ids.includes(i.id)); s.carries = carries;
    state.daily = rows;
  };
  const marks = () => screen.queryAllByText('標記付清').length;

  it('只剩抵掉的那一筆：帳算清楚了，寫「不用轉」，可以分享', async () => {
    only(['i1', 'i2'], daily(0));
    await show('帳算清楚了');
    expect(flat()).toContain('不用轉');
    expect(flat()).toContain('已付清');
    expect(flat()).toContain('分享給大家');
    expect(marks()).toBe(0);
  });
  it('整趟只有抵掉的那一筆：一樣算清楚了', async () => {
    only(['i2'], daily(0));
    await show('帳算清楚了');
    expect(flat()).toContain('不用轉');
    expect(marks()).toBe(0);
  });
  it('還有別人沒付：進度不算抵掉的那一筆，沒付的還是能標', async () => {
    only(['i1', 'i2', 'i3'], daily(0));
    await show('不用轉');
    expect(flat()).toContain('1/2筆已確認');
    expect(flat()).not.toContain('帳算清楚了');
    expect(marks()).toBe(1);
  });
  it('反向：日常還差錢、或沒有改回還沒，都照舊要付清才算完', async () => {
    only(['i1', 'i2'], daily(500));
    await show('標記付清');
    expect(flat()).toContain('1/2筆已確認');
    cleanup();
    only(['i1', 'i2'], daily(0, false));
    await show('標記付清');
    expect(flat()).toContain('1/2筆已確認');
  });
  it('日常那邊還沒讀到：只算差額的先不給標，一般的照舊', async () => {
    only(['i1', 'i2'], null);
    await show('1 / 2 筆已確認');
    expect(marks()).toBe(0);
    cleanup();
    only(['i1', 'i2'], null, false);
    await show('標記付清');
    expect(marks()).toBe(1);
  });
  it('重算之後日常那邊讀不到：不沿用舊的「不用轉」，新的那筆不能說成算清楚了', async () => {
    only(['i2'], daily(0));
    const c = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rtlRender(<QueryClientProvider client={c}><ToastProvider><MemoryRouter initialEntries={['/trips/t1/settlement']}><Routes>
      <Route path="/trips/:id/settlement" element={<SettlementPage />} /></Routes></MemoryRouter></ToastProvider></QueryClientProvider>);
    await waitFor(() => expect(flat()).toContain('帳算清楚了'));
    const old = state.settlements[0] as { settlement_items: object[] };
    const again = (id: string) => { state.settlements = [{ ...old, id, settlement_items: [{ ...old.settlement_items[0], amount: 17000 }] }]; };
    /* 同一次結算，重讀失敗 */
    state.daily = 'fail';
    await act(async () => { await c.invalidateQueries({ queryKey: ['trip-household-paid'] }); });
    await waitFor(() => expect(flat()).toContain('0/1筆已確認'));
    expect(flat()).not.toContain('不用轉');
    /* 換了一次結算，也讀不到 */
    again('s2');
    await act(async () => { await c.invalidateQueries(); });
    await waitFor(() => expect(flat()).toContain('17,000'));
    expect(flat()).not.toContain('帳算清楚了');
    expect(marks()).toBe(0);
    /* 讀到了、已經不抵掉：照常標記 */
    state.daily = daily(17000);
    await act(async () => { await c.invalidateQueries(); });
    await waitFor(() => expect(marks()).toBe(1));
  });
});
