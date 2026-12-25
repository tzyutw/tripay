/* 後台的資料層。
 *
 * 寫入只有兩種，都是資料庫函式（migration 025／026／052）：
 *   救回刪掉的帳（旅遊、副卡、日常；只收帳目 id，改不了內容）、標記「處理好了」。
 * Rozi 2026-12-24：「只能救回刪掉的，不能改內容」——不要在這裡加別的寫入。
 *
 * 所有跨行程的資料都走資料庫的 `admin_*` 函式（migration 018）。
 * 那些函式第一行就檢查呼叫者是不是管理者，不是就拋 42501——
 * **前端藏不藏入口不影響安全**，這裡的 gate 只是讓非管理者不要看到空白頁。 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import type { ExpenseWithSplits, TripWithMembers } from '@/types/database';
import type { ConfirmedSettlement } from '@/lib/admin/settlementView';
import type { AuditRow } from '@/lib/admin/audit';
import type { HEntry, HMember, HSettlement } from '@/lib/household/types';

export type AdminTrip = TripWithMembers & {
  last_activity_at: string | null;
  deleted_expense_count: number;
  recent_error_count: number;
};

export interface AdminUser {
  id: string;
  email: string | null;
  display_name: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  last_active_at: string | null;
  is_admin: boolean;
}

export interface Snapshot {
  audit_started_at: string | null;
  trips: AdminTrip[];
  expenses: ExpenseWithSplits[];
  settlements: ConfirmedSettlement[];
  users: AdminUser[];
}

export interface ErrorRow {
  id: number;
  at: string;
  occurred_at: string | null;
  user_id: string;
  trip_id: string | null;
  screen: string | null;
  path: string | null;
  kind: 'save' | 'sync' | 'other' | null;
  message: string | null;
  user_agent: string | null;
  app_version: string | null;
  handled_at?: string | null;
}

export type DeletedExpense = ExpenseWithSplits & {
  deleted_by: string | null;
  /** 刪掉之後才被移出行程的人：他們的份已經不在了，救回來也不會有 */
  lost_members?: string[] | null;
};

export interface ReportRow {
  id: string;
  at: string;
  occurred_at: string | null;
  user_id: string;
  trip_id: string | null;
  screen: string | null;
  message: string;
  app_version: string | null;
  handled_at: string | null;
}

/** 還沒登入的人遇到的錯誤。沒有「是誰」，只有畫面、訊息、幾次 */
export interface GuestErrorRow {
  id: number;
  first_at: string;
  last_at: string;
  hits: number;
  screen: string;
  kind: 'save' | 'sync' | 'other';
  message: string;
  app_version: string;
  handled_at: string | null;
}

export interface Extras {
  deleted_expenses: DeletedExpense[];
  cards: { id: string; nickname: string; last4: string | null }[];
  reports: ReportRow[];
  guests: GuestErrorRow[];
}

/** 日常的一筆。刪掉的也在裡面：deleted_at 有值時，updated_by 就是誰刪的 */
export type DailyEntry = HEntry & { deleted_at: string | null; updated_by: string | null };
/** 一起記日常的一個家 */
export interface House { id: string; members: HMember[]; entries: DailyEntry[]; settlements: HSettlement[] }

/** 資料庫還沒套 025／026／052 時，函式不存在——那不是壞掉，當作還沒有資料 */
const isMissingFn = (e: { code?: string } | null) => e?.code === 'PGRST202' || e?.code === '42883';

