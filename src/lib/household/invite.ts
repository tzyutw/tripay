/* 邀家人一起記日常（032_household_invite.sql）。連結的做法跟副卡同一套。 */
import { useQuery } from '@tanstack/react-query';
import { call, inviteUrl, type InvitePeek, type LinkState } from '@/lib/myCards';

export const PATH = 'daily-invite';
/** ok 可以加入／joined 已經加入了／self 這個家的人自己點開／busy 已經跟別的家人一起記了 */
export interface HomePeek extends InvitePeek { state?: 'ok' | 'joined' | 'self' | 'busy'; moving?: number; shared?: number }
export const peekHome = (code: string) => call<HomePeek>('peek_household_invite', { p_code: code });
export const acceptHome = (code: string) => call<boolean>('accept_household_invite', { p_code: code });

export const useMemberLink = (id: string) => useQuery({
  queryKey: ['household-link', id], retry: false, queryFn: () => call<LinkState | null>('household_link_state', { p_member: id }),
});
export async function newHomeInvite(id: string): Promise<string> {
  const c = await call<string>('create_household_invite', { p_member: id });
  if (!c) throw new Error('沒有拿到邀請代碼');
  return inviteUrl(c, PATH);
}
export async function unlinkMember(id: string): Promise<void> {
  if (!await call<boolean>('unlink_household_member', { p_member: id })) throw new Error('沒有解除');
}
