/* 讀檔：PDF 用 pdf.js、截圖用 Tesseract，都放在自己網站的 billreader/，按下匯入才載入，在這支手機上跑。
   檔案、文字、密碼都不離開手機。從原型 bill-import/prototype/reader.js 搬來。 */
import { badFonts, isBad, linesFromItems, parseLine, patchItems, readShot, type Ev, type OcrData, type PdfItem } from './engine';

export interface ReadResult { ev: Ev[]; /** PDF 裡的字看不懂，改成用看圖的方式認 */ looked: boolean }
type Progress = (p: number) => void;

interface Viewport { width: number; height: number; scale: number; convertToViewportPoint(x: number, y: number): number[] }
interface PdfPage {
  getTextContent(): Promise<{ items: PdfItem[] }>;
  getViewport(o: { scale: number }): Viewport;
  render(o: { canvas: HTMLCanvasElement; canvasContext: CanvasRenderingContext2D; viewport: Viewport }): { promise: Promise<void> };
}
interface PdfDoc { numPages: number; getPage(n: number): Promise<PdfPage>; destroy?(): Promise<void> }
interface PdfLib { getDocument(o: object): { promise: Promise<PdfDoc> } }
interface OcrWorker { setParameters(p: object): Promise<unknown>; recognize(c: HTMLCanvasElement, o: object, out: object): Promise<{ data: OcrData }>; terminate(): Promise<unknown> }
interface ToolWindow {
  PDF_CMAPS: Record<string, string>; OCR_WORKER_B64: string; OCR_CHI_B64: string;
  Tesseract: { createWorker(l: object[], oem: number, o: object): Promise<OcrWorker> };
  pdfjsWorker?: unknown;
}
const tools = () => window as unknown as ToolWindow;

const lib = (f: string) => new URL(`${import.meta.env.BASE_URL}billreader/${f}`, document.baseURI).href;
/** 讀檔工具載不下來（多半是沒網路），跟「檔案打不開」要分開講 */
class ToolError extends Error { constructor(f: string) { super(`載入 ${f} 失敗`); this.name = 'ToolError'; } }
const loaded = new Map<string, Promise<void>>();
const script = (f: string) => {
  let p = loaded.get(f);
  if (!p) {
    p = new Promise<void>((ok, no) => {
      const s = document.createElement('script');
      s.src = lib(f); s.onload = () => ok();
      s.onerror = () => { loaded.delete(f); s.remove(); no(new ToolError(f)); };   // 斷線時下次還能再試
      document.head.append(s);
    });
    loaded.set(f, p);
  }
  return p;
};
const bytes = (b64: string) => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

let pdfjs: PdfLib | null = null;
async function getPdf(): Promise<PdfLib> {
  if (pdfjs) return pdfjs;
  await script('pdf-cmaps.js');
  const [m, w] = await Promise.all(['pdf.js', 'pdf-worker.js'].map(f => import(/* @vite-ignore */ lib(f)).catch(() => { throw new ToolError(f); })));
  tools().pdfjsWorker = w;
  return pdfjs = m as PdfLib;
}
/* 台灣的銀行 PDF 常用 Big5 編碼的內嵌字型，要有對照表才取得出中文 */
class CMaps {
  async fetch(q: { name?: string; filename?: string; kind?: string }) {
    const n = q.name || String(q.filename || '').replace('.bcmap', ''), d = tools().PDF_CMAPS[n];
    if (!d) throw new Error(`沒有對照表 ${n}`);
    return q.filename || q.kind ? bytes(d) : { cMapData: bytes(d), isCompressed: true };
  }
}

let worker: OcrWorker | null = null, tick: Progress = () => {};
async function getOcr(): Promise<OcrWorker> {
  if (worker) return worker;
  await Promise.all([script('tesseract.js'), script('ocr-worker.js'), script('ocr-chi.js')]);
  const url = URL.createObjectURL(new Blob([bytes(tools().OCR_WORKER_B64)], { type: 'text/javascript' }));
  return worker = await tools().Tesseract.createWorker([{ code: 'chi_tra', data: bytes(tools().OCR_CHI_B64) }], 1, {
    workerPath: url, workerBlobURL: false, cacheMethod: 'none',
    logger: (m: { status: string; progress: number }) => { if (m.status === 'recognizing text') tick(m.progress); },
  });
}
/** 用完把認字工具關掉，不然會一直佔著手機的記憶體 */
export async function closeReader() { const w = worker; worker = null; await w?.terminate(); }

