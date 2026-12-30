/* 實作-O-1／O-2　**存出去的 row 長什麼樣**。
 *
 * 🔴 為什麼是斷言 row 而不是斷言畫面：這一輪兩條會算錯帳的路徑，
 * 錯的都是**存進去的東西**——畫面上完全正常，金額也對得上，
 * 只有按下結算的時候才會發現總額少了一筆／全算到付款人頭上。
 * 只驗畫面文字的測試對這兩條完全沒有防守能力。
 */
import { describe, it, expect } from 'vitest';
import { buildRows, fromExpense, partsOfForm, formToExpense, defaultExpDate,
         type FormState } from './ExpenseFormSheet';
import { backfillRows } from './TripFormSheet';
import { calc, tripRate } from '@/lib/summary';
import type { TripWithMembers } from '@/types/database';

const M = ['m0', 'm1', 'm2'];
const members = M.map((id, i) => ({
  id, trip_id: 't1', name: ['Alex', 'Robin', 'Sam'][i], emoji: '', sort_order: i,
})) as TripWithMembers['trip_members'];

/** 1 台幣 = 0.21 外幣 → `tripRate` 回 0.21，`calc` 用 round(外幣 ÷ 0.21) 換台幣 */
const withRate = { cash_rate_twd: 1, cash_rate_foreign: 0.21 };
const noRate   = { cash_rate_twd: null, cash_rate_foreign: null };
const tripOf = (r: typeof withRate | typeof noRate) =>
  ({ id: 't1', currency: 'KRW', payment_methods: ['現金'], trip_members: members, ...r }) as unknown as TripWithMembers;

const form = (o: Partial<FormState> = {}): FormState => ({
  title: '藥妝店', emoji: '💄', emojiManual: false, date: '2026-03-15',
  forAmt: '', twdAmt: '', pay: '現金', payer: M[0], kind: 'shared',
  parts: [...M], single: null, indiv: {}, fillCur: 'TWD',
  partsOpen: false, onSpot: false, sponsor: false, note: '', ...o,
});
const build = (f: FormState, r: typeof withRate | typeof noRate = withRate) =>
  buildRows(f, tripOf(r), members, { tripId: 't1' });

describe('O-①　只填外幣的整筆消費', () => {
  it('有匯率 → 存檔時就換算，twd_pending 是 false', () => {
    const { row } = build(form({ forAmt: '5000' }));
    const rate = tripRate(withRate)!;
    expect(row.twd_amount).toBe(Math.round(5000 / rate));
    expect(row.twd_amount).toBe(23810);
    expect(row.twd_pending).toBe(false);
    expect(row.foreign_amount).toBe(5000);
    /* 引擎的條件就是 `.eq("twd_pending", false)`——這一格是 true 就整筆被跳過 */
  });

  it('沒匯率 → twd_amount 維持 null 且 twd_pending 是 true（可以存，但要標出來）', () => {
    const { row } = build(form({ forAmt: '5000' }), noRate);
    expect(row.twd_amount).toBeNull();
    expect(row.twd_pending).toBe(true);
  });

  it('外幣台幣都填 → 使用者填的台幣**不得被換算值蓋掉**', () => {
    const { row } = build(form({ forAmt: '5000', twdAmt: '900' }));
    expect(row.twd_amount).toBe(900);          // 不是 23810
    expect(row.twd_pending).toBe(false);
  });

  it('贊助（負額）也走同一條路，正負號不會被換算弄丟', () => {
    const { row } = build(form({ forAmt: '5000', sponsor: true }));
    expect(row.foreign_amount).toBe(-5000);
    expect(row.twd_amount).toBe(-23810);
    expect(row.twd_pending).toBe(false);
  });
});

