/* 最近的變動：資料庫的操作紀錄 → 一則一則「誰記了、改了、刪了哪一筆」。
   一次存檔會留下主檔和每個人分帳的好幾列，時間都一樣，合成一則。 */
import type { AuditRow } from '@/lib/admin/audit';
import { amountOf, diffFacts, facts, type FactsCtx, type Diff, type Row } from '@/lib/expenseFacts';

export interface LogEntry {
  key: string; at: string; actor: string | null;
  kind: 'new' | 'edit' | 'del' | 'back' | 'rate';
  expenseId: string | null; title: string; amount: string; changes: Diff[];
  /** kind 是 rate：一次換算了幾筆 */
  count: number;
  /** 這一則可以還原：現在是刪掉的，而且這是最後一次刪 */
  restorable: boolean;
}

interface Save { at: string; actor: string | null; id: string; first: number; main: AuditRow[]; splits: AuditRow[] }

/** 以前的存檔分三步寫，時間差一點點：只有分帳的那幾則併回同一次 */
const NEAR_MS = 5_000;

function groupSaves(rows: AuditRow[]): Save[] {
  const saves: Save[] = [], byKey = new Map<string, Save>();
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    const id = r.expense_id ?? r.row_id;
    if (!id) continue;
    const key = `${r.at}|${id}`;
    let s = byKey.get(key);
    if (!s) {
      const last = [...saves].reverse().find(x => x.id === id);
      const near = last && last.actor === r.actor && Date.parse(r.at) - Date.parse(last.at) <= NEAR_MS;
      if (last && near && (r.table_name === 'expense_splits' || !last.main.length)) s = last;
      else { s = { at: r.at, actor: r.actor, id, first: r.id, main: [], splits: [] }; saves.push(s); }
      byKey.set(key, s);
    }
    (r.table_name === 'expenses' ? s.main : s.splits).push(r);
  }
  return saves;
}

/** 由新到舊。rows 是目前載入的全部（往前翻就越來越多），gone 是現在刪掉的那幾筆 */
export function describeChanges(rows: AuditRow[], gone: string[], ctx: FactsCtx, titleOf: (id: string) => string | null): LogEntry[] {
  const out: LogEntry[] = [], saves = groupSaves(rows).sort((a, b) => b.first - a.first);
  const left = new Set(gone), rate = new Map<string, LogEntry>();
  const titles = new Map<string, string>();
  for (const r of rows) if (r.table_name === 'expenses') titles.set(r.row_id ?? '', String((r.new_row ?? r.old_row)?.title ?? ''));

  for (const s of saves) {
    const o = (s.main[0]?.old_row ?? null) as Row | null, z = (s.main[s.main.length - 1]?.new_row ?? null) as Row | null;
    const op = s.main[0]?.op, row = z ?? o ?? {};
    const base: LogEntry = { key: String(s.first), at: s.at, actor: s.actor, kind: 'edit', expenseId: s.id, count: 1, changes: [], restorable: false,
      title: String(row.title || titleOf(s.id) || titles.get(s.id) || '沒有寫名稱'), amount: amountOf(row, ctx.currency) };
    if (op === 'INSERT') { out.push({ ...base, kind: 'new' }); continue; }
    if (op === 'DELETE' || (o && z && o.deleted_at == null && z.deleted_at != null)) {
      if (op === 'DELETE' && o?.deleted_at != null) continue;            // 早就刪掉的，這次只是清乾淨
      out.push({ ...base, kind: 'del', restorable: op !== 'DELETE' && left.delete(s.id) });
      continue;
    }
    if (o && z && o.deleted_at != null && z.deleted_at == null) { out.push({ ...base, kind: 'back' }); continue; }

    const was = s.splits.filter(r => r.old_row).map(r => r.old_row as Row), now = s.splits.filter(r => r.new_row).map(r => r.new_row as Row);
    const cut = s.splits.length > 0, same = o && z ? null
      : { expense_type: s.splits.some(r => (r.new_row ?? r.old_row)?.split_amount != null) ? 'individual' : 'shared' };
    const changes = diffFacts(facts(same ?? o!, cut ? was : null, ctx), facts(same ?? z!, cut ? now : null, ctx));
    if (!changes.length) continue;
    /* 設匯率會一次補算很多筆，收成一則 */
    if (!cut && changes.every(c => c.field === '台幣') && z?.twd_from_rate && saves.some(x => x !== s && x.at === s.at)) {
      const hit = rate.get(s.at);
      if (hit) { hit.count += 1; continue; }
      const e = { ...base, kind: 'rate' as const, expenseId: null };
      rate.set(s.at, e); out.push(e); continue;
    }
    out.push({ ...base, changes });
  }
  return out;
}

const p2 = (x: number) => String(x).padStart(2, '0');
export function whenText(at: string, now = Date.now()): string {
  const min = Math.floor((now - Date.parse(at)) / 60_000), d = new Date(at);
  if (min < 1) return '剛剛';
  if (min < 60) return `${min} 分鐘前`;
  const t = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  if (new Date(now).toDateString() === d.toDateString()) return `今天 ${t}`;
  return `${d.getFullYear() === new Date(now).getFullYear() ? '' : `${d.getFullYear()}/`}${d.getMonth() + 1}/${d.getDate()} ${t}`;
}
