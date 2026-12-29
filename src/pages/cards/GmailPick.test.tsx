/* 匯入帳單的「從 Gmail 找」。Gmail 用編造的信箱；讀 PDF 那一段換成假的，問密碼的順序跟真的一樣。 */
import { readFileSync } from 'fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { render } from '@/test/utils';
import { bootStub, rows, stub } from '@/test/stubSupabase';

const cfg = vi.hoisted(() => ({ GMAIL_CLIENT_ID: 'cid' }));
vi.mock('@/lib/supabaseClient', () => ({ get supabase() { return stub(); } }));
vi.mock('@/lib/gmail/config', () => ({ get GMAIL_CLIENT_ID() { return cfg.GMAIL_CLIENT_ID; }, redirectUri: () => 'https://app.example/', importUrl: () => '/bills/import' }));
const readPdf = vi.hoisted(() => vi.fn());
vi.mock('@/lib/billImport/reader', () => ({ readPdf, closeReader: async () => {} }));
import { connect, dropGmail, gmailToken, openSession, takeReturn } from '@/lib/gmail/session';
import { parseText } from '@/lib/billImport/engine';
import { BILLS, fakeGmail, NOISE, type FakeMail } from '@/test/fixtures/gmailBox';
import ImportPage from './ImportPage';

const BILL = readFileSync('src/test/fixtures/bills/示範帳單.txt', 'utf8');
const text = () => document.body.textContent ?? '';
const btn = (n: string | RegExp) => screen.getByRole('button', { name: n });
const press = (n: string | RegExp) => fireEvent.click(btn(n));
const see = (t: string) => waitFor(() => expect(text()).toContain(t));
const manual = () => expect(document.querySelectorAll('.filebtn input[type=file]')).toHaveLength(1);
beforeEach(async () => {
  await new Promise(r => setTimeout(r));   // 上一題離開匯入頁時排的「丟掉通行證」先跑完
  localStorage.clear(); dropGmail(); cfg.GMAIL_CLIENT_ID = 'cid'; window.scrollTo = () => {}; vi.spyOn(console, 'error').mockImplementation(() => {});
  readPdf.mockReset().mockImplementation(async (_f: File, ask: (w: boolean) => Promise<string | null>) => await ask(false) === null ? null : { ev: parseText(BILL, []), looked: false });
});
afterEach(() => vi.unstubAllGlobals());

const open = async (box: FakeMail[] = [...BILLS, ...NOISE], fail?: () => [number, string?] | null, connected = true) => {
  await bootStub('p2=1');
  const g = fakeGmail(box, undefined, fail); vi.stubGlobal('fetch', g.send);
  if (connected) openSession('SECRET', 3600);
  const r = render(<ImportPage />, { route: '/bills/import' });
  await waitFor(() => expect(document.querySelector('.spin')).toBeNull());
  return Object.assign(g, r);
};

