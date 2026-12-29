/* 實作-B-4　S-04 記一筆對原型的比對，以及金額／幣別規格（R1–R10）的行為。
 * 基準是 fixtures/screens.json 的 s04——原型操作模式的字串集合。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import screens from '@/test/fixtures/screens.json';
import { render, makeSupabaseMock } from '@/test/utils';
import ExpenseFormSheet, { defaultExpDate, paymentsOf, saveToastFor,
         convertIndiv, switchFillCur } from './ExpenseFormSheet';
import type { TripWithMembers } from '@/types/database';

const members = [
  { emoji: '🐵', name: 'Rozi' }, { emoji: '🐱', name: '小美' },
  { emoji: '🍋', name: '阿明' }, { emoji: '🐟', name: '小魚' },
].map((m, i) => ({
  id: `m${i}`, trip_id: 't1', name: m.name, emoji: m.emoji, sort_order: i,
  linked_profile_id: null, person_id: null, user_id: null, role: null, created_at: '2026-03-01',
}));

const trip = {
  id: 't1', owner_id: 'u1', name: '2026 濟州島四寶團', emoji: '✈️', currency: 'KRW',
  start_date: '2026-03-14', end_date: '2026-03-18', status: 'active', kind: 'trip',
  share_token: 'tok', owner_member_id: 'm0', collab_enabled: false, card_id: null,
  cover_path: null, settlement_mode: 'direct', hub_member_id: null,
  payment_methods: ['現金', '信用卡'], cash_rate_twd: null, cash_rate_foreign: null,
  tone_seq: 0, created_at: '2026-03-01', updated_at: '2026-03-01', trip_members: members,
} as unknown as TripWithMembers;

const captured = vi.hoisted(() => ({ expenses: [] as never[], splits: [] as never[] }));
vi.mock('@/lib/supabaseClient', async () => {
  const { makeSupabaseMock: mk } = await import('@/test/utils');
  const base = mk({});
  return {
    supabase: {
      ...base,
      /* 存檔走資料庫函式（024）：消費和分帳一起送 */
      rpc: (fn: string, a: { p_row: never; p_splits: never[] }) => {
        if (fn === 'save_expense') { captured.expenses.push(a.p_row); captured.splits.push(...a.p_splits); }
        const r = Promise.resolve({ data: { status: 'saved' }, error: null });
        return Object.assign(r, { abortSignal: () => r });
      },
    },
  };
});

const want = (screens as Record<string, { list: string[] }>).s04;
const flat = () => (document.body.textContent ?? '').replace(/\s+/g, '');


/** 選一位付款人。實作-I-② 之後沒選付款人會被擋下（不再靜默失敗），
 *  所以凡是要走到存檔的測試都得先選。 */
function pickPayer(body: HTMLElement = document.body) {
  const zone = [...body.querySelectorAll('.fld')]
    .find(x => x.textContent?.includes('誰付的？'))!;
  fireEvent.click([...zone.querySelectorAll('.chip')].find(c => (c.textContent ?? '').includes('Rozi'))!);
}

beforeEach(() => {
  captured.expenses = []; captured.splits = [];
  vi.setSystemTime(new Date('2026-03-14T09:00:00+08:00'));
});

/** sheet 走 `createPortal` 到 `document.body`，所以 RTL 的 container 是空的——
 *  一律查 `document.body`。查 container 會拿到 null 而看起來像「元件沒渲染」。 */
function open(t: TripWithMembers = trip) {
  render(<ExpenseFormSheet tripId="t1" trip={t} onClose={() => {}} />);
  return document.body;
}