describe('O-②　「各自付各的」用外幣填每個人的金額', () => {
  const each = (o: Partial<FormState> = {}) => form({
    kind: 'individual', fillCur: 'FOR', parts: [M[0], M[1]],
    forAmt: '30000', twdAmt: '690', indiv: { [M[0]]: '12000', [M[1]]: '18000' }, ...o,
  });

  it('整筆台幣算得出來 → 每個 split 的 split_amount 等於 calc().shares，總和等於整筆台幣', () => {
    const f = each();
    const { row, splitRows } = build(f);
    const c = calc(formToExpense(f, partsOfForm(f)) as never, tripOf(withRate), members);
    for (const s of splitRows)
      expect(s.split_amount, `${s.member_id} 的台幣沒算出來`).toBe(c.shares[s.member_id as string]);
    /* 差額已經在 shares 裡歸給付款人，所以是**完全相等**，不是「差一塊以內」 */
    const sum = splitRows.reduce((a, s) => a + (s.split_amount as number), 0);
    expect(sum).toBe(row.twd_amount);
    /* 使用者輸入的原始外幣值照舊存著 */
    expect(splitRows.map(s => s.split_amount_foreign)).toEqual([12000, 18000]);
    for (const s of splitRows) expect(s.split_pending).toBe(false);
  });

  it('整筆台幣算不出來 → 每個 split 的 split_pending 必須是 true', () => {
    /* 🔴 這一條就是引擎靜默算成 0 的直接原因：
       原本寫死 `v == null`，只看使用者填沒填，不看算不算得出台幣。
       填了外幣 → v 有值 → pending=false，而 split_amount 是 null
       → 引擎 `if (!s.split_pending && s.split_amount !== null)` 不成立 → cost = 0
       → 差額全歸付款人。 */
    const { splitRows } = build(each({ forAmt: '30000', twdAmt: '' }), noRate);
    expect(splitRows.length).toBe(2);
    for (const s of splitRows) {
      expect(s.split_amount, '算不出台幣就不該有 split_amount').toBeNull();
      expect(s.split_pending, '算不出台幣時 split_pending 必須是 true').toBe(true);
    }
  });

  it('填台幣的「各自付各的」照舊：split_amount 是使用者填的值', () => {
    const f = form({ kind: 'individual', fillCur: 'TWD', parts: [M[0], M[1]],
                     twdAmt: '690', indiv: { [M[0]]: '276', [M[1]]: '414' } });
    const { splitRows } = build(f);
    expect(splitRows.map(s => s.split_amount)).toEqual([276, 414]);
    expect(splitRows.map(s => s.split_amount_foreign)).toEqual([null, null]);
  });

  it('一起分（shared）不受影響：split_amount 仍是 null、不 pending', () => {
    const { splitRows } = build(form({ forAmt: '5000' }));
    expect(splitRows.length).toBe(3);
    for (const s of splitRows) {
      expect(s.split_amount).toBeNull();
      expect(s.split_pending).toBe(false);
    }
  });
});

describe('O-①b／Q-①d　設定匯率時補算與重算', () => {
  const rows = [
    { id: 'a', foreign_amount: 5000, twd_amount: null,  twd_pending: true,  exchange_rate: null, twd_from_rate: false },
    { id: 'b', foreign_amount: 5000, twd_amount: 900,   twd_pending: false, exchange_rate: 0.18, twd_from_rate: false },
    { id: 'c', foreign_amount: null, twd_amount: null,  twd_pending: true,  exchange_rate: null, twd_from_rate: false },
  ];

  it('只有「有外幣沒台幣」那一筆被改到，另外兩筆逐欄相同', () => {
    const out = backfillRows(rows, withRate);
    expect(out.map(r => r.id)).toEqual(['a']);
    expect(out[0].twd_amount).toBe(23810);
    expect(out[0].twd_pending).toBe(false);
    /* 沒被選中的那兩筆連碰都沒碰到——回傳的清單裡沒有它們 */
    const untouched = rows.filter(r => !out.some(o => o.id === r.id));
    expect(untouched).toEqual([rows[1], rows[2]]);
  });

  it('匯率算不出來時什麼都不補（§2A.4 不追溯）', () => {
    expect(backfillRows(rows, noRate)).toEqual([]);
    expect(backfillRows(rows, { cash_rate_twd: 1, cash_rate_foreign: null })).toEqual([]);
  });

  it('匯率被清空不會反向清掉已經補好的台幣', () => {
    /* 清空＝算不出匯率＝回空陣列，b 那一筆的 twd_amount 一個字都沒動 */
    expect(backfillRows(rows, noRate)).toEqual([]);
    expect(rows[1].twd_amount).toBe(900);
  });
});


