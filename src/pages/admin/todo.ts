/* 「要處理的」：家人回報、帳有問題的行程、出錯的紀錄。
 * 回報與錯誤要按「處理好了」才收起；帳的問題修好就自己不見（每次都重算）。 */
import { useMemo } from 'react';
import { useErrors, useExtras, useIsAdmin, useSnapshot, type ErrorRow, type Extras, type GuestErrorRow, type ReportRow } from './data';
import { buildModel, type Book, type Model } from './model';

export interface Todos {
  reports: ReportRow[];
  trips: Book[];
  errors: ErrorRow[];
  guests: GuestErrorRow[];
  count: number;
}

export function buildTodos(model: Model, extras: Extras | undefined, errors: ErrorRow[] | undefined): Todos {
  const open = <T extends { handled_at?: string | null }>(l: T[] | undefined) => (l ?? []).filter(x => !x.handled_at);
  const t = {
    reports: open(extras?.reports),
    trips: model.byKind.trip.filter(b => b.problemCount > 0).sort((a, b) => b.problemCount - a.problemCount),
    errors: open(errors),
    guests: open(extras?.guests),
  };
  return { ...t, count: t.reports.length + t.trips.length + t.errors.length + t.guests.length };
}

/** 設定頁入口旁的紅點用：還有幾件要處理。不是管理者一律 0，也不會去抓資料。 */
export function useTodoCount(): number {
  const admin = useIsAdmin().data === true;
  const snap = useSnapshot(admin), extras = useExtras(admin), errors = useErrors(admin, { limit: 200 });
  return useMemo(() => (admin && snap.data
    ? buildTodos(buildModel(snap.data, extras.data), extras.data, errors.data).count : 0),
  [admin, snap.data, extras.data, errors.data]);
}