describe('B-4　S-04 記一筆', () => {
  it('原型上的每一段文字都要出現', async () => {
    open();
    await waitFor(() => expect(screen.getByText('記一筆')).toBeInTheDocument());
    /* fixture 是用「午餐／台幣 1200／四人均分」抓的。標題是 input 的 value，
       不是文字節點，所以不必填；但**類別 emoji 要維持預設的 ➕**——
       原型的 renderS04() 不會依標題重算它，填了標題反而對不上。 */
    fireEvent.change(document.getElementById('e-twd')!, { target: { value: '1200' } });
    /* 「要排除誰？」以外的都在預設狀態就看得到；R2 那一段本來就收合 */
    /* 實作-J 之後每個成員識別自成一個文字節點（原本 `🐵 Rozi` 是一段），所以段數變多；
       實作-S-3 又多了「備註」那一段。這個數字守的是「原型有沒有被誰砍掉一段」，
       不是守「剛好幾段」——改動原型時跟著走。 */
    expect(want.list.length).toBe(34);
    const got = flat();
    /* ➕ 是佔位，改用線條圖示畫（CLAUDE.md「佔位不是內容」），所以不再是文字節點 */
    const cat = screen.getByRole('button', { name: '類別 emoji' });
    expect(cat.querySelector('svg')).not.toBeNull();
    expect(cat.textContent).toBe('');
    const missing = want.list.filter(t => t !== '➕' && !got.includes(t.replace(/\s+/g, '')));
    expect(missing, `原型有、App 沒有：${missing.join(' ｜ ')}`).toEqual([]);
  });

  it('S-04-8　沒有「之後再填」toggle，空欄也能存', () => {
    open();
    expect(flat()).not.toContain('之後再填');
    const save = screen.getByText('記下來') as HTMLButtonElement;
    expect(save.disabled, '存檔鍵不得被 disable').toBe(false);
  });

  it('🔴 S-04-8＋S-04-29　完全沒填金額 → twd_amount null 且 pending 為 true', async () => {
    open();
    pickPayer();
    fireEvent.click(screen.getByText('記下來'));
    await waitFor(() => expect(captured.expenses.length).toBe(1));

    const row = captured.expenses[0] as Record<string, unknown>;
    expect(row.twd_amount).toBeNull();
    expect(row.twd_pending, '空欄沒有自動寫 pending——結算整趟會回 422').toBe(true);
    expect(row.foreign_amount).toBeNull();
    expect(row.foreign_pending).toBe(true);
  });

  it('S-04-10　日期列與標籤同一列，預設今天，位置在標題正下方', () => {
    const container = open();
    const row = container.querySelector('.fieldrow.datefield') as HTMLElement;
    expect(row, '找不到日期列').not.toBeNull();
    expect(row.querySelector('.lbl')!.textContent).toBe('記在');
    expect(row.querySelector('input[type=date]')!.getAttribute('value')).toBe('2026-03-14');

    /* 排在標題（記一筆）之後、「花費」之前 */
    const name = container.querySelector('input[aria-label="花費"]')!;
    expect(name, '找不到「花費」欄').not.toBeNull();
    expect(row.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING,
      '日期要排在「花費」之前').toBeTruthy();
  });

  it('#35-1　今天超過回程日 → 夾到回程日；今天早於出發日 → 不夾', () => {
    vi.setSystemTime(new Date('2026-04-01T09:00:00+08:00'));
    expect(defaultExpDate({ end_date: '2026-03-18' })).toBe('2026-03-18');
    vi.setSystemTime(new Date('2026-01-05T09:00:00+08:00'));
    expect(defaultExpDate({ end_date: '2026-03-18' }), '行前支出該落在「出發前」，不夾')
      .toBe('2026-01-05');
    expect(defaultExpDate({ end_date: null })).toBe('2026-01-05');
  });

  it('S-04-9　支付方式讀這趟的清單，預設第一項，程式碼裡沒有寫死常數', async () => {
    const t2 = { ...trip, payment_methods: ['Linepay', '悠遊卡'] } as unknown as TripWithMembers;
    const container = open(t2);
    const chips = [...container.querySelectorAll('.fld')]
      .find(x => x.textContent?.includes('怎麼付的？'))!
      .querySelectorAll('.chip');
    expect([...chips].map(c => c.textContent)).toEqual(['Linepay', '悠遊卡']);
    expect(chips[0].className, '預設第一項').toContain('on');

    /* 「不要有任何寫死的支付方式常數」——連程式碼都要查 */
    const src = await import('fs').then(fs =>
      fs.readFileSync('src/components/ExpenseFormSheet.tsx', 'utf8'));
    expect(src).not.toContain("label: '現金'");
    expect(src).not.toMatch(/PAYMENT_OPTIONS/);
  });

  it('paymentsOf：jsonb 讀出奇怪形狀時不要炸，退回單一「現金」', () => {
    expect(paymentsOf({ payment_methods: ['A', 'B'] })).toEqual(['A', 'B']);
    expect(paymentsOf({ payment_methods: null })).toEqual(['現金']);
    expect(paymentsOf({ payment_methods: 'oops' })).toEqual(['現金']);
    expect(paymentsOf({ payment_methods: [] })).toEqual(['現金']);
  });

  it('S-04-17　「只算一個人」要能選人，存 individual_member_id', async () => {
    const body = open();
    fireEvent.click(screen.getByRole('tab', { name: '只算一個人' }));
    expect(screen.getByText('算誰的？')).toBeInTheDocument();
    /* 「誰付的」與「算誰的」兩區的 chip 文字一樣，要指定是哪一區 */
    const pick = [...body.querySelectorAll('.fld')]
      .find(x => x.textContent?.includes('算誰的？'))!;
    fireEvent.click([...pick.querySelectorAll('.chip')].find(c => c.textContent === '🐱 小美')!);
    pickPayer(body);
    fireEvent.click(screen.getByText('記下來'));
    await waitFor(() => expect(captured.expenses.length).toBe(1));
    expect((captured.expenses[0] as Record<string, unknown>).individual_member_id).toBe('m1');
  });

  it('🔴 P1-0　各自金額填外幣要存進 split_amount_foreign，不得塞進 split_amount', async () => {
    open();
    fireEvent.click(screen.getByRole('tab', { name: '各付各的' }));
    fireEvent.click(screen.getByRole('tab', { name: /KRW 填/ }));
    fireEvent.change(screen.getByLabelText('花費'), { target: { value: '藥妝店' } });
    fireEvent.change(document.getElementById('ei-m0')!, { target: { value: '12000' } });
    pickPayer();
    fireEvent.click(screen.getByText('記下來'));
    await waitFor(() => expect(captured.splits.length).toBeGreaterThan(0));

    const s0 = captured.splits.find((s) => (s as Record<string, unknown>).member_id === 'm0') as unknown as Record<string, unknown>;
    expect(s0.split_amount_foreign).toBe(12000);
    expect(s0.split_amount, '外幣被塞進 split_amount 就是靜默算錯帳').toBeNull();
    expect((captured.expenses[0] as Record<string, unknown>).split_fill_currency).toBe('FOR');
  });

  it('S-04-15／32　逐人一列用 <label for>，而且列高有 CSS 撐（.amtrow）', () => {
    const container = open();
    fireEvent.click(screen.getByRole('tab', { name: '各付各的' }));
    const rows = [...container.querySelectorAll('label.amtrow')];
    expect(rows.length).toBe(4);
    for (const r of rows) {
      const forAttr = r.getAttribute('for');
      expect(forAttr).toBeTruthy();
      expect(container.querySelector(`#${forAttr}`), `label for 指不到輸入框：${forAttr}`).not.toBeNull();
    }
  });

  it('R9　差額三級都可以存檔，沒有任何加總阻擋', () => {
    const container = open();
    fireEvent.change(screen.getByLabelText('花費'), { target: { value: 'x' } });
    fireEvent.change(document.getElementById('e-twd')!, { target: { value: '3000' } });
    fireEvent.click(screen.getByRole('tab', { name: '各付各的' }));
    for (const id of ['m0', 'm1', 'm2', 'm3'])
      fireEvent.change(document.getElementById(`ei-${id}`)!, { target: { value: '675' } });

    /* 3000 vs 2700 → 差 300，10% > 1% → 橘色警示，但仍可存 */
    const cmp = container.querySelector('.cmp') as HTMLElement;
    expect(cmp, '找不到比對列').not.toBeNull();
    expect(cmp.className).toContain('bad');
    expect((screen.getByText('記下來') as HTMLButtonElement).disabled).toBe(false);
  });

  it('R9　差額 0 是「剛好」、≤1% 是淡色', () => {
    const container = open();
    fireEvent.change(document.getElementById('e-twd')!, { target: { value: '4000' } });
    fireEvent.click(screen.getByRole('tab', { name: '各付各的' }));
    for (const id of ['m0', 'm1', 'm2', 'm3'])
      fireEvent.change(document.getElementById(`ei-${id}`)!, { target: { value: '1000' } });
    expect(container.querySelector('.cmp')!.className).toContain('ok');

    fireEvent.change(document.getElementById('ei-m3')!, { target: { value: '980' } });
    expect(container.querySelector('.cmp')!.className, '20/4000 = 0.5% 應該是淡色').toContain('soft');
  });

  it('S-04-3　類別 emoji 就地編輯，手動改過就不再被標題覆蓋', () => {
    open();
    fireEvent.change(screen.getByLabelText('花費'), { target: { value: '晚餐' } });
    expect(screen.getByLabelText('類別 emoji').textContent, '應由標題推斷').toBe('🍜');

    fireEvent.click(screen.getByLabelText('類別 emoji'));
    const input = screen.getByLabelText('類別 emoji') as HTMLInputElement;
    fireEvent.blur(input, { target: { value: '🍕' } });
    expect(screen.getByLabelText('類別 emoji').textContent).toBe('🍕');

    fireEvent.change(screen.getByLabelText('花費'), { target: { value: '計程車' } });
    expect(screen.getByLabelText('類別 emoji').textContent, '手動改過就不該被覆蓋').toBe('🍕');
  });

  it('S-04-3　手動改過要寫進 category_emoji_manual', async () => {
    open();
    fireEvent.click(screen.getByLabelText('類別 emoji'));
    fireEvent.blur(screen.getByLabelText('類別 emoji'), { target: { value: '🍕' } });
    pickPayer();
    fireEvent.click(screen.getByText('記下來'));
    await waitFor(() => expect(captured.expenses.length).toBe(1));
    expect((captured.expenses[0] as Record<string, unknown>).category_emoji_manual).toBe(true);
  });

  it('禁止 autofocus——手機上會變成鍵盤關掉又跳出來', async () => {
    const container = open();
    expect(container.querySelector('[autofocus]')).toBeNull();
    const src = await import('fs').then(fs =>
      fs.readFileSync('src/components/ExpenseFormSheet.tsx', 'utf8'));
    expect(src).not.toContain('autoFocus');
  });

  it('S-04-18／19　「當場就清了」與「贊助／回饋」用全站統一的 chip 樣式', () => {
    const container = open();
    const spot = [...container.querySelectorAll('.chip')]
      .find(c => c.textContent === '當場就清了')!;
    const spon = [...container.querySelectorAll('.chip')]
      .find(c => c.textContent === '贊助／回饋')!;
    expect(spot).toBeTruthy();
    expect(spon).toBeTruthy();
    /* 不得出現第二套選取語彙（打勾框等）在這兩顆上 */
    expect(spot.querySelector('.chkchip')).toBeNull();
    expect(spon.querySelector('.chkchip')).toBeNull();
  });

  it('S-04-23　刪除文案是誠實的軟刪說法，不寫「無法復原」', () => {
    render(<ExpenseFormSheet tripId="t1" trip={trip} expenseId="e1" onClose={() => {}} />);
    fireEvent.click(screen.getByText('刪除這筆'));
    const got = flat();
    expect(got).toContain('這筆會從清單與結算裡拿掉。');
    for (const bad of ['無法復原', '救不回來', '不可回復'])
      expect(got, `軟刪不該寫「${bad}」`).not.toContain(bad);
  });

  it('§4　存檔後四種提示的文案照規格', () => {
    expect(saveToastFor({ pending: true, blanks: [] }))
      .toBe('已存。這筆金額還沒填，之後補上就會算進總花費。');
    expect(saveToastFor({ pending: false, blanks: ['小美'] }))
      .toBe('已存。小美 的金額由總額推算。');
    expect(saveToastFor({ pending: false, blanks: ['小美', '阿明'] }))
      .toBe('已存。小美 和 阿明 的金額還沒填，先照均分算。');
    expect(saveToastFor({ pending: false, blanks: ['小美', '阿明', '小魚'] }))
      .toBe('已存。還有 3 人的金額還沒填，先照均分算。');
  });
});