describe('從 Gmail 找', () => {
  it('沒設定編號：入口不出現', async () => { cfg.GMAIL_CLIENT_ID = ''; await open([], undefined, false); expect(text()).toContain('選照片或 PDF'); expect(screen.queryByText('從 Gmail 找')).toBeNull(); });

  it('還沒連：先說清楚權限，按了才去 Google', async () => {
    const g = await open(BILLS, undefined, false);
    press(/從 Gmail 找/);
    expect(text()).toContain('Google 給的權限是整個信箱'); manual();
    expect(g.calls).toHaveLength(0);
  });

  it('從 Google 回來直接看到三家，都標新的；問過才下載，走既有的密碼、核對、匯入', async () => {
    const g = await open();
    expect(document.querySelectorAll('.gmailrows .rowb')).toHaveLength(3);
    expect(screen.getAllByText('新的')).toHaveLength(3); manual();
    press(/晴天銀行/);
    expect(text()).toContain('這是你的銀行嗎？'); expect(text()).toContain('bill@sunny.example');
    expect(g.downloads()).toBe(0);
    press('是我的銀行');
    await see('這份 PDF 有密碼'); expect(g.downloads()).toBe(1);
    fireEvent.change(screen.getByLabelText('密碼'), { target: { value: 'PW1234' } }); press('打開');
    await see('這張附卡是誰在用？'); press(/小明/);
    expect(text()).toContain('$ 10,713');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '2026-12' } });
    const n = rows().expenses.length; press(/^沒錯，記進/); await see('記好了');
    expect(rows().expenses).toHaveLength(n + 19);
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toMatch(/SECRET|PW1234|信用卡電子帳單/);
    press('再匯入一份');
    expect(screen.getAllByText('匯入過了')).toHaveLength(1); expect(screen.getAllByText('新的')).toHaveLength(2);
    /* 記得了，第二次不再問 */
    press(/晴天銀行/); await see('這份 PDF 有密碼'); expect(g.downloads()).toBe(2);
  });

  it('不輸密碼就關掉：回到 Gmail 的清單', async () => {
    await open(); press(/晴天銀行/); press('是我的銀行'); await see('這份 PDF 有密碼'); press('關閉表單');
    expect(text()).toContain('選一份帳單');
  });

  it('說不是：從清單消失，下載 0 次；也放得回來', async () => {
    const g = await open(); press(/晴天銀行/); press('不是');
    expect(text()).not.toContain('bill@sunny.example'); expect(g.downloads()).toBe(0);
    press(/你說不是的 1 個寄件人/); expect(text()).toContain('bill@sunny.example');
  });

  it('只有連結的：列出來，帶去那封信，不下載', async () => {
    const g = await open(); press(/Harbor Bank/); press('是我的銀行');
    const a = screen.getByRole('link', { name: '打開那封信' }) as HTMLAnchorElement;
    expect([a.href, a.rel]).toEqual(['https://mail.google.com/mail/?authuser=rozi%40mail.example#all/m3', 'noopener noreferrer']);
    expect(g.downloads()).toBe(0); manual();
  });

  it('可能是假的：不問是不是銀行、不打開附件、不記住地址', async () => {
    const g = await open([{ ...BILLS[0], auth: 'mx.google.com; dmarc=fail' }]);
    press(/晴天銀行/);
    expect(text()).toContain('這封信可能是假的'); expect(g.downloads()).toBe(0); manual();
    expect(localStorage.getItem('tripay.gmail.banks.local')).toBeNull();
  });

  it('一封附兩份 PDF：讓人選', async () => {
    const g = await open([{ ...BILLS[0], pdfs: ['帳單.pdf', '權益.pdf'] }]);
    press(/晴天銀行/); press('是我的銀行'); expect(g.downloads()).toBe(0); press('帳單.pdf'); await see('這份 PDF 有密碼');
  });

  it('沒找到：寫出看的是哪個信箱', async () => { await open(NOISE); expect(text()).toContain('rozi@mail.example 最近 70 天'); btn('換一個帳號'); manual(); });

  it('有找到帳單也能換帳號', async () => { await open(); btn(/^換一個帳號/); manual(); });

  it.each([[[403, 'SERVICE_DISABLED'], 'Gmail API'], [[0], '沒有讀到 Gmail'], [[401], '連線到期了']] as const)('%s：說得出原因，也能自己選檔', async (f, t) => {
    await open(BILLS, () => f as unknown as [number, string?]); await see(t); manual();
  });

  it('按取消、沒勾權限、對照碼不對：都有說明，也能自己選檔', async () => {
    for (const [tail, t] of [['error=access_denied', '你沒有同意'], ['access_token=x&expires_in=3599&scope=openid', '沒有把讀信的權限'], ['error=server_error', '沒有連上 Gmail']]) {
      let u = ''; connect(null, x => { u = x; });
      history.replaceState(null, '', `/#state=${new URL(u).searchParams.get('state')}&${tail}`); takeReturn();
      const g = await open(BILLS, undefined, false);
      expect(text()).toContain(t); manual(); btn('再連一次'); expect(g.calls).toHaveLength(0);
      g.unmount(); await new Promise(r => setTimeout(r));
    }
  });

  it('讀不懂的 PDF：0 筆新增，回到清單並說原因', async () => {
    readPdf.mockResolvedValue({ ev: [], looked: false });
    await open(); const n = rows().expenses.length; press(/晴天銀行/); press('是我的銀行');
    await see('找不到消費明細'); expect(text()).toContain('選一份帳單'); expect(rows().expenses).toHaveLength(n);
  });

  it('只有正卡消費：說沒有要記的', async () => {
    readPdf.mockResolvedValue({ ev: parseText(BILL.slice(0, BILL.indexOf('正卡本期消費 5,301') + 13), []), looked: false });
    await open(); press(/晴天銀行/); press('是我的銀行');
    await see('這份帳單沒有附卡消費');
  });

  it('離開匯入頁，通行證就丟掉', async () => {
    const r = await open(); expect(gmailToken()).toBe('SECRET'); r.unmount();
    await waitFor(() => expect(gmailToken()).toBeNull());
  });
});
