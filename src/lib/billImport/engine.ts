/* 帳單匯入：把 PDF 或截圖讀成一筆一筆。全部在瀏覽器裡做，不發任何網路請求。
   從原型 bill-import/prototype/engine.js 搬來，規則一樣；多修了「退款的負號漏讀」與「末四碼印在金額前面」。
   PDF　：檔案裡本來就有文字，直接取出來，一字不差。
   截圖：先整張讀一次（拿店名與欄位位置），再把日期／金額／卡號三欄各自切出來只認數字讀第二次。 */
interface Md { m: number; d: number; key: string }
/** 一筆消費。date、post 是「月/日」，帳單上沒有年份 */
export interface RowEv { t: 'row'; date: string; post: string; name: string; amt: number | null; last4: string; alt?: number; unsure?: boolean; badDate?: boolean; cand?: string[] }
/** 一段的小計 */
export interface SubEv { t: 'sub'; kind: '正卡' | '附卡'; holder: string; amt: number }
export type Ev = RowEv | SubEv;
export interface Section { kind: '正卡' | '附卡' | ''; holder: string; sub: number | null; rows: RowEv[] }
export interface BillMonth { y: number; m: number }
/** pdf.js 取出來的一段文字 */
export interface PdfItem { str: string; transform: number[]; width: number; height: number; fontName: string }
interface Box { x0: number; x1: number; y0: number; y1: number }
/** 認字工具的結果，只列用到的 */
export interface OcrData { blocks?: { paragraphs: { lines: { text: string; bbox: Box; words: { text: string; bbox: Box }[] }[] }[] }[] | null }
export interface ShotIo<I> { W: number; H: number; crop(l: number, t: number, w: number, h: number, scale: number, pad: number): I; read(img: I, digitsOnly: boolean): Promise<OcrData> }
const isEv = (e: Ev | null): e is Ev => e !== null;
const isRow = (e: Ev): e is RowEv => e.t === 'row';
const isMd = (e: Md | null): e is Md => e !== null;

const DATE = /^(?:(\d{2,4})[\/.\-])?(\d{1,2})[\/.\-](\d{1,2})$/;
const MONEY = /^\(?-?(?:NT)?\$?-?\d[\d,]*(?:\.\d+)?-?\)?$/i;
const norm = (s: string) => (s || '').normalize('NFKC').replace(/[\u2212\u2013\u2014]/g, '-').replace(/[ \t\u00a0]+/g, ' ').trim();
const money = (s: string) => { const n = parseFloat(s.replace(/[^\d.]/g, '')); return /[-(]/.test(s) ? -n : n; };
const mdOf = (s: string): Md | null => { const m = (s || '').match(DATE); if (!m) return null; const a = +m[2], b = +m[3];
  return a >= 1 && a <= 12 && b >= 1 && b <= 31 ? { m: a, d: b, key: a + '/' + b } : null; };

/** 一行文字 → 一筆消費／小計／其他。known＝登記過的末四碼，有的銀行把它印在金額前面，要靠這個分辨 */
export function parseLine(raw: string, known: string[] = []): Ev | null {
  const line = norm(raw).replace(/^(\d\d\/\d\d) ?(\d\d\/\d\d) ?(?=\D)/, '$1 $2 '); if (!line) return null;   // 有的 PDF 兩個日期黏在一起
  const sub = line.match(/(正卡|附卡|副卡)\s*(?:本期)?\s*(?:消費|小計|合計|金額)(?:\s*(?:小計|合計|金額))?\s*[-:]*\s*(.*)$/);
  if (sub) {
    const tk = sub[2].split(' '), i = tk.reduce((k, t, n) => MONEY.test(t) ? n : k, -1);   // 取最後一個：遮住姓名的Ｏ會被認成 0
    return i < 0 ? null : { t: 'sub', kind: sub[1] === '正卡' ? '正卡' : '附卡', holder: tk.slice(0, i).join('').replace(/^[-~一:]+/, ''), amt: money(tk[i]) };
  }
  const tk = line.split(' ').filter(Boolean), ds: Md[] = [];
  while (tk.length && ds.length < 2 && mdOf(tk[0])) ds.push(mdOf(tk.shift() as string) as Md);
  if (!ds.length) return null;
  /* 登記過的末四碼後面還有金額＝卡號印在金額前面 */
  const kc = tk.findIndex(t => known.includes(t)), front = kc >= 0 && tk.slice(kc + 1).some(t => MONEY.test(t)) ? tk.splice(kc, 1)[0] : '';
  // 金額後面接四位數＝那是卡號；沒有卡號欄時取最後一個像金額的詞
  let ai = front ? -1 : tk.findIndex((t, i) => i > 0 && MONEY.test(t) && /^\d{4}$/.test(tk[i + 1] || '') && !/^[A-Z]{3}$/.test(tk[i - 1])), last4 = front;
  if (ai > 0) last4 = tk[ai + 1];
  else for (let i = tk.length - 1; i > 0; i--) if (MONEY.test(tk[i])) { ai = i; break; }
  if (ai <= 0) return { t: 'row', date: ds[0].key, post: (ds[1] || ds[0]).key, name: tk.join(' '), amt: null, last4 };
  return { t: 'row', date: ds[0].key, post: (ds[1] || ds[0]).key, name: tk.slice(0, ai).join(' '), amt: money(tk[ai]), last4 };
}
export const parseText = (text: string, known: string[] = []): Ev[] => text.split(/\r?\n/).map(l => parseLine(l, known)).filter(isEv);

/** PDF 的文字碎片 → 一行一行（同一高度的排在一起，間隔大的補空白） */
export function linesFromItems(items: PdfItem[]): string[] {
  const its = items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: Math.abs(i.transform[3]) || i.height || 9 }));
  its.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; it: typeof its }[] = [];
  for (const i of its) { const r = rows[rows.length - 1]; if (r && Math.abs(r.y - i.y) < i.h * .45) r.it.push(i); else rows.push({ y: i.y, it: [i] }); }
  return rows.map(r => { r.it.sort((a, b) => a.x - b.x); let s = '', e: number | null = null;
    for (const i of r.it) { if (e !== null && i.x - e > i.h * .35) s += ' '; s += i.s; e = i.x + i.w; } return s; });
}

