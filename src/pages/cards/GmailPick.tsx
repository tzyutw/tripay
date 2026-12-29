/* 匯入帳單的「從 Gmail 找」：連線 → 一家銀行一列 → 沒見過的問一次 → 下載那一份，交回 ImportPage 讀。
   每一種狀況都留著「選照片或 PDF」。 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Bar from './Bar';
import { Icon } from '@/components/Icon';
import { connect, dropGmail, gmailBack, gmailFound, gmailToken, keepFound, type Found } from '@/lib/gmail/session';
import { DAYS, downloadPdf, findBills, GmailError, mailUrl, type GmailErrorKind, type Mail, type Pdf } from '@/lib/gmail/mail';
import { bankRows, forgetNo, readMemory, sayNo, sayYes, seenIn } from '@/lib/gmail/banks';

type Trouble = GmailErrorKind | 'denied' | 'failed';
type At = { v: 'list' } | { v: 'finding' } | { v: 'getting' } | { v: 'ask' | 'open'; mail: Mail };
interface Props {
  wrap: (bar: React.ReactNode, body: React.ReactNode, foot?: React.ReactNode) => React.ReactElement;
  say: (t: React.ReactNode, p?: React.ReactNode) => React.ReactNode;
  err: React.ReactNode; clearErr: () => void; card: string | null;
  manual: (ghost?: boolean) => React.ReactNode; onBack: () => void; onFile: (f: File, mailId: string) => void;
}
const day = (t: number) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}`; };
/** 每一種連不上：發生什麼、接下來做什麼、按鈕寫什麼 */
const TROUBLE: Record<Trouble, [string, string, string]> = {
  denied: ['你沒有同意，所以沒有連上', 'Tripay 沒有看到任何一封信。改變主意的話可以再連一次。', '再連一次'],
  noscope: ['Google 沒有把讀信的權限給 Tripay', '同意畫面上如果有「查看電子郵件」的勾選框，要勾起來才找得到帳單。', '再連一次'],
  failed: ['沒有連上 Gmail', '回來的路上斷掉了，Tripay 沒有看到任何一封信。', '再連一次'],
  expired: ['連線到期了', '每次連 Gmail 大約一小時有效，再同意一次就能繼續。', '再連一次'],
  setup: ['Gmail 的連線設定還沒開好', 'Google 後台的「Gmail API」要按「啟用」。剛按的話，等幾分鐘再試。', '再找一次'],
  net: ['沒有讀到 Gmail', '可能是網路斷了，或 Google 那邊太忙。', '再找一次'],
};

