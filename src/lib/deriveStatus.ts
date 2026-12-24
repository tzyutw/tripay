import type { Trip, DisplayStatus } from '@/types/database';
import { localToday } from '@/lib/tripDays';

export function deriveDisplayStatus(trip: Pick<Trip, 'status' | 'start_date'>): DisplayStatus {
  if (trip.status === 'settled')  return 'settled';
  if (trip.status === 'archived') return 'archived';
  return localToday() < trip.start_date ? 'planned' : 'active';
}

export const STATUS_LABEL: Record<DisplayStatus, string> = {
  planned:  '出發前',
  active:   '旅途中',
  settled:  '已結算',
  archived: '已封存',
};
