/* S-12 匯入帳單。用「貼上文字」走完整條流程（讀 PDF／截圖在 實作_讀帳單測試.cjs），寫入一律看樁裡的資料。 */
import { readFileSync } from 'fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { render } from '@/test/utils';
import { bootStub, rows, stub, knowSelf } from '@/test/stubSupabase';

vi.mock('@/lib/supabaseClient', () => ({ get supabase() { return stub(); } }));
import { billRow, fetchCards, fetchPeople, fetchStatements, ymOf } from '@/lib/cards';
import { parseText } from '@/lib/billImport/engine';
import { findTwins, gapOf, importedElsewhere, markRows, sumOf, toImport, type TripWithBook } from '@/lib/billImport/plan';
import { importBill } from '@/lib/billImport/write';
import { fetchDailyBook } from '@/lib/household/api';
import ImportPage from './ImportPage';

const BILL = readFileSync('src/test/fixtures/bills/示範帳單.txt', 'utf8');
const text = () => document.body.textContent ?? '';
const press = (n: string | RegExp) => fireEvent.click(screen.getByRole('button', { name: n }));
beforeEach(() => { localStorage.clear(); window.scrollTo = () => {}; vi.spyOn(console, 'error').mockImplementation(() => {}); });

const paste = async (t = BILL, prep = () => {}) => {
  await bootStub('p2=1'); prep();
  render(<ImportPage />, { route: '/bills/import' });
  await waitFor(() => expect(document.querySelector('.spin')).toBeNull());
  press(/^貼上文字/);
  fireEvent.change(screen.getByLabelText('明細'), { target: { value: t } });
  press('讀這些明細');
};
const month = async (ym: string) => (await fetchStatements('c-main')).find(s => ymOf(s) === ym)!;
const pickMonth = (ym: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value: ym } });
const ready = async (ym = '2026-12') => { press(/小明/); pickMonth(ym); };
const go = async () => { press(/^沒錯，記進/); await waitFor(() => expect(text()).toContain('記好了')); };