/* ══════════════════════════════════════════════════════════════
   實作-I　Cowork 線上實測找到的 bug（①②）
   ══════════════════════════════════════════════════════════════ */
describe('I-①　sheet 要捲得動，「記下來」永遠按得到', () => {
  it('外層不捲、不掛 .sheet；捲動的是中間那層，footer 在它外面', () => {
    const body = open();
    /* `.sheet` 是 overflow:hidden，掛在同一個元素上會贏過 overflow-y-auto，整張捲不動 */
    const outer = body.querySelector('.animate-sheet-up') as HTMLElement;
    expect(outer, '找不到 sheet 外層').not.toBeNull();
    /* 用 classList 比對，不要用正規式——`\bsheet\b` 會被 shadow-sheet／
       animate-sheet-up 裡的 sheet 命中（`-` 是 word boundary）。 */
    expect(outer.classList.contains('sheet'),
      '外層不該掛 .sheet（overflow:hidden 會蓋掉捲動）').toBe(false);
    expect(outer.className, '外層不該自己捲').not.toContain('overflow-y-auto');

    const scroller = body.querySelector('.sheetbody') as HTMLElement;
    expect(scroller, '找不到捲動區').not.toBeNull();
    expect(scroller.className).toContain('overflow-y-auto');

    /* footer 必須在捲動區**外面**——在裡面的話內容一長就被推出畫面 */
    const footer = body.querySelector('.btnrow') as HTMLElement;
    expect(footer, '找不到 footer').not.toBeNull();
    expect(scroller.contains(footer), 'footer 不可以在捲動區裡面').toBe(false);
    expect(outer.contains(footer)).toBe(true);
  });

  it('「記下來」與「取消」都在 footer 裡，不隨內容捲走', () => {
    const body = open();
    const footer = body.querySelector('.btnrow') as HTMLElement;
    const labels = [...footer.querySelectorAll('button')].map(b => b.textContent);
    expect(labels).toEqual(['取消', '記下來']);
  });

  it('刪除這筆留在捲動區裡——它不是常駐動作', () => {
    render(<ExpenseFormSheet tripId="t1" trip={trip} expenseId="e1" onClose={() => {}} />);
    const scroller = document.body.querySelector('.sheetbody') as HTMLElement;
    const del = [...document.body.querySelectorAll('button')]
      .find(b => b.textContent === '刪除這筆')!;
    expect(del).toBeTruthy();
    expect(scroller.contains(del)).toBe(true);
  });
});