/* ══════════════════════════════════════════════════════════════
   實作-Q-1d　改匯率之後要重算「系統算出來的」那些台幣
   （方向判錯過一次，308500 日圓被存成 1,469,048 台幣；
     改了判定之後那些錯的值不會自己變對）
   ══════════════════════════════════════════════════════════════ */
describe('Q-①d　改匯率時的重算範圍', () => {
  /* 舊匯率是**方向反的**那一組（1 台幣 = 0.21 日圓）——就是出事的那一組 */
  const wrongRate = { cash_rate_twd: 1, cash_rate_foreign: 0.21 };
  const rightRate = { cash_rate_foreign: 1, cash_rate_twd: 0.21 };
  const rows = () => [
    /* ① 系統算的（用錯方向算出來的 1,469,048）→ 要被新匯率重算成 64,785 */
    { id: 'sys', foreign_amount: 308500, twd_amount: Math.round(308500 / 0.21),
      twd_pending: false, exchange_rate: 4.76, twd_from_rate: true },
    /* ② 使用者自己手打的 → **一個欄位都不准動** */
    { id: 'hand', foreign_amount: 308500, twd_amount: 60000,
      twd_pending: false, exchange_rate: 0.194, twd_from_rate: false },
    /* ③ 還沒有台幣 → 要被補算 */
    { id: 'blank', foreign_amount: 5000, twd_amount: null,
      twd_pending: true, exchange_rate: null, twd_from_rate: false },
  ];

  it('① 重算、② 逐欄完全不變、③ 補算', () => {
    const before = rows();
    const out = backfillRows(before, rightRate);
    const ids = out.map(r => r.id);
    expect(ids, '手打的那一筆不該出現在要寫回去的清單裡').toEqual(['sys', 'blank']);

    const sys = out.find(r => r.id === 'sys')!;
    expect(sys.twd_amount).toBe(Math.round(308500 / (1 / 0.21)));   // 64,785
    expect(sys.twd_amount).toBe(64785);
    expect(sys.twd_pending).toBe(false);
    expect(sys.twd_from_rate).toBe(true);

    const blank = out.find(r => r.id === 'blank')!;
    expect(blank.twd_amount).toBe(Math.round(5000 / (1 / 0.21)));   // 1,050
    expect(blank.twd_from_rate).toBe(true);

    /* ② 逐欄比對：沒有被選中，原物件也沒被就地改掉 */
    expect(before.find(r => r.id === 'hand')).toEqual(rows()[1]);
  });

  it('舊匯率（方向反的）本來就會算出 1,469,048——證明對照組挑得出差別', () => {
    const out = backfillRows(rows(), wrongRate);
    expect(out.find(r => r.id === 'sys')!.twd_amount).toBe(1469048);
  });

  it('匯率算不出來時一筆都不動（§2A.4 不追溯）', () => {
    expect(backfillRows(rows(), { cash_rate_twd: null, cash_rate_foreign: null })).toEqual([]);
  });
});

describe('Q-①d　存檔時標記「這個台幣是系統算的」', () => {
  it('只填外幣、由匯率推出來 → twd_from_rate 是 true', () => {
    const { row } = build(form({ forAmt: '5,000' }));
    expect(row.twd_from_rate).toBe(true);
    expect(row.twd_amount).toBe(23810);
  });

  it('使用者自己手打台幣 → twd_from_rate 是 false（改匯率時不准動它）', () => {
    const { row } = build(form({ forAmt: '5,000', twdAmt: '900' }));
    expect(row.twd_from_rate).toBe(false);
    expect(row.twd_amount).toBe(900);
  });

  it('沒有匯率、什麼都算不出來 → false', () => {
    const { row } = build(form({ forAmt: '5,000' }), noRate);
    expect(row.twd_from_rate).toBe(false);
    expect(row.twd_amount).toBeNull();
  });

  it('金額欄帶千分位也要存得進去（Number("308,500") 會回 NaN）', () => {
    const { row } = build(form({ forAmt: '308,500', twdAmt: '64,785' }));
    expect(row.foreign_amount).toBe(308500);
    expect(row.twd_amount).toBe(64785);
    expect(Number.isNaN(row.twd_amount as number)).toBe(false);
  });
});