describe('匯入一份帳單', () => {
  it('只問一次不認得的卡；附卡都記進去、正卡不記；每個人要還的等於帳單上的小計', async () => {
    await paste(undefined, knowSelf);
    expect(text()).toContain('這張附卡是誰在用？');
    expect(text()).toContain('陳O明');
    await ready();
    expect(text()).toContain('$ 10,713');                                   // 8,518＋2,195
    expect(text()).toContain('你自己的正卡');
    expect(screen.queryAllByRole('button', { name: '也要記' })).toHaveLength(1);   // 正卡：預設不記，要記自己按（正卡紀錄規格①）
    await go();
    const st = await month('2026-12'), r = billRow(st);
    expect(r.count).toBe(19);
    expect(r.total).toBe(10713);
    expect(r.owes.map(o => [o.member.name, o.amount])).toEqual(expect.arrayContaining([['小美', 8518], ['小明', 2195]]));
    const me = st.trip_members.find(m => m.person_id === 'p-rozi')!;
    expect(new Set(st.expenses.map(e => e.payer_member_id))).toEqual(new Set([me.id]));
    expect(st.owner_member_id).toBe(me.id);
    expect(st.expenses.filter(e => Number(e.twd_amount) === 85 && e.expense_date === '2026-11-19')).toHaveLength(2);
    expect(st.expenses.every(e => e.expense_splits.length === 1)).toBe(true);
    /* 沒看過的末四碼加成那個人的副卡；消費日在期間外的也在這個月 */
    expect(rows().cards.filter(c => c.last4 === '4417' || c.last4 === '4088').map(c => [c.last4, c.holder_person_id, c.parent_card_id]).sort())
      .toEqual([['4088', 'p-ming', 'c-main'], ['4417', 'p-mei', 'c-main']]);
    expect(rows().people).toHaveLength(4);
  });

  it('只登記一張主卡、末四碼都不認得（可能是家人的帳單）：先問是哪張卡，不直接當成你的；答過一次就不再問', async () => {
    const strange = () => { const r = rows(), gone = r.cards.filter(c => !c.parent_card_id && c.id !== 'c-main').map(c => c.id);
      r.cards = r.cards.filter(c => !gone.includes(c.id) && !gone.includes(c.parent_card_id as string)); for (const c of r.cards) c.last4 = null; };
    await paste(BILL, strange);
    expect(rows().cards.filter(c => !c.parent_card_id)).toHaveLength(1);
    expect(text()).toContain('這是哪張卡的帳單？'); expect(text()).toContain('4417');
    expect(screen.queryByRole('button', { name: /^沒錯/ })).toBeNull();
    screen.getByRole('button', { name: /都不是，先加那張主卡/ });
    press(/Rozi的卡/);
    while (screen.queryByText('這張附卡是誰在用？')) press(text().includes('4088') ? /小明/ : /小美/);
    pickMonth('2026-12'); await go();
    press('再匯入一份'); press(/^貼上文字/);
    fireEvent.change(screen.getByLabelText('明細'), { target: { value: BILL } }); press('讀這些明細');
    await waitFor(() => expect(text()).toContain('記在哪個月')); expect(text()).not.toContain('這是哪張卡的帳單？');
  });

  it('同一份再匯入一次：一筆都不會重複', async () => {
    await paste(); await ready(); await go();
    press('再匯入一份'); press(/^貼上文字/);
    fireEvent.change(screen.getByLabelText('明細'), { target: { value: BILL } }); press('讀這些明細');
    await waitFor(() => expect(text()).toContain('記在哪個月')); pickMonth('2026-12');
    expect(screen.getByRole('button', { name: '這些都記過了' })).toBeDisabled();
    expect((await month('2026-12')).expenses).toHaveLength(19);
  });

  it('加總跟小計對不上就不能匯入；把漏的補對才放行', async () => {
    await paste(BILL.replace('大樹寵物用品 1,620', '大樹寵物用品 1,020'));
    expect(text()).toContain('小美的消費還少 $ 600');
    expect(screen.queryByRole('button', { name: /^沒錯/ })).toBeNull();
    press(/看是哪一筆/); press(/大樹寵物用品/);
    fireEvent.change(screen.getByRole('textbox', { name: '金額' }), { target: { value: '1,620' } }); press('改好了');
    expect(text()).toContain('和帳單一樣');
    press('看完了');
    expect(text()).toContain('這張附卡是誰在用？');
  });

  it('沒貼到小計：要自己填，填了對得上才往下', async () => {
    await paste('11/16 11/18 晴天超市 428 5521\n11/17 11/19 藥局 356 5521');
    expect(text()).toContain('還沒看到小美的小計');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '784' } }); press('用這個金額核對');
    expect(text()).toContain('家人要還你');
  });

  it('通訊錄沒有的人：直接打名字，匯入時才加進去', async () => {
    await paste();
    fireEvent.change(screen.getByRole('textbox', { name: '不在上面' }), { target: { value: '阿德' } }); press('用這個名字');
    expect(rows().people).toHaveLength(4);
    pickMonth('2026-12'); await go();
    const p = rows().people.find(x => x.name === '阿德')!;
    expect(rows().cards.find(c => c.last4 === '4088')!.holder_person_id).toBe(p.id);
    expect(billRow(await month('2026-12')).owes.find(o => o.member.name === '阿德')?.amount).toBe(2195);
  });

  it('退款：要還的變少，資料庫存成結算收得下的樣子', async () => {
    await paste('11/16 11/18 晴天超市 1,000 5521\n11/20 11/22 晴天超市退款 -300 5521\n附卡本期消費 700');
    pickMonth('2026-12'); await go();
    const st = await month('2026-12'), r = billRow(st);
    expect([r.total, r.owes[0].amount]).toEqual([700, 700]);
    /* calculate-settlement：負數一定要是共同項（is_sponsor），否則整份結不了 */
    expect(st.expenses.filter(e => Number(e.twd_amount) < 0).every(e => e.is_sponsor)).toBe(true);
  });

  it('結算過的月份擋下來，說去哪裡解開', async () => {
    await paste(BILL, () => { rows().trips.find(t => t.card_id === 'c-main' && String(t.end_date).startsWith('2026-09'))!.status = 'settled'; });
    await ready('2026-09');
    expect(text()).toContain('已經結算過了');
    expect(screen.getByRole('button', { name: /^沒錯/ })).toBeDisabled();
  });
});

const load = async (t: string, ym = '2026-12') => {
  const [cards, people, sts] = [await fetchCards(), await fetchPeople(), await fetchStatements()];
  return { cards, people, sts, ym, secs: toImport(parseText(t), cards, 'c-main') };
};

