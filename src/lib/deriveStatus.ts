import type { Trip, DisplayStatus } from '@/types/database';

export function deriveDisplayStatus(trip: Pick<Trip, 'status' | 'start_date'>): DisplayStatus {
  if (trip.status === 'settled')  return 'settled';
  if (trip.status === 'archived') return 'archived';
  const todayYmd = new Date().toISOString().slice(0, 10);
  return todayYmd < trip.start_date ? 'planned' : 'active';
}

export const STATUS_LABEL: Record<DisplayStatus, string> = {
  planned:  '出發前',
  active:   '旅途中',
  settled:  '已結算',
  archived: '已封存',
};
