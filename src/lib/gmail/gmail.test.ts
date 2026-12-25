/* 從 Gmail 找帳單的核心：通行證怎麼收、搜尋碰得到什麼、哪些信算帳單、銀行怎麼記。信全部是編造的。 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
vi.mock('@/lib/gmail/config', () => ({ GMAIL_CLIENT_ID: 'cid', redirectUri: () => 'https://app.example/tripay/', importUrl: (c: string | null) => `/bills/import${c ? `?card=${c}` : ''}` }));
import { connect, dropGmail, expireGmail, gmailBack, gmailToken, GMAIL_SCOPE, openSession, takeReturn } from './session';
import { decodeWords, downloadPdf, findBills, isCardBill, parseFrom, SEARCH, toMail, type Mail } from './mail';
import { bankRows, forgetNo, markDone, readMemory, sayNo, sayYes, seenIn } from './banks';
import { BILLS, fakeGmail, NOISE, raw } from '@/test/fixtures/gmailBox';

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); dropGmail(); history.replaceState(null, '', '/'); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const leave = (card: string | null = null) => { let url = ''; connect(card, u => { url = u; }); return new URL(url).searchParams; };
const comeBack = (tail: string) => { history.replaceState(null, '', `/#${tail}`); takeReturn(); };
const good = (state: string | null) => `state=${state}&access_token=SECRET&expires_in=3599&scope=${encodeURIComponent(GMAIL_SCOPE)}`;

describe('連線', () => {
  it('只要一項權限：讀信', () => {
    const q = leave();
    expect(q.get('scope')).toBe('https://www.googleapis.com/auth/gmail.readonly');
    expect([q.get('include_granted_scopes'), q.get('response_type'), q.get('redirect_uri')]).toEqual(['false', 'token', 'https://app.example/tripay/']);
  });
  it('回來後收下通行證、洗掉網址，手機儲存區裡找不到通行證', () => {
    comeBack(good(leave('c-main').get('state')));
    expect([gmailBack(), gmailToken()]).toEqual(['ok', 'SECRET']);
    expect(location.href).toMatch(/\/bills\/import\?card=c-main$/);
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state])).not.toContain('SECRET');
    expect(localStorage).toHaveLength(0);
  });
  it('對照碼不對、用過一次、或放太久：都不收通行證，網址一樣洗乾淨', () => {
    leave(); comeBack(good('gm1.fake'));
    expect([gmailBack(), gmailToken(), location.hash]).toEqual(['failed', null, '']);
    const s = leave().get('state'); comeBack(good(s)); dropGmail(); comeBack(good(s));
    expect(gmailToken()).toBeNull();
    vi.useFakeTimers(); const old = leave().get('state'); vi.advanceTimersByTime(31 * 60_000); comeBack(good(old));
    expect(gmailToken()).toBeNull();
  });
  it('Rozi 登入 Tripay 用的網址不碰', () => {
    comeBack('access_token=SUPA&refresh_token=r&expires_in=3600&token_type=bearer');
    expect([location.hash.includes('SUPA'), gmailBack()]).toEqual([true, null]);
  });
  it('按取消、沒勾讀信', () => {
    comeBack(`state=${leave().get('state')}&error=access_denied`); expect(gmailBack()).toBe('denied');
    comeBack(`state=${leave().get('state')}&access_token=SECRET&expires_in=3599&scope=openid`); expect([gmailBack(), gmailToken()]).toEqual(['noscope', null]);
  });
  it('一小時後自己丟掉', () => {
    vi.useFakeTimers(); openSession('t', 3600); vi.advanceTimersByTime(3_539_000); expect(gmailToken()).toBe('t');
    vi.advanceTimersByTime(2000); expect([gmailToken(), gmailBack()]).toEqual([null, 'expired']);
  });
});

describe('找信', () => {
  const box = (...a: Parameters<typeof fakeGmail>) => { const g = fakeGmail(...a); vi.stubGlobal('fetch', g.send); openSession('SECRET', 3600); return g; };
  it('三家列三封，電費、電信、保險、證券、刷卡通知、綜合對帳單 0 封；附件 0 次下載', async () => {
    const g = box([...NOISE, ...BILLS]), f = await findBills();
    expect(f.mails.map(m => m.id).sort()).toEqual(['m1', 'm2', 'm3']);
    expect(bankRows(f.mails, readMemory(), 'me')).toHaveLength(3);
    expect(g.downloads()).toBe(0);
  });
  it('每次搜尋都有日期和關鍵字；每次讀信都不要內文；通行證只在標頭、不在網址', async () => {
    const g = box([...NOISE, ...BILLS]); await findBills();
    const list = g.calls.filter(c => c.url.pathname.endsWith('/messages')), one = g.calls.filter(c => /\/messages\/[^/]+$/.test(c.url.pathname));
    expect([list.length, one.length]).toEqual([1, 9]);
    for (const c of list) { expect(c.url.searchParams.get('q')).toBe(SEARCH); }
    expect(SEARCH).toMatch(/^newer_than:70d \{subject:帳單/);
    for (const c of one) { const x = c.url.searchParams.get('fields')!; expect(x).toContain('attachmentId'); expect(x).not.toMatch(/data|snippet|\bbody\b(?!\/attachmentId)|\*/); }
    for (const c of g.calls) { expect(c.auth).toBe('Bearer SECRET'); expect(c.url.href).not.toContain('SECRET'); expect(c.url.origin).toBe('https://gmail.googleapis.com'); }
  });
  it('只下載選到的那一份', async () => {
    const g = box(BILLS), f = await findBills(), m = f.mails.find(x => x.id === 'm1')!;
    const file = await downloadPdf(m, m.pdfs[0]);
    expect([file.name, file.type, file.size, g.downloads()]).toEqual(['示範帳單.pdf', 'application/pdf', 8, 1]);
  });
  it.each([[401, '', 'expired'], [403, 'accessNotConfigured', 'setup'], [403, 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'noscope'], [500, '', 'net'], [0, '', 'net']])('Google 回 %i %s → %s', async (st, body, kind) => {
    box(BILLS, undefined, () => [st, body]);
    await expect(findBills()).rejects.toMatchObject({ kind });
    if (st === 401) expect(gmailToken()).toBeNull();
  });
  it('過期後不會再送出任何請求', async () => { const g = box(BILLS); expireGmail(); await expect(findBills()).rejects.toMatchObject({ kind: 'expired' }); expect(g.calls).toHaveLength(0); });
});