describe('記過的', () => {
  it('副卡沒填末四碼：手動記過的不重複，號碼補在原本那張卡上', async () => {
    await bootStub('p2=1');
    for (const c of rows().cards) if (c.last4 === '5521') c.last4 = null;
    const n = rows().cards.length, sep = (await month('2026-09')).expenses.length;
    const x = await load('09/02 09/03 全聯福利中心 1,280 5521\n09/05 09/08 晴天超市 200 5521\n附卡本期消費 1,480', '2026-09');
    x.secs[0].who = 'p-mei';
    const r = await importBill({ secs: x.secs, ym: '2026-09', primaryId: 'c-main', counted: new Map() });
    expect(r).toMatchObject({ added: 1, dup: 1, moved: 0 });
    expect(rows().cards).toHaveLength(n);
    expect(rows().cards.find(c => c.id === 'c-mei')?.last4).toBe('5521');
    expect((await month('2026-09')).expenses).toHaveLength(sep + 1);
  });

  it('兩個人的附卡共用一個小計：對得上之後照卡號分開算；對不上時先不拆', async () => {
    const T = '11/16 11/18 晴天超市 1,000 5521\n11/18 11/20 雲朵咖啡 300 4088\n附卡本期消費 ';
    await bootStub('p2=1');
    rows().cards.push({ ...rows().cards.find(c => c.id === 'c-mei')!, id: 'c-ming4088', last4: '4088', holder_person_id: 'p-ming' });
    const x = await load(T + '1,300', '2026-12');
    expect(x.secs.map(s => [s.who, sumOf(s), gapOf(s)])).toEqual([['p-mei', 1000, 0], ['p-ming', 300, 0]]);
    expect(new Set(x.secs.flatMap(s => s.rows.map(r => r.id))).size).toBe(2);
    expect((await load(T + '1,500', '2026-12')).secs.map(s => [s.who, gapOf(s)])).toEqual([['', 200]]);
  });

  it('同一天同金額、分在兩期帳單的兩筆都要在；匯錯月份再匯一次會提醒', async () => {
    await bootStub('p2=1');
    const T = '11/14 11/17 圓圓早餐店 85 5521\n附卡本期消費 85', a = await load(T, '2026-11');
    await importBill({ secs: a.secs, ym: '2026-11', primaryId: 'c-main', counted: new Map() });
    const b = await load(T, '2026-12');
    expect(importedElsewhere(b.secs, '2026-12', b.cards, 'c-main', b.sts)).toEqual({ ym: '2026-11', n: 1 });
    expect(await importBill({ secs: b.secs, ym: '2026-12', primaryId: 'c-main', counted: new Map() })).toMatchObject({ added: 1, dup: 0, moved: 0 });
    for (const ym of ['2026-11', '2026-12']) expect((await month(ym)).expenses.filter(e => Number(e.twd_amount) === 85 && e.expense_date === '2026-11-14')).toHaveLength(1);
  });

  it('手動記的對上 9 月之後就留在 9 月：分期在 10、11 月又印同一天同金額，不會被一路搬走', async () => {
    await bootStub('p2=1');
    const T = '09/02 09/03 全聯福利中心 1,280 5521\n附卡本期消費 1,280', at = async (ym: string) => (await month(ym)).expenses.filter(e => Number(e.twd_amount) === 1280).length;
    for (const [ym, want] of [['2026-09', { added: 0, dup: 1, moved: 0 }], ['2026-10', { added: 1, dup: 0, moved: 0 }], ['2026-11', { added: 1, dup: 0, moved: 0 }]] as const) {
      const x = await load(T, ym);
      expect(await importBill({ secs: x.secs, ym, primaryId: 'c-main', counted: new Map() })).toMatchObject(want);
    }
    for (const ym of ['2026-09', '2026-10', '2026-11']) expect(await at(ym)).toBe(1);
  });

  it('同一個人兩張副卡、同一天同金額，分兩次匯入：兩筆都在', async () => {
    await bootStub('p2=1');
    rows().cards.push({ ...rows().cards.find(c => c.id === 'c-mei')!, id: 'c-mei8', last4: '8888' });
    for (const c of ['5521', '8888']) { const x = await load(`11/18 11/20 悠遊加值 500 ${c}\n附卡本期消費 500`); await importBill({ secs: x.secs, ym: '2026-12', primaryId: 'c-main', counted: new Map() }); }
    expect((await month('2026-12')).expenses.map(e => e.card_id).sort()).toEqual(['c-mei', 'c-mei8']);
  });

  it('選檔頁：來源都是同一種列、底部沒有按鈕；選檔只有一個入口，PDF 和圖片都收、不指定相機，iPhone 才會跳內建選單；沒有按了沒反應的列', async () => {
    await bootStub('p2=1'); render(<ImportPage />, { route: '/bills/import' });
    await waitFor(() => expect(document.querySelector('.spin')).toBeNull());
    const all = [...document.querySelectorAll<HTMLInputElement>('input[type=file]')];
    expect(all.map(i => [i.closest('.rowb')!.querySelector('.t')!.textContent, i.accept, i.multiple, i.hasAttribute('capture')])).toEqual([['選照片或 PDF', 'application/pdf,image/*', true, false]]);
    expect(document.querySelectorAll('div.rowb')).toHaveLength(0); expect(document.querySelectorAll('.btnrow')).toHaveLength(0);
    expect([...document.querySelectorAll('.impmain .rowb .t')].map(e => e.textContent)).toContain('貼上文字');
  });

  it('一次選兩份 PDF：擋下來，不會併進同一個月', async () => {
    await bootStub('p2=1'); render(<ImportPage />, { route: '/bills/import' });
    await waitFor(() => expect(document.querySelector('.spin')).toBeNull());
    const f = (n: string) => new File(['x'], n, { type: 'application/pdf' });
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [f('10.pdf'), f('11.pdf')] } });
    expect(text()).toContain('PDF 一次選一份就好');
  });

  it('手動記在別的月份的搬過來，不會變兩筆', async () => {
    await bootStub('p2=1');
    const x = await load('09/02 09/03 全聯福利中心 1,280 5521\n09/05 09/08 晴天超市 200 5521\n附卡本期消費 1,480', '2026-10');
    expect([...markRows(x.secs, '2026-10', x.cards, 'c-main', x.sts).values()].map(m => m.kind)).toEqual(['move']);
    const all = rows().expenses.length;
    const r = await importBill({ secs: x.secs, ym: '2026-10', primaryId: 'c-main', counted: new Map() });
    expect(r).toMatchObject({ added: 1, dup: 0, moved: 1 });
    expect(rows().expenses).toHaveLength(all + 1);
    const oct = await month('2026-10');
    expect(oct.expenses.map(e => e.twd_amount).sort()).toEqual([1280, 200]);
    const ids = new Set(oct.trip_members.map(m => m.id));
    expect(oct.expenses.flatMap(e => [e.payer_member_id, e.individual_member_id, ...e.expense_splits.map(s => s.member_id)]).every(i => ids.has(i as string))).toBe(true);
  });

  it('斷在任何一步（含寫進去了但回應斷掉），再按一次的結果都跟一次做完一樣', async () => {
    const shape = async () => {
      const st = await month('2026-12'), who = new Map(st.trip_members.map(m => [m.id, m.person_id]));
      return { e: st.expenses.map(e => [e.title, e.expense_date, e.twd_amount, e.is_sponsor, rows().cards.find(c => c.id === e.card_id)!.last4, who.get(e.payer_member_id), ...e.expense_splits.map(s => who.get(s.member_id))].join()).sort(),
        owes: billRow(st).owes.map(o => [o.member.person_id, o.amount]), cards: rows().cards.length, bills: rows().trips.filter(t => t.kind === 'statement').length, m: st.trip_members.length };
    };
    const T = BILL.replace('附卡本期消費－陳Ｏ明 2,195', '12/12 12/14 捷運退款 -100 4088\n附卡本期消費－陳Ｏ明 2,095');
    const input = async () => { const x = await load(T); x.secs[2].who = 'p-ming'; return { secs: x.secs, ym: '2026-12', primaryId: 'c-main', counted: new Map([[x.secs[1].rows[0].id, '釜山']]) }; };
    await bootStub('p2=1'); await importBill(await input()); const want = await shape();
    let cuts = 0;
    for (const lost of [false, true]) for (let n = 1; n < 12; n++) {
      await bootStub('p2=1');
      const db = stub() as unknown as { from: (t: string) => Record<string, (...a: unknown[]) => unknown> }, from = db.from, first = await input();
      let k = 0;
      db.from = t => {
        const c = from(t);
        for (const op of ['insert', 'update', 'upsert']) { const f = c[op].bind(c); c[op] = (...a) => {
          k++;
          if (k < n || (k > n && !lost)) return f(...a);
          if (k > n || !lost) throw new Error('Failed to fetch');
          const r = f(...a) as Promise<unknown>, th = r.then.bind(r);
          r.then = ((ok: never, no: never) => th(() => { throw new Error('Failed to fetch'); }).then(ok, no)) as never;
          return r;
        }; }
        return c;
      };
      const cut = await importBill(first).then(() => false, () => true);
      db.from = from;
      if (!cut) continue;
      cuts++;
      await importBill({ ...await input(), counted: first.counted });
      expect(await shape(), `斷在第 ${n} 次寫入，lost=${lost}`).toEqual(want);
    }
    expect(cuts).toBeGreaterThan(8);
  });
});

