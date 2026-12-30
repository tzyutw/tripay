/* 正卡每一筆該記在哪裡。帳單、人名、店名、金額都是編的（跟原型同一份）。 */
import { describe, it, expect } from 'vitest';
import { parseText } from '@/lib/billImport/engine';
import { sumOf, toImport, type ImportRow } from '@/lib/billImport/plan';
import type { Statement } from '@/lib/cards';
import type { HEntry, Household } from '@/lib/household/types';
import type { Card } from '@/types/database';
import { already, billDate, bookDate, foreignOf, guess, isPay, partOf, peelPays, planPrimary, primarySection, shopOf, takenByPrimary, titleOf, type Answers, type PrimaryCtx, type PrimaryRow, type RowPick, type TripBook } from './match';
import { primaryPayload } from './api';

const NOV = `10/16 10/18 晴天超市－大安店 1,286 3821
10/18 10/20 雲朵咖啡 165 3821
10/20 10/23 ＭＯＯＮ線上購物 2,380 3821
10/21 10/24 OSAKA METRO JPY 3,000 640 3821
10/22 10/25 DOTONBORI RAMEN JPY 8,400 1,789 3821
10/23 10/26 SUN DRUG JPY 12,600 2,684 3821
10/24 10/27 AIRPORT GIFT JPY 5,400 1,150 3821
10/28 11/01 ＭＯＯＮ線上購物退款 -680 3821
10/30 10/30 自動轉帳繳款 -9,870 3821
09/10 11/12 大象電器分期 03/12 1,500 3821
10/03 11/12 星光健身年約分期 02/06 1,000 3821
11/05 11/07 木木家居 1,580 3821
11/06 11/08 暖暖燈具 650 3821
11/10 11/11 雲朵咖啡 150 3821
11/12 11/13 晴天超市－大安店 320 3821
11/13 11/15 青山水電費 2,140 3821
11/14 11/15 ＹＵＮＧ ＳＨＥＮＧ ＴＲＡＤＩＮＧ 880 3821
正卡本期消費 17,634`;
const CARDS = [{ id: 'main', last4: '3821', parent_card_id: null, holder_person_id: 'p1' }, { id: 'sub', last4: '5521', parent_card_id: 'main', holder_person_id: 'p2' }] as unknown as Card[];
const read = (t: string) => peelPays(primarySection(toImport(parseText(t), CARDS, 'main'))!);
const entry = (id: string, d: string, title: string, amount: number, x: { with?: number; kind?: 'in'; payer?: string; scope?: 'home'; category?: string } = {}): HEntry => ({
  id, kind: x.kind ?? 'out', entry_date: d, category: x.category ?? '其他', category_emoji: '📦', title, amount, payer_member_id: x.payer ?? 'me', split_mode: x.with ? 'split' : 'self', created_by: 'u', created_at: d, updated_at: d,
  household_shares: [{ member_id: 'me', amount: amount - (x.with ?? 0), fixed: false, repaid: 0, waived: 0, scope: x.scope ?? 'personal' }, ...(x.with ? [{ member_id: 'mei', amount: x.with, fixed: false, repaid: 0, waived: 0, scope: 'home' as const }] : [])],
});
const exp = (id: string, d: string, title: string, f: number | null, w: number | null, payer = 'o1', x = {}) => ({ id, expense_date: d, title, foreign_amount: f, twd_amount: w, payer_member_id: payer, deleted_at: null, is_sponsor: false, payment_method: 'credit_card', payment_label: null, individual_member_id: null, card_id: null, ...x });
const trip = (x = {}) => ({ id: 'osaka', owner_id: 'u', name: '大阪賞楓', currency: 'JPY', start_date: '2026-10-21', end_date: '2026-10-25', status: 'active', owner_member_id: 'o1', cash_rate_twd: null, cash_rate_foreign: null,
  trip_members: [{ id: 'o1', name: '小安', user_id: null }, { id: 'o2', name: '小美', user_id: null }],
  expenses: [exp('ramen', '2026-10-22', '道頓堀晚餐', 8400, 1789), exp('drug', '2026-10-23', '藥妝', 12600, null, 'o1', { expense_proxy_items: [{ expense_proxy_names: { name: '阿華👨‍👩‍👧' } }] }), exp('bus', '2026-10-21', '機場巴士', 3000, 640, 'o2')], ...x }) as unknown as TripBook;
const st = (x = {}) => ({ id: 'st', card_id: 'main', name: '11 月帳單', end_date: '2026-11-15', trip_members: [{ id: 's1', name: '小安' }, { id: 's2', name: '小美' }],
  expenses: [exp('lamp', '2026-11-06', '檯燈', null, 650, 's1', { card_id: 'sub', individual_member_id: 's2' })], ...x }) as unknown as Statement;
const DAILY = [entry('washer', '2026-09-10', '洗衣機', 18000), entry('market', '2026-10-16', '超市買菜', 1286, { with: 643 }), entry('coffee', '2026-10-18', '咖啡', 165), entry('box', '2026-11-05', '收納箱', 980), entry('pillow', '2026-11-05', '枕頭套', 600), entry('lunch', '2026-11-10', '午餐', 320)];
const ctx = (x: Partial<PrimaryCtx> = {}, entries = DAILY): PrimaryCtx => ({ ym: '2026-11', cardId: 'main', trips: [trip()], sts: [st()], past: [], claimed: new Set(),
  H: { me: 'me', owner: 'me', members: [{ id: 'me', name: '小安', user_id: 'u' }, { id: 'mei', name: '小美', user_id: null }], entries, settlements: [], dues: null, categories: [] } as unknown as Household, ...x });
