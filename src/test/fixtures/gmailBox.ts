/* 編造的信箱：寄件人、地址、主旨全部是假的（.example 網域不會有真的信）。單元測試、量測靶、流程測試共用。 */
import type { RawMail } from '@/lib/gmail/mail';

export interface FakeMail { id: string; from: string; subject: string; /** 幾天前寄的 */ ago?: number; at?: number; pdfs?: string[]; auth?: string }
export const NOISE: FakeMail[] = [
  { id: 'n1', from: '台灣電力公司 <bill@power.example>', subject: '12 月電費電子帳單', pdfs: ['電費.pdf'] },
  { id: 'n2', from: '遠方電信 <bill@tel.example>', subject: '電信費帳單，可用信用卡繳', pdfs: ['bill.pdf'] },
  { id: 'n3', from: '安心產物保險 <n@ins.example>', subject: '保險費帳單通知', pdfs: ['x.pdf'] },
  { id: 'n4', from: '大發證券 <n@sec.example>', subject: '證券月對帳單', pdfs: ['x.pdf'] },
  { id: 'n5', from: '晴天銀行 <notice@sunny.example>', subject: '信用卡消費通知：您有一筆帳單外消費' },
  { id: 'n6', from: '晴天銀行 <notice@sunny.example>', subject: '綜合對帳單', pdfs: ['x.pdf'] },
];
export const BILLS: FakeMail[] = [
  { id: 'm1', from: '"晴天銀行" <bill@sunny.example>', subject: '晴天銀行信用卡電子帳單', pdfs: ['示範帳單.pdf'] },
  { id: 'm2', from: '=?UTF-8?B?5bGx5rW36YqA6KGM?= <estatement@hills.example>', subject: '山海銀行 12 月信用卡對帳單', pdfs: ['bill.pdf'] },
  { id: 'm3', from: 'Harbor Bank <no-reply@harbor.example>', subject: 'Your credit card statement is ready' },
];
export const raw = (m: FakeMail, now = Date.now()): RawMail => ({
  id: m.id, internalDate: String(m.at ?? now - (m.ago ?? 0) * 864e5),
  payload: { mimeType: 'multipart/mixed', headers: [
    ...(m.auth ? [{ name: 'Authentication-Results', value: m.auth }] : []), { name: 'From', value: m.from }, { name: 'Subject', value: m.subject }],
  parts: [{ mimeType: 'multipart/alternative', filename: '', parts: [{ mimeType: 'text/html', filename: '', body: {} }] },
    ...(m.pdfs ?? []).map((f, i) => ({ mimeType: 'application/octet-stream', filename: f, body: { attachmentId: `${m.id}-a${i}` } }))] },
});

/** 假的 Gmail：照網址回答，並記下每一次請求。`fail` 回一個狀態碼（0＝斷網） */
export function fakeGmail(mails: FakeMail[], pdf: () => Promise<string> | string = () => btoa('%PDF-1.4'), fail: () => [number, string?] | null = () => null) {
  const calls: { url: URL; auth: string | null }[] = [];
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  const send = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input), p = url.pathname.replace('/gmail/v1/users/me/', '');
    calls.push({ url, auth: new Headers(init?.headers).get('authorization') });
    const f = fail();
    if (f) { if (!f[0]) throw new TypeError('Failed to fetch'); return new Response(f[1] ?? '', { status: f[0] }); }
    if (p === 'profile') return json({ emailAddress: 'rozi@mail.example' });
    if (p === 'messages') return json({ messages: mails.map(m => ({ id: m.id })) });
    if (p.includes('/attachments/')) return json({ data: (await pdf()).replace(/\+/g, '-').replace(/\//g, '_') });
    const m = mails.find(x => p === `messages/${x.id}`);
    return m ? json(raw(m)) : json({}, 404);
  };
  return { calls, send, downloads: () => calls.filter(c => c.url.pathname.includes('/attachments/')).length };
}