describe('旅遊已經記過的', () => {
  const trip = (o: object, payer = 'tm-rozi', t: object = {}) => [{ id: 'T', name: '釜山', owner_member_id: 'tm-rozi', cash_rate_twd: null, cash_rate_foreign: null,
    trip_members: [{ id: 'tm-rozi', name: 'R' }, { id: 'tm-mei', name: '小美' }, { id: 'tm-ming', name: '小明' }],
    expenses: [{ id: 'x', title: '晚餐', expense_date: '2026-11-20', twd_amount: 3000, foreign_amount: null, is_sponsor: false, deleted_at: null, payer_member_id: payer, ...o }], ...t }] as unknown as TripWithBook[];
  const find = async (tr: TripWithBook[], line = '11/20 11/22 海鮮餐廳 3,000 5521') => {
    await bootStub('p2=1'); const x = await load(`${line}\n附卡本期消費 ${line.split(' ')[3]}`);
    const t = findTwins(x.secs, '2026-12', 'p-rozi', x.people, tr, new Map(), undefined, 'p-rozi'); return [t.ask.size, t.other.size, t.unknown];
  };
  it('旅遊記你付的才問；記他自己付的不問；記別人付的只提醒', async () => {
    expect(await find(trip({}))).toEqual([1, 0, 0]);
    expect(await find(trip({}, 'tm-mei'))).toEqual([0, 0, 0]);
    expect(await find(trip({}, 'tm-ming'))).toEqual([0, 1, 0]);
  });
  it('代購那一筆照整張收據的金額認：全部是幫別人買、只有一部分是、家人幫別人買的，都認得出來，只抵一筆', async () => {
    const px = (o: object) => ({ expense_type: 'individual', individual_member_id: 'tm-rozi', expense_proxy_items: [{ id: 'p', buyer_member_id: null, for_member_id: null, outside: true, amount_twd: null, amount_foreign: null, cash: false, ...o }] });
    for (const o of [{}, { amount_twd: 800 }, { buyer_member_id: 'tm-mei', amount_twd: 1200 }]) expect(await find(trip(px(o)))).toEqual([1, 0, 0]);
    expect(await find(trip({ ...px({ amount_foreign: 5000 }), twd_amount: 3100, foreign_amount: 14000 }))).toEqual([1, 0, 0]);
  });
  it('外幣差 7% 會問、9% 不問；都是台幣要一樣；差 3 天問、4 天不問', async () => {
    expect(await find(trip({ twd_amount: 3210, foreign_amount: 14000 }))).toEqual([1, 0, 0]);
    expect(await find(trip({ twd_amount: 3270, foreign_amount: 14000 }))).toEqual([0, 0, 0]);
    expect(await find(trip({ twd_amount: 3001 }))).toEqual([0, 0, 0]);
    expect(await find(trip({ expense_date: '2026-11-23' }))).toEqual([1, 0, 0]);
    expect(await find(trip({ expense_date: '2026-11-24' }))).toEqual([0, 0, 0]);
  });
  it('旅遊那筆沒有台幣：有匯率就換算，沒有就說沒辦法比', async () => {
    expect(await find(trip({ twd_amount: null, foreign_amount: 14000 }))).toEqual([0, 0, 1]);
    expect(await find(trip({ twd_amount: null, foreign_amount: 14000 }, 'tm-rozi', { cash_rate_twd: 3000, cash_rate_foreign: 14000 }))).toEqual([1, 0, 0]);
  });
  it('一筆只抵一筆：帳單兩筆、旅遊一筆，只問一筆', async () => {
    expect(await find(trip({}), '11/20 11/22 海鮮餐廳 3,000 5521\n11/21 11/22 海鮮餐廳 3,000 5521')).toEqual([1, 0, 0]);
  });
  it('認同一筆：留在帳單、加總照舊，但不再要他還', async () => {
    await bootStub('p2=1'); const x = await load('11/20 11/22 海鮮餐廳 3,000 5521\n11/21 11/23 超市 500 5521\n附卡本期消費 3,500');
    await importBill({ secs: x.secs, ym: '2026-12', primaryId: 'c-main', counted: new Map([[x.secs[0].rows[0].id, '釜山']]) });
    const r = billRow(await month('2026-12'));
    expect([r.total, r.owes.map(o => o.amount)]).toEqual([3500, [500]]);
  });
});