const NONE: Answers = { said: new Map(), side: {}, picks: {} };
const of = (rows: ImportRow[], s: string) => rows.find(r => r.name.includes(s))!;
/** 一直回答到沒有題目；no＝這幾筆說不是 */
function answer(rows: ImportRow[], c: PrimaryCtx, no: string[] = [], a = NONE) {
  const said = new Map(a.said); let asked = 0;
  for (;;) {
    const p = planPrimary(rows, c, { ...a, said });
    if (!p.ask.length) return { p, said, asked };
    asked += p.ask.length;
    for (const r of p.ask) { const t = p.twins.get(r.id)!; said.set(t.key, !no.some(x => t.refs.includes(x))); }
  }
}
const kinds = (p: ReturnType<typeof planPrimary>) => Object.fromEntries(p.decided.map(d => [titleOf(d.r.name), d.kind]));
const save = (p: ReturnType<typeof planPrimary>, pays: ImportRow[], c = ctx()) => primaryPayload(p.decided, pays, { ym: c.ym, cardId: c.cardId, past: c.past, saveId: 's' });
/** 存下來之後再讀回來的樣子 */
const stored = (pay: ReturnType<typeof save>): PrimaryRow[] => pay.rows.map(r => ({ ...r, card_id: pay.card_id, ym: pay.ym, refs: r.entry ? [r.entry.id] : r.add ? [r.add.id] : r.refs, added: Boolean(r.add), filled: r.fill }));

