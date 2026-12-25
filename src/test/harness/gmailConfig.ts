/* 量測靶的 Gmail 設定（vite.config.ts 的 harness alias 換進來）。`?gm=` 沒給就跟沒設定一樣，入口不出現。
 * 給了就換上編造的信箱，一封真的信都不會碰到：
 *   gm=1 還沒連　gm=list 三家　gm=known 記得的銀行、有一家還沒寄、有匯入過的　gm=long 長名字
 *   gm=many 一封多份 PDF、可能是假的　gm=empty 沒找到　gm=setup／net 連不上　gm=denied／noscope／failed／expired 回來的結果 */
import { BILLS, NOISE, fakeGmail, type FakeMail } from '../fixtures/gmailBox';
import pdfUrl from '../fixtures/bills/示範帳單_密碼1234.pdf?url';

const gm = new URLSearchParams(location.search).get('gm');
export const GMAIL_CLIENT_ID = gm ? 'demo.apps.googleusercontent.com' : '';
export const redirectUri = () => location.href.split('#')[0];
export const importUrl = () => location.href.split('#')[0];

const LONG: FakeMail[] = [{ id: 'l1', from: '名字特別特別長的第一國際商業儲蓄銀行信用卡事業處客戶服務中心 <very-long-electronic-statement-sender-address@credit-card.notification.longbank.example>', subject: '名字特別特別長的第一國際商業儲蓄銀行信用卡電子帳單暨重要權益變更通知書', pdfs: ['名字特別特別長的檔名_信用卡電子帳單_2026年12月_正本.pdf', 'terms_and_conditions_very_long_file_name_without_any_space.pdf'] }];
const MANY: FakeMail[] = [{ ...BILLS[0], pdfs: ['信用卡帳單.pdf', '權益說明.pdf'] }, { id: 'f1', from: '晴天銀行 <bill@sunnny.example>', subject: '信用卡帳單逾期', pdfs: ['a.pdf'], auth: 'mx.google.com; spf=fail; dmarc=fail' }];
if (gm) {
  localStorage.removeItem('tripay.gmail.banks.local');
  if (gm === 'known') localStorage.setItem('tripay.gmail.banks.local', JSON.stringify({ banks: [{ addr: 'bill@sunny.example', name: '晴天銀行', boxes: ['rozi@mail.example'] }, { addr: 'card@island.example', name: '離島銀行', boxes: ['rozi@mail.example'] }], no: ['no-reply@harbor.example'], done: ['m1'] }));
  const box = gm === 'empty' ? NOISE : gm === 'long' ? LONG : gm === 'many' ? MANY
    : gm === 'known' ? [...BILLS, { ...BILLS[0], id: 'o1', ago: 32 }, { ...BILLS[1], id: 'o2', ago: 33 }] : [...BILLS, ...NOISE];
  const pdf = async () => { const b = new Uint8Array(await (await real(pdfUrl)).arrayBuffer()); let s = ''; for (const c of b) s += String.fromCharCode(c); return btoa(s); };
  const fake = fakeGmail(box, pdf, () => gm === 'setup' ? [403, 'SERVICE_DISABLED'] : gm === 'net' ? [0] : null), real = window.fetch.bind(window);
  window.fetch = (i, init) => String(i).startsWith('https://gmail.googleapis.com/') ? fake.send(String(i), init) : real(i, init);
}
export const START = gm;