/* ══════════════════════════════════════════════════════════════
   實作-S-3　備註存出去的形狀
   Rozi：「『記一筆』要多一個備注欄，但這個備注不用列在總行程頁」
   ══════════════════════════════════════════════════════════════ */
describe('S-③　備註', () => {
  it('填了字 → note 就是那串字（前後空白去掉）', () => {
    const { row } = build(form({ note: '  刷玉山卡，之後要對帳  ' }));
    expect(row.note).toBe('刷玉山卡，之後要對帳');
  });

  it('沒填 → **null 不是空字串**', () => {
    /* 空字串會讓「有沒有寫備註」多一個未定義分支——查詢與顯示都得多判一次 */
    expect(build(form()).row.note).toBeNull();
    expect(build(form({ note: '   ' })).row.note).toBeNull();
  });

  it('備註不參與任何計算：加了備註，金額與分帳逐欄不變', () => {
    const a = build(form({ forAmt: '5,000', kind: 'individual', parts: [M[0], M[1]],
                           fillCur: 'FOR', twdAmt: '690', indiv: { [M[0]]: '12000', [M[1]]: '18000' } }));
    const b2 = build(form({ forAmt: '5,000', kind: 'individual', parts: [M[0], M[1]],
                            fillCur: 'FOR', twdAmt: '690', indiv: { [M[0]]: '12000', [M[1]]: '18000' },
                            note: '有備註' }));
    expect({ ...b2.row, note: null }).toEqual({ ...a.row, note: null });
    expect(b2.splitRows).toEqual(a.splitRows);
  });
});

/* ══════════════════════════════════════════════════════════════
   實作-S-4　「記在」的預設日期
   Rozi：「我現在要填寫舊的行程，要自己手動每一筆改日期」
   ══════════════════════════════════════════════════════════════ */
describe('S-④　事後補記時跟著上一筆走', () => {
  const today = new Date().toISOString().slice(0, 10);
  const past = { end_date: '2020-02-22' };
  const future = { end_date: '2099-12-31' };
  const e = (d: string, c: string, del: string | null = null) =>
    ({ expense_date: d, created_at: c, deleted_at: del });

  it('今天在行程期間內 → 今天', () => {
    expect(defaultExpDate({ end_date: future.end_date }, [])).toBe(today);
  });

  it('今天早於出發日 → 今天，**不夾到出發日**（機票這類行前支出該落在「出發前」）', () => {
    expect(defaultExpDate(future, [e('2099-01-01', '2099-01-01T00:00:00Z')])).toBe(today);
  });

  it('事後補記 → **最後建立**的那一筆的日期，不是日期最大的那一筆', () => {
    /* created_at T1<T2<T3，expense_date 故意排成 D3 < D1 < D2。
       用「日期最大」的寫法會回 2020-02-20（D2），那是錯的——
       她照天數順序往下補，回頭補第 1 天之後下一筆又會跳回最後一天。 */
    const rows = [
      e('2020-02-15', '2026-09-07T01:00:00Z'),   // T1 / D1
      e('2020-02-20', '2026-09-07T02:00:00Z'),   // T2 / D2 ← 日期最大
      e('2020-02-14', '2026-09-07T03:00:00Z'),   // T3 / D3 ← 最後建立
    ];
    expect(defaultExpDate(past, rows)).toBe('2020-02-14');
  });

  it('事後補記 ＋ 這趟沒有任何消費 → 回程日', () => {
    expect(defaultExpDate(past, [])).toBe('2020-02-22');
  });

  it('軟刪除的那筆是最後建立的 → 要跳過它', () => {
    const rows = [
      e('2020-02-15', '2026-09-07T01:00:00Z'),
      e('2020-02-18', '2026-09-07T09:00:00Z', '2026-09-07T10:00:00Z'),   // 已刪，不算
    ];
    expect(defaultExpDate(past, rows)).toBe('2020-02-15');
  });

  it('回程日留空（當天來回）→ 今天', () => {
    expect(defaultExpDate({ end_date: null }, [e('2020-01-01', '2026-09-07T01:00:00Z')])).toBe(today);
  });
});