describe('讀懂帳單上的一筆', () => {
  it('外幣、第幾期、繳款、店名', () => {
    expect(foreignOf('DOTONBORI RAMEN JPY 8,400')).toEqual({ cur: 'JPY', amt: 8400, text: '¥ 8,400' });
    expect(foreignOf('雲朵咖啡')).toBeNull(); expect(foreignOf('X USD 0')).toBeNull();
    for (const n of ['大象電器分期 03/12', '大象電器分期03/12', '大象電器分期第3期/共12期', '大象電器分期(3/12)']) expect(partOf(n)).toEqual({ name: '大象電器分期', n: 3, of: 12 });
    expect(partOf('大象電器分期 13/12')).toBeNull(); expect(partOf('捷運 03/12')).toBeNull();
    expect(isPay({ name: '自動轉帳繳款', amt: -1 })).toBe(true); expect(isPay({ name: 'ＭＯＯＮ退款', amt: -1 })).toBe(false); expect(isPay({ name: '電信繳費', amt: 499 })).toBe(false);
    expect([shopOf('晴天超市－大安店'), shopOf('MOON線上購物退款'), shopOf('大象電器分期 04/12')]).toEqual(['晴天超市', 'MOON線上購物', '大象電器分期']);
    expect(titleOf(' JPY 300')).toBe('沒讀到店名');
  });
  it('分期：記在入帳那個月；消費日每一期都推回同一天，超過一年也一樣', () => {
    const r = (n: number, of: number, post: string) => ({ id: 0, t: 'row' as const, date: '9/10', post, name: `大象電器分期 ${n}/${of}`, amt: 1500, last4: '' });
    expect([billDate(r(3, 12, '11/12'), '2026-11'), bookDate(r(3, 12, '11/12'), '2026-11')]).toEqual(['2026-09-10', '2026-11-12']);
    /* 24 期：從第 1 期到最後一期 */
    for (let n = 1; n <= 24; n++) { const t = 2025 * 12 + 9 + n - 1, ym = `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; expect([n, billDate(r(n, 24, '1/1'), ym)]).toEqual([n, '2025-09-10']); }
    const plain = { ...r(3, 12, '1/3'), name: '超市', date: '12/28' }; expect([billDate(plain, '2027-01'), bookDate(plain, '2027-01')]).toEqual(['2026-12-28', '2026-12-28']);
  });
  it('繳款拿出來；小計有沒有把它算進去都對得上', () => {
    const a = read(NOV); expect([a.pays.length, a.sec.rows.length, a.sec.sub, sumOf(a.sec)]).toEqual([1, 16, 17634, 17634]);
    const b = read(NOV.replace('17,634', '7,764')); expect([b.sec.sub, sumOf(b.sec)]).toEqual([17634, 17634]);
    const c = read(NOV.replace('17,634', '9,999')); expect(c.sec.sub).toBe(9999);       // 真的對不上的不遮掩
  });
});

describe('11 月這份帳單', () => {
  const { sec, pays } = read(NOV), rows = sec.rows;
  it('像同一筆的都問，同一天同金額先選好；每一種的說法', () => {
    const p = planPrimary(rows, ctx(), NONE), t = (s: string) => p.twins.get(of(rows, s).id)!;
    expect(p.ask.map(r => titleOf(r.name)).sort()).toEqual(['晴天超市-大安店', '雲朵咖啡', 'DOTONBORI RAMEN', 'SUN DRUG', '大象電器分期 03/12', '木木家居', '暖暖燈具', '晴天超市-大安店'].sort());
    expect(p.ask.filter(r => p.twins.get(r.id)!.sure).map(r => p.twins.get(r.id)!.refs[0]).sort()).toEqual(['coffee', 'drug', 'market', 'ramen']);
    expect(t('晴天超市').line).toContain('跟小美一起的');
    expect([t('木木家居').refs, t('木木家居').sure]).toEqual([['box', 'pillow'], false]);
    expect([t('SUN DRUG').fill, t('SUN DRUG').line.includes('幫阿華👨‍👩‍👧代購的')]).toEqual([2684, true]);
    expect(t('DOTONBORI').fill).toBeUndefined();
    expect(t('大象電器').plan).toBe('大象電器分期|12|2026-09-10');
    expect([t('暖暖燈具').kind, t('暖暖燈具').line.includes('算小美刷的')]).toEqual(['bill', true]);
  });
  it('別人付的那筆巴士不算同一筆；行程裡沒有的列出來問', () => {
    const p = planPrimary(rows, ctx(), NONE);
    expect([...p.missed.keys()].map(i => titleOf(rows.find(r => r.id === i)!.name))).toEqual(['OSAKA METRO', 'AIRPORT GIFT']);
  });
  it('全部答完：每一筆都有去處，加起來等於帳單小計；送出去的形狀', () => {
    const side = { [of(rows, 'METRO').id]: 'split' as const, [of(rows, 'GIFT').id]: 'mine' as const }, yung = of(rows, 'ＹＵＮＧ') ?? of(rows, 'YUNG');
    const picks: Record<number, RowPick> = { [of(rows, '青山').id]: { title: 'x', category: null, emoji: '', scope: 'home', off: true } };
    const { p } = answer(rows, ctx(), ['lunch'], { ...NONE, side, picks }), S = save(p, pays);
    const by = (k: string) => S.rows.filter(r => r.kind === k).reduce((a, r) => a + r.amount, 0);
    expect(['daily', 'had', 'trip', 'bill', 'skip', 'pay'].map(by)).toEqual([4050, 4531, 6263, 650, 2140, -9870]);
    expect(4050 + 4531 + 6263 + 650 + 2140).toBe(17634);
    expect(S.rows.filter(r => r.entry).length).toBe(S.rows.filter(r => r.kind === 'daily').length);
    expect(S.rows.find(r => r.raw.includes('退款'))).toMatchObject({ kind: 'daily', amount: -680, book_date: '2026-10-28' });
    expect(S.rows.find(r => r.raw.includes('星光'))).toMatchObject({ kind: 'daily', book_date: '2026-11-12', bill_date: '2026-10-03' });
    expect(S.rows.find(r => r.raw.includes('METRO'))!.add).toMatchObject({ side: 'split', foreign: 3000 });
    expect(S.rows.find(r => r.raw.includes('SUN DRUG'))).toMatchObject({ kind: 'trip', refs: ['drug'], fill: true, amount: 2684 });
    expect(p.decided.find(d => d.r.id === yung.id)!.pick.category).toBeNull();
    expect(new Set(S.rows.map(r => r.id)).size).toBe(S.rows.length);
  });
  it('同一份再匯：0 筆新的。照片讀出來店名差幾個字也一樣', () => {
    const c0 = ctx(), { p } = answer(rows, c0), past = stored(save(p, pays));
    expect(planPrimary(rows, ctx({ past }), NONE).decided).toEqual([]);
    expect(save(planPrimary(rows, ctx({ past }), NONE), pays, ctx({ past })).rows).toEqual([]);                    // 繳款那列也不再存一次
    const blur = rows.map(r => ({ ...r, name: r.name.replace('雲朵', '雲朶').replace('家居', '家屆') }));
    const b = planPrimary(blur, ctx({ past }), NONE);
    expect([b.decided.length, b.ask.length, b.ask.every(r => b.twins.get(r.id)!.kind === 'seen' && b.twins.get(r.id)!.sure)]).toEqual([0, 3, true]);
    expect(answer(blur, ctx({ past })).p.decided).toEqual([]);
    /* 選錯月份再匯一次 */
    expect(already(rows, { ym: '2026-12', cardId: 'main', past }).size).toBe(rows.length);
  });
  it('先匯一半、再匯整份：只多沒記過的；同一天同店同金額買兩次的，兩筆都在', () => {
    const two = read('10/19 10/22 早餐店 85 3821\n10/19 10/22 早餐店 85 3821\n正卡本期消費 170').sec.rows, c = ctx({}, []);
    const past = stored(save(planPrimary(two.slice(0, 1), c, NONE), [], c));
    expect(planPrimary(two, ctx({ past }, []), NONE).decided).toHaveLength(1);
    expect(planPrimary(two, c, NONE).decided.map(d => d.kind)).toEqual(['daily', 'daily']);
  });
  it('下個月第 4 期：認過整筆的不再問；當初那筆刪掉了就重新來過', () => {
    const past = stored(save(answer(rows, ctx()).p, pays)), dec = read('09/10 12/12 大象電器分期 04/12 1,500 3821\n正卡本期消費 1,500').sec.rows;
    const p = planPrimary(dec, ctx({ ym: '2026-12', past }), NONE);
    expect([p.ask.length, p.decided[0].kind, p.decided[0].plan!.refs]).toEqual([0, 'had', ['washer']]);
    expect(kinds(planPrimary(dec, ctx({ ym: '2026-12', past }, DAILY.filter(e => e.id !== 'washer')), NONE))).toEqual({ '大象電器分期 04/12': 'daily' });
    expect(takenByPrimary(past).has('coffee')).toBe(true); expect(takenByPrimary(past).has('lamp')).toBe(false);
  });
});

describe('比對的邊界', () => {
  const one = (t: string) => read(`${t}\n正卡本期消費 ${t.split(' ').at(-2)}`).sec.rows;
  const twin = (t: string, c: PrimaryCtx, said = new Map<string, boolean>()) => { const r = one(t); return planPrimary(r, c, { ...NONE, said }).twins.get(r[0].id); };
  it('差 3 天問、差 4 天不問；別人付的不問；已經被附卡對走的不問', () => {
    const c = (d: string, x = {}) => ctx({ trips: [], sts: [] }, [entry('a', d, '晚餐', 500, x)]);
    expect(twin('11/05 11/06 餐廳 500 3821', c('2026-11-08'))?.sure).toBe(false); expect(twin('11/05 11/06 餐廳 500 3821', c('2026-11-09'))).toBeUndefined();
    expect(twin('11/05 11/06 餐廳 500 3821', c('2026-11-05', { payer: 'mei' }))).toBeUndefined();
    expect(twin('11/05 11/06 餐廳 500 3821', { ...c('2026-11-05'), claimed: new Set(['a']) })).toBeUndefined();
  });
  it('說不是，換下一筆來問；兩筆帳單搶同一筆日常，只有一筆認得到', () => {
    const c = ctx({ trips: [], sts: [] }, [entry('a', '2026-11-05', '晚餐', 500), entry('b', '2026-11-06', '宵夜', 500)]), r = one('11/05 11/06 餐廳 500 3821');
    expect(twin('11/05 11/06 餐廳 500 3821', c)?.refs).toEqual(['a']);
    expect(twin('11/05 11/06 餐廳 500 3821', c, new Map([[`${r[0].id}|a`, false]]))?.refs).toEqual(['b']);
    const two = read('11/05 11/06 餐廳 500 3821\n11/05 11/06 餐廳 500 3821\n正卡本期消費 1,000').sec.rows, p = planPrimary(two, ctx({ trips: [], sts: [] }, [entry('a', '2026-11-05', '晚餐', 500)]), NONE);
    expect(p.decided.map(d => d.kind).sort()).toEqual(['daily', 'had']);
  });
  it('退款對日常的收入；不會對到同金額的支出', () => {
    expect(twin('11/05 11/06 MOON退款 -500 3821', ctx({ trips: [], sts: [] }, [entry('a', '2026-11-05', '退錢', 500, { kind: 'in' })]))?.kind).toBe('had');
    expect(twin('11/05 11/06 MOON退款 -500 3821', ctx({ trips: [], sts: [] }, [entry('a', '2026-11-05', '鞋子', 500)]))).toBeUndefined();
  });
  it('帳單沒印外幣：台幣差 8% 內才問，不先幫忙選；台幣沒填就用行程匯率估', () => {
    expect(twin('10/22 10/25 DOTONBORI 1,900 3821', ctx())).toMatchObject({ refs: ['ramen'], sure: false });
    expect(twin('10/22 10/25 DOTONBORI 2,100 3821', ctx())).toBeUndefined();
    expect(twin('10/23 10/25 SUNDRUG 2,684 3821', ctx())).toBeUndefined();
    expect(twin('10/23 10/25 SUNDRUG 2,684 3821', ctx({ trips: [trip({ cash_rate_twd: 2150, cash_rate_foreign: 10000 })] }))).toMatchObject({ refs: ['drug'], fill: 2684, sure: false });
  });
  it('外幣不同幣別、不同金額都不算同一筆', () => {
    expect(twin('10/22 10/25 RAMEN KRW 8,400 200 3821', ctx())).toBeUndefined(); expect(twin('10/22 10/25 RAMEN JPY 8,401 1,789 3821', ctx())).toBeUndefined();
  });
  it('行程那筆寫付現：問，但不先選好', () => {
    const t = trip(); t.expenses[0].payment_method = 'cash' as never; expect(twin('10/22 10/25 RAMEN JPY 8,400 1,789 3821', ctx({ trips: [t] }))?.sure).toBe(false);
  });
  it('結算過的行程：照樣認得出同一筆，但不補台幣、也不補新的進去', () => {
    const c = ctx({ trips: [trip({ status: 'settled' })] }), r = read(NOV).sec.rows, p = planPrimary(r, c, NONE);
    expect(p.twins.get(of(r, 'SUN DRUG').id)).toMatchObject({ kind: 'trip' }); expect(p.twins.get(of(r, 'SUN DRUG').id)!.fill).toBeUndefined(); expect(p.missed.size).toBe(0);
  });
  it('別人開、我加入的行程：我付的認得出來，但不能補', () => {
    const t = trip({ owner_id: 'other', owner_member_id: 'o2' }); t.trip_members[0].user_id = 'u';
    const r = read(NOV).sec.rows, p = planPrimary(r, ctx({ trips: [t] }), NONE);
    expect(p.twins.get(of(r, 'RAMEN').id)?.refs).toEqual(['ramen']); expect(p.twins.get(of(r, 'SUN DRUG').id)!.fill).toBeUndefined(); expect(p.missed.size).toBe(0);
  });
  it('帳單頁手動記過、也是正卡刷的家具：同一天先選好；別張卡的帳單不比', () => {
    const own = st({ expenses: [exp('sofa', '2026-11-05', '家具', null, 2400, 's1', { card_id: 'main' })] });
    expect(twin('11/05 11/06 木木家居 2,400 3821', ctx({ sts: [own] }, []))).toMatchObject({ kind: 'bill', refs: ['sofa'], sure: true });
    expect(twin('11/05 11/06 木木家居 2,400 3821', ctx({ sts: [{ ...own, card_id: 'x' } as Statement] }, []))).toBeUndefined();
  });
  it('0 元的不記；沒有回程日的行程只看出發那天', () => {
    expect(planPrimary(one('11/05 11/06 回饋 0 3821'), ctx({}, []), NONE).decided[0].kind).toBe('skip');
    const t = [trip({ end_date: null, expenses: [] })];
    expect(planPrimary(one('10/21 10/24 METRO JPY 3,000 640 3821'), ctx({ trips: t }), NONE).missed.size).toBe(1);
    expect(planPrimary(one('10/22 10/24 METRO JPY 3,000 640 3821'), ctx({ trips: t }), NONE).missed.size).toBe(0);
  });
});

describe('不會漏記、也不會重複記（審查 2026-12-30 找到的）', () => {
  const rowsOf = (...t: string[]) => read(`${t.join('\n')}\n正卡本期消費 1`).sec.rows;
  const bare = (x: Partial<PrimaryCtx> = {}, E: HEntry[] = []) => ctx({ trips: [], sts: [], ...x }, E);
  const after = (ym: string, c: PrimaryCtx, ...t: string[]) => stored(save(answer(rowsOf(...t), { ...c, ym }).p, [], { ...c, ym }));
  it('同一天加值兩次、分在兩期帳單：第二筆照記', () => {
    const past = after('2026-11', bare(), '11/14 11/15 悠遊卡加值 500 3821');
    const p = planPrimary(rowsOf('11/14 11/17 悠遊卡加值 500 3821'), bare({ ym: '2026-12', past }), NONE);
    expect([p.before.size, p.ask.length, p.decided[0].kind]).toEqual([0, 0, 'daily']);
  });
  it('分期沒印第幾期：每個月都記，記在入帳日；帳單只印一個日期就問、不先選好', () => {
    const past = after('2026-11', bare(), '09/10 11/12 大象電器分期 1,500 3821'), p = planPrimary(rowsOf('09/10 12/12 大象電器分期 1,500 3821'), bare({ ym: '2026-12', past }), NONE);
    expect(save(p, [], bare({ ym: '2026-12' })).rows[0]).toMatchObject({ kind: 'daily', book_date: '2026-12-12' });
    const one = after('2026-11', bare(), '09/10 大象電器分期 1,500 3821'), q = planPrimary(rowsOf('09/10 大象電器分期 1,500 3821'), bare({ ym: '2026-12', past: one }), NONE);
    expect([q.ask.length, [...q.twins.values()][0]]).toMatchObject([1, { kind: 'seen', sure: false }]);
    /* 印了第幾期的，下一期不問 */
    const n3 = after('2026-11', bare(), '09/10 大象電器分期 03/12 1,500 3821'); expect(planPrimary(rowsOf('09/10 大象電器分期 04/12 1,500 3821'), bare({ ym: '2026-12', past: n3 }), NONE).ask).toEqual([]);
  });
  it('同一天同金額、店名完全不同：問，不先選好；說不是就記', () => {
    const past = after('2026-11', bare(), '11/03 11/04 甲咖啡 100 3821'), r = rowsOf('11/03 11/04 甲咖啡 100 3821', '11/03 11/04 乙書店 100 3821'), only = r.slice(1);
    expect(planPrimary(r, bare({ past }), NONE).decided.map(d => d.r.name)).toEqual(['乙書店']);       // 甲咖啡已經抵掉，不用問
    const p = planPrimary(only, bare({ past }), NONE), t = p.twins.get(only[0].id)!;
    expect([p.ask.length, t.kind, t.sure]).toEqual([1, 'seen', false]);
    expect(planPrimary(only, bare({ past }), { ...NONE, said: new Map([[t.key, false]]) }).decided.map(d => d.kind)).toEqual(['daily']);
  });
  it('分期：行程、帳單記過整筆的也問；當期自己記過的也問', () => {
    const t = trip({ expenses: [exp('tv', '2026-11-03', '電視', null, 30000)] }), s = st({ expenses: [exp('tv2', '2026-11-03', '電視', null, 30000, 's1', { card_id: 'main' })] }), r = '11/03 11/12 大象電器分期 01/06 5,000 3821';
    for (const [c, id] of [[bare({ trips: [t] }), 'tv'], [bare({ sts: [s] }), 'tv2']] as const) {
      const p = answer(rowsOf(r), c).p; expect(p.decided[0].twin).toMatchObject({ refs: [id], plan: '大象電器分期|6|2026-11-03' });
      const past = stored(save(p, [], c)), q = planPrimary(rowsOf('11/03 12/12 大象電器分期 02/06 5,000 3821'), { ...c, ym: '2026-12', past }, NONE);
      expect([q.ask.length, q.decided[0].kind, q.decided[0].plan?.refs]).toEqual([0, p.decided[0].kind, [id]]);
    }
    expect(planPrimary(rowsOf('09/10 11/12 大象電器分期 03/12 1,500 3821'), bare({}, [entry('m', '2026-11-12', '洗衣機第三期', 1500)]), NONE).ask).toHaveLength(1);
    expect(planPrimary(rowsOf('09/10 11/12 大象電器分期 1,500 3821'), bare({}, [entry('w', '2026-09-10', '洗衣機', 18000)]), NONE).ask).toHaveLength(1);
  });
  it('對照不見了、日常還在（刪卡重建）：每一筆都認得，含分期、退款、後來改成別人付的', () => {
    const t = ['10/20 10/23 MOON購物 2,380 3821', '10/28 11/01 MOON購物退款 -680 3821', '10/03 11/12 星光健身年約分期 02/06 1,000 3821', '11/08 11/10 森林書局 560 3821'], pay = save(planPrimary(rowsOf(...t), bare(), NONE), [], bare());
    const E = pay.rows.map(r => ({ ...entry(r.entry!.id, r.book_date, r.title, r.amount, r.title === '森林書局' ? { payer: 'mei' } : {}), source: 'card_import' }));
    const p = answer(rowsOf(...t), bare({}, E)).p; expect([p.ask.length, p.decided.map(d => d.kind)]).toEqual([0, ['had', 'had', 'had', 'had']]);
  });
  it('同一天買兩台、日常只整筆記過一台：每一期都是一筆抵、一筆記', () => {
    const E = [entry('w', '2026-09-10', '洗衣機', 18000)], r = (n: string, d: string) => Array(2).fill(`09/10 ${d} 大象電器分期 ${n}/12 1,500 3821`) as string[];
    const past = after('2026-11', bare({}, E), ...r('03', '11/12')); expect(past.map(p => p.kind).sort()).toEqual(['daily', 'had']);
    const p = planPrimary(rowsOf(...r('04', '12/12')), bare({ ym: '2026-12', past }, E), NONE); expect([p.ask.length, p.decided.map(d => d.kind).sort()]).toEqual([0, ['daily', 'had']]);
    /* 第 4 期先匯一張截圖，再匯整份：洗衣機不能再抵一次 */
    const half = after('2026-12', bare({ past }, E), r('04', '12/12')[0]); expect(planPrimary(rowsOf(...r('04', '12/12')), bare({ ym: '2026-12', past: [...past, ...half] }, E), NONE).decided.map(d => d.kind)).toEqual(['daily']);
  });
  it('同店同日、金額不同的兩台：下一期順序對調、只剩另一台、零頭那期，都不會抵錯', () => {
    const E = [entry('w', '2026-09-10', '洗衣機', 18000)], r = (n: string, d: string, amt: string) => `09/10 ${d} 大象電器分期${n} ${amt} 3821`;
    const by = (p: ReturnType<typeof planPrimary>) => [p.ask.length, ...p.decided.map(d => [d.r.amt, d.kind])];
    for (const [a, b] of [[' 03/12', ' 04/12'], ['', '']]) {                                    // 有印、沒印第幾期
      const past = after('2026-11', bare({}, E), r(a, '11/12', '1,500'), r(a, '11/12', '2,100')), next = (...t: string[]) => planPrimary(rowsOf(...t), bare({ ym: '2026-12', past }, E), NONE);
      expect(past.map(p => [p.amount, p.kind])).toEqual([[1500, 'had'], [2100, 'daily']]);
      expect(by(next(r(b, '12/12', '2,100'), r(b, '12/12', '1,500')))).toEqual([0, [2100, 'daily'], [1500, 'had']]);
      expect(by(next(r(b, '12/12', '2,100')))).toEqual([0, [2100, 'daily']]);
      expect(by(next(r(b, '12/12', '1,508'), r(b, '12/12', '1,501')))).toEqual([0, [1508, 'daily'], [1501, 'had']]);      // 差幾元：配最接近的
    }
  });
  it('除不盡的零頭在第一期或最後一期：3,000～29,900 每一種整筆都會問；中間期一樣會問；差太多不問', () => {
    const miss: string[] = []; let n = 0;
    for (const of of [3, 6, 9, 12, 24]) for (let w = 3000; w < 30000; w += 700) for (const k of [1, 2, of]) for (const last of [false, true]) {
      const base = Math.floor(w / of), amt = k === (last ? of : 1) ? w - base * (of - 1) : base, no = String(k).padStart(2, '0');
      const m = 8 + k, mm = String(m % 12 + 1).padStart(2, '0'), ym = `${2026 + Math.floor(m / 12)}-${mm}`;                    // 9/10 刷，第 1 期在 10 月帳單
      for (const name of [`大象電器分期 ${no}/${of}`, ...(k < 3 ? ['大象電器分期'] : [])]) { n++; if (planPrimary(rowsOf(`09/10 ${mm}/12 ${name} ${amt} 3821`), bare({ ym }, [entry('w', '2026-09-10', '洗衣機', w)]), NONE).ask.length !== 1) miss.push(`${w}/${of} ${name} ${amt}`); }
    }
    expect([n > 1900, miss]).toEqual([true, []]);
    expect(planPrimary(rowsOf('09/10 10/12 大象電器分期 02/06 1,700 3821'), bare({ ym: '2026-10' }, [entry('w', '2026-09-10', '洗衣機', 10000)]), NONE).ask).toEqual([]);
    /* 第一期認過，第二期不再問也不多記 */
    const E = [entry('w', '2026-09-10', '洗衣機', 10000)], past = after('2026-10', bare({}, E), '09/10 10/12 大象電器分期 01/06 1,670 3821'), q = planPrimary(rowsOf('09/10 11/12 大象電器分期 02/06 1,666 3821'), bare({ past }, E), NONE);
    expect([past[0].kind, q.ask.length, q.decided[0].kind]).toEqual(['had', 0, 'had']);
  });
  it('同一天兩台都整筆記過：每一期問到的是金額最接近的那台', () => {
    const E = [entry('a', '2026-09-10', '洗衣機', 18100), entry('b', '2026-09-10', '冰箱', 18000)], p = planPrimary(rowsOf('09/10 10/12 大象電器分期 01/12 1,500 3821'), bare({ ym: '2026-10' }, E), NONE);
    expect([...p.twins.values()][0].refs).toEqual(['b']);
  });
  it('沒印第幾期、付到隔年：問一次，認了之後不再問；整筆刪掉就不拿來問', () => {
    const E = [entry('w', '2026-09-10', '洗衣機', 24000)], one = after('2026-10', bare({}, E), '09/10 10/12 大象電器分期 1,000 3821'); expect(one[0].kind).toBe('had');
    const r = '09/10 09/12 大象電器分期 1,000 3821', p = planPrimary(rowsOf(r), bare({ ym: '2027-09', past: one }, E), NONE); expect(p.ask).toHaveLength(1);
    const two = [...one, ...after('2027-09', bare({ past: one }, E), r)], q = planPrimary(rowsOf('09/10 10/12 大象電器分期 1,000 3821'), bare({ ym: '2027-10', past: two }, E), NONE);
    expect([two[1].refs, q.ask.length, q.decided[0].kind]).toEqual([['w'], 0, 'had']);
    expect(planPrimary(rowsOf(r), bare({ ym: '2027-09', past: one }), NONE).ask).toEqual([]);
  });
  it('繳款的各種寫法；退費不是繳款', () => {
    for (const n of ['自動扣款', '感謝您的付款', '自動轉帳扣繳', 'ATM繳費', '網路銀行繳款', '繳款-謝謝您', 'PAYMENT RECEIVED THANK YOU', '上期已繳金額', '跨行轉帳', '銀行代繳', '臨櫃繳納', '轉帳付款']) expect([n, isPay({ name: n, amt: -9870 })]).toEqual([n, true]);
    for (const n of ['中華電信繳費退款', '中華電信繳費', '停車繳費', '自動扣款退款', 'MOON線上購物', 'LINE Pay付款', '現金回饋折抵', '已繳年費減免', '銀行代繳水費優惠', '轉帳付款沖銷', '跨行轉帳取消交易']) expect([n, isPay({ name: n, amt: -500 })]).toEqual([n, false]);
  });
  it('很長的店名、剛好切在 emoji 上：送出去的字存得進去', () => {
    const name = '長'.repeat(99) + '🐰🐰', p = planPrimary(rowsOf('11/03 11/04 店 100 3821').map(r => ({ ...r, name })), bare(), NONE), out = save(p, []).rows[0];
    expect([[...out.entry!.title].length, JSON.stringify(out).includes('\\ud83d')]).toEqual([100, false]);
  });
});

describe('分期從第一期匯到最後一期：整筆記過的一期都不多記，沒記過的一期都不漏', () => {
  const rowsOf = (...t: string[]) => read(`${t.join('\n')}\n正卡本期消費 1`).sec.rows;
  type Dev = { id: string; w: number; rec: '' | 'daily' | 'trip' | 'bill'; day?: string };
  /** 逐月匯到最後一期；每題照事實答。回傳每台記進日常的 [筆數, 金額]、題數 */
  function run(devs: Dev[], of: number, printed: boolean, rem: 'first' | 'last' | 'round', from: number, flip: boolean, day = '2026-09-10') {
    const E: HEntry[] = [], T: unknown[] = [], S: unknown[] = [];
    for (const d of devs) { if (d.rec === 'daily') E.push(entry(d.id, d.day ?? day, d.id, d.w)); if (d.rec === 'trip') T.push(exp(d.id, day, d.id, null, d.w)); if (d.rec === 'bill') S.push(exp(d.id, day, d.id, null, d.w, 's1', { card_id: 'main' })); }
    const amt = (w: number, k: number) => { const b = rem === 'round' ? Math.round(w / of) : Math.floor(w / of); return k === (rem === 'first' ? 1 : of) ? w - b * (of - 1) : b; };
    let past: PrimaryRow[] = []; const asks: string[] = [], daily: Record<string, number[]> = {}, wrong: string[] = [];
    const [, dm, dd] = day.split('-');
    for (let k = from; k <= of; k++) {
      const m = +dm - 1 + k, y = 2026 + Math.floor(m / 12), mm = String(m % 12 + 1).padStart(2, '0'), ym = `${y}-${mm}`;
      const ds = flip && k % 2 ? [...devs].reverse() : devs;
      const rows = rowsOf(...ds.map(d => `${dm}/${dd} ${mm}/12 大象電器分期${printed ? ` ${String(k).padStart(2, '0')}/${of}` : ''} ${amt(d.w, k)} 3821`));
      const c = ctx({ ym, past, trips: [trip({ expenses: T })], sts: [st({ expenses: S })] }, [...E]);
      const said = new Map<string, boolean>(); let p;
      for (let g = 0; ; g++) { p = planPrimary(rows, c, { ...NONE, said }); if (!p.ask.length) break; if (g > 20) throw Error('問不完');
        for (const r of p.ask) { const t = p.twins.get(r.id)!, me = ds[rows.indexOf(r)]; asks.push(`${k}:${t.kind}`);
          const hit = devs.find(d => d.id === t.refs[0]); said.set(t.key, Boolean(hit && (hit.id === me.id || hit.w === me.w))); } }
      const pay = save(p, [], c); past = [...past, ...stored(pay)];
      for (const d of p.decided) { const me = ds[rows.indexOf(d.r)]; if (d.kind === 'daily') (daily[me.id] ??= []).push(d.r.amt!); else { const ref = d.twin?.refs[0] ?? d.plan?.refs[0], h = devs.find(x => x.id === ref); if (h && h.id !== me.id && h.w !== me.w) wrong.push(`${k}:${me.id}→${ref}`); } }
      if (p.before.size) wrong.push(`${k}:被當成匯過`);
      for (const r of pay.rows) if (r.entry) E.push({ ...entry(r.entry.id, r.book_date, r.title, r.amount), source: 'card_import' } as HEntry);
    }
    const exps: Record<number, number> = {}, got: Record<number, number> = {};
    for (const d of devs) for (let k = from; k <= of; k++) { if (!d.rec) exps[d.w] = (exps[d.w] ?? 0) + amt(d.w, k); got[d.w] ??= 0; }
    for (const d of devs) got[d.w] += (daily[d.id] ?? []).reduce((a, b) => a + b, 0);
    const cnt = Object.values(daily).flat().length, want = devs.filter(d => !d.rec).length * (of - from + 1);
    // 同價兩台零頭同期，加總一樣；逐價比
    const bad = Object.keys(got).some(w => got[+w] !== (exps[+w] ?? 0)) || cnt !== want || wrong.length;
    return { bad, cnt, want, asks, wrong };
  }
  it('期數 × 零頭在哪期 × 印不印第幾期 × 從第幾期開始匯 × 記在日常／旅遊／帳單 × 同一天兩台 × 跨年', () => {
    const bad: string[] = []; let n = 0;
    for (const of of [3, 12, 24]) for (const w of [10000, 18000]) for (const printed of [true, false]) for (const rem of ['first', 'last', 'round'] as const) for (const from of [1, 2, of]) for (const day of ['2026-09-10', '2026-12-28'])
      for (const [nm, devs] of Object.entries({ 沒記: [''], 日常: ['daily'], 旅遊: ['trip'], 帳單: ['bill'], 一記一沒: ['daily', ''], 都記: ['daily', 'trip'], 價差一倍: ['daily', '', 2], 差百元: ['daily', 'daily', 0] } as Record<string, [Dev['rec'], Dev['rec']?, number?]>)) {
        const [a, b, x] = devs, L: Dev[] = [{ id: 'a', w, rec: a }, ...(b === undefined ? [] : [{ id: 'b', w: x === 2 ? w * 2 : x === 0 ? w + 100 : w, rec: b }])], r = run(L, of, printed, rem, from, true, day); n++;
        if (r.cnt !== r.want || nm !== '差百元' && r.bad) bad.push(`${nm} ${w}/${of} ${rem} ${printed} 從${from} ${day}：記 ${r.cnt} 應 ${r.want} ${r.wrong.join(' ')}`);
      }
    expect([n, bad]).toEqual([1728, []]);
  }, 30000);
  it('整筆用外幣記在行程、台幣是估的：估價差 6% 內（第一期的零頭會再吃掉一點 8% 的容許），印不印第幾期都只問一次，之後一期都不多記', () => {
    const bad: string[] = []; let n = 0;
    for (const of of [3, 6, 10, 12, 18, 24, 30]) for (const w of [6000, 18000, 33300, 60000]) for (const err of [-.06, -.05, -.02, -.01, 0, .01, .02, .03, .05, .06]) for (const empty of [false, true]) for (const printed of [true, false]) {
      const est = Math.round(w * (1 + err)), t = trip({ expenses: [exp('tv', '2026-09-10', '電視', 90000, empty ? null : est)], cash_rate_twd: est, cash_rate_foreign: 90000 }); let past: PrimaryRow[] = [], asks = 0, daily = 0; n++;
      for (let k = 1; k <= Math.min(of, 4); k++) {
        const b = Math.floor(w / of), ym = `${k > 3 ? 2027 : 2026}-${String((k + 8) % 12 + 1).padStart(2, '0')}`, c = ctx({ ym, past, sts: [], trips: [t] }, []);
        const r = answer(rowsOf(`09/10 ${ym.slice(5)}/12 大象電器分期${printed ? ` ${String(k).padStart(2, '0')}/${of}` : ''} ${k === 1 ? w - b * (of - 1) : b} 3821`), c);
        asks += r.asked; daily += r.p.decided.filter(d => d.kind === 'daily').length; past = [...past, ...stored(save(r.p, [], c))];
      }
      if (asks !== 1 || daily) bad.push(`${w}/${of} 差${err} ${empty ? '沒填台幣' : ''} ${printed ? '有印' : '沒印'}：問 ${asks} 記 ${daily}`);
    }
    expect([n, bad]).toEqual([1120, []]);
    /* 不是分期的、日期差很遠的，不會因此多問 */
    const t = trip({ expenses: [exp('tv', '2026-09-10', '電視', 90000, 17600)] }), ask = (s: string) => planPrimary(rowsOf(s), ctx({ ym: '2026-10', sts: [], trips: [t] }, []), NONE).ask.length;
    expect([ask('09/10 10/12 大象電器 1,500 3821'), ask('09/20 10/12 大象電器分期 1,500 3821'), ask('09/10 10/12 大象電器分期 1,500 3821')]).toEqual([0, 0, 1]);
  }, 30000);
  it('沒印第幾期、付了一年多才第一次匯入：還是問得到前年那筆整筆，題目寫出年份', () => {
    const p = planPrimary(rowsOf('09/10 11/12 大象電器分期 1,000 3821'), ctx({ ym: '2028-11', trips: [], sts: [] }, [entry('w', '2026-09-10', '洗衣機', 36000)]), NONE);
    expect([p.ask.length, [...p.twins.values()][0].line]).toEqual([1, '日常 2026 年 9/10 記過整筆「洗衣機」$ 36,000']);
  });
});

describe('分類', () => {
  it('以前怎麼記同一家店就怎麼記（看最近那次）；沒記過看店名；猜不到留白；拿掉的類別不用', () => {
    const E = [entry('e1', '2026-10-01', '買菜', 100, { category: '晚餐', scope: 'home' }), entry('e2', '2026-09-01', '買菜', 100, { category: '點心' })];
    const past = ['e2', 'e1'].map(id => ({ kind: 'daily', raw: '晴天超市－永和店', refs: [id] })) as unknown as PrimaryRow[];
    expect(guess('晴天超市－大安店', past, E, [], 'me')).toMatchObject({ name: '晚餐', scope: 'home' });
    expect(guess('晴天超市－大安店', [], [], [], 'me')?.name).toBe('日用品');
    expect(guess('YUNG SHENG', [], [], [], 'me')).toBeNull();
    expect(guess('晴天超市', [], [], [{ kind: 'out', name: '日用品', emoji: '', scope: 'home', hidden: true }], 'me')).toBeNull();
  });
});