describe('I-②　沒選付款人不可以靜默失敗', () => {
  it('不選付款人按「記下來」→ 出現錯誤、而且沒有送出', async () => {
    open();
    fireEvent.change(screen.getByLabelText('花費'), { target: { value: '藥妝店' } });
    fireEvent.change(document.getElementById('e-for')!, { target: { value: '45000' } });
    fireEvent.click(screen.getByText('記下來'));

    expect(screen.getByText('先選這筆是誰付的')).toBeInTheDocument();
    /* 關鍵是**沒有送出**——不是只看畫面有沒有字 */
    await new Promise(r => setTimeout(r, 30));
    expect(captured.expenses.length, '不該送出').toBe(0);
  });

  it('選了付款人之後錯誤消失，而且送得出去', async () => {
    const body = open();
    fireEvent.click(screen.getByText('記下來'));
    expect(screen.getByText('先選這筆是誰付的')).toBeInTheDocument();

    pickPayer(body);
    expect(screen.queryByText('先選這筆是誰付的'), '選了人錯誤要清掉').toBeNull();

    fireEvent.click(screen.getByText('記下來'));
    await waitFor(() => expect(captured.expenses.length).toBe(1));
  });

  it('「當場就清了」＝沒有人代墊，不該被要求選付款人', async () => {
    open();
    fireEvent.click(screen.getByText('當場就清了'));
    fireEvent.click(screen.getByText('記下來'));
    expect(screen.queryByText('先選這筆是誰付的')).toBeNull();
    await waitFor(() => expect(captured.expenses.length).toBe(1));
    /* 資料庫的付款人不能空：空著存，整筆會被擋下來 */
    expect(captured.expenses[0]).toMatchObject({ settled_on_spot: true, payer_member_id: 'm0' });
  });

  it('當場就清了又標贊助：贊助要進結算，還是要選是誰代收的', async () => {
    open();
    fireEvent.click(screen.getByText('當場就清了'));
    fireEvent.click(screen.getByText('贊助／回饋'));
    fireEvent.click(screen.getByText('記下來'));
    expect(screen.getByText('先選這筆是誰付的')).toBeInTheDocument();
    expect(captured.expenses.length).toBe(0);
  });

  it('錯誤用現有的 .err 樣式，不是另寫一套', () => {
    const body = open();
    fireEvent.click(screen.getByText('記下來'));
    const err = body.querySelector('.err');
    expect(err, '錯誤訊息要用 .err').not.toBeNull();
    expect(err!.textContent).toBe('先選這筆是誰付的');
  });
});

