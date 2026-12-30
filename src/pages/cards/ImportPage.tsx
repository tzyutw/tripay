/* S-12 匯入帳單：選照片或 PDF → 核對（一頁只問一件事）→ 確認 → 記進那個月。
   流程與文案照原型 bill-import/prototype/app.js。檔案只在這支手機上讀。 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@/components/Icon';
import Avatar from '@/components/shared/Avatar';
import ReadError from '@/components/shared/ReadError';
import { CardName, PersonAvatar } from '@/components/shared/PersonBits';
import Bar from './Bar';
import GmailPick from './GmailPick';
import { fetchTripBooks, isClosed, primaryCards, refreshCards, useCards, usePeople, useStatements, ymOf } from '@/lib/cards';
import { billName } from '@/lib/statement';
import { MSG_NO_CARD_B, MSG_NO_CARD_T, MSG_READ_FAIL_BILLS_T } from '@/lib/messages';
import { billMonth, mergeShots, parseLine, parseText, type Ev } from '@/lib/billImport/engine';
import {
  bmOf, countedNote, findTwins, gapOf, guessPrimary, importedElsewhere, markRows, needsLook, NEW, pairKey, sumOf, splitShared, toImport, ymText, type ImportRow, type ImportSection,
} from '@/lib/billImport/plan';
import { GMAIL_CLIENT_ID } from '@/lib/gmail/config';
import { dropGmail, gmailBack } from '@/lib/gmail/session';
import { markDone } from '@/lib/gmail/banks';
import { fetchDailyBook } from '@/lib/household/api';
import { useSelf } from '@/lib/self';
import StickyFoot from '@/components/shared/StickyFoot';
import { gap as spaced, money } from '@/lib/format';
import { ERR_CLOSED, importBill, type ImportInput, type ImportResult } from '@/lib/billImport/write';
import { useHousehold } from '@/lib/household/api';
import { categoriesOf } from '@/lib/household/categories';
import { ymOf as monthOf, monthSum } from '@/lib/household/ledger';
import { fetchSeenTrips, primaryPayload, refreshPrimary, savePrimary, usePrimaryRows, type SavePrimary } from '@/lib/primaryCard/api';
import { billDate, bookDate, foreignOf, glue, peelPays, planPrimary, primarySection, shopOf, takenByPrimary, titleOf, type RowPick, type TripSide } from '@/lib/primaryCard/match';
import { EditSheet, PrimaryList, sumItems, type Item } from '@/components/primary/PrimaryList';
import { newId } from '@/lib/expenseDraft';

type View = 'pick' | 'gmail' | 'paste' | 'pw' | 'read' | 'check' | 'done';
interface Data { ev: Ev[]; shots: Ev[][]; ym: string; primaryId: string; secs: ImportSection[]; /** 正卡那一段裡繳上期帳單的，不是消費 */ pays: ImportRow[] }
/** 正卡這一輪答過的。same 還沒按「選好了」，said 按過了 */
interface Answered { same: Record<string, boolean>; said: ReadonlyMap<string, boolean>; side: Record<number, TripSide>; sideOk: boolean; picks: Record<number, RowPick> }
const A0: Answered = { same: {}, said: new Map(), side: {}, sideOk: false, picks: {} };
/** 記進去之後，完成頁要說的 */
interface PrimaryDone { n: number; sum: number; notes: string[]; ym: string }
interface SaveInput extends ImportInput { /** 附卡都記過、那個月也結算了：只記正卡，帳單不動 */ only: string | null; primary: SavePrimary | null; done: PrimaryDone | null }
/** 切段，順便把繳款拿出來 */
const split = (...a: Parameters<typeof toImport>): Pick<Data, 'secs' | 'pays'> => {
  const secs = toImport(...a), main = primarySection(secs), p = main && peelPays(main);
  return { secs: p ? secs.map(s => s === main ? p.sec : s) : secs, pays: p?.pays ?? [] };
};
const TITLE = '匯入帳單', PICK_FILE = '選照片或 PDF';
const today = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };
const num = (s: string) => { const n = parseFloat(s.normalize('NFKC').replace(/[,\s$]/g, '').replace('−', '-')); return Number.isFinite(n) ? n : null; };
/** 前後各半年，加上讀出來的那個月 */
const months = (ym: string) => {
  const { y, m } = bmOf(ym);
  return Array.from({ length: 13 }, (_, i) => { const t = y * 12 + m - 1 + 6 - i; return ymText({ y: Math.floor(t / 12), m: t % 12 + 1 }); });
};