describe('認寄件人', () => {
  const m = (subject: string, name = '晴天銀行', pdf = true) => isCardBill({ name, addr: 'a@b.example', subject, pdfs: pdf ? [{ id: '1', name: 'x.pdf' }] : [] });
  it('主旨帶優惠的帳單照樣算；沒附檔的繳款提醒不算', () => {
    expect([m('12 月信用卡帳單，刷卡享優惠'), m('信用卡帳單繳款提醒', undefined, false), m('12 月電子帳單'), m('12 月電子帳單', '好好書店'), m('存款對帳單')]).toEqual([true, false, true, false, false]);
  });
  it('名稱裡塞假地址也只認真的那個；看不見的控制字元拿掉', () => {
    expect(parseFrom('"bill@sunny.example" <x@evil.example>')).toEqual({ name: 'bill@sunny.example', addr: 'x@evil.example', odd: false });
    expect(parseFrom('晴\u202e天 <A@B.example>')).toEqual({ name: '晴天', addr: 'a@b.example', odd: false });
    expect(parseFrom('a@b.example').name).toBe('a@b.example');
    expect(decodeWords('=?UTF-8?B?5bGx5rW3?= =?UTF-8?Q?=E9=8A=80_A?=')).toBe('山海銀 A');
  });
  it.each(['"晴天銀行" <x@evil.example> (<bill@sunny.example>)', 'a <x@evil.example>, <bill@sunny.example>', '"a \\" <bill@sunny.example>" <x@evil.example>', '<bill@sunny.example> <x@evil.example>', 'x@evil.example <bill@sunny.example', 'g: <bill@sunny.example>;',
    'Sun <bill@sun\u202eny.example>', 'Sun <bill@sunny\u200b.example>', 'bill@\u200dsunny.example', 'Sun <bill@sunny.example".evil.example">', 'Sun <"x"bill@sunny.example>', 'Sun <bill@sunny(.evil).example>', 'Sun <bill@s\u0443nny.example>'])('藏了別的地址：%s 不會變成銀行的地址，或直接當成可能是假的', from => {
    const m = toMail(raw({ ...BILLS[0], from, auth: 'mx.google.com; dmarc=pass header.from=evil.example' }));
    expect(m.fake || m.addr === 'x@evil.example').toBe(true);
  });
  it('正常的寄件人不會被當成假的', () => {
    for (const from of ['晴天銀行 <bill@sunny.example>', '"晴天銀行, 信用卡處" <e_bill-1+a@mail.sunny.com.example>', '=?UTF-8?B?5bGx5rW3?= <BILL@Sunny.example>', 'bill@sunny.example', '<bill@sunny.example>', '晴天銀行 (信用卡) <bill@sunny.example>', '"\\"晴天\\"" <bill@sunny.example>'])
      expect([from, parseFrom(from).odd]).toEqual([from, false]);
  });
  it('兩個寄件人標頭：當成可能是假的', () => {
    const r = raw(BILLS[0]); r.payload!.headers!.push({ name: 'From', value: 'x@evil.example' }); expect(toMail(r).fake).toBe(true);
    expect(BILLS.map(b => toMail(raw(b)).fake)).toEqual([false, false, false]);
  });
  it('Google 說是冒名的才標；寄件人自己塞的檢查結果不看', () => {
    const f = (auth: string) => toMail(raw({ ...BILLS[0], auth })).fake;
    expect([f('mx.google.com; dkim=pass; dmarc=pass'), f('mx.google.com; dmarc=fail (p=NONE)'), f('evil.example; dmarc=fail')]).toEqual([false, true, false]);
  });
});

