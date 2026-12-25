-- 022～024 的退回。先把前端退回舊版再跑：新版存檔只走 save_expense()。
-- 已經連上的 person_id 和多出來的通訊錄留著，不影響任何畫面與計算；記帳、分帳、結算 0 列變動。
begin;
drop function if exists public.save_expense(uuid, jsonb, jsonb, boolean, uuid, bigint, integer);
drop function if exists public.delete_expense(uuid, uuid, bigint, integer);
drop function if exists public.restore_expense(uuid, uuid, bigint);
drop function if exists public.apply_trip_rate(uuid, jsonb);
drop function if exists public.expense_gate(uuid, boolean, uuid, bigint, integer);
drop function if exists public.expense_done(uuid, uuid, bigint);
drop table if exists public.expense_saves;
drop trigger if exists expense_version on public.expenses;
drop function if exists public.expense_version();
alter table public.expenses drop column if exists version;
drop trigger if exists link_member_person_ins on public.trip_members;
drop trigger if exists link_member_person_upd on public.trip_members;
drop function if exists public.link_member_person();
drop function if exists public.match_person(uuid, text, text, uuid, uuid);
commit;
-- confirm_settlement 只多核對登入的人，不用退；真的要退就重跑 017 的後半段。