/** 這個帳號是不是管理者。函式不存在（migration 還沒套）或任何錯誤一律當「不是」。 */
export function useIsAdmin() {
  return useQuery<boolean>({
    queryKey: ['admin', 'check'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_check');
      if (error) return false;
      return data === true;
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useSnapshot(enabled: boolean) {
  return useQuery<Snapshot>({
    queryKey: ['admin', 'snapshot'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_snapshot');
      if (error) throw error;
      return data as Snapshot;
    },
    enabled,
    staleTime: 30_000,
  });
}

export function useAudit(enabled: boolean, f: { trip?: string | null; actor?: string | null; limit?: number }) {
  return useQuery<AuditRow[]>({
    queryKey: ['admin', 'audit', f.trip ?? null, f.actor ?? null, f.limit ?? 200],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_audit', {
        p_trip: f.trip ?? null, p_actor: f.actor ?? null, p_limit: f.limit ?? 200,
      });
      if (error) throw error;
      return (data ?? []) as AuditRow[];
    },
    enabled,
    staleTime: 30_000,
  });
}

export function useErrors(enabled: boolean, f: { trip?: string | null; user?: string | null; limit?: number }) {
  return useQuery<ErrorRow[]>({
    queryKey: ['admin', 'errors', f.trip ?? null, f.user ?? null, f.limit ?? 200],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_errors', {
        p_trip: f.trip ?? null, p_user: f.user ?? null, p_limit: f.limit ?? 200,
      });
      if (error) throw error;
      return (data ?? []) as ErrorRow[];
    },
    enabled,
    staleTime: 30_000,
  });
}

export function useExtras(enabled: boolean) {
  return useQuery<Extras>({
    queryKey: ['admin', 'extras'],
    queryFn: async () => {
      const [x, g] = await Promise.all([supabase.rpc('admin_extras'), supabase.rpc('admin_guest_errors')]);
      if (x.error && !isMissingFn(x.error)) throw x.error;
      if (g.error && !isMissingFn(g.error)) throw g.error;
      const d = (x.data ?? {}) as Partial<Extras>;
      return {
        deleted_expenses: d.deleted_expenses ?? [], cards: d.cards ?? [], reports: d.reports ?? [],
        guests: (g.data ?? []) as GuestErrorRow[],
      };
    },
    enabled,
    staleTime: 30_000,
  });
}

/** 日常的帳。空的（null）＝資料庫還沒更新，跟「沒有人記過」不一樣 */
export function useHouses(enabled: boolean) {
  return useQuery<House[] | null>({
    queryKey: ['admin', 'houses'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_household' as never);
      if (error) { if (isMissingFn(error)) return null; throw error; }
      return (data ?? []) as unknown as House[];
    },
    enabled,
    staleTime: 30_000,
  });
}

/** 要救回哪一筆 */
export interface Gone { id: string; daily?: boolean }
/** 救回一筆。回傳實際救回幾筆（0＝這筆已經在帳裡了） */
export function useRestore() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, daily }: Gone) => {
      const { data, error } = await (daily ? supabase.rpc('admin_restore_household_entry' as never, { p_entry: id } as never)
        : supabase.rpc('admin_restore_expense', { p_expense: id })) as { data: unknown; error: { message: string } | null };
      if (error) throw error;
      if (data !== 0 && data !== 1) throw new Error('救回沒有回傳筆數，無法確認是否生效');
      return data as 0 | 1;
    },
    onSuccess: () => {
      for (const k of ['snapshot', 'extras', 'houses', 'audit']) void qc.invalidateQueries({ queryKey: ['admin', k] });
      /* 管理者自己的行程、日常也可能剛被救回一筆，前台的快取要重抓 */
      for (const k of ['expenses', 'trips', 'household']) void qc.invalidateQueries({ queryKey: [k] });
    },
  });
}

export type CaseKind = 'report' | 'error' | 'guest';

export function useSetHandled() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { kind: CaseKind; id: string; handled: boolean }) => {
      const { data, error } = v.kind === 'guest'
        ? await supabase.rpc('admin_set_guest_handled', { p_id: Number(v.id), p_handled: v.handled })
        : await supabase.rpc('admin_set_handled', { p_kind: v.kind, p_id: v.id, p_handled: v.handled });
      if (error) throw error;
      if (data !== 1) throw new Error('沒有標記成功（影響 0 筆）');
    },
    onSuccess: () => {
      for (const k of ['extras', 'errors']) void qc.invalidateQueries({ queryKey: ['admin', k] });
    },
  });
}