/* ══════════════════════════════════════════════════════════════
   實作-U-1　填的是外幣、但外幣總額空白 → **每個人都算不出台幣**

   production 的「藥局」：台幣 1,140、外幣總額空白、Ziyu 填 12000 韓元、
   Ning 填 40000 韓元 → 改之前 `shares` 直接把 12000／40000 當成台幣，
   那一筆的各人分擔加起來 52,000（灌水 50,860），
   總花費 97,622 而四個成員加起來 148,482——**畫面上沒有一句話說它算錯了**。
   ══════════════════════════════════════════════════════════════ */
describe('U-①　外幣總額空白時不可以把外幣當台幣', () => {
  const each = (o: Partial<FormState> = {}) => form({
    kind: 'individual', fillCur: 'FOR', parts: [...M],
    forAmt: '', twdAmt: '1140',
    indiv: { [M[0]]: '12000', [M[1]]: '40000' }, ...o,
  });

  it('外幣總額空白＋有人沒填 → **每一個參與者**的 shares 都是 null', () => {
    const f = each();
    const c = calc(formToExpense(f, partsOfForm(f)) as never, tripOf(withRate), members);
    expect(c.noAutoReason).toBe('noForeignTotal');
    for (const id of M)
      expect(c.shares[id], `${id} 應該算不出來，實際 ${c.shares[id]}`).toBeNull();
    /* 反向：改之前這裡是 12000／40000（把外幣當台幣） */
    expect(c.shares[M[0]]).not.toBe(12000);
    expect(c.shares[M[1]]).not.toBe(40000);
  });

  it('存出去的 split_amount 也跟著是 null、split_pending 是 true', () => {
    const { splitRows } = build(each());
    for (const s of splitRows) {
      expect(s.split_amount).toBeNull();
      expect(s.split_pending).toBe(true);
    }
  });

  it('外幣總額**有填**時照常比例回推（§2.2），這一條沒有被弄壞', () => {
    const f = each({ forAmt: '52,000' });
    const c = calc(formToExpense(f, partsOfForm(f)) as never, tripOf(withRate), members);
    expect(c.noAutoReason).toBeNull();
    /* 1140 × 12000/52000 = 263；1140 × 40000/52000 = 877 */
    expect(c.shares[M[0]]).toBe(263);
    expect(c.shares[M[1]]).toBe(877);
    /* 差額歸付款人：加起來要等於整筆台幣 */
    const sum = M.map(id => c.shares[id] ?? 0).reduce((a, x) => a + x, 0);
    expect(sum).toBe(1140);
  });

  it('填台幣的「各自付各的」完全不受影響（反向）', () => {
    const f = form({ kind: 'individual', fillCur: 'TWD', parts: [M[0], M[1]],
                     twdAmt: '690', indiv: { [M[0]]: '276', [M[1]]: '414' } });
    const c = calc(formToExpense(f, partsOfForm(f)) as never, tripOf(withRate), members);
    expect(c.shares[M[0]]).toBe(276);
    expect(c.shares[M[1]]).toBe(414);
  });
});

/* 🔴 修-12　存檔路徑：游標還在欄位裡（沒觸發離開）就按存檔，也要先四捨五入。
   斷言的是**送出去的 row**，不是畫面。 */
