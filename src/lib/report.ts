/* 家人回報問題。
 *
 * 送出的東西：那一段話、哪一趟、哪個畫面、版本。是誰由登入身分決定（資料庫會核對）。
 *
 * 跟錯誤紀錄（errorLog.ts）同一套佇列做法，三個不同的地方：
 *   - 每一則在手機上就先有編號，重送同一則會撞到同一個編號 → 不會變兩則
 *   - 一則一則送，壞掉一則不會卡住別則
 *   - 佇列記著是誰寫的：換帳號登入時不會用別人的名義送出去
 */
import { supabase } from '@/lib/supabaseClient';
import { screenOf } from '@/lib/errorLog';

export interface ReportRowOut {
  id: string;
  occurred_at: string;
  user_id: string;
  trip_id: string | null;
  screen: string;
  path: string;
  message: string;
  user_agent: string;
  app_version: string;
}

export const REPORT_MAX = 500;
const KEY = 'tripay.report.queue.v1';
const QUEUE_MAX = 20;

function read(): ReportRowOut[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}
/** 存不進去（無痕模式、空間滿了）回 false，呼叫端才知道不能說「先存著了」 */
function write(q: ReportRowOut[]): boolean {
  try {
    if (q.length) window.localStorage.setItem(KEY, JSON.stringify(q.slice(-QUEUE_MAX)));
    else window.localStorage.removeItem(KEY);
    return true;
  } catch { return false; }
}
const drop = (id: string) => { write(read().filter(r => r.id !== id)); };

async function currentUser(): Promise<string | null> {
  try { return (await supabase.auth.getSession()).data.session?.user.id ?? null; } catch { return null; }
}

/** 送一則。撞到同一個編號＝上次其實送到了 */
async function send(r: ReportRowOut): Promise<boolean> {
  try {
    /* 不加 .select()：家人沒有讀取權限，加了會被擋成失敗 */
    const { error } = await supabase.from('user_reports').insert(r);
    return !error || error.code === '23505';
  } catch { return false; }
}

let flushing: Promise<void> | null = null;

/** 補送佇列裡「現在登入的這個人」寫的 */
export function flushReports(): Promise<void> {
  flushing ??= (async () => {
    try {
      const q = read();
      if (!q.length || navigator.onLine === false) return;
      const uid = await currentUser();
      for (const r of q) if (r.user_id === uid && await send(r)) drop(r.id);
    } catch { /* 下次再送 */ }
  })().finally(() => { flushing = null; });
  return flushing;
}

export type SendResult = 'sent' | 'queued' | 'failed';

/** 送出一則回報。sent＝到了；queued＝先存在這台手機；failed＝存也存不了，話要留在畫面上 */
export async function sendReport(message: string, pathname = window.location.pathname): Promise<SendResult> {
  const uid = await currentUser();
  if (!uid) return 'failed';
  const { screen, tripId } = screenOf(pathname);
  const row: ReportRowOut = {
    id: crypto.randomUUID(),
    occurred_at: new Date().toISOString(),
    user_id: uid,
    trip_id: tripId,
    screen: screen.slice(0, 60),
    path: pathname.slice(0, 300),
    message: message.trim().slice(0, REPORT_MAX),
    user_agent: navigator.userAgent.slice(0, 400),
    app_version: (typeof __BUILD_SHA__ !== 'undefined' ? __BUILD_SHA__ : 'dev').slice(0, 40),
  };
  const stored = write([...read(), row]);
  if (navigator.onLine !== false && await send(row)) { drop(row.id); return 'sent'; }
  return stored ? 'queued' : 'failed';
}

export function installReportFlush(): void {
  try {
    window.addEventListener('online', () => { void flushReports(); });
    void flushReports();
    /* 開 app 時登入身分可能還沒讀完；登入完成後再補送一次 */
    supabase.auth.onAuthStateChange((_e, s) => { if (s) setTimeout(() => { void flushReports(); }, 0); });
  } catch { /* 吞掉 */ }
}
