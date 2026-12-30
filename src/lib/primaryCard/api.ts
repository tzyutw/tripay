/* 正卡紀錄的讀寫。寫入一律走資料庫函式（070，一次交易）：不會存到一半，重送也不會變兩份。 */
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { newId } from '@/lib/expenseDraft';
import type { ImportRow } from '@/lib/billImport/plan';
import { emojiForTitle } from '@/lib/titleEmoji';
import { EXPENSE_ROW } from '@/types/database';
import { billDate, bookDate, foreignOf, titleOf, type Decided, type RowPick, type PrimaryRow, type RowKind, type TripBook } from './match';

const COLS = 'id, card_id, ym, pos, raw, title, bill_date, book_date, amount, frn, kind, refs, trip_id, place, plan, added, filled', PAGE = 1000;
/** 整份讀完：少讀到一頁，舊的那幾筆會被當成沒記過 */
export async function fetchPrimaryRows(): Promise<PrimaryRow[]> {
  const out: PrimaryRow[] = [];
  for (;;) {
    const { data, error } = await supabase.from('primary_card_rows' as never).select(COLS).order('ym').order('pos').order('id').range(out.length, out.length + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as unknown as PrimaryRow[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}
export const usePrimaryRows = () => useQuery({ queryKey: ['primary-rows'], queryFn: fetchPrimaryRows, staleTime: 0 });

/** 看得到的每一趟（自己開的、加入的），連代購的名字。比對有沒有記過用 */
export async function fetchSeenTrips(): Promise<TripBook[]> {
  const { data, error } = await supabase.from('trips').select(`*, trip_members!trip_members_trip_id_fkey(*), expenses(${EXPENSE_ROW})`)
    .eq('kind', 'trip').is('expenses.deleted_at', null);
  if (error) throw error;
  return data as unknown as TripBook[];
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw error;
  return data as T;
}
type NewEntry = Omit<RowPick, 'off'> & { id: string };
const entryOf = (p: Omit<RowPick, 'off'>): NewEntry => ({ id: newId(), title: p.title.trim().slice(0, 100) || '沒讀到店名', category: p.category, emoji: p.emoji, scope: p.scope });
export interface SaveRow {
  id: string; pos: number; raw: string; title: string; bill_date: string; book_date: string; amount: number; frn: string | null;
  kind: RowKind; refs: string[]; trip_id: string | null; place: string; plan: string | null; fill: boolean;
  entry: NewEntry | null; add: { id: string; title: string; emoji: string; side: 'split' | 'mine'; foreign: number } | null;
}
export interface SavePrimary { save_id: string; card_id: string; ym: string; seen: number; rows: SaveRow[] }

/** 送給 save_primary_bill 的內容。saveId 要在同一次「記進去」裡沿用：沒等到回應再按一次，資料庫才認得出是同一次 */
export function primaryPayload(L: Decided[], pays: ImportRow[], at: { ym: string; cardId: string; past: PrimaryRow[]; saveId: string }): SavePrimary {
  const { ym, cardId, past } = at;
  const base = (r: ImportRow, kind: RowKind): SaveRow => ({
    id: newId(), pos: r.id, raw: r.name.slice(0, 300), title: titleOf(r.name).slice(0, 300), bill_date: billDate(r, ym), book_date: bookDate(r, ym), amount: Math.round(r.amt ?? 0),
    frn: foreignOf(r.name)?.text ?? null, kind, refs: [], trip_id: null, place: '', plan: null, fill: false, entry: null, add: null,
  });
  const rows = L.map(({ r, kind, twin, plan, trip, side, pick }): SaveRow => {
    const b = base(r, kind);
    if (kind === 'daily') return { ...b, entry: entryOf(pick) };
    if (plan) return { ...b, refs: plan.refs, place: plan.place, plan: plan.plan };
    if (twin) return { ...b, refs: twin.refs, place: twin.place, trip_id: twin.trip_id ?? null, plan: twin.plan ?? null, fill: twin.fill !== undefined };
    if (kind === 'trip') {
      const title = titleOf(r.name).slice(0, 100);
      return { ...b, trip_id: trip!.id, place: `補進「${trip!.name}」`, add: { id: newId(), title, emoji: emojiForTitle(title), side: side as 'split' | 'mine', foreign: foreignOf(r.name)!.amt } };
    }
    return b;
  });
  return { save_id: at.saveId, card_id: cardId, ym, seen: past.filter(p => p.card_id === cardId).length, rows: [...rows, ...pays.map(r => base(r, 'pay'))] };
}
export interface SavedPrimary { status: 'saved' | 'again'; daily?: number; trip?: number; filled?: number }
export async function savePrimary(p: SavePrimary): Promise<SavedPrimary> {
  const got = await rpc<SavedPrimary>('save_primary_bill', { p }), want = p.rows.filter(r => r.kind === 'daily').length;
  if (got?.status !== 'again' && (got?.status !== 'saved' || got.daily !== want)) throw new Error(`正卡沒有全部記進去（${got?.daily ?? '沒有回應'}／${want}）`);
  return got;
}
/** 說錯了，改成記進日常。entry.id 由畫面先產生，重按不會變兩筆 */
export const rowToDaily = (rowId: string, entry: NewEntry) => rpc<{ status: 'saved' | 'again' }>('primary_row_to_daily', { p_row: rowId, p_entry: entry });
export const newEntry = entryOf;
/** 把一期從日常拿掉。回傳實際拿掉幾筆 */
export async function dropPrimary(cardId: string, ym: string): Promise<{ entries: number; rows: number }> {
  const got = await rpc<{ entries: number; rows: number }>('drop_primary_bill', { p_card: cardId, p_ym: ym });
  if (!got?.rows) throw new Error('沒有拿掉任何一筆');
  return got;
}