describe('修-12　整數欄打小數點，存進去的是四捨五入後的整數', () => {
  it('台幣 150.5 → twd_amount 151（不是 1505、不是 150.5）', () => {
    const { row } = build(form({ twdAmt: '150.5' }), noRate);
    expect(row.twd_amount).toBe(151);
  });
  it('台幣 150.4 → 150；150. → 150；1,234.56 → 1235', () => {
    expect(build(form({ twdAmt: '150.4' }), noRate).row.twd_amount).toBe(150);
    expect(build(form({ twdAmt: '150.' }), noRate).row.twd_amount).toBe(150);
    expect(build(form({ twdAmt: '1,234.56' }), noRate).row.twd_amount).toBe(1235);
  });
  it('韓元外幣 20000.6 → foreign_amount 20001', () => {
    expect(build(form({ forAmt: '20000.6' }), noRate).row.foreign_amount).toBe(20001);
  });
  it('各自金額用台幣填 300.5 → split_amount 301', () => {
    const { splitRows } = build(form({ kind: 'individual', twdAmt: '901', fillCur: 'TWD',
      indiv: { [M[0]]: '300.5', [M[1]]: '300', [M[2]]: '300' } }), noRate);
    expect(splitRows.find(r => r.member_id === M[0])!.split_amount).toBe(301);
  });
  it('兩位小數的外幣（美元）不受影響：12.34 照存', () => {
    const t = { ...tripOf(noRate), currency: 'USD' } as TripWithMembers;
    const { row } = buildRows(form({ forAmt: '12.34' }), t, members, { tripId: 't1' });
    expect(row.foreign_amount).toBe(12.34);
  });
});

/* 連續記帳模擬（2026-12-29）抓到的：打開舊帳再存，金額會被改掉 */
describe('打開存著的帳再存一次', () => {
  /** 存進去 → 讀出來 → 打開表單 → 改一點 → 再存 */
  const reopen = (o: Partial<FormState>, change: Partial<FormState> = {}, r: typeof withRate | typeof noRate = withRate, then = r) => {
    const a = build(form(o), r);
    const saved = { ...a.row, expense_splits: a.splitRows } as never;
    const f = fromExpense(saved, members, tripOf(then), 'KRW');
    return { a: a.row, f, b: build({ ...f, ...change }, then).row };
  };
  const money = (x: Record<string, unknown>) => [x.foreign_amount, x.twd_amount, x.twd_from_rate, x.twd_pending];

  it.each([
    ['手打台幣', { twdAmt: '900' }], ['兩邊都填', { forAmt: '5,000', twdAmt: '900' }], ['只填外幣', { forAmt: '5,000' }],
    ['贊助・台幣', { twdAmt: '300', sponsor: true }], ['贊助・外幣', { forAmt: '5,000', sponsor: true }],
    ['都沒填', {}],
    ['各付各的・外幣、沒填總額', { kind: 'individual', fillCur: 'FOR', indiv: { m0: '1,000', m1: '2,000', m2: '3,000' }, twdAmt: '900' }],
  ] as [string, Partial<FormState>][])('%s：只改備註，金額一毛都不變', (_, o) => {
    const { a, b } = reopen(o, { note: '補一句' });
    expect(money(b)).toEqual(money(a));
  });

  it('贊助打開是正數，存回去還是負的', () => {
    const { f, b } = reopen({ twdAmt: '300', sponsor: true });
    expect(f.twdAmt).toBe('300');
    expect(b.twd_amount).toBe(-300);
  });

  it('台幣是系統換算的：改外幣，台幣跟著變', () => {
    const { b } = reopen({ forAmt: '5,000' }, { forAmt: '10,000' });
    expect(money(b)).toEqual([10000, 47619, true, false]);
  });

  it('台幣是自己打的：改外幣，台幣不動', () => {
    expect(money(reopen({ forAmt: '5,000', twdAmt: '900' }, { forAmt: '10,000' }).b)).toEqual([10000, 900, false, false]);
  });

  it('匯率後來清掉了：照存著的金額，不變成還沒填', () => {
    const { b } = reopen({ forAmt: '5,000' }, { note: '補一句' }, withRate, noRate);
    expect(money(b).slice(0, 2)).toEqual([5000, 23810]);
    expect(b.twd_pending).toBe(false);
  });
});