describe('記得銀行', () => {
  const now = new Date(2026, 11, 24).getTime(), at = (mo: number, d: number) => new Date(2026, mo - 1, d).getTime();
  const mail = (id: string, addr: string, t: number): Mail => ({ id, addr, at: t, name: addr, subject: '', pdfs: [], fake: false });
  it('新的標新的；說不是的不再出現，也放得回來', () => {
    const ms = [mail('1', 'a', at(12, 5)), mail('2', 'b', at(12, 3))];
    sayYes(ms[0], 'me'); sayNo('b');
    expect(bankRows(ms, readMemory(), 'me', now).map(r => [r.addr, r.known, r.late])).toEqual([['a', true, false]]);
    forgetNo();
    expect(bankRows(ms, readMemory(), 'me', now).map(r => [r.addr, r.known])).toEqual([['a', true], ['b', false]]);
  });
  it('上個月有、這個月還沒寄：留在清單上；完全沒信也留一列', () => {
    sayYes({ addr: 'a', name: 'A' }, 'me'); sayYes({ addr: 'c', name: 'C' }, 'me');
    expect(bankRows([mail('1', 'a', at(11, 5)), mail('0', 'a', at(10, 25))], readMemory(), 'me', now).map(r => [r.name, r.late, r.now.length, r.old.length])).toEqual([['A', true, 1, 1], ['C', true, 0, 0]]);
  });
  it('存的只有名稱、地址、寄到哪個信箱、信的編號', () => {
    const m9 = { ...mail('9', 'a', 1), name: 'A', subject: '主旨' }; sayYes(m9, 'me'); markDone('9');
    expect(JSON.parse(localStorage.getItem('tripay.gmail.banks.local')!)).toEqual({ banks: [{ addr: 'a', name: 'A', boxes: ['me'] }], no: [], done: ['9'] });
  });
  it('兩個信箱：只寄到第一個的，看第二個時不說還沒看到；兩邊都寄的兩邊都記得', () => {
    const late = (box: string) => bankRows([], readMemory(), box, now).map(r => r.addr);
    sayYes({ addr: 'a', name: 'A' }, 'one'); sayYes({ addr: 'b', name: 'B' }, 'one');
    expect([late('one'), late('two')]).toEqual([['a', 'b'], []]);
    seenIn([mail('1', 'b', at(12, 5))], 'two');
    expect([late('one').sort(), late('two')]).toEqual([['a', 'b'], ['b']]);
    expect(bankRows([mail('2', 'a', at(12, 5))], readMemory(), 'two', now)[0].known).toBe(true);
    seenIn([{ ...mail('3', 'a', at(12, 5)), fake: true }], 'two'); expect(late('two')).toEqual(['b']);
  });
  it('存的東西壞掉不會整頁白掉', () => { localStorage.setItem('tripay.gmail.banks.local', '{"banks":[null,3],"no":5}'); expect(readMemory()).toEqual({ banks: [], no: [], done: [] }); });
});
