-- 退回 070。日常、行程裡已經記進去的帳都留著，只少了「帳單上每一筆算在哪裡」的對照。先退前端再跑這支。
begin;
drop function if exists public.drop_primary_bill(uuid, text), public.primary_row_to_daily(uuid, jsonb), public.save_primary_bill(jsonb),
  public.primary_card_entry(uuid, uuid, date, int, jsonb), public.primary_card_gate(uuid);
drop table if exists public.primary_card_rows;
notify pgrst, 'reload schema';
commit;
