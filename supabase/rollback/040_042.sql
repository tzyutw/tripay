-- 040～042 的退回。先把前端退回舊版再跑。
-- 已經加入的旅伴會看不到行程；他們記過的帳都留著，記帳、分帳、結算 0 列變動。
begin;
drop function if exists public.trip_changes(uuid, timestamptz);
drop policy if exists "trips: companion read" on public.trips;
drop policy if exists "trip_members: companion read" on public.trip_members;
drop policy if exists "expenses: companion read" on public.expenses;
drop policy if exists "expense_splits: companion read" on public.expense_splits;
drop policy if exists "settlements: companion read" on public.settlements;
drop policy if exists "settlement_items: companion read" on public.settlement_items;
drop function if exists public.trip_together(uuid[]), public.clear_settlement_item(uuid);
drop function if exists public.create_trip_invite(uuid), public.revoke_trip_invites(uuid), public.trip_companions(uuid),
  public.remove_trip_companion(uuid, boolean), public.peek_trip_invite(text), public.accept_trip_invite(text, uuid), public.leave_trip(uuid),
  public.trip_known_member(uuid, uuid), public.trip_open_members(uuid), public.trip_of_invite(text), public.trip_owner_name(uuid);
drop trigger if exists trip_member_guard_account on public.trip_members;
drop trigger if exists trip_member_left on public.trip_members;
drop function if exists public.trip_member_guard_account(), public.trip_member_left();
update public.trip_members set user_id = null where user_id is not null;
alter table public.trip_members drop constraint if exists trip_members_user_id_fkey;
drop table if exists public.trip_invites, public.trip_joins;
commit;
-- 接著一定要重跑 023、024：expense_gate、save_expense、confirm_settlement 現在還在用下面這幾支。重跑完再刪：
--   drop function if exists public.can_see_expense(uuid), public.can_see_settlement(uuid), public.can_book_trip(uuid), public.can_see_trip(uuid), public.is_trip_companion(uuid), public.trip_shared_since(uuid);
