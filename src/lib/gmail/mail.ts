/* 從 Gmail 找信用卡帳單。手機直接問 Google，不經過 Tripay 的伺服器。
 * 只要寄件人、主旨、日期、附件檔名；信的內文不要求 Google 送來（`fields` 裡沒有）。 */
import { expireGmail, gmailToken, type Found } from './session';

export interface Pdf { id: string; name: string }
export interface Mail { id: string; at: number; name: string; addr: string; subject: string; pdfs: Pdf[]; /** Google 說寄件人是冒名的 */ fake: boolean }
export type GmailErrorKind = 'expired' | 'setup' | 'noscope' | 'net';
export class GmailError extends Error { constructor(readonly kind: GmailErrorKind) { super(`Gmail：${kind}`); this.name = 'GmailError'; } }

const API = 'https://gmail.googleapis.com/gmail/v1/users/me/';
export const DAYS = 70;
const PAGES = 3, PER_PAGE = 100, AT_ONCE = 6;

/* 不是信用卡帳單的：別種帳單、存款投資、以及「你刷了一筆」「記得繳」這類通知 */
const NOT_BILL = ['電費', '水費', '瓦斯', '電信', '保險', '人壽', '產險', '證券', '基金', '發票', '停車', '有線電視', '健保', '勞保'];
/* 銀行會把優惠寫進帳單主旨，所以有附 PDF 的不看這一條 */
const NOTICE = /消費通知|刷卡通知|交易通知|即時消費|繳款提醒|繳費提醒|繳款成功|繳費成功|繳款完成|扣繳|扣款|入帳通知|代繳|分期|優惠|回饋/;
const OTHER_FROM = /電信|遠傳|台灣大哥大|人壽|產險|保險|證券|投信|電力|自來水|瓦斯|(^|[.@])(cht|fetnet|taiwanmobile|taipower|aptg)\./i;
const BILL = /帳單|賬單|帐单|statement/i, CARD = /信用卡|卡費|credit\s*card|card statement/i, BANK = /銀行|bank/i;

/** 搜尋字：最近 70 天、主旨像帳單、別種帳單先排掉。垃圾信 Gmail 預設就不搜 */
export const SEARCH = `newer_than:${DAYS}d {subject:帳單 subject:對帳單 subject:信用卡帳單 subject:statement} ${NOT_BILL.map(w => `-subject:${w}`).join(' ')}`;

export function isCardBill(m: Pick<Mail, 'name' | 'addr' | 'subject' | 'pdfs'>): boolean {
  const files = m.pdfs.map(p => p.name).join(' ');
  if (!BILL.test(m.subject) || (!m.pdfs.length && NOTICE.test(m.subject)) || NOT_BILL.some(w => m.subject.includes(w)) || OTHER_FROM.test(`${m.name} ${m.addr}`)) return false;
  if (CARD.test(`${m.subject} ${files}`)) return true;
  /* 主旨沒寫信用卡：要像銀行寄的，而且不是存款或綜合對帳單 */
  return BANK.test(`${m.name} ${m.subject}`) && !/綜合|存款|存摺|帳戶|投資|貸款|理財/.test(m.subject);
}

/* 看不見的字、左右翻轉的控制字元拿掉，免得名稱或地址看起來像別人 */
const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
/** 信件標頭裡編碼過的中文 */
export function decodeWords(s: string): string {
  return s.replace(/(=\?[^?]+\?[bq]\?[^?]*\?=)\s+(?==\?)/gi, '$1').replace(/=\?([^?*]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi, (all, set: string, enc: string, t: string) => {
    try {
      const bin = /b/i.test(enc) ? atob(t) : t.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
      return new TextDecoder(set).decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
    } catch { return all; }
  });
}
/* 地址只收一般的英數符號。看不見的字、長得像英文的外文字母、引號都不收，也不幫忙刪掉再收 */
const ADDR = "[\\w.!#$%&'*+/=?^`{|}~-]+@[a-z0-9-]+(?:\\.[a-z0-9-]+)+";
/** 「名稱 <地址>」。名稱、引號、括號註解裡都可以塞一個假地址，所以先把那些拿掉，
 *  剩下的要剛好是一個地址；看不出是哪一個就 `odd`，當成可能是假的。 */
export function parseFrom(raw: string): { name: string; addr: string; odd: boolean } {
  let bare = '', label = '', depth = 0, quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '\\' && (quoted || depth)) { i++; if (quoted) label += raw[i] ?? ''; continue; }
    if (quoted) { if (c === '"') { quoted = false; bare += c; } else label += c; continue; }
    if (c === '(') { depth++; continue; }
    if (c === ')' && depth) { depth--; bare += ' '; continue; }
    if (depth) continue;
    if (c === '"') { quoted = true; continue; }
    bare += c; label += c;
  }
  const one = new RegExp(`^[^<>,;:]*<\\s*(${ADDR})\\s*>\\s*$`, 'i').exec(bare) ?? new RegExp(`^\\s*(${ADDR})\\s*$`, 'i').exec(bare);
  const odd = !one || depth > 0 || quoted, addr = (one ? one[1] : clean(raw)).toLowerCase();
  return { addr, odd, name: (!odd && bare.includes('<') && clean(decodeWords(label.slice(0, label.lastIndexOf('<'))))) || addr };
}