const canvasOf = (w: number, h: number) => {
  const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h);
  const x = c.getContext('2d') as CanvasRenderingContext2D; x.imageSmoothingQuality = 'high';
  return { c, x };
};
async function readCanvas(src: HTMLCanvasElement, onP: Progress): Promise<Ev[]> {
  const w = await getOcr(), W = src.width, H = src.height; let pass = 0;
  tick = p => onP(Math.min(1, (pass - 1 + p) / 5));
  return readShot<HTMLCanvasElement>({ W, H,
    crop(l, t, cw, ch, s, pad) {
      l = Math.max(0, Math.floor(l)); t = Math.max(0, Math.floor(t)); cw = Math.min(W - l, Math.round(cw)); ch = Math.min(H - t, Math.round(ch));
      const { c, x } = canvasOf(cw * s + pad * 2, ch * s + pad * 2);
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(src, l, t, cw, ch, pad, pad, cw * s, ch * s);
      return c;
    },
    async read(c, digits) {
      pass++;
      await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1', tessedit_char_whitelist: digits ? '0123456789/,-. ' : '' });
      const r = await w.recognize(c, {}, { blocks: true, text: true });
      c.width = c.height = 0;
      return r.data;
    } });
}
/* 只認字、不重讀數字：回傳每個詞和它在圖上的位置 */
async function readWords(c: HTMLCanvasElement, onP: Progress): Promise<OcrData> {
  const w = await getOcr(); tick = onP;
  await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1', tessedit_char_whitelist: '' });
  return (await w.recognize(c, {}, { blocks: true, text: true })).data;
}

/** 讀一張截圖。太寬太窄都會影響辨識，先統一成 1200px 寬左右 */
export async function readImage(blob: Blob, onP: Progress): Promise<Ev[]> {
  const url = URL.createObjectURL(blob), im = new Image();
  im.src = url;
  try { await im.decode(); } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
  const k = im.naturalWidth < 900 ? 1200 / im.naturalWidth : Math.min(1, 1500 / im.naturalWidth);
  const { c, x } = canvasOf(im.naturalWidth * k, im.naturalHeight * k);
  x.drawImage(im, 0, 0, c.width, c.height);
  return readCanvas(c, onP);
}

/** 讀整份 PDF。askPassword(上一次打錯了嗎) → 密碼；回 null＝不讀了 */
export async function readPdf(blob: Blob, askPassword: (wrong: boolean) => Promise<string | null>, onP: Progress, onLook: () => void = () => {}): Promise<ReadResult | null> {
  const P = await getPdf(), data = new Uint8Array(await blob.arrayBuffer());
  const opts = { CMapReaderFactory: CMaps, BinaryDataFactory: CMaps, cMapUrl: 'cmaps/', cMapPacked: true, useWorkerFetch: false, useSystemFonts: true, isEvalSupported: false };
  let doc: PdfDoc, password: string | undefined, wrong = false;
  for (;;) {
    try { doc = await P.getDocument({ ...opts, data: data.slice(), password }).promise; break; }
    catch (e) {
      if ((e as Error).name !== 'PasswordException') throw e;
      const pw = await askPassword(wrong);
      if (pw === null) return null;
      password = pw; wrong = true;
    }
  }
  const pages: { pg: PdfPage; items: PdfItem[] }[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const pg = await doc.getPage(n), tc = await pg.getTextContent();
    pages.push({ pg, items: tc.items.filter(i => i.str && i.str.trim()) }); onP(n / doc.numPages);
  }
  const all = pages.flatMap(p => p.items), bad = badFonts(all);
  const parse = (its: PdfItem[]) => linesFromItems(its).map(l => parseLine(l)).filter((e): e is Ev => e !== null);
  const rows = pages.reduce((a, p) => a + parse(p.items).filter(e => e.t === 'row').length, 0);
  /* 日期讀得到＝數字可信，只有中文要重認；日期都讀不到、又不像看得懂的帳單＝整頁都用看的 */
  const digitsOk = rows > 1, blind = rows === 0 && (bad.size > 0 || !/消費|金額|帳單|日期/.test(all.map(i => i.str).join('')));
  const see = (p: { items: PdfItem[] }) => !p.items.length || blind
    || (digitsOk && bad.size > 0 && p.items.some(i => isBad(i, bad)) && p.items.some(i => /\d/.test(i.str)));
  const todo = pages.filter(see), ev: Ev[] = [];
  if (todo.length && all.length) onLook();
  let k = 0;
  for (const p of pages) {
    if (!see(p)) { ev.push(...parse(p.items)); continue; }
    const step: Progress = x => onP((k + x) / todo.length);
    const vp = p.pg.getViewport({ scale: (p.items.length ? 1900 : 1200) / p.pg.getViewport({ scale: 1 }).width });
    const { c, x } = canvasOf(vp.width, vp.height);
    await p.pg.render({ canvas: c, canvasContext: x, viewport: vp }).promise;
    if (digitsOk && p.items.length) ev.push(...parse(patchItems(p.items, bad, await readWords(c, step), (a, b) => vp.convertToViewportPoint(a, b), vp.scale)));
    else ev.push(...await readCanvas(c, step));
    c.width = c.height = 0; k++;
  }
  await doc.destroy?.();
  return { ev, looked: todo.length > 0 && all.length > 0 };
}