/** 兩張截圖重疊的那幾筆只留一份：找最長的一段，可以是前一張的尾巴接後一張的開頭，也可以整段包在另一張裡。
    比日期、入帳日、金額、末四碼，不比店名（可能認錯字）。同一天同金額買兩次不會被吃掉。 */
const same = (a: Ev, b: Ev): boolean => a.t === 'sub' ? b.t === 'sub' && a.amt === b.amt && a.kind === b.kind : b.t === 'row' && a.date === b.date && a.post === b.post && a.amt === b.amt;
const close = (a: Ev, b: Ev): boolean => same(a, b) || (a.t === 'row' && b.t === 'row' && a.date === b.date && a.post === b.post);   // 日期一樣、金額有一張認錯
/* 末四碼差兩個數字以上才是別張卡：兩張附卡同一天刷一樣的錢，不能算對上。只差一個當成認錯，跟 fixCards 同一個標準 */
const otherCard = (a: Ev, b: Ev): boolean => a.t === 'row' && b.t === 'row' && Boolean(a.last4 && b.last4) && [...a.last4 ?? ''].filter((x, i) => x !== b.last4?.[i]).length > 1;
/** b 接在 a 的第 k 筆：n＝重疊幾筆。b 比 a 早結束＝整段都在 a 裡（先拍半張、再補拍整份） */
interface Lap { k: number; n: number }
function overlap(a: Ev[], b: Ev[]): Lap | null { let best: Lap | null = null;
  for (let k = 0; k < a.length; k++) { const n = Math.min(a.length - k, b.length); let hit = 0, ok = true;
    if (best && n < best.n) break;
    for (let i = 0; i < n && ok; i++) { const x = a[k + i]; ok = close(x, b[i]); if (ok && same(x, b[i]) && !otherCard(x, b[i])) hit++; }
    if (ok && hit >= Math.max(1, n * .7)) best = { k, n }; } return best; }   // 一樣長的取最後面：接在尾巴的優先