/* ══════════════════════════════════════════════════════════════
   實作-U-7　外幣總額空白時的四層提示
   Rozi：「這一筆金額不是一定不對，是他現在資訊不夠完整……
   是在我們的標示不夠清楚，才會造成這樣子的問題。」
   ══════════════════════════════════════════════════════════════ */
describe('U-⑦　存檔後的第五種 toast', () => {
  it('這個狀態下**不得**回「先照均分算」——那句是假的（根本沒有均分）', () => {
    const s = saveToastFor({ pending: false, blanks: ['小美', '阿明'],
                             noForTotal: true, cur: 'KRW' });
    expect(s).not.toContain('照均分算');
    expect(s).toContain('算不出來');
    expect(s).toContain('KRW');
    for (const n of ['小美', '阿明']) expect(s).toContain(n);
  });

  it('1 人／2 人／3 人以上三種寫法', () => {
    const one = saveToastFor({ pending: false, blanks: ['小美'], noForTotal: true, cur: 'KRW' });
    expect(one).toContain('小美 的金額算不出來');
    const two = saveToastFor({ pending: false, blanks: ['小美', '阿明'], noForTotal: true, cur: 'KRW' });
    expect(two).toContain('小美 和 阿明');
    const many = saveToastFor({ pending: false, blanks: ['小美', '阿明', '小魚'],
                                noForTotal: true, cur: 'KRW' });
    expect(many).toContain('還有 3 人');
    /* 3 人以上不寫名字 */
    for (const n of ['小美', '阿明', '小魚']) expect(many).not.toContain(n);
  });

  it('**既有四條逐字不變**（反向）', () => {
    expect(saveToastFor({ pending: true, blanks: [] }))
      .toBe('已存。這筆金額還沒填，之後補上就會算進總花費。');
    expect(saveToastFor({ pending: false, blanks: ['小美'] }))
      .toBe('已存。小美 的金額由總額推算。');
    expect(saveToastFor({ pending: false, blanks: ['小美', '阿明'] }))
      .toBe('已存。小美 和 阿明 的金額還沒填，先照均分算。');
    expect(saveToastFor({ pending: false, blanks: ['a', 'b', 'c'] }))
      .toBe('已存。還有 3 人的金額還沒填，先照均分算。');
    expect(saveToastFor({ pending: false, blanks: [] })).toBe('記下來了');
  });

  it('警示句不得寫成「錯了」的語氣', async () => {
    const { msgNoForTotal } = await import('@/lib/messages');
    const s = msgNoForTotal(['小美', '阿明'], 'KRW');
    for (const bad of ['錯', '錯誤', '無效', '請修正'])
      expect(s, `不該出現「${bad}」——是資訊不完整，不是錯`).not.toContain(bad);
    expect(s).toContain('補上');
    expect(s).toContain('填 0');
    /* 一律用「他們」，不猜性別 */
    expect(s).toContain('他們');
    expect(msgNoForTotal(['小美'], 'KRW')).toContain('幫他填 0');
  });
});

