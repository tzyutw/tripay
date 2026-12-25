-- 退回 020／021／030／032（2026-12-25）。從正式資料庫有人開始用「日常」之後就不要跑：會刪掉日常的帳、家人的連結。
-- 不會動到原本的行程、消費、分帳、結算。用法見 supabase/tests/套用與退回.sh（每次都會實跑這個檔）。
begin;

-- ── 032 ──
drop function if exists public.household_link_state(uuid), public.create_household_invite(uuid), public.unlink_household_member(uuid),
  public.peek_household_invite(text), public.accept_household_invite(text), public.household_move(uuid[], uuid[], uuid, uuid, uuid, uuid), public.household_owner_name(uuid);
drop table if exists public.household_invites; alter table public.household_members drop column if exists brought_by;

-- ── 030 ──
drop function if exists public.undo_household_settlement(uuid), public.settle_household(uuid, int, date, jsonb, uuid),
  public.delete_household_entry(uuid), public.save_household_entry(jsonb), public.remove_household_member(uuid),
  public.add_household_member(text, text), public.ensure_household();
drop table if exists public.household_audit, public.household_categories, public.household_settlement_items, public.household_settlements,
  public.household_shares, public.household_entries, public.household_members, public.households cascade;
drop function if exists public.can_see_household_entry(uuid), public.my_household_id(), public.my_household_member_id(),
  public.household_audit_change(), public.household_member_left(), public.household_entry_orphan(household_entries);

-- ── 021 ──
drop function if exists public.my_card_books();
drop function if exists public.person_link_state(uuid);
drop function if exists public.create_person_invite(uuid);
drop function if exists public.unlink_person(uuid);
drop function if exists public.peek_person_invite(text);
drop function if exists public.accept_person_invite(text);
drop function if exists public.card_share(public.expenses, uuid);
drop function if exists public.card_owner_name(uuid);
drop function if exists public.invite_hash(text);

-- ── 020 ──
drop table if exists public.person_invites;
drop trigger if exists expense_card_holder on public.expenses;
drop function if exists public.expense_card_holder();
alter table public.expenses drop column if exists card_holder_id;
drop trigger if exists people_guard_account on public.people;
drop function if exists public.people_guard_account();
alter table public.people drop column if exists account_id;

commit;