/** 重疊處兩張讀到的金額不同 → 標起來請使用者看 */
const join = (a: Ev[], b: Ev[], { k, n }: Lap): Ev[] => a.slice(0, k).concat(a.slice(k, k + n).map((x, i) => {
  const o = b[i];
  return same(x, o) ? x : x.amt === null ? o : o.amt === null || x.t === 'sub' ? x : { ...x, alt: o.amt };
}), a.slice(k + n), b.slice(n));
export function mergeShots(shots: Ev[][]): { ev: Ev[]; gaps: number; dup: number } {
  const rest = shots.filter(s => s.length); if (!rest.length) return { ev: [], gaps: 0, dup: 0 };
  let runs = rest.map(s => s.slice()), dup = 0;
  for (;;) { let best: { i: number; j: number; lap: Lap } | null = null;                                   // 不管選的順序，重疊最多的先接
    for (let i = 0; i < runs.length; i++) for (let j = 0; j < runs.length; j++) if (i !== j) { const lap = overlap(runs[i], runs[j]); if (lap && (!best || lap.n > best.lap.n)) best = { i, j, lap }; }
    if (!best) break;
    const { i, j, lap } = best as { i: number; j: number; lap: Lap }, m = join(runs[i], runs[j], lap); dup += lap.n;
    runs = runs.filter((_, k) => k !== i && k !== j); runs.splice(Math.min(i, runs.length), 0, m);
  }
  return { ev: runs.flat(), gaps: runs.length - 1, dup };
}

/** 依小計切段：小計出現在那一段的最後 */
export function toSections(ev: Ev[]): Section[] {
  const out: Section[] = []; let cur: RowEv[] = [];
  for (const e of ev) { if (e.t === 'row') cur.push(e); else { out.push({ kind: e.kind, holder: e.holder, sub: e.amt, rows: cur }); cur = []; } }
  if (cur.length) out.push({ kind: '', holder: '', sub: null, rows: cur });
  out.forEach(s => { if (s.sub !== null) settle(s); s.rows.forEach(r => { if (r.alt !== undefined || r.amt === null) r.unsure = true; }); });
  return out;
}
/** 有兩種讀法的金額：換成另一個就剛好等於小計，那個才是對的 */
function settle(s: Section) {
  const goal = s.sub as number;
  const A = s.rows.filter((r): r is RowEv & { alt: number; amt: number } => r.alt !== undefined && r.amt !== null).slice(0, 10), base = s.rows.reduce((a, r) => a + (r.amt || 0), 0), hit: number[] = [];
  if (s.rows.some(r => r.amt === null)) return;
  for (let m = 0; m < 1 << A.length; m++) if (Math.round(base + A.reduce((a, r, i) => a + (m >> i & 1 ? r.alt - r.amt : 0), 0) - goal) === 0) hit.push(m);
  if (hit.length === 1) A.forEach((r, i) => { if (hit[0] >> i & 1) r.amt = r.alt; delete (r as RowEv).alt; });   // 不只一種湊法就不猜
}