/* 日常記過的那一筆：Rozi 是 h-rozi，小美是 h-mei；通訊錄對得到 */
const daily = (payer = 'h-rozi', shares: Record<string, number> = { 'h-rozi': 600, 'h-mei': 600 }, o: object = {}) => {
  Object.assign(rows(), {
    household_members: [{ id: 'h-rozi', name: 'Rozi', emoji: '', user_id: 'u1', person_id: 'p-rozi' }, { id: 'h-mei', name: '小美', emoji: '', user_id: null, person_id: 'p-mei' },
      { id: 'h-ming', name: '小明', emoji: '', user_id: null, person_id: 'p-ming' }],
    household_entries: [{ id: 'd1', kind: 'out', entry_date: '2026-11-20', title: '買菜', amount: 1200, payer_member_id: payer,
      household_shares: Object.entries(shares).map(([member_id, amount]) => ({ member_id, amount })), ...o }],
  });
};
const VEG = '11/20 11/22 晴天超市 1,200 5521\n附卡本期消費 1,200';

describe('日常已經記過的', () => {
  it('小美刷副卡買菜 1,200、日常記了平分：認同一筆之後帳單不再要，一共只要還 600', async () => {
    await paste(VEG, () => daily());
    expect(text()).toContain('日常好像記過這 1 筆');
    expect(text()).toContain('日常 11/20 記了「買菜」，小美要出 $ 600');
    press('是同一筆'); press('選好了');
    const ym = (screen.getByRole('combobox') as HTMLSelectElement).value;
    expect(text()).toContain('家人要還你$ 0'); expect(text()).toContain('日常算過的 $ 1,200 會留在帳單');
    await go();
    const st = await month(ym), e = st.expenses[0];
    expect([st.expenses.length, billRow(st).total, billRow(st).owes]).toEqual([1, 1200, []]);
    expect(e.note).toBe('日常算過了');
    const inDaily = (rows().household_entries[0].household_shares as { member_id: string; amount: number }[]).find(s => s.member_id === 'h-mei')!.amount;
    expect(inDaily + billRow(st).owes.reduce((a, o) => a + o.amount, 0)).toBe(600);
  });
  it('記到一半斷線、再按一次：確認頁和完成頁都還記得哪一筆算過了', async () => {
    await paste('11/20 11/22 晴天超市 1,200 5521\n11/25 11/27 星巴克 180 5521\n附卡本期消費 1,380', () => daily());
    press('是同一筆'); press('選好了'); expect(text()).toContain('家人要還你$ 180');
    const db = stub() as unknown as { from: (t: string) => Record<string, (...a: unknown[]) => unknown> }, from = db.from;
    let cut = false;   // 最後一步寫進去了，但沒收到回應
    db.from = t => { const c = from(t), f = c.update.bind(c); c.update = (...a) => { const q = f(...a) as Promise<unknown>;
      if (t === 'expenses' && (a[0] as { deleted_at?: unknown }).deleted_at === null) { const th = q.then.bind(q); q.then = ((ok: never, no: never) => th(() => { cut = true; throw new Error('Failed to fetch'); }).then(ok, no)) as never; }
      return q; }; return c; };
    press(/^沒錯，記進/); await screen.findByText(/沒有全部記進去/); expect(cut).toBe(true);
    db.from = from;
    await waitFor(() => expect(text()).toContain('其中 2 筆你之前記過')); expect(text()).toContain('家人要還你$ 180');
  });
  it('說不是同一筆：兩筆都要還', async () => {
    await paste(VEG, () => daily());
    press('不是'); press('選好了'); const ym = (screen.getByRole('combobox') as HTMLSelectElement).value; await go();
    expect(billRow(await month(ym)).owes.map(o => o.amount)).toEqual([1200]);
  });
  it('日常是空的、還沒開始記：不問，也不會順手開一本日常的帳', async () => {
    await paste(VEG); pickMonth('2026-12');
    expect(text()).not.toContain('好像記過'); expect(text()).toContain('家人要還你$ 1,200');
    expect(rows().household_members ?? []).toHaveLength(0);
  });
  const twins = async (prep: () => void, self: string | null = 'p-rozi', me = 'p-rozi') => {
    await bootStub('p2=1'); prep(); const x = await load(VEG), t = findTwins(x.secs, '2026-12', me, x.people, [], new Map(), await fetchDailyBook(), self);
    return { ask: [...t.ask.values()].map(v => [v.where, v.owes]), other: [...t.other.values()].map(v => v.payer) };
  };
  it('小美自己付的不問（她欠帳單、你欠日常，剛好對）；小明付的只提醒；全部算小美的寫出要出多少', async () => {
    expect(await twins(() => daily('h-mei'))).toEqual({ ask: [], other: [] });
    expect(await twins(() => daily('h-ming'))).toEqual({ ask: [], other: ['小明'] });
    expect(await twins(() => daily('h-rozi', { 'h-rozi': 0, 'h-mei': 1200 }))).toEqual({ ask: [['日常', 1200]], other: [] });
    expect(await twins(() => daily('h-rozi', { 'h-rozi': 1200 }))).toEqual({ ask: [['日常', 0]], other: [] });
  });
  /* 真正同一筆是 11/21 的「買菜」，11/20 剛好還有一筆一樣金額的 */
  const two = (payer: string) => () => { daily(undefined, undefined, { entry_date: '2026-11-21' });
    rows().household_entries.push({ id: 'd2', kind: 'out', entry_date: '2026-11-20', title: '現金買米', amount: 1200, payer_member_id: payer, household_shares: [] }); };
  it('比較近的那筆說「不是」：接著問下一筆，認了就不再要', async () => {
    await paste(VEG, two('h-rozi')); expect(text()).toContain('現金買米');
    press('不是'); press('選好了'); expect(text()).toContain('買菜'); expect(text()).not.toContain('現金買米');
    press('是同一筆'); press('選好了'); expect(text()).toContain('家人要還你$ 0');
  });
  it('比較近的那筆是小明或小美付的：還是先問你付的那筆', async () => {
    for (const p of ['h-ming', 'h-mei']) expect((await twins(two(p))).ask).toEqual([['日常', 600]]);
  });
  it('兩筆帳單、日常兩筆：認過的那筆不會被別筆搶走', async () => {
    await paste('11/20 11/22 晴天超市 1,200 5521\n11/21 11/22 海鮮餐廳 1,200 5521\n附卡本期消費 2,400', two('h-rozi'));
    const pick = (t: string, i: number) => fireEvent.click(screen.getAllByText(t)[i]);
    pick('是同一筆', 0); pick('不是', 1); press('選好了');
    expect(text()).toContain('家人要還你$ 1,200');
  });
  it('還不知道哪一位是你、主卡是小明的：你付的不會當成小明付的', async () => {
    await bootStub('p2=1'); daily(); rows().household_members[0].person_id = null;
    const x = await load(VEG), t = findTwins(x.secs, '2026-12', 'p-ming', x.people, [], new Map(), await fetchDailyBook(), null);
    /* 認不出來：要問，並標明不確定；不可以直接說成小明付的 */
    expect([[...t.ask.values()].map(v => [v.payer, v.unsure]), t.other.size]).toEqual([[['Rozi', true]], 0]);
  });
  it('你在日常的名字跟通訊錄不一樣、又沒連起來：照樣問，不會跟小美要兩次（走整頁）', async () => {
    /* 沒開過行程的人先記日常：日常用 Google 的名字，主卡選通訊錄的自己，兩邊對不起來 */
    await paste(VEG, () => { daily(); Object.assign(rows().household_members[0], { name: 'Rozi W', person_id: null }); for (const t of rows().trips) t.owner_member_id = null; });
    expect(text()).toContain('那邊是別人付的，帳單照要'); expect(text()).toContain('記了「買菜」，Rozi W 付的，小美要出 $ 600');
    press('同一筆，Rozi 付的'); press('選好了'); expect(text()).toContain('$ 0'); await go();
    expect(rows().expenses.filter(e => e.title === '晴天超市' && e.note === '日常算過了')).toHaveLength(1);
  });
  it('認不出是誰付的，排在確定你付的後面', async () => {
    const t = await twins(() => { daily(undefined, undefined, { entry_date: '2026-11-21' }); rows().household_members.push({ id: 'h-x', name: '阿花', emoji: '', user_id: null, person_id: null });
      rows().household_entries.push({ id: 'd2', kind: 'out', entry_date: '2026-11-20', title: '現金買米', amount: 1200, payer_member_id: 'h-x', household_shares: [] }); });
    expect(t).toEqual({ ask: [['日常', 600]], other: [] });
  });
  it('差 3 天問、4 天不問；差 1 塊不問', async () => {
    expect((await twins(() => daily(undefined, undefined, { entry_date: '2026-11-23' }))).ask).toHaveLength(1);
    expect((await twins(() => daily(undefined, undefined, { entry_date: '2026-11-24' }))).ask).toHaveLength(0);
    expect((await twins(() => daily(undefined, undefined, { amount: 1201 }))).ask).toHaveLength(0);
  });
  it('加入家人開的日常：家人名單連的是別人的通訊錄，用帳號和名字還是認得出來', async () => {
    const other = (mei: object) => { daily(); const m = rows().household_members; m[0].person_id = 'x-rozi'; Object.assign(m[1], { person_id: 'x-mei' }, mei); };
    expect((await twins(() => other({}))).ask).toEqual([['日常', 600]]);
    expect((await twins(() => { other({ name: '美美', user_id: 'u-mei' }); rows().people.find(p => p.id === 'p-mei')!.account_id = 'u-mei'; })).ask).toEqual([['日常', 600]]);
  });
  it('旅遊和日常各有一筆一樣的：帳單兩筆都問，各抵一筆', async () => {
    await bootStub('p2=1'); daily();
    const x = await load('11/20 11/22 晴天超市 1,200 5521\n11/20 11/22 海鮮餐廳 1,200 5521\n附卡本期消費 2,400');
    const t = findTwins(x.secs, '2026-12', 'p-rozi', x.people, [{ id: 'T', name: '釜山', owner_member_id: 'a', cash_rate_twd: null, cash_rate_foreign: null, trip_members: [{ id: 'a', name: 'R', person_id: null }],
      expenses: [{ id: 'x', title: '晚餐', expense_date: '2026-11-20', twd_amount: 1200, foreign_amount: null, payer_member_id: 'a' }] }] as unknown as TripWithBook[], new Map(), await fetchDailyBook(), 'p-rozi');
    expect([...t.ask.values()].map(v => v.where).sort()).toEqual(['「釜山」', '日常'].sort());
  });
});