export default function GmailPick({ wrap, say, err, clearErr, card, manual, onBack, onFile }: Props) {
  const [found, setFound] = useState<Found | null>(gmailFound);
  const [mem, setMem] = useState(readMemory);
  const [bad, setBad] = useState<Trouble | null>(() => { const b = gmailBack(); return b === 'ok' ? null : b; });
  const [at, setAt] = useState<At>(() => ({ v: gmailToken() && !gmailFound() ? 'finding' : 'list' }));
  const [older, setOlder] = useState(false);
  const run = useRef(0);

  const fail = (e: unknown) => { setAt({ v: 'list' }); setBad(e instanceof GmailError ? e.kind : 'net'); };
  const find = useCallback(async () => {
    const my = ++run.current;
    setBad(null); setAt({ v: 'finding' });
    try { const f = await findBills(); if (my !== run.current) return; keepFound(f); setMem(seenIn(f.mails, f.email)); setFound(f); setAt({ v: 'list' }); }
    catch (e) { if (my === run.current) fail(e); }
  }, []);
  useEffect(() => { if (gmailToken() && !gmailFound()) void find(); return () => { run.current++; }; }, [find]);
  useEffect(() => { window.scrollTo(0, 0); }, [at.v]);

  const go = () => { clearErr(); connect(card); };
  const get = async (m: Mail, p: Pdf) => {
    const my = ++run.current;
    clearErr(); setAt({ v: 'getting' });
    try { const f = await downloadPdf(m, p); if (my === run.current) onFile(f, m.id); }
    catch (e) { if (my === run.current) fail(e); }
  };
  const open = (m: Mail) => { if (!m.fake && m.pdfs.length === 1) void get(m, m.pdfs[0]); else setAt({ v: 'open', mail: m }); };
  const choose = (m: Mail, known: boolean) => { clearErr(); if (known || m.fake) open(m); else setAt({ v: 'ask', mail: m }); };   // 可能是假的不問，免得把假地址記成銀行

  const bar = (back: () => void, close = true) => <Bar title="從 Gmail 找" close={close} onBack={back} />;
  const toList = () => setAt({ v: 'list' });

  if (at.v === 'finding' || at.v === 'getting') return wrap(bar(() => { run.current++; if (at.v === 'getting') toList(); else onBack(); }),
    <>{say(at.v === 'finding' ? '正在找信用卡帳單' : '正在下載帳單')}<div className="spin" role="status" aria-label="讀取中"><i /></div></>, manual());

  if (bad) {
    const [t, p, b] = TROUBLE[bad], again = bad === 'setup' || bad === 'net';
    return wrap(bar(onBack), <>{say(t, p)}{err}</>, <>{manual()}<button className="btn" onClick={() => { if (again && gmailToken()) { if (found) setBad(null); else void find(); } else go(); }}>{b}</button></>);
  }

  if (!found) return wrap(bar(onBack), <>
    {say('讓 Tripay 找信箱裡的帳單', '接下來 Google 會先提醒這個 App 還沒驗證，按「繼續」，再問你要不要讓 Tripay 讀信。')}{err}
    <div className="fld">
      <div className="rowb"><span className="mid"><span className="t">Google 給的權限是整個信箱</span><span className="s">Tripay 只找主旨像信用卡帳單的信，不能寄信、刪信</span></span></div>
      <div className="rowb"><span className="mid"><span className="t">信和帳單只在這支手機上讀</span><span className="s">離開匯入這一頁，連線就斷了</span></span></div></div></>,
  <>{manual()}<button className="btn" onClick={go}>去 Google 同意</button></>);

  const link = (m: Mail) => <a className="btn" href={mailUrl(m, found.email)} target="_blank" rel="noopener noreferrer">打開那封信</a>;

  if (at.v === 'ask') {
    const m = at.mail;
    return wrap(bar(toList, false), <>
      {say('這是你的銀行嗎？', '第一次看到這個寄件人。說是的話會記住，下個月直接列出來。')}
      <div className="fld">{([['寄件人', m.name], ['地址', m.addr], ['主旨', m.subject], ['寄來的日子', day(m.at)]] as const).map(([l, v]) =>
        <div className="rowb" key={l}><span className="mid"><span className="s">{l}</span><span className="t">{v}</span></span></div>)}</div></>,
    <><button className="btn gh" onClick={() => { setMem(sayNo(m.addr)); toList(); }}>不是</button>
      <button className="btn" onClick={() => { setMem(sayYes(m, found.email)); open(m); }}>是我的銀行</button></>);
  }

  if (at.v === 'open') {
    const m = at.mail;
    if (m.fake) return wrap(bar(toList, false), <>{say('這封信可能是假的', `寄件地址寫的是 ${m.addr}，但 Google 查不出真的是它寄的，所以 Tripay 不會打開附件。先到銀行的 App 確認比較安全。`)}</>, manual(false));
    if (!m.pdfs.length) return wrap(bar(toList, false), <>{say('這封信沒有附 PDF', '到 Gmail 打開那封信，照信裡的方式下載帳單，再回來按「選照片或 PDF」。')}
      <div className="fld"><div className="rowb"><span className="mid"><span className="t">{m.subject}</span><span className="s">{day(m.at)} 寄的，{m.addr}</span></span></div></div></>, <>{manual()}{link(m)}</>);
    return wrap(bar(toList, false), <>{say('哪一份是帳單？', `這封信附了 ${m.pdfs.length} 份 PDF。`)}
      <div className="fld">{m.pdfs.map(p => <button className="rowb" key={p.id} onClick={() => void get(m, p)}><span className="mid"><span className="t">{p.name}</span></span><Icon name="next" size={16} /></button>)}</div></>, manual());
  }

  // ── 清單 ────────────────────────────────────────────────────────────────────
  const rows = bankRows(found.mails, mem, found.email), hidden = mem.no.filter(a => found.mails.some(m => m.addr === a)).length;
  const olds = rows.flatMap(r => r.old.map(m => ({ r, m }))).sort((a, b) => b.m.at - a.m.at), month = new Date().getMonth() + 1;
  const back = hidden > 0 && <button className="rowb" onClick={() => setMem(forgetNo())}><span className="mid"><span className="t">你說不是的 {hidden} 個寄件人</span><span className="s">按一下放回清單</span></span></button>;
  const more = found.more && <p className="hint">像帳單的信太多，只看了最新的 300 封。</p>;
  if (!rows.length) return wrap(bar(onBack), <>{say('這個信箱沒有信用卡帳單', `看了 ${found.email} 最近 ${DAYS} 天的信。帳單如果寄到別的信箱，可以換一個帳號找。`)}{err}
    <div className="fld">{back}{more}</div></>, <>{manual()}<button className="btn" onClick={() => { dropGmail(); go(); }}>換一個帳號</button></>);

  const item = (name: string, m: Mail, known: boolean, late: boolean) => <button className="rowb" key={m.id} onClick={() => choose(m, known)}>
    <span className="mid"><span className="t">{name}</span>
      <span className="s">{late ? `${month} 月的還沒看到，最近一份是 ${day(m.at)}` : `${day(m.at)} 寄的`}{!m.pdfs.length && '，沒有附 PDF'}</span>
      {!known && <span className="s">{m.addr}</span>}
      {m.fake && <span className="s warn">可能是假的</span>}</span>
    {mem.done.includes(m.id) ? <span className="pill gr">匯入過了</span> : !known && <span className="pill ind">新的</span>}
    <Icon name="next" size={16} /></button>;
  return wrap(bar(onBack), <>
    {say('選一份帳單', `${found.email} 最近 ${DAYS} 天的信`)}{err}
    <div className="fld gmailrows">
      {rows.map(r => r.now.length ? r.now.map(m => item(r.name, m, r.known, r.late))
        : <div className="rowb" key={r.addr}><span className="mid"><span className="t">{r.name}</span><span className="s">{month} 月的還沒看到</span></span></div>)}
      {olds.length > 0 && !older && <button className="rowb" onClick={() => setOlder(true)}><span className="mid"><span className="t">更早的 {olds.length} 份</span></span><Icon name="down" size={16} /></button>}
      {older && olds.map(({ r, m }) => item(r.name, m, r.known, false))}
      {back}{more}</div>
    <div className="fld"><button className="rowb" onClick={go}><span className="mid"><span className="t">換一個帳號</span><span className="s">帳單也寄到別的 Gmail 的話</span></span><Icon name="next" size={16} /></button></div></>, manual());
}