/** 帳單月份：檔名的民國年月（11512）優先，沒有就看最晚的入帳日 */
export function billMonth(ev: Ev[], fileName: string, today: string): BillMonth {
  const f = (fileName || '').match(/(?:^|\D)(1\d{2}|20\d{2})[-_\/年]?(0[1-9]|1[0-2])(?:\D|$)/);
  if (f) return { y: +f[1] < 1000 ? +f[1] + 1911 : +f[1], m: +f[2] };
  const [ty, tm, td] = today.split('-').map(Number);
  const v = ev.filter(isRow).map(e => { const [m, d] = e.post.split('/').map(Number); return (m > tm || (m === tm && d > td) ? ty - 1 : ty) * 100 + m; });
  if (!v.length) return { y: ty, m: tm };
  const x = Math.max(...v); return { y: Math.floor(x / 100), m: x % 100 };
}
/** 帳單上的日期沒有年份：月份比帳單月大的，是前一年 */
export const fullDate = (key: string, bm: BillMonth): string => { const [m, d] = key.split('/').map(Number); return `${m > bm.m ? bm.y - 1 : bm.y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; };

/** 從 a 到 b 過了幾天（跨年會繞回來） */
const lag = (a: Md, b: Md) => ((b.m * 30.4 + b.d) - (a.m * 30.4 + a.d) + 365) % 365;

/* ── 截圖 ── */
const med = (a: number[]) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
const toLines = (data: OcrData) => (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines)).map(l => ({ y: (l.bbox.y0 + l.bbox.y1) / 2, h: l.bbox.y1 - l.bbox.y0, words: l.words.map(w => ({ t: norm(w.text), x0: w.bbox.x0, x1: w.bbox.x1 })), text: norm(l.text) }));
const cjkJoin = (s: string) => s.replace(/([\u3400-\u9fff\uff00-\uffef-]) (?=[\u3400-\u9fff\uff00-\uffef-])/g, '$1');

const PAD = 40;                                                  // 切欄時四周補白邊，貼邊的字才不會認錯
/** io = { crop(l,t,w,h,scale,白邊) → 圖, read(圖, 只認數字?) → data, W, H } */
export async function readShot<I>(io: ShotIo<I>): Promise<Ev[]> {
  const { W, H } = io, L = toLines(await io.read(io.crop(0, 0, W, H, 1, 0), false));
  const D2 = /^\d{1,3}[\/.]\d{1,2}$/, rows = L.filter(l => l.words.length > 3 && l.words.slice(0, 2).some(w => D2.test(w.t.replace(/[^\d\/.]/g, ''))));
  if (rows.length < 2) return L.map(l => parseLine(cjkJoin(l.text))).filter(isEv);
  // 欄位位置：從右往左找「四位數」與它左邊那個數字
  const am: { x0: number; x1: number }[] = [], cd: { x0: number; x1: number }[] = [], dt: number[] = [];
  for (const r of rows) {
    const w = r.words.map(x => ({ ...x, n: x.t.replace(/[^\d,.]/g, '') }));
    const ds = w.filter(x => D2.test(x.t.replace(/[^\d\/.]/g, ''))).slice(0, 2); if (ds.length) dt.push(ds[ds.length - 1].x1);
    const c = w.findIndex((x, i) => i > 1 && x.x0 > W * .5 && /^\d{4}$/.test(x.n) && /^[\d,]+$/.test(w[i - 1].n) && w[i - 1].x0 > W * .4);
    if (c > 0) { cd.push(w[c]); am.push(w[c - 1]); }
    else { const k = w.filter(x => x.x0 > W * .5 && /^[\d,.]+$/.test(x.t)).pop(); if (k) am.push(k); }
  }
  const hasCard = cd.length >= rows.length * .4 && cd.length > 0, dateR = med(dt), amR = med(am.map(a => a.x1));
  const nameR = Math.max(...rows.flatMap(r => r.words.filter(w => /[\u3400-\u9fffA-Za-z]{2}/.test(w.t) && w.x1 < amR - W * .02).map(w => w.x1)), dateR);
  const top = Math.max(0, rows[0].y - rows[0].h * 1.5), bot = H, pad = W * .012;
  const amL = Math.max(nameR + pad * .5, Math.min(...am.map(a => a.x0)) - W * .06);
  const col = async (l: number, r: number, z = 2) => toLines(await io.read(io.crop(l, top, r - l, bot - top, z, PAD), true)).map(x => ({ y: (x.y - PAD) / z + top, t: x.text }));
  const cL = hasCard ? med(cd.map(c => c.x0)) : 0, cR = hasCard ? med(cd.map(c => c.x1)) : 0;
  const amEnd = hasCard ? (amR + cL) / 2 : Math.min(W, amR + pad * 2);
  /* 金額多讀一次、換個大小：iPhone 的瀏覽器畫出來的字略有不同，曾經把 356 認成 2356。不一樣就留著，等對小計時決定 */
  const D = await col(0, dateR + pad), A = await col(amL, amEnd), A2 = await col(amL, amEnd, 1.5), C = hasCard ? await col((amR + cL) / 2, Math.min(W, cR + pad)) : [];
  const near = (S: { y: number; t: string }[], y: number, h: number) => { const c = S.filter(s => Math.abs(s.y - y) < h).sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0]; return c ? c.t : ''; };
  const rh = med(rows.map(r => r.h)) * .75, out: Ev[] = [], lone: RowEv[] = [];
  for (const l of L) {
    if (l.y < top) continue;
    const isSub = /(正卡|附卡|副卡)/.test(cjkJoin(l.text));
    const at0 = norm(near(A, l.y, rh)).replace(/ /g, ''), at = at0.replace(/^-|-$/g, ''), amt = amtOf(at0);
    if (isSub) { const s = parseLine(cjkJoin(l.text)); if (s && s.t === 'sub') { if (amt !== null) s.amt = amt; out.push(s); } continue; }
    const d2 = near(D, l.y, rh).split(' ').map(mdOf).filter(isMd), d1 = l.words.slice(0, 4).map(w => mdOf(w.t.replace(/[^\d\/.]/g, ''))).filter(isMd);
    const ds = d2.length ? d2 : d1; if (!ds.length) continue;
    // 消費日一定在入帳日之前不久。加總對帳抓不到日期讀錯，所以兩次讀到的要互相核對
    const okD = (p: Md[]) => p.length > 1 && lag(p[0], p[1]) <= 45;
    let badDate = false;
    if (okD(d2) && okD(d1)) badDate = d1[0].key !== d2[0].key;
    else if (okD(d1)) ds.splice(0, 2, ...d1);
    else if (ds.length > 1) badDate = !okD(ds);
    const ct = near(C, l.y, rh).replace(/\D/g, '');
    /* 負號：整張讀的那次，或只認數字的那次，任一次看到就算 */
    const neg = /^-|-$/.test(at0) || l.words.some((w, i) => w.x1 > amL && w.x0 < amR && (/^[-一~_—]\d/.test(w.t) || (/^[-一~_—]$/.test(w.t) && /^\d/.test(l.words[i + 1]?.t ?? ''))));
    const name = cjkJoin(l.words.filter(w => w.x0 > dateR - pad && w.x1 < amL + pad * 2).map(w => w.t).join(' ')).replace(/^[\s"'“”‘’「」|.,:\[\]]+|[\s"'“”‘’|]+$/g, '');
    out.push({ t: 'row', date: ds[0].key, post: (ds[1] || ds[0]).key, name, ...pickAmt(amt, l.words.filter(w => w.x1 > amL && w.x0 < amR && Math.abs(w.x1 - amR) < W * .03 && /^[-一~_—]?[\d,]+$/.test(w.t)).map(w => Math.abs(money(w.t)))[0], neg, amtOf(near(A2, l.y, rh))), last4: '', cand: hasCard ? [ct, ...l.words.filter(w => w.x0 > amR).map(w => w.t.replace(/\D/g, ''))].filter(x => /^\d{4}$/.test(x)) : [], badDate, unsure: badDate });
    if (ds.length < 2) lone.push(out[out.length - 1] as RowEv);
  }
  /* 這張圖每列都印兩個日期，只有少數幾列讀到一個：漏掉的可能是消費日，剩下的是入帳日，要請人看 */
  if (lone.length * 2 < out.filter(isRow).length) for (const r of lone) r.badDate = r.unsure = true;
  if (hasCard) fixCards(out);
  return out;
}
const amtOf = (s: string) => { const t = norm(s).replace(/ /g, '').replace(/^-|-$/g, ''); return /^\d{1,3}(,\d{3})*$|^\d+$/.test(t) ? money(t) : null; };
/** 金額也讀了兩次（整張一次、只看金額欄兩次）：一樣就採用；不一樣先用第二次的，另一個留著，等對小計時再決定 */
function pickAmt(a: number | null, b: number | undefined, neg: boolean, c: number | null): { amt: number | null; alt?: number } { if (c !== null && (b === undefined || b === a)) b = c; const k = neg ? -1 : 1; if (a === null) a = b === undefined ? null : b; else if (b !== undefined && b !== a) return { amt: a * k, alt: b * k }; return { amt: a === null ? null : a * k }; }
/** 卡號：同一張卡會連著出現很多次，所以讀到的值互相投票；兩次都沒讀到的，前後同一張就補上 */
function fixCards(ev: Ev[]) {
  const n: Record<string, number> = {}, R = ev.filter(isRow); R.forEach(r => new Set(r.cand ?? []).forEach(c => { n[c] = (n[c] || 0) + 1; }));
  const off = (a: string, b: string) => [...a].filter((x, i) => x !== b[i]).length, top = Object.keys(n).sort((a, b) => n[b] - n[a]);
  R.forEach(r => { let c = (r.cand ?? []).sort((a, b) => n[b] - n[a])[0] || ''; if (c && n[c] < 3) c = top.find(t => n[t] >= 3 && off(t, c) === 1) || c; r.last4 = c; delete r.cand; });
  const cardAt = (i: number, step: number) => {              // 往前或往後找最近一張看得到的卡，碰到小計就停
    for (let k = i + step; ; k += step) { const e = ev[k]; if (!e || e.t !== 'row') return ''; if (e.last4) return e.last4; }
  };
  ev.forEach((r, i) => { if (r.t !== 'row' || r.last4) return;
    const p = cardAt(i, -1), q = cardAt(i, 1);
    if (p === q || !p || !q) r.last4 = p || q; if (!r.last4) r.unsure = true; });
}
/* ── PDF 裡的中文是亂碼 ──
   有些銀行的 PDF 沒附「這個字形是哪個字」的對照表：看起來正常，取出來卻是別的字。
   認法：台灣帳單的中文幾乎都是常用字，亂碼則散在整個字集裡。 */
let common: Set<string> | null = null;
function isCommon(ch: string): boolean {
  if (!common) { common = new Set<string>(); const d = new TextDecoder('big5'); for (let a = 0xa4; a <= 0xc6; a++) for (let b = 0x40; b <= 0xfe; b++) if (b < 0x7f || b > 0xa0) for (const x of d.decode(new Uint8Array([a, b]))) if (x >= '\u3400') common.add(x); }
  return common.has(ch);
}
const junk = (c: string) => /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ue000-\uf8ff\ufffd]/.test(c);
const plain = (c: string) => /[\s\u0020-\u007e\u00a0\u00b7\u2000-\u206f\u20ac\u2190-\u21ff\u2460-\u24ff\u2500-\u26ff\u3000-\u3011\u30fb\u30fc\ufe30-\ufe4f\uff01-\uff5e\uffe5]/.test(c);
/** 哪些字型取出來的字不可信 */
export function badFonts(items: PdfItem[]): Set<string> {
  const f: Record<string, { n: number; bad: number; junk: number }> = {}; for (const i of items) { const o = f[i.fontName] = f[i.fontName] || { n: 0, bad: 0, junk: 0 }; for (const c of i.str) if (junk(c)) { o.n++; o.bad++; o.junk++; } else if (!plain(c)) { o.n++; if (!isCommon(c)) o.bad++; } }
  return new Set(Object.keys(f).filter(k => f[k].junk > 1 || (f[k].n > 3 && f[k].bad / f[k].n > .3)));
}
export const isBad = (i: PdfItem, bad: Set<string>) => bad.has(i.fontName) && [...i.str].some(c => !plain(c));
/** 看不懂的那幾段，換成從畫面上同一個位置認出來的字；日期、金額、卡號保留檔案裡的 */
export function patchItems(items: PdfItem[], bad: Set<string>, data: OcrData, toXY: (x: number, y: number) => number[], scale: number): PdfItem[] {
  const W = (data.blocks || []).flatMap(b => b.paragraphs.flatMap(p => p.lines)).flatMap(l => l.words.map(w => ({ t: norm(w.text), x: (w.bbox.x0 + w.bbox.x1) / 2, y: (w.bbox.y0 + w.bbox.y1) / 2 })));
  const its = items.map(i => { const [x, y] = toXY(i.transform[4], i.transform[5]), h = (Math.abs(i.transform[3]) || i.height || 9) * scale; return { i, x, y: y - h * .38, h, e: x + i.width * scale, bad: isBad(i, bad) }; });
  const out = its.filter(a => !a.bad).map(a => a.i), rest = its.filter(a => a.bad).sort((a, b) => a.y - b.y || a.x - b.x), runs: { i: PdfItem; x: number; e: number; y: number; h: number }[] = [];
  for (const a of rest) { const r = runs.find(r => Math.abs(r.y - a.y) < a.h * .45 && a.x - r.e < a.h * .8 && r.x - a.e < a.h * .8 && !its.some(g => !g.bad && Math.abs(g.y - a.y) < a.h * .45 && g.x >= Math.min(r.e, a.e) - 1 && g.e <= Math.max(r.x, a.x) + 1));
    if (r) { r.x = Math.min(r.x, a.x); r.e = Math.max(r.e, a.e); } else runs.push({ i: a.i, x: a.x, e: a.e, y: a.y, h: a.h }); }
  for (const r of runs) { const t = cjkJoin(W.filter(w => Math.abs(w.y - r.y) < r.h * .6 && w.x > r.x - 2 && w.x < r.e + 2).sort((a, b) => a.x - b.x).map(w => w.t).join(' '));
    out.push({ ...r.i, str: t || '（看不清楚）', width: (r.e - r.x) / scale, transform: [...r.i.transform.slice(0, 4), r.i.transform[4], r.i.transform[5]] }); }
  return out;
}