export default function ImportPage() {
  const navigate = useNavigate(), [sp] = useSearchParams(), qc = useQueryClient();
  const qPeople = usePeople(), qCards = useCards(), qSts = useStatements();
  const qTrips = useQuery({ queryKey: ['trip-books'], queryFn: fetchTripBooks, staleTime: 0 });
  /* 旅遊、日常都可能記過同一筆，每次打開都重讀，剛記的才比得到。讀不到就不能匯入：比不出來會跟家人多要一次錢 */
  const qDaily = useQuery({ queryKey: ['daily-book'], queryFn: fetchDailyBook, staleTime: 0 }), qSelf = useSelf();
  /* 正卡：預設不記；按過一次「也要記」，這張卡以後都先帶進來 */
  const qPast = usePrimaryRows(), [mainOn, setMainOn] = useState<boolean | null>(null), [ms, setMs] = useState<Answered>(A0);
  const [list, setList] = useState(false), [editing, setEditing] = useState<number | null>(null);
  /* 剛從 Google 的同意畫面回來，直接接著找帳單 */
  const [fromGoogle] = useState(() => gmailBack() !== null);
  const [view, setView] = useState<View>(fromGoogle ? 'gmail' : 'pick');
  /* 這份是從哪裡選的：打不開、不輸密碼、想換一份時回到那裡 */
  const [home, setHome] = useState<'pick' | 'gmail'>(fromGoogle ? 'gmail' : 'pick'), mailId = useRef<string | null>(null);
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState({ text: '', slow: false });
  const [prog, setProg] = useState(0);
  const [wrong, setWrong] = useState(false), [pw, setPw] = useState('');
  const [text, setText] = useState('');
  const [at, setAt] = useState<number | null>(null), [ed, setEd] = useState<number | null>(null);
  /* 是不是同一筆：same 還沒按「選好了」，said 按過了。鍵是「帳單哪一筆＋那邊哪一筆」 */
  const [same, setSame] = useState<Record<string, boolean>>({}), [said, setSaid] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [result, setResult] = useState<ImportResult | null>(null);
  /* 同一份內容重按，帶同一個編號，資料庫才認得出是同一次；改過答案就是新的一次 */
  const saveId = useRef({ key: '', id: '' });
  const run = useRef(0), pwDone = useRef<((v: string | null) => void) | null>(null), ocrReady = useRef(false);

  const stop = () => { run.current++; pwDone.current?.(null); pwDone.current = null; };
  useEffect(() => () => { stop(); void import('@/lib/billImport/reader').then(m => m.closeReader()); }, []);
  /* 離開匯入頁就丟掉 Gmail 通行證。等一拍再看：開發模式會假裝離開一次又馬上回來 */
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; setTimeout(() => { if (!here.current) dropGmail(); }); }; }, []);
  /* 換一題就回到最上面，不然長明細看完，下一題會停在頁面中間 */
  useEffect(() => { window.scrollTo(0, 0); }, [view, at, list, mainOn]);

  const save = useMutation({
    /* 先寫附卡，再寫正卡。附卡重做一次不會重複；正卡是一次寫完，中途斷線就是整份沒寫 */
    mutationFn: async ({ only, primary, done: _d, ...bill }: SaveInput): Promise<ImportResult> => {
      const r = only ? { tripId: only, added: 0, dup: 0, moved: 0 } : await importBill(bill);
      if (primary) await savePrimary(primary);
      return r;
    },
    onSuccess: r => { if (mailId.current) markDone(mailId.current); setResult(r); setView('done'); },
    onError: e => setErr((e as Error).message === ERR_CLOSED ? closedText : ['HH001', 'P0002'].includes((e as { code?: string }).code ?? '') ? '帳剛剛有變動，已經重新讀過。看一下數字，再按一次。' : '沒有全部記進去，記好的都還在。連上網路後再按一次，會接著記完，不會重複。'),
    onSettled: (_r, e, v) => {
      refreshCards(qc);
      /* 沒等到回應的先不重讀：可能其實存進去了，再按一次就會說好了 */
      if (v.primary && (!e || (e as { code?: string }).code)) void refreshPrimary(qc);
    },
  });

  /* 只有主卡是自己的才問要不要記。要記的時候才打開日常：讀它會順手幫人開一本 */
  const mainCard = qCards.data?.find(c => c.id === data?.primaryId), wants = Boolean(data && primarySection(data.secs) && mainCard && mainCard.holder_person_id && mainCard.holder_person_id === qSelf.data?.guess
    && (mainOn ?? qPast.data?.some(r => r.card_id === mainCard.id)));
  const qH = useHousehold(wants), qSeen = useQuery({ queryKey: ['seen-trips'], queryFn: fetchSeenTrips, staleTime: 0, enabled: wants });
  useEffect(() => { void qc.invalidateQueries({ queryKey: ['household'], refetchType: 'none' }); }, [qc]);      // 剛在別支手機記的也要比得到
  const qs = [qPeople, qCards, qSts, qTrips, qDaily, qSelf, qPast, ...(wants ? [qH, qSeen] : [])];
  /* 從 Google 回來的，上一頁是 Google，不能退回去 */
  const leave = () => { stop(); if (fromGoogle) navigate('/bills', { replace: true }); else navigate(-1); };
  const wrap = (bar: React.ReactNode, body: React.ReactNode, foot?: React.ReactNode, col?: boolean, /** 按了按鈕之後要說的，跟按鈕黏在一起 */ note?: React.ReactNode) => (
    <div className="min-h-screen bg-bg flex flex-col">
      {bar}<main className="impmain">{body}</main>
      {foot && <StickyFoot note={note} col={col}>{foot}</StickyFoot>}
    </div>
  );
  const top = <Bar title={TITLE} close onBack={leave} />;
  if (qs.some(q => q.isError)) return wrap(top, <ReadError title={MSG_READ_FAIL_BILLS_T} onRetry={() => { for (const q of qs) q.refetch(); }} />);
  if (!qPeople.data || !qCards.data || !qSts.data || !qTrips.data || !qDaily.data || !qSelf.data || !qPast.data || wants && (!qH.data || qH.isStale && qH.isFetching || !qSeen.data)) return <div className="spin"><i /></div>;
  const people = qPeople.data, cards = qCards.data, sts = qSts.data, trips = qTrips.data, ps = primaryCards(cards);
  if (!ps.length) return wrap(top, <div className="empty"><p>{MSG_NO_CARD_T}</p><p>{MSG_NO_CARD_B}</p>
    <button className="btn" style={{ width: 'auto', padding: '0 18px', marginTop: 14 }} onClick={() => navigate('/cards')}><Icon name="add" size={16} /> 加一張卡</button></div>);

  const say = (t: React.ReactNode, p?: React.ReactNode) => <><h1 className="txtitle">{t}</h1>{p && <p className="txsub">{p}</p>}</>;
  const errLine = err && <p className="err pad" role="alert">{err}</p>;
  const known = cards.flatMap(c => c.last4 ? [c.last4] : []);

  // ── 讀 ──────────────────────────────────────────────────────────────────────
  const review = (ev: Ev[], shots: Ev[][], name: string, from: View, old: Data | null) => {
    if (!ev.some(e => e.t === 'row')) { setErr('這裡面找不到消費明細。要看得到日期、店名和金額才讀得出來。'); setView(from); return; }
    const primaryId = old?.primaryId || guessPrimary(ev, cards, sp.get('card'));
    setData({ ev, shots, primaryId, ym: old?.ym ?? ymText(billMonth(ev, name, today())), ...split(ev, cards, primaryId, old?.secs) });
    setMs(A0); setList(false); setEditing(null); if (!old) setMainOn(null);
    setSame({}); setSaid(new Map()); save.reset(); setAt(null); setEd(null); setErr(''); setView('check');
  };
  const start = async (files: File[], add: boolean, from = home) => {
    if (!files.length) return;
    if (files.length > 1 && files.some(f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name))) { setErr('PDF 一次選一份就好。不同月份的帳單要分開記。'); return; }
    const my = ++run.current, old = add ? data : null, shots = old ? old.shots.slice() : [];
    const pdf: Ev[] = []; let name = '', sawPdf = false;
    setErr('');
    try {
      const R = await import('@/lib/billImport/reader');
      if (my !== run.current) return;
      for (const [i, f] of files.entries()) {
        const isPdf = /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name), readingPdf = { text: '正在讀 PDF', slow: false };
        name ||= f.name; setProg(0); setView('read');
        const onP = (p: number) => { if (my === run.current) setProg(p); };
        if (isPdf) {
          sawPdf = true; setMsg(readingPdf);
          const r = await R.readPdf(f, w => new Promise(ok => { if (my !== run.current) return ok(null); pwDone.current = v => { if (v !== null) setView('read'); ok(v); }; setPw(''); setWrong(w); setView('pw'); }), onP,
            () => { if (my === run.current) setMsg({ text: '這份 PDF 的中文讀不出來，改用看圖的方式認字，會久一點', slow: false }); });
          if (my !== run.current || !r) return;
          pdf.push(...r.ev);
        } else {
          setMsg({ text: files.length > 1 ? `正在讀第 ${i + 1} 張，共 ${files.length} 張` : '正在讀照片', slow: !ocrReady.current });
          const ev = await R.readImage(f, onP); ocrReady.current = true;
          if (my !== run.current) return;
          shots.push(ev);
        }
      }
      review(sawPdf ? pdf : mergeShots(shots).ev, sawPdf ? [] : shots, name, old ? 'check' : from, old);
    } catch (e) {
      console.error(e);
      if (my !== run.current) return;
      setErr(e instanceof Error && e.name === 'ToolError' ? '讀檔要用的工具載不下來。連上網路後再試一次。' : '這個檔案打不開。換一份 PDF，或改用截圖試試看。');
      setView(old ? 'check' : from);
    }
  };
  /* 一顆按鈕：同時收 PDF 和圖片，iPhone 才會跳出內建選單（照片圖庫、拍照、選擇檔案）。只收 PDF 會直接開「檔案」；加 capture 會直接開相機（Rozi 2026-12-29 指定要選單） */
  const fileIn = (add: boolean) =>
    <input type="file" multiple accept="application/pdf,image/*" onChange={e => { const fs = [...e.target.files ?? []]; e.target.value = ''; if (!add) mailId.current = null; void start(fs, add); }} />;

  if (view === 'gmail') return <GmailPick wrap={wrap} say={say} err={errLine} card={sp.get('card')} manual={(ghost = true) => <label className={`btn filebtn${ghost ? ' gh' : ''}`}>{PICK_FILE}{fileIn(false)}</label>}
    onBack={() => { setErr(''); setHome('pick'); setView('pick'); }} clearErr={() => setErr('')}
    onFile={(f, id) => { mailId.current = id; setHome('gmail'); setMsg({ text: '正在讀 PDF', slow: false }); setProg(0); setView('read'); void start([f], false, 'gmail'); }} />;

  if (view === 'pick') return wrap(top, <>
    {say('選這個月的信用卡帳單', '帳單只在這支手機上讀，不會上傳。')}{errLine}
    <div className="fld">
      {GMAIL_CLIENT_ID && <button className="rowb" onClick={() => { setErr(''); setHome('gmail'); setView('gmail'); }}><span className="mid"><span className="t">從 Gmail 找</span><span className="s">自動列出銀行寄來的信用卡帳單</span></span><Icon name="next" size={16} /></button>}
      <label className="rowb filebtn"><span className="mid"><span className="t">{PICK_FILE}</span><span className="s">照片可以選好幾張，要拍到附卡的小計</span></span><Icon name="next" size={16} />{fileIn(false)}</label>
      <button className="rowb" onClick={() => { setErr(''); mailId.current = null; setView('paste'); }}><span className="mid"><span className="t">貼上文字</span><span className="s">從網路銀行複製明細，整段貼上</span></span><Icon name="next" size={16} /></button>
    </div></>);

  if (view === 'paste') return wrap(<Bar title="貼上帳單明細" onBack={() => { setErr(''); setView('pick'); }} />, <>
    <div className="fld" style={{ paddingTop: 12 }}><label htmlFor="billtext" className="lbl">明細</label>
      <textarea id="billtext" className="pastebox" value={text} onChange={e => setText(e.target.value)} placeholder="從網路銀行複製明細，整段貼上，連小計那一行一起" /></div></>,
  <button className="btn" onClick={() => review(parseText(text, known), [], '', 'paste', null)}>讀這些明細</button>, false, errLine);

  if (view === 'pw') {
    const go = () => { const f = pwDone.current; pwDone.current = null; f?.(pw); setPw(''); };
    return wrap(<Bar title={TITLE} close onBack={() => { stop(); setPw(''); setView(home); }} />, <>
      {say('這份 PDF 有密碼', '銀行多半設成身分證字號，寄帳單的信裡會寫。')}
      <div className="fld"><label className="fieldrow"><span className="lbl">密碼</span>
        <input type="text" className="secret" value={pw} placeholder="輸入密碼" autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck={false} enterKeyHint="go"
          onChange={e => setPw(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') go(); }} /></label>
        {wrong && <p className="err" role="alert">密碼不對，再試一次。</p>}
        <p className="hint">只用來打開這份檔案，不會存下來。</p></div></>, <button className="btn" onClick={go}>打開</button>);
  }

  if (view === 'read') return wrap(<Bar title={TITLE} close onBack={() => { stop(); setView(data ? 'check' : home); }} />, <>
    {say(msg.text, msg.slow && '第一次讀照片要先準備一下，之後會快很多')}
    <div className="track" role="progressbar" aria-label="讀取進度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(prog * 100)}><i style={{ width: `${Math.round(prog * 100)}%` }} /></div></>);

  // ── 核對 ────────────────────────────────────────────────────────────────────
  if (!data) return null;
  const { secs, ym, primaryId } = data, primary = cards.find(c => c.id === primaryId), me = primary?.holder_person_id ?? '', self = qSelf.data.guess;
  const nameOf = (id: string) => id.startsWith(NEW) ? id.slice(NEW.length) : people.find(p => p.id === id)?.name ?? '';
  /* 錢要還給主卡的持卡人。家人的主卡也會在這裡匯入，那時不能寫「還你」；還不知道你是誰就寫名字 */
  const holder = me === self ? '你' : nameOf(me), own = me === self ? '你自己' : `${holder}自己`;
  const nm = (s: ImportSection) => s.kind === '正卡' ? '正卡' : nameOf(s.who) || s.holder || '這張附卡';
  const face = (id: string, size: 28 | 20 = 28) => id.startsWith(NEW) ? <Avatar name={nameOf(id)} index={people.length} size={size} /> : <PersonAvatar id={id} people={people} size={size} />;
  const up = (fn: (s: ImportSection[]) => void) => { const n = structuredClone(secs); fn(n); setErr(''); setData({ ...data, secs: splitShared(n, cards, primaryId) }); };
  const setSec = (i: number, p: Partial<ImportSection>) => { up(n => { n[i] = { ...n[i], ...p }; }); setAt(null); };
  const row = (r: ImportRow, sub: React.ReactNode, onClick?: () => void, cls = '') => {
    const T = onClick ? 'button' : 'div';
    return <T key={r.id} className={`exprow${cls}`} onClick={onClick}><span className="mid"><span className="t">{r.name || '沒讀到店名'}</span><span className="s">{sub}</span></span>
      <span className="a"><span className="money">{r.amt === null ? '?' : money(r.amt)}</span></span></T>;
  };
  const back = <Bar title={TITLE} close onBack={() => { setData(null); setErr(''); setView(home); }} />;

  const closed = sts.some(s => s.card_id === primaryId && ymOf(s) === ym && isClosed(s));
  const closedText = `${billName(ym)}已經結算過了。要再加帳，先到那份帳單按「重新開啟帳單」。`;
  /* 正卡是哪一段；別人的主卡、或還不確定你是誰，都不給記 */
  const mainSec = primarySection(secs), mainK = mainSec ? secs.indexOf(mainSec) : -1;
  const mainOff = () => { setMainOn(false); setAt(null); setList(false); };
  const marks = markRows(secs, ym, cards, primaryId, sts);

  if (view === 'done' && result) {
    const by = new Map<string, number>(), main = save.variables?.done;
    for (const s of secs) if (s.on && s.rows.length) by.set(s.who, (by.get(s.who) ?? 0) + s.rows.reduce((a, r) => a + (save.variables?.counted.has(r.id) ? 0 : r.amt ?? 0), 0));
    return wrap(top, <>
      {say(`${billName(ym)}記好了`, !by.size ? undefined : `${save.variables?.done ? '家人的' : ''}新記了 ${result.added} 筆${result.dup ? `，${result.dup} 筆之前記過的沒有重複記` : ''}${result.moved ? `，${result.moved} 筆記在別的月份的搬過來了` : ''}。有哪一筆要一起分或不用還，點進帳單改那一筆就好。`)}
      <div className="fld">{[...by].map(([id, n]) => <div className="rowb stmtrow" key={id}>{face(id)}<span className="mid"><span className="t">{nameOf(id)}</span><span className="s">{spaced(id === me ? `${own}刷的` : `要還${holder}`)}</span></span><span className="money">{money(n)}</span></div>)}
        {main && <button className="rowb stmtrow" onClick={() => navigate(main.ym ? `/daily?m=${main.ym}` : '/daily')}>{face(me)}<span className="mid"><span className="t">{main.n ? `日常多了 ${main.n} 筆` : '日常沒有多記'}</span><span className="s">{['你自己的正卡', ...main.notes].join('，')}</span></span><span className="money">{money(main.sum)}</span><Icon name="next" size={16} /></button>}</div></>,
    <><button className="btn gh" onClick={() => { setData(null); setResult(null); setText(''); setView(home); }}>再匯入一份</button>
      <button className="btn" onClick={() => navigate(`/trips/${result.tripId}`, { replace: true })}>看 {billName(ym)}</button></>);
  }

  // 0. 哪張主卡
  const codes = [...new Set(secs.flatMap(s => s.codes))];
  if (!primary) return wrap(back, <>{say('這是哪張卡的帳單？', codes.length ? `帳單上的末四碼 ${codes.join('、')} 還沒登記過，選一下是哪張主卡。` : '帳單上沒有卡號末四碼，選一下是哪張主卡。')}
    <div className="fld">{ps.map(p => <button className="rowb" key={p.id} onClick={() => setData({ ...data, primaryId: p.id, ...split(data.ev, cards, p.id) })}>
      <PersonAvatar id={p.holder_person_id} people={people} /><span className="mid"><span className="t"><CardName card={p} /></span><span className="s">{nameOf(p.holder_person_id ?? '')}的卡</span></span><Icon name="next" size={16} /></button>)}
      <button className="rowb" onClick={() => navigate('/cards')}><span className="mid"><span className="t">都不是，先加那張主卡</span><span className="s">家人的主卡要選家人當持卡人，加好再匯入一次</span></span><Icon name="next" size={16} /></button></div></>);

  // 看某一段的明細
  if (at !== null && secs[at]) {
    const s = secs[at], gap = gapOf(s), bad = s.rows.filter(r => needsLook(s, r)), rest = s.rows.filter(r => !needsLook(s, r));
    return wrap(<Bar title={`${nm(s)}刷的 ${s.rows.length} 筆`} onBack={() => { setAt(null); setEd(null); }} />, <>
      <div className="statcard"><div className="tot"><span>一共</span><span className="totright"><b className="money">{money(sumOf(s))}</b></span></div></div>
      <div className="fld">
        {gap !== null && <div className={`cmp ${gap ? 'bad' : 'ok'}`}><span>{gap ? `帳單上是 ${money(s.sub as number)}` : '和帳單一樣'}</span>
          <span className="d">{gap ? `${gap > 0 ? '還少' : '多了'} ${money(Math.abs(gap))}` : <Icon name="check" size={14} />}</span></div>}
        <p className="hint">哪一筆有錯，點它就能改。</p></div>
      {[...bad, ...rest].map(r => ed === r.id
        ? <Editor key={r.id} r={r} onDrop={() => { up(n => { n[at].rows = n[at].rows.filter(x => x.id !== r.id); }); setEd(null); }}
            onSave={p => { up(n => { n[at].rows = n[at].rows.map(x => x.id === r.id ? { ...x, ...p, unsure: false, badDate: false, alt: undefined } : x); }); setEd(null); }} />
        : row(r, <><span>{r.date}</span>{needsLook(s, r) ? <span className="warn">{r.amt === null ? '金額看不清楚' : r.badDate ? '日期看不清楚' : '金額可能認錯'}，點一下改</span>
            : marks.get(r.id)?.kind === 'dup' && <span className="pill gr">已經記過</span>}</>, () => setEd(r.id), needsLook(s, r) ? ' pend' : marks.get(r.id)?.kind === 'dup' ? ' dup' : ''))}
      <div className="fld">
        {s.who && s.kind !== '正卡' && <button className="rowb" onClick={() => { setSec(at, { who: '' }); }}><span className="mid"><span className="t">這不是{nm(s)}刷的，換人</span></span><Icon name="next" size={16} /></button>}
        <button className="rowb" onClick={() => (at === mainK ? mainOff() : setSec(at, { on: false }))}><span className="mid"><span className="t">這張卡這次不記</span></span></button></div></>,
    <button className="btn" onClick={() => { setAt(null); setEd(null); }}>看完了</button>);
  }

  // 1. 金額對不上、看不清楚的
  let i = secs.findIndex((s, k) => (s.on || wants && k === mainK) && (gapOf(s) !== 0 || s.rows.some(r => needsLook(s, r))));
  if (i >= 0) {
    const s = secs[i], gap = gapOf(s), sum = sumOf(s), n = s.rows.length, shot = data.shots.length > 0, canShot = shot && (gap === null || gap > 0);
    const [t, p] = gap === null ? [`還沒看到${nm(s)}的小計`, `讀到 ${n} 筆，共 ${money(sum)}。要有帳單上的小計，才知道有沒有漏掉。`]
      : gap > 0 ? [`${nm(s)}的消費還少 ${money(gap)}`, `帳單上寫${s.kind === '正卡' ? '正卡' : '這張附卡'}刷了 ${money(s.sub as number)}，但只讀到 ${n} 筆，共 ${money(sum)}。${shot ? '多半是漏拍了一段。' : ''}`]
      : gap < 0 ? [`${nm(s)}的消費多了 ${money(-gap)}`, `帳單上寫${s.kind === '正卡' ? '正卡' : '這張附卡'}刷了 ${money(s.sub as number)}，但讀到的 ${n} 筆共 ${money(sum)}，有一筆可能認錯了。`]
      : [`有 ${s.rows.filter(r => needsLook(s, r)).length} 筆看不清楚`, '其他的都讀好了，只要看這幾筆。'];
    return wrap(back, <>{say(t, p)}{errLine}
      {gap === null && <SubInput key={i} onOk={v => up(x => { x[i].sub = v; })} />}
      <div className="fld"><button className="rowb" onClick={() => setAt(i)}><span className="mid"><span className="t">{canShot ? `看讀到的 ${n} 筆，自己改` : '看是哪一筆'}</span></span><Icon name="next" size={16} /></button>
        <button className="rowb" onClick={() => (i === mainK ? mainOff() : setSec(i, { on: false }))}><span className="mid"><span className="t">{i === mainK ? '正卡這次不記' : '這張附卡這次不記'}</span></span></button></div></>,
    canShot ? <label className="btn filebtn"><Icon name="add" size={16} />補一張照片{fileIn(true)}</label> : undefined);
  }

  // 2. 誰的卡
  i = secs.findIndex(s => s.on && !s.who);
  if (i >= 0) {
    const s = secs[i], extra = [...new Set(secs.map(x => x.who).filter(w => w.startsWith(NEW)))];
    return wrap(back, <>{say('這張附卡是誰在用？', `${s.holder ? `帳單上的名字是「${s.holder}」，` : ''}${s.codes.length ? `卡號末四碼 ${s.codes.join('、')}，` : ''}這個月刷了 ${s.rows.length} 筆，共 ${money(sumOf(s))}。`)}
      <div className="fld"><div className="chips tapgap">{[...people.map(p => p.id), ...extra].map(id => <button className="chip tapchip" key={id} onClick={() => setSec(i, { who: id })}>
        <span className="mtag">{face(id, 20)}<span className="cn">{nameOf(id)}{id === self ? '（你自己）' : ''}</span></span></button>)}</div>
        <NewPerson onOk={name => setSec(i, { who: people.find(p => p.name === name)?.id ?? NEW + name })} /></div>
      <div className="sec"><span>刷在哪裡</span></div>{s.rows.slice(0, 3).map(r => row(r, r.date))}</>,
    <button className="btn gh" onClick={() => setSec(i, { on: false })}>這張附卡這次不記</button>);
  }

  // 3. 旅遊或日常是不是已經算過。確定是正卡刷的那幾筆，不會是附卡的
  const swiped = takenByPrimary(qPast.data), book = { ...qDaily.data, entries: qDaily.data.entries.filter(e => !swiped.has(e.id)) };
  const twins = findTwins(secs, ym, me, people, trips.map(t => ({ ...t, expenses: t.expenses.filter(e => !swiped.has(e.id)) })), marks, book, qSelf.data.person, said), found = secs.flatMap(s => s.on ? s.rows.filter(r => twins.ask.has(r.id)).map(r => ({ s, r })) : []);
  /* 說「不是」的會換下一筆來問，所以按過「選好了」還可能有新的 */
  const keyOf = (r: ImportRow) => pairKey(r.id, twins.ask.get(r.id)!.id), asks = found.filter(a => !said.has(keyOf(a.r))), isSame = found.filter(a => said.get(keyOf(a.r)));
  const placesOf = (L: typeof found) => [...new Set(L.map(a => twins.ask.get(a.r.id)!.place))].join('和'), places = placesOf(asks), unsure = asks.some(a => twins.ask.get(a.r.id)!.unsure);
  if (asks.length) return wrap(back, <>
    {say(`${places}好像記過這 ${asks.length} 筆`, spaced(unsure ? `同一筆而且是${holder}付的，要還的會在那邊算，帳單就不再要一次。那邊是別人付的，帳單照要。`
      : `${places}那邊記的是${holder}付的，要還的會在那邊算。如果是同一筆，帳單就不再要一次。`))}
    {asks.map(({ s, r }) => { const t = twins.ask.get(r.id)!; return <div className="fld twin" key={r.id}>
      <div className="rowb"><span className="mid"><span className="t">{r.name}</span><span className="s">帳單 {r.date}，{nm(s)}的卡</span></span><span className="money">{money(r.amt as number)}</span></div>
      <p className="hint">{t.where}{t.place === '日常' && ' '}{+t.date.slice(5, 7)}/{+t.date.slice(8)} 記了「{t.title}」{unsure && t.payer && spaced(`，${t.payer}付的`)}{t.owes !== undefined && spaced(t.owes ? `，${nm(s)}要出 ${money(t.owes)}` : `，沒有要${nm(s)}出`)}</p>
      <div className="chips tapgap">{([[true, t.unsure ? spaced(`同一筆，${holder}付的`) : '是同一筆'], [false, '不是']] as const).map(([v, l]) => <button key={l} className={`chip tapchip${same[keyOf(r)] === v ? ' on' : ''}`} aria-pressed={same[keyOf(r)] === v} onClick={() => setSame({ ...same, [keyOf(r)]: v })}>{l}</button>)}</div></div>; })}</>,
  <button className="btn" disabled={asks.some(a => same[keyOf(a.r)] === undefined)} onClick={() => { setSaid(new Map([...said, ...asks.map(a => [keyOf(a.r), same[keyOf(a.r)]] as const)])); window.scrollTo(0, 0); }}>選好了</button>);

  // 3b. 正卡：別的地方是不是記過了
  const H = wants ? qH.data! : null, taken = new Set([...[...marks.values()].map(m => m.expenseId), ...isSame.map(a => twins.ask.get(a.r.id)!.id)]);
  const P = H && mainSec ? planPrimary(mainSec.rows, { ym, cardId: primaryId, H, trips: qSeen.data!, sts, past: qPast.data, claimed: taken }, ms) : null;
  if (P?.ask.length) {
    const sameOf = (r: ImportRow) => { const t = P.twins.get(r.id)!; return ms.same[t.key] ?? (t.sure ? true : undefined); };
    const ask = (r: ImportRow) => { const t = P.twins.get(r.id)!, fx = foreignOf(r.name); return <div className="fld twin" key={t.key}>
      <div className="rowb"><span className="mid"><span className="t">{titleOf(r.name)}</span><span className="s">帳單 {r.date}{fx && `，${fx.text}`}</span></span><span className="money">{money(r.amt as number)}</span></div>
      <p className="hint">{glue(`${t.line}。${t.extra ?? ''}`)}</p>
      <div className="chips tapgap">{([[true, '是同一筆'], [false, '不是']] as const).map(([v, l]) => <button key={l} className={`chip tapchip${sameOf(r) === v ? ' on' : ''}`} aria-pressed={sameOf(r) === v} onClick={() => setMs({ ...ms, same: { ...ms.same, [t.key]: v } })}>{l}</button>)}</div></div>; };
    const sure = P.ask.filter(r => P.twins.get(r.id)!.sure), open = P.ask.filter(r => !P.twins.get(r.id)!.sure), left = P.ask.filter(r => sameOf(r) === undefined).length;
    return wrap(back, <>
      {say(`正卡有 ${P.ask.length} 筆好像記過了`, '是同一筆就留在原本那邊，日常不會多出一筆。')}
      {open.map(ask)}
      {sure.length > 0 && <div className="sec suresec">{open.length ? '這' : '下面'} {sure.length} 筆日期和金額都一樣，先幫你選好了</div>}{sure.map(ask)}</>,
    <button className="btn" disabled={left > 0} onClick={() => { setMs({ ...ms, said: new Map([...ms.said, ...P.ask.map(r => [P.twins.get(r.id)!.key, sameOf(r)!] as const)]) }); window.scrollTo(0, 0); }}>{left ? `還有 ${left} 筆沒選` : '選好了'}</button>, false, errLine);
  }
  // 3c. 正卡：旅遊時刷的，行程裡卻沒有
  if (P?.missed.size && !ms.sideOk) {
    const L = P.decided.filter(d => P.missed.has(d.r.id)).map(d => d.r), left = L.filter(r => !ms.side[r.id]).length;
    return wrap(back, <>
      {say(`「${[...new Set([...P.missed.values()].map(t => t.name))].join('」「')}」有 ${L.length} 筆還沒記`, '這幾筆是那幾天在當地刷的，行程裡找不到。補進去的話，日常就不會再記一次。')}
      {L.map(r => <div className="fld twin" key={r.id}>
        <div className="rowb"><span className="mid"><span className="t">{titleOf(r.name)}</span><span className="s">帳單 {r.date}，{foreignOf(r.name)!.text}</span></span><span className="money">{money(r.amt as number)}</span></div>
        <div className="chips tapgap">{([['split', '行程，大家一起分'], ['mine', '行程，只算我的'], ['no', '記進日常']] as const).map(([v, l]) => <button key={v} className={`chip tapchip${ms.side[r.id] === v ? ' on' : ''}`} aria-pressed={ms.side[r.id] === v} onClick={() => setMs({ ...ms, side: { ...ms.side, [r.id]: v } })}>{l}</button>)}</div></div>)}</>,
    <button className="btn" disabled={left > 0} onClick={() => setMs({ ...ms, sideOk: true })}>{left ? `還有 ${left} 筆沒選` : '選好了'}</button>, false, errLine);
  }
  const items: Item[] = !P ? [] : [...P.decided.map((d): Item => ({ key: String(d.r.id), title: d.kind === 'daily' ? d.pick.title : titleOf(d.r.name), date: d.kind === 'daily' ? bookDate(d.r, ym) : billDate(d.r, ym), amount: d.r.amt ?? 0, foreign: foreignOf(d.r.name)?.text ?? null, kind: d.kind,
    category: d.pick.category, emoji: d.pick.emoji, scope: d.pick.scope, where: d.twin?.place ?? d.plan?.place ?? (d.trip && d.kind === 'trip' ? `補進「${d.trip.name}」${d.side === 'mine' ? '，只算你的' : '，大家一起分'}` : undefined) })),
    ...data.pays.map((r): Item => ({ key: `p${r.id}`, title: titleOf(r.name), date: billDate(r, ym), amount: r.amt ?? 0, foreign: null, kind: 'pay' }))];
  // 正卡每一筆要記在哪裡
  if (list && P) {
    const cur = editing === null ? undefined : P.decided.find(d => d.r.id === editing), curItem = items.find(i => i.key === String(editing));
    const kin = (r: ImportRow) => P.decided.filter(d => d.r.id !== r.id && d.kind === 'daily' && !ms.picks[d.r.id] && shopOf(d.r.name) === shopOf(r.name));
    const tap = (it: Item) => {
      const d = P.decided.find(x => String(x.r.id) === it.key)!;
      if (d.kind === 'daily') { setEditing(d.r.id); return; }
      if (d.kind === 'skip') { setMs({ ...ms, picks: { ...ms.picks, [d.r.id]: { ...d.pick, off: false } } }); return; }
      /* 選錯了：拿掉剛剛的答案，回去重選那一題 */
      if (d.twin) { const old = new Map(ms.said); old.delete(d.twin.key); setMs({ ...ms, said: old, same: { ...ms.same, [d.twin.key]: true } }); setList(false); }
      else if (d.trip) { setMs({ ...ms, sideOk: false }); setList(false); }
    };
    return <div className="hh">{wrap(<Bar title="你自己的正卡" onBack={() => setList(false)} />, <>
      <div className="statcard"><div className="tot"><span>帳單上的正卡</span><span className="totright"><b className="money">{money(sumOf(mainSec!))}</b></span></div></div>
      <PrimaryList items={items} onTap={tap} />
      {P.before.size > 0 && <p className="hint" style={{ padding: '10px 14px 0' }}>另外 {P.before.size} 筆之前記過了，不會再記一次。</p>}
      <div className="fld maindrop"><button className="rowb" onClick={mainOff}><span className="mid"><span className="t">正卡這次不記</span></span></button></div></>,
    <button className="btn" onClick={() => setList(false)}>看完了</button>)}
      {cur && curItem && <EditSheet key={cur.r.id} item={curItem} cats={categoriesOf(H!.categories, 'out')} same={kin(cur.r).length} onClose={() => setEditing(null)}
        onSave={p => { const picks = { ...ms.picks, [cur.r.id]: p }; if (!p.off) for (const d of kin(cur.r)) picks[d.r.id] = { ...d.pick, category: p.category, emoji: p.emoji, scope: p.scope }; setMs({ ...ms, picks }); setEditing(null); }} />}</div>;
  }
  const mNew = items.filter(i => i.kind === 'daily'), mNone = mNew.filter(i => !i.category).length, mElse = items.filter(i => i.kind !== 'daily' && i.kind !== 'pay').length;
  /* 帳單跨兩個月，先說清楚會動到哪個月 */
  const months2 = !H ? [] : [...new Set(mNew.map(i => monthOf(i.date)))].sort().map(m => { const a = monthSum(H.entries, H.me, m).paid; return { m, a, b: a + sumItems(mNew.filter(i => monthOf(i.date) === m)) }; });
  const payload = (): SavePrimary | null => {
    if (!P?.decided.length) return null;
    const key = JSON.stringify([ym, primaryId, P.decided.map(d => [d.r.id, d.r.name, d.r.amt, d.r.date, d.r.post, d.kind, d.twin?.key, d.side, d.pick])]);
    if (saveId.current.key !== key) saveId.current = { key, id: newId() };
    return primaryPayload(P.decided, data.pays, { ym, cardId: primaryId, past: qPast.data!, saveId: saveId.current.id });
  };
  const added = P?.decided.filter(d => d.trip && d.kind === 'trip') ?? [];
  const done: PrimaryDone | null = !P?.decided.length ? null : { n: mNew.length, sum: sumItems(mNew), ym: months2.at(-1)?.m ?? '',
    notes: [...[...new Set(added.map(d => d.trip!.name))].map(n => `${n}補了 ${added.filter(d => d.trip!.name === n).length} 筆`), ...P.decided.flatMap(d => d.twin?.fill ? [`${d.twin.place}補上台幣`] : [])] };

  // 4. 確認
  const on = secs.map((s, k) => ({ s, k })).filter(x => x.s.on), off = secs.map((s, k) => ({ s, k })).filter(x => !x.s.on && x.s.rows.length && !(P && x.k === mainK));
  const all = on.flatMap(x => x.s.rows), dup = all.filter(r => marks.get(r.id)?.kind === 'dup').length, move = all.filter(r => marks.get(r.id)?.kind === 'move').length;
  /* 那個月結算過了，但附卡沒有新的要記：正卡是記在日常，還是可以記 */
  const onlyMain = closed && P?.decided.length && all.length === dup ? sts.find(s => s.card_id === primaryId && ymOf(s) === ym)!.id : null;
  /* 上次寫到一半斷線、已經寫進去的那幾筆，現在算「記過了」，認過的要接著算 */
  const wrote = [...save.variables?.counted ?? []].filter(([id]) => marks.get(id)?.kind === 'dup');
  const counted = new Map([...wrote, ...isSame.map(a => [a.r.id, countedNote(twins.ask.get(a.r.id)!)] as const)]);
  const free = all.reduce((a, r) => a + (counted.has(r.id) ? r.amt ?? 0 : 0), 0);
  const owe = on.filter(x => x.s.who !== me).reduce((a, x) => a + sumOf(x.s), 0) - free;
  const shut = all.filter(r => { const m = marks.get(r.id); return m?.kind === 'dup' && m.ym !== ym; }).length, twice = importedElsewhere(secs, ym, cards, primaryId, sts);
  const others = all.filter(r => twins.other.has(r.id));
  return wrap(back, <>
    <div className="fld"><label className="fieldrow"><span className="lbl">記在哪個月</span>
      <select value={ym} onChange={e => { setErr(''); setSame({}); setSaid(new Map()); setMs(A0); setData({ ...data, ym: e.target.value }); }}>{months(ym).map(v => <option key={v} value={v}>{v.slice(0, 4)} 年 {+v.slice(5)} 月</option>)}</select></label></div>
    {(on.length > 0 || !P) && <div className="statcard"><div className="tot"><span>{spaced(me === self ? '家人要還你' : `要還${holder}`)}</span><span className="totright"><b className="money">{money(owe)}</b></span></div></div>}
    <div className="fld">
      {on.map(({ s, k }) => <button className="rowb stmtrow" key={k} onClick={() => setAt(k)}>{face(s.who)}<span className="mid"><span className="t">{nm(s)}</span>
        <span className="s">刷了 {s.rows.length} 筆{s.who === me ? spaced(`，${own}的，不用還`) : '，點開看明細'}</span></span><span className="money">{money(sumOf(s))}</span></button>)}
      {P && <button className="rowb stmtrow" onClick={() => setList(true)}>{face(me)}<span className="mid"><span className="t">{spaced(`${own}的正卡`)}</span>
        <span className="s">{!P.decided.length ? `${P.before.size} 筆之前都記過了` : <>記進日常 {mNew.length} 筆{mElse > 0 && `，其他 ${mElse} 筆不用再記`}{mNone > 0 && <span className="warn">，{mNone} 筆還沒分類</span>}</>}</span></span><span className="money">{money(sumItems(mNew))}</span></button>}
      {off.map(({ s, k }) => <div className="rowb stmtrow off" key={k}>{face(s.who)}<span className="mid"><span className="t">{s.kind === '正卡' ? spaced(`${own}的正卡`) : nm(s)}</span>
        <span className="s">{s.rows.length} 筆，{money(sumOf(s))}，這次不記</span></span>{(s.kind !== '正卡' || k === mainK && me === self && self) && <button className="clearbtn" onClick={() => (k === mainK ? setMainOn(true) : up(n => { n[k].on = true; }))}>也要記</button>}</div>)}</div>
    {months2.length > 0 && <div className="hh"><div className="sec">記進去之後，日常會變成</div><div className="fld eff maineff">{months2.map(x => <div key={x.m}><span>{+x.m.slice(5)} 月實際付了</span><b className="nw">{money(x.a)} → {money(x.b)}</b></div>)}</div></div>}
    {!on.length && !P && off.every(x => x.s.kind === '正卡') && <p className="hint" style={{ padding: '0 14px' }}>這份帳單沒有附卡消費{me === self && self && mainK >= 0 ? '。要記你自己刷的，按「也要記」。' : '，沒有要記的。'}</p>}
    {(on.length > 0 || P) && <div className="fld"><div className="cmp ok"><span>{on.length ? '每個人的金額' : '正卡的金額'}都和帳單一樣</span><span className="d"><Icon name="check" size={14} /></span></div>
      {dup - shut > 0 && <p className="hint">其中 {dup - shut} 筆你之前記過，不會再記一次。</p>}
      {shut > 0 && <p className="hint">有 {shut} 筆你記在別的月份，那個月已經結算過，不會再記一次。</p>}
      {twice && <p className="hint">有 {twice.n} 筆跟{billName(twice.ym)}的日期和金額一樣。如果是同一份帳單，就不用再記。</p>}
      {move > 0 && <p className="hint">有 {move} 筆你記在別的月份，會搬到{billName(ym)}。</p>}
      {free > 0 && <p className="hint">{placesOf(isSame) || '旅遊或日常'}算過的 {money(free)} 會留在帳單，不再跟家人要一次。</p>}
      {others.map(r => { const t = twins.other.get(r.id)!; return <p className="hint" key={r.id}>{t.where}記了「{t.title}」是{t.payer}付的，跟 {r.date} 的{r.name}像同一筆。刷的卡和付的人不一樣，有空看一下{t.place}那筆。</p>; })}
      {twins.unknown > 0 && <p className="hint">旅遊有 {twins.unknown} 筆還沒有台幣金額，沒辦法比對有沒有重複。</p>}</div>}</>,
  <button className="btn" disabled={closed && !onlyMain || save.isPending || all.length - dup === 0 && !P?.decided.length} onClick={() => { setErr(''); save.mutate({ secs, ym, primaryId, counted, only: onlyMain, primary: payload(), done }); }}>
    {save.isPending ? '記錄中…' : all.length + (P ? P.before.size + P.decided.length : 0) > 0 && all.length === dup && !P?.decided.length ? '這些都記過了' : P ? '沒錯，記進去' : `沒錯，記進 ${billName(ym)}`}</button>, false, closed && !onlyMain ? <p className="err pad" role="alert">{closedText}</p> : errLine);
}

function SubInput({ onOk }: { onOk: (n: number) => void }) {
  const [v, setV] = useState(''), n = num(v);
  return <div className="fld impsub"><label className="fieldrow"><span className="lbl">帳單上的小計</span><input type="text" inputMode="numeric" value={v} placeholder="例如 8,518" onChange={e => setV(e.target.value)} /></label>
    <button className="btn qt" style={{ marginTop: 10 }} disabled={n === null} onClick={() => onOk(n as number)}>用這個金額核對</button></div>;
}
function NewPerson({ onOk }: { onOk: (name: string) => void }) {
  const [v, setV] = useState('');
  return <div className="newp"><label className="fieldrow"><span className="lbl">不在上面</span><input type="text" value={v} placeholder="輸入名字" onChange={e => setV(e.target.value)} /></label>
    <button className="btn qt" disabled={!v.trim()} onClick={() => onOk(v.trim())}>用這個名字</button></div>;
}
function Editor({ r, onSave, onDrop }: { r: ImportRow; onSave: (p: Pick<ImportRow, 'name' | 'date' | 'amt'>) => void; onDrop: () => void }) {
  const [f, setF] = useState({ name: r.name, date: r.date, amt: r.amt === null ? '' : String(r.amt) });
  const d = parseLine(`${f.date.trim()} x 1`), amt = num(f.amt), ok = d?.t === 'row' && amt !== null;
  const field = (k: keyof typeof f, l: string) => <label className="fieldrow"><span className="lbl">{l}</span><input type="text" value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} /></label>;
  return <div className="fld impedit">{field('name', '店名')}{field('date', '日期')}{field('amt', '金額')}
    <div className="two"><button className="btn gh" onClick={onDrop}>刪掉這筆</button>
      <button className="btn" disabled={!ok} onClick={() => { if (d?.t === 'row') onSave({ name: f.name.trim(), date: d.date, amt }); }}>改好了</button></div></div>;
}
