/* 多人一起記同一趟：我是開行程的人還是旅伴、每筆帳是誰記的，以及邀請、加入、退出。
   一律走資料庫函式（040～042）。函式還沒套用時 `call` 回 null，畫面就跟沒有這個功能一樣。

   誰能做什麼由資料庫擋，這裡只決定畫面上放哪些按鈕：
   旅伴＝看得到、能記帳；行程、成員、匯率、結算、封存、刪除歸開行程的人。 */
import { useQuery } from '@tanstack/react-query';
import { call } from '@/lib/myCards';
import { readStoredSession } from '@/lib/storedSession';
import type { AuditRow } from '@/lib/admin/audit';
import type { Trip, TripMember } from '@/types/database';

export interface Together {
  trip_id: string; owner_id: string;
  /** 開行程的人叫什麼 */
  owner: string | null;
  /** 我是哪一位（成員編號） */
  me: string | null;
  /** 加入過的帳號 → 名字，移出的也在 */
  people: Record<string, string>;
}

/** 我的帳號。不等網路：等的話，旅伴會先看到一眼「編輯行程」 */
export const myId = (): string | null => readStoredSession()?.user.id ?? null;

/** 這趟是別人開的 */
export const isMate = (trip: Pick<Trip, 'owner_id'> | null | undefined): boolean => {
  const me = myId();
  return Boolean(trip && me && trip.owner_id !== me);
};

export const useTogether = (tripIds: string[]) => useQuery({
  queryKey: ['together', ...tripIds], enabled: tripIds.length > 0, retry: false,
  queryFn: async () => { const r = await call<Together[] | null>('trip_together', { p_trips: tripIds }); return Array.isArray(r) ? r : null; },
});

export interface Role {
  /** 我是旅伴，不是開行程的人 */
  mate: boolean;
  /** 有旅伴加入過：要標誰記的、存檔要比對有沒有別人剛改過 */
  shared: boolean;
  /** 確定只有我一個人在記。還沒讀到、讀不到都不算 */
  alone: boolean;
  /** 資料庫還沒有這個功能，入口不要出現 */
  off: boolean;
  /** 開行程的人叫什麼；還不知道時用「開行程的人」 */
  owner: string;
  me: string | null;
  /** 帳號 → 名字。不認得的回 null */
  nameOf: (uid: string | null | undefined) => string | null;
}

const OWNER = '開行程的人';

export function useRole(trip: Pick<Trip, 'id' | 'owner_id' | 'kind'> | null | undefined): Role {
  const { data } = useTogether(trip && trip.kind === 'trip' ? [trip.id] : []);
  const t = data?.[0], mate = isMate(trip);
  const shared = mate || Object.keys(t?.people ?? {}).length > 0;
  return {
    mate, shared, alone: !shared && data !== undefined, off: data === null,
    owner: t?.owner || OWNER, me: t?.me ?? null,
    nameOf: uid => !uid ? null : uid === trip?.owner_id ? t?.owner || OWNER : t?.people[uid] ?? null,
  };
}

/** 有別人也在記的行程：切回來、重新打開就重讀，不要等快取過期 */
export const freshWhen = (shared: boolean) => ({
  refetchOnMount: shared ? 'always' as const : true, refetchOnWindowFocus: shared ? 'always' as const : true,
});

// ── 邀請（開行程的人）─────────────────────────────────────────────────────────
export interface Companions { live: number | boolean; joined: { member_id: string; email: string | null }[] }
export const useCompanions = (tripId: string) => useQuery({
  queryKey: ['companions', tripId], queryFn: () => call<Companions | null>('trip_companions', { p_trip: tripId }), refetchOnMount: 'always',
});
export const newTripInvite = (tripId: string) => call<string>('create_trip_invite', { p_trip: tripId });
export const stopTripInvites = (tripId: string) => call<number>('revoke_trip_invites', { p_trip: tripId });
/** stop：邀請連結和分享連結一起停用，拿著舊連結的人也看不到 */
export const removeCompanion = (memberId: string, stop: boolean) => call<boolean>('remove_trip_companion', { p_member: memberId, p_stop: stop });

// ── 加入、退出（旅伴）────────────────────────────────────────────────────────
/** 加入頁在邀請連結裡的路徑 */
export const JOIN = 'join';
export interface JoinPeek {
  ok: boolean; owner: string | null; trip?: string;
  /** 登入後才有。joined＝早就加入了、owner＝自己開的 */
  state?: 'ok' | 'joined' | 'owner';
  trip_id?: string;
  /** 之前跟同一個人出去過，認得出是哪一位 */
  me?: string | null;
  members?: Pick<TripMember, 'id' | 'name' | 'emoji' | 'sort_order'>[];
}
export const peekJoin = (code: string) => call<JoinPeek>('peek_trip_invite', { p_code: code });
export const acceptJoin = (code: string, memberId: string) =>
  call<{ status: 'ok' | 'taken' | 'gone'; trip_id?: string }>('accept_trip_invite', { p_code: code, p_member: memberId });
export const leaveTrip = (tripId: string) => call<boolean>('leave_trip', { p_trip: tripId });

// ── 結算、變動 ───────────────────────────────────────────────────────────────
/** 收到錢的人自己標記付清。開行程的人走原本的路 */
export const clearItem = (itemId: string) => call<boolean>('clear_settlement_item', { p_item: itemId });

export interface Changes { rows: AuditRow[]; gone: string[]; more: boolean }
export const fetchChanges = (tripId: string, before: string | null) =>
  call<Changes | null>('trip_changes', { p_trip: tripId, p_before: before });

/** 資料庫說這趟不能再記了：剛被結算或封存 */
export const isLocked = (e: unknown): boolean => /trip_locked/.test(String((e as { message?: unknown } | null)?.message ?? ''));