/* 🔴 實作-AA-1　各自金額切幣別的換算。規格 §2.2：**用比例回推，不需要匯率**。
   靶用 Rozi 那筆「OY髮油」的形狀：整筆台幣 1,118、外幣總額 54,000、
   兩人 33,000／21,000 → 683／435。她查了兩天才發現 435 這個數字，
   因為畫面上從來沒出現過它。 */
describe('AA-①　各自金額換算（convertIndiv）', () => {
  const A = 'm1', B = 'm2', C = 'm3';

  it('外幣 → 台幣：台幣總額 × 各人外幣 ÷ 外幣總額，取整數', () => {
    expect(convertIndiv({ [A]: '33,000', [B]: '21,000' }, 'FOR', 54000, 1118, 0))
      .toEqual({ [A]: '683', [B]: '435' });
    /* 兩人加起來 1,118 ＝ 整筆台幣總額（差額歸付款人那條沒被動到） */
    expect(683 + 435).toBe(1118);
  });

  it('台幣 → 外幣：外幣總額 × 各人台幣 ÷ 台幣總額，取該幣別的小數位', () => {
    expect(convertIndiv({ [A]: '276', [B]: '414' }, 'TWD', 30000, 690, 0))
      .toEqual({ [A]: '12,000', [B]: '18,000' });
  });

  it('分母是 0 或總額空白就不換算（回 null，由呼叫端維持原值）', () => {
    const vals = { [A]: '12,000' };
    expect(convertIndiv(vals, 'FOR', 0, 690, 0)).toBeNull();      // 外幣總額 0
    expect(convertIndiv(vals, 'FOR', null, 690, 0)).toBeNull();   // 外幣總額空白
    expect(convertIndiv(vals, 'FOR', 30000, null, 0)).toBeNull(); // 台幣總額空白
    expect(convertIndiv(vals, 'TWD', 30000, 0, 0)).toBeNull();    // 台幣總額 0
  });

  it('空白格維持空白，不換算成 0（空白不等於 0，全站一致）', () => {
    expect(convertIndiv({ [A]: '33,000', [B]: '', [C]: '   ' }, 'FOR', 54000, 1118, 0))
      .toEqual({ [A]: '683', [B]: '', [C]: '   ' });
  });
});