interface Part { filename?: string; mimeType?: string; headers?: { name: string; value: string }[]; body?: { attachmentId?: string }; parts?: Part[] }
export interface RawMail { id: string; internalDate?: string; payload?: Part }
export function toMail(r: RawMail): Mail {
  const heads = r.payload?.headers ?? [], head = (n: string) => heads.find(h => h.name.toLowerCase() === n)?.value ?? '';
  const pdfs: Pdf[] = [];
  const walk = (p?: Part) => { if (!p) return; if (p.body?.attachmentId && (/\.pdf$/i.test(p.filename ?? '') || p.mimeType === 'application/pdf')) pdfs.push({ id: p.body.attachmentId, name: clean(p.filename ?? '') || '帳單.pdf' }); p.parts?.forEach(walk); };
  walk(r.payload);
  /* 收信的 Google 會把自己的檢查結果放在最上面；底下的可能是寄件人自己塞的，不看 */
  const auth = head('authentication-results');
  const { name, addr, odd } = parseFrom(head('from')), froms = heads.filter(h => h.name.toLowerCase() === 'from').length;
  return { id: r.id, at: Number(r.internalDate) || 0, name, addr, subject: clean(decodeWords(head('subject'))), pdfs, fake: odd || froms !== 1 || /^\s*mx\.google\.com\b/i.test(auth) && /\bdmarc=fail\b/i.test(auth) };
}

async function get<T>(path: string): Promise<T> {
  const token = gmailToken();
  if (!token) throw new GmailError('expired');
  let r: Response;
  try { r = await fetch(API + path, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }); }
  catch { throw new GmailError('net'); }
  if (r.ok) return r.json().catch(() => { throw new GmailError('net'); }) as Promise<T>;
  if (r.status === 401) { if (gmailToken() === token) expireGmail(); throw new GmailError('expired'); }
  const why = r.status === 403 ? await r.text().catch(() => '') : '';
  throw new GmailError(/SERVICE_DISABLED|accessNotConfigured/.test(why) ? 'setup' : /SCOPE_INSUFFICIENT|insufficientPermissions/.test(why) ? 'noscope' : 'net');
}

const PART = 'filename,mimeType,body/attachmentId';
const FIELDS = `id,internalDate,payload(headers,${PART},parts(${PART},parts(${PART},parts(${PART},parts(${PART})))))`;

/** 找出最近像信用卡帳單的信，新的在前 */
export async function findBills(): Promise<Found> {
  const { emailAddress: email } = await get<{ emailAddress: string }>('profile?fields=emailAddress');
  const ids: string[] = []; let page = '';
  for (let i = 0; i < PAGES && (i === 0 || page); i++) {
    const r = await get<{ messages?: { id: string }[]; nextPageToken?: string }>(`messages?${new URLSearchParams({ q: SEARCH, maxResults: String(PER_PAGE), fields: 'messages/id,nextPageToken', ...(page && { pageToken: page }) })}`);
    ids.push(...(r.messages ?? []).map(m => m.id)); page = r.nextPageToken ?? '';
  }
  const mails: Mail[] = [];
  for (let i = 0; i < ids.length; i += AT_ONCE)
    mails.push(...(await Promise.all(ids.slice(i, i + AT_ONCE).map(id => get<RawMail>(`messages/${encodeURIComponent(id)}?${new URLSearchParams({ format: 'full', fields: FIELDS })}`)))).map(toMail));
  return { email, mails: mails.filter(m => m.addr && isCardBill(m)).sort((a, b) => b.at - a.at), more: !!page };
}

/** 下載選到的那一份。只放在記憶體，交給既有的讀檔 */
export async function downloadPdf(m: Mail, p: Pdf): Promise<File> {
  const r = await get<{ data?: string }>(`messages/${encodeURIComponent(m.id)}/attachments/${encodeURIComponent(p.id)}?fields=data`);
  const bin = atob((r.data ?? '').replace(/-/g, '+').replace(/_/g, '/'));
  return new File([Uint8Array.from(bin, c => c.charCodeAt(0))], /\.pdf$/i.test(p.name) ? p.name : `${p.name}.pdf`, { type: 'application/pdf' });
}

export const mailUrl = (m: Mail, email: string) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#all/${encodeURIComponent(m.id)}`;