describe('家人的主卡', () => {
  /* 主卡是小明的，小美拿他的附卡，Rozi 幫忙匯入 */
  const mingCard = () => { rows().cards.find(c => c.id === 'c-main')!.holder_person_id = 'p-ming'; daily('h-rozi', { 'h-rozi': 1200 }, { entry_date: '2026-01-01' }); };
  it('確認頁寫要還給小明，不寫「還你」；帳單上「哪一位是自己」不會標成小明', async () => {
    await paste(VEG, mingCard); pickMonth('2026-12');
    expect(text()).toContain('要還小明$ 1,200'); expect(text()).not.toMatch(/還你|你自己/);
    await go();
    expect(text()).toContain('要還小明'); expect(text()).not.toMatch(/還你|你自己/);
    const st = await month('2026-12'), me = st.trip_members.find(m => m.id === st.owner_member_id);
    expect(me?.person_id ?? null).toBe(null);
    expect(st.trip_members.map(m => m.person_id).sort()).toEqual(['p-mei', 'p-ming']);
  });
  it('以前的帳單標著小明、日常的你沒連通訊錄：不說成小明付的，寫出是誰付的來問；說不是就照要（走整頁）', async () => {
    await paste(VEG, () => { mingCard(); rows().household_entries[0].entry_date = '2026-11-20'; Object.assign(rows().household_members[0], { name: '阿玲', person_id: null });
      for (const t of rows().trips.filter(x => x.card_id === 'c-main')) { const m = rows().trip_members.find(x => x.trip_id === t.id && x.person_id === 'p-ming'); if (m) t.owner_member_id = m.id; } });
    expect(text()).toContain('阿玲付的'); expect(text()).not.toContain('那邊記的是');
    expect(screen.queryByRole('button', { name: '是同一筆' })).toBeNull(); expect(screen.getByRole('button', { name: '同一筆，小明付的' })).toBeTruthy();
    press('不是'); press('選好了'); expect(text()).toContain('要還小明$ 1,200');
  });
  it('日常記的是你付的（不是小明）：不當成已經還過，只提醒', async () => {
    await bootStub('p2=1'); mingCard(); rows().household_entries[0].entry_date = '2026-11-20';
    const x = await load(VEG), t = findTwins(x.secs, '2026-12', 'p-ming', x.people, [], new Map(), await fetchDailyBook(), 'p-rozi');
    expect([t.ask.size, t.other.size]).toEqual([0, 1]);
  });
});