describe('AA-②　切幣別（switchFillCur）', () => {
  const A = 'm1', B = 'm2';
  const base = {
    title: '', emoji: '➕', emojiManual: false, date: '2026-03-17',
    forAmt: '54,000', twdAmt: '1,118', pay: '現金', payer: A,
    kind: 'individual' as const, parts: [A, B], single: null,
    partsOpen: false, onSpot: false, sponsor: false, note: '',
  };

  it('使用者自己打的那一份，切回去要**還原**，不准重算掉精度', () => {
    const s0 = { ...base, fillCur: 'FOR' as const,
                 indiv: { [A]: '33,000', [B]: '21,000' },
                 indivAlt: {}, indivOwn: true, indivAltOwn: false };
    const ctx = { forTotalEff: 54000, noAuto: false };
    const s1 = switchFillCur(s0, 'TWD', 0, ctx);
    expect(s1.indiv).toEqual({ [A]: '683', [B]: '435' });
    expect(s1.indivOwn).toBe(false);            // 這一份是系統換算填的
    const s2 = switchFillCur(s1, 'FOR', 0, ctx);
    /* 重算會得到 32,989／21,011——還原才會回到原值 */
    expect(s2.indiv).toEqual({ [A]: '33,000', [B]: '21,000' });
  });

  it('系統換算填的那一份會被**重算**，用的是當下的值不是上一次的快照', () => {
    const s0 = { ...base, forAmt: '30,000', twdAmt: '690', fillCur: 'FOR' as const,
                 indiv: { [A]: '12,000', [B]: '18,000' },
                 indivAlt: {}, indivOwn: true, indivAltOwn: false };
    const ctx = { forTotalEff: 30000, noAuto: false };
    const s1 = switchFillCur(s0, 'TWD', 0, ctx);  // 276／414（系統填的）
    const s2 = switchFillCur(s1, 'FOR', 0, ctx);  // 還原 12,000／18,000
    const edited = { ...s2, indiv: { ...s2.indiv, [A]: '10,000' }, indivOwn: true };
    const s3 = switchFillCur(edited, 'TWD', 0, ctx);
    expect(s3.indiv).toEqual({ [A]: '230', [B]: '414' });
  });

  /* 🔴 這一條在 Cowork 複驗後訂正：換算不出來時**目標模式留空白**，不是維持原值。
     值照留的話韓元數字會頂著「$ 台幣填」的標題待在格子裡，按「記下來」就當台幣
     存進去——那正是 C8 守恆式抓到的「藥局灌水 50,860」。 */
  it('換算不出來時目標模式**全空**，原模式那一份切回去逐字還原', () => {
    const s0 = { ...base, forAmt: '', fillCur: 'FOR' as const,
                 indiv: { [A]: '12,000', [B]: '40,000' },
                 indivAlt: {}, indivOwn: true, indivAltOwn: false };
    const s1 = switchFillCur(s0, 'TWD', 0, { forTotalEff: null, noAuto: true });
    expect(s1.indiv).toEqual({ [A]: '', [B]: '' });
    const s2 = switchFillCur(s1, 'FOR', 0, { forTotalEff: null, noAuto: true });
    expect(s2.indiv).toEqual({ [A]: '12,000', [B]: '40,000' });
  });

  /* R6：外幣總額空白但**全員都填了** → 分母用「已填的加總」。
     判準沿用 calc()，這裡模擬它算出來的 forTotalEff。 */
  it('R6（總額空白但全員都填了）照樣換算得出來', () => {
    const s0 = { ...base, forAmt: '', twdAmt: '1,140', fillCur: 'FOR' as const,
                 indiv: { [A]: '12,000', [B]: '40,000' },
                 indivAlt: {}, indivOwn: true, indivAltOwn: false };
    const s1 = switchFillCur(s0, 'TWD', 0, { forTotalEff: 52000, noAuto: false });
    expect(s1.indiv).toEqual({ [A]: '263', [B]: '877' });
  });
});
