/* 帳單文字 → 一筆一筆。讀 PDF 和截圖要真的瀏覽器，在 `實作_讀帳單測試.cjs`。
   「貼上文字」的期望值來自 phase2-fixtures.json 的 importSample（原型驗過的同一份）。 */
import { describe, it, expect } from 'vitest';
import fx from '@/test/harness/phase2-fixtures.json';
import { billMonth, fullDate, mergeShots, parseLine, parseText, readShot, toSections, type Ev, type RowEv } from './engine';

const IS = fx.importSample, EX = IS.expect;
const known = fx.cards.filter(c => c.id === IS.primaryId || c.parentId === IS.primaryId).map(c => c.last4).filter(Boolean);
const fixed = IS.text.split('\n').map((l, i) => i === IS.badLine - 1 ? IS.fixedLine : l).join('\n');
const rows = (ev: Ev[]) => ev.filter((e): e is RowEv => e.t === 'row');
const sum = (ev: Ev[]) => rows(ev).reduce((a, r) => a + (r.amt ?? 0), 0);

describe('貼上文字（末四碼印在金額前面）', () => {
  it('看不懂金額的那行留著、金額空白，不會被丟掉也不會亂猜', () => {
    const P = rows(parseText(IS.text, known));
    expect(P.length).toBe(EX.rowsBeforeFix + 1);
    expect(P.filter(r => r.amt === null).map(r => r.name)).toEqual(['星巴克(金額看不清楚)']);
  });
  it('補好後 7 筆 5,239，每一筆的末四碼都對', () => {
    const P = rows(parseText(fixed, known));
    expect(P.length).toBe(EX.rowsAfterFix);
    expect(sum(P)).toBe(EX.sumAfterFix);
    for (const [t, c] of Object.entries(EX.cards)) {
      const card = fx.cards.find(x => x.id === c)!;
      expect(P.find(r => r.name === t)?.last4, t).toBe(c === IS.primaryId ? P.find(r => r.name === t)?.last4 : card.last4);
    }
    expect(P.find(r => r.name === '好市多退貨')?.amt).toBe(-350);
  });
  it('四位數的金額跟末四碼分得清楚，卡號在前在後都一樣', () => {
    const want = { amt: 1150, last4: '0937', name: '晴天超市' };
    expect(parseLine('09/05 09/06 晴天超市 0937 1150', ['0937'])).toMatchObject(want);
    expect(parseLine('09/05 09/06 0937 晴天超市 1150', ['0937'])).toMatchObject(want);
    expect(parseLine('09/05 09/06 晴天超市 1150 0937', ['0937'])).toMatchObject(want);
    expect(parseLine('09/05 09/06 晴天超市 1150 0937')).toMatchObject(want);
  });
});

describe('一行文字', () => {
  it('退款是負的；小計取最後一個數字（遮住姓名的Ｏ會被認成 0）', () => {
    expect(parseLine('11/28 12/01 書店退款 -680 3821')).toMatchObject({ amt: -680, last4: '3821' });
    expect(parseLine('附卡本期消費-王 0 美 8,518')).toMatchObject({ t: 'sub', kind: '附卡', amt: 8518 });
  });
  it('表頭與說明不是消費', () => {
    expect(rows(parseText('消費日 入帳日 消費說明 金額 卡號\n帳單年月 115/12 結帳日 12/15'))).toEqual([]);
  });
});

describe('兩張截圖接起來', () => {
  const A = parseText('11/16 11/18 甲 428 5521\n11/19 11/23 早餐 85 5521\n11/19 11/23 早餐 85 5521\n11/22 11/24 乙 1,047 5521');
  const B = parseText('11/19 11/23 早餐 85 5521\n11/22 11/24 乙 1,047 5521\n11/24 11/26 丙 890 5521\n附卡本期消費 2,535');
  it('重疊只留一份、順序反過來一樣、同一天兩筆 85 元都在', () => {
    for (const s of [[A, B], [B, A]]) {
      const m = mergeShots(s), [sec] = toSections(m.ev);
      expect(m.gaps).toBe(0);
      expect(sec.rows.map(r => r.amt)).toEqual([428, 85, 85, 1047, 890]);
      expect(sec.sub).toBe(2535);
    }
  });
  it('先拍一段、再補拍整份的：在開頭、中間、結尾都只算一次，順序反過來一樣', () => {
    const all = parseText('11/16 11/18 甲 428 5521\n11/19 11/23 早餐 85 5521\n11/19 11/23 早餐 85 5521\n11/22 11/24 乙 1,047 5521\n11/24 11/26 丙 890 5521\n附卡本期消費 2,535');
    for (const [from, to] of [[0, 3], [1, 4], [1, 2], [2, 3], [3, 6], [0, 6]]) for (const s of [[all.slice(from, to), all], [all, all.slice(from, to)]]) {
      const m = mergeShots(s), secs = toSections(m.ev);
      expect([from, to, m.gaps, secs.length, sum(m.ev), rows(m.ev).length]).toEqual([from, to, 0, 1, 2535, 5]);
    }
  });
  it('補拍的那張有一筆金額讀得不一樣：不多算一筆，湊不起小計就請人看', () => {
    const all = parseText('11/16 11/18 甲 428 5521\n11/19 11/23 早餐 85 5521\n11/22 11/24 乙 1,047 5521\n11/24 11/26 丙 890 5521\n11/25 11/27 丁 100 5521');
    const part = all.slice(0, 4).map((e, i) => i === 2 ? { ...e, amt: 1041 } : e), m = mergeShots([part, all]);
    expect(rows(m.ev)).toHaveLength(5); expect(toSections(m.ev)[0].rows[2].unsure).toBe(true);
  });
  it('兩張附卡同一天刷一樣的錢：兩筆都留著，不當成重複', () => {
    const three = parseText('11/10 11/12 超市 300 4444\n附卡本期消費 300\n11/19 11/21 電信費 499 2222\n附卡本期消費 499\n11/25 11/27 書 200 1111\n正卡本期消費 200');
    const other = parseText('11/19 11/21 電信費 499 3333\n附卡本期消費 499');
    for (const s of [[three, other], [other, three]]) { const m = mergeShots(s); expect([sum(m.ev), toSections(m.ev).length]).toEqual([1498, 4]); }
    expect(sum(mergeShots([three.slice(2, 4), other]).ev)).toBe(998);
    const two = parseText('11/18 11/20 早餐 80 2222\n11/19 11/21 門票 499 2222\n11/20 11/22 午餐 120 2222\n附卡本期消費 699');
    expect(sum(mergeShots([two, parseText('11/19 11/21 門票 499 3333')]).ev)).toBe(1198);
  });
  it('長段裡認錯一個末四碼：還是接得起來，不會算兩次', () => {
    const all = parseText('11/16 11/18 甲 428 5521\n11/19 11/23 早餐 85 5521\n11/22 11/24 乙 1,047 5521\n11/24 11/26 丙 890 5521\n附卡本期消費 2,450');
    const m = mergeShots([all.map((e, i) => i === 1 ? { ...e, last4: '5527' } : e), all]);
    expect([sum(m.ev), rows(m.ev).some(r => r.alt !== undefined)]).toEqual([2450, false]);
  });
  it('只重疊一筆、末四碼認錯一個數字：還是同一筆', () => {
    const a = parseText('11/03 11/05 甲 2,781 1234\n附卡本期消費 2,781'), b = parseText('11/03 11/05 甲 2,781 9234\n附卡本期消費 2,781');
    for (const s of [[a, b], [b, a], [a.slice(0, 1), b]]) expect([sum(mergeShots(s).ev), toSections(mergeShots(s).ev).length]).toEqual([2781, 1]);
  });
  it('日期對不上的不會被當成同一段', () => {
    const all = parseText('11/16 11/18 甲 428 5521\n11/19 11/23 早餐 85 5521\n11/22 11/24 乙 1,047 5521'), other = parseText('11/20 11/23 早餐 85 5521');
    expect(rows(mergeShots([all, other]).ev)).toHaveLength(4);
  });
  it('重疊處兩張讀到的金額不同：湊得起小計的那個才是對的；湊不起來就請人看', () => {
    /* 重疊的四筆裡只有一筆讀得不一樣，才認得出是同一段 */
    const L = parseText('11/16 11/18 甲 428 5521\n11/17 11/19 丁 356 5521\n11/19 11/23 早餐 85 5521\n11/22 11/24 乙 1,047 5521');
    const b = parseText('11/16 11/18 甲 428 5521\n11/17 11/19 丁 356 5521\n11/19 11/23 早餐 85 5521\n11/22 11/24 乙 1,041 5521\n附卡本期消費 1,916');
    const good = toSections(mergeShots([L, b]).ev)[0].rows[3];
    expect([good.amt, Boolean(good.unsure)]).toEqual([1047, false]);
    const c = b.map(e => e.t === 'sub' ? { ...e, amt: 9999 } : e);
    expect(toSections(mergeShots([L, c]).ev)[0].rows[3].unsure).toBe(true);
  });
});

describe('哪個月的帳單', () => {
  const ev = parseText('12/28 01/03 甲 100 5521\n01/05 01/08 乙 200 5521');
  it('檔名的民國年月優先，沒有就看最晚的入帳日', () => {
    expect(billMonth(ev, '信用卡帳單_11512.pdf', '2027-01-20')).toEqual({ y: 2026, m: 12 });
    expect(billMonth(ev, 'IMG_0001.jpg', '2027-01-20')).toEqual({ y: 2027, m: 1 });
  });
  it('跨年：月份比帳單月大的是前一年', () => {
    expect(fullDate('12/28', { y: 2027, m: 1 })).toBe('2026-12-28');
    expect(fullDate('1/5', { y: 2027, m: 1 })).toBe('2027-01-05');
  });
});

describe('截圖少讀到一個日期', () => {
  const line = (y: number, ws: [string, number][]) => ({
    text: ws.map(w => w[0]).join(' '), bbox: { x0: 0, y0: y, x1: 390, y1: y + 14 },
    words: ws.map(([text, x0]) => ({ text, bbox: { x0, y0: y, x1: x0 + text.length * 8, y1: y + 14 } })),
  });
  const shot = (rows: [string, number][][]) => readShot({
    W: 390, H: 400, crop: (l: number) => l,
    read: async (_i: number, digits: boolean) => ({ blocks: digits ? [] : [{ paragraphs: [{ lines: rows.map((r, i) => line(40 + i * 30, r)) }] }] }),
  }) as Promise<RowEv[]>;
  const full = (d: string, p: string): [string, number][] => [[d, 5], [p, 55], ['早餐店', 110], ['85', 290], ['5521', 340]];
  const one: [string, number][] = [['11/23', 55], ['早餐店', 110], ['85', 290], ['5521', 340]];

  it('其他列都有兩個日期：這一列標成看不清楚，不會默默拿入帳日當消費日', async () => {
    expect((await shot([full('11/16', '11/18'), full('11/17', '11/19'), one])).map(r => Boolean(r.badDate))).toEqual([false, false, true]);
  });
  it('這家銀行本來就只印一個日期：不用問', async () => {
    expect((await shot([one, one, one])).map(r => Boolean(r.badDate))).toEqual([false, false, false]);
  });
});
