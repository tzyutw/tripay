#!/usr/bin/env bash
# 副卡、日常、多人一起記一次上正式之前的演練：照這個順序套用 → 原本的帳沒變 → 測試 → 倒著退回 → 跟沒套過一樣 → 再套一次。
# 前置跟「套用與退回.sh」相同（/tmp/pg、埠 5544、postgres 不是 superuser），先把那支跑過。不連任何正式或測試資料庫。
set -euo pipefail
cd "$(dirname "$0")/../.."
ORDER=(020_person_account_and_card_holder 021_card_holder_functions 030_household 032_household_invite
       022_member_person_link 023_expense_version 024_save_expense 040_trip_invite 041_trip_access 042_trip_changes 051_settle_together 053_waiting_only_involved 060_purchasing_agent 070_primary_card)
Q="psql -h /tmp/pg -p 5544 -U postgres -X -q -t -A -v ON_ERROR_STOP=1"; W=$(mktemp -d); export PGOPTIONS='-c client_min_messages=warning'
ok(){ echo "✓ $1"; }; no(){ echo "✗ $1"; exit 1; }
[ "$($Q -d postgres -c "select rolsuper from pg_roles where rolname='postgres'")" = f ] || no 'postgres 是 superuser，量不出權限不夠的問題'
sed -n "/^cat > \"\$W\/cat.sql\"/,/^S\$/p" supabase/tests/套用與退回.sh | sed '1d;$d' > "$W/cat.sql"; [ -s "$W/cat.sql" ] || no '拿不到結構比對的查詢'
cat_(){ $Q -d t -f "$W/cat.sql"; }
data(){ for t in profiles people cards trips trip_members expenses expense_splits settlements settlement_items; do
  $Q -d t -c "select '$t', count(*), md5(coalesce(string_agg((to_jsonb(x) - 'account_id' - 'card_holder_id' - 'person_id' - 'version' - 'via_household' - 'carries')::text, ',' order by x.id::text), '')) from public.$t x"; done; }
up(){ for f in "${ORDER[@]}"; do $Q -d t -c "$(cat supabase/migrations/$f.sql)" > /dev/null || no "$f 套不起來"; done; }

mkdir -p "$W/m/過夜/工具" "$W/m/supabase/migrations"; cp 過夜/工具/{mkdb.sh,boot.sql} "$W/m/過夜/工具/"; cp supabase/migrations/0[01]*.sql "$W/m/supabase/migrations/"
bash "$W/m/過夜/工具/mkdb.sh" > "$W/mk"; [ ! -s "$W/mk" ] || { cat "$W/mk"; no '001～019 套不起來'; }
sed -n "/^create schema backup/,/^S\$/p" supabase/tests/套用與退回.sh | sed '$d' | $Q -d t
cat_ > "$W/c0"; data > "$W/d0"; grep -q '^expenses|40|' "$W/d0" || no '假的舊帳沒放進去'
P0=$($Q -d t -c 'select count(*) from trip_members where person_id is null'); up; cat_ > "$W/c1"
[ "$($Q -d t -c 'select count(*) from trip_members where person_id is null')" = "$P0" ] && ok '舊成員一位都沒有被連到通訊錄' || no '動到舊成員'
data | diff "$W/d0" - && ok "${#ORDER[@]} 支照順序套用，原本每張表的每一列都沒變" || no '原本的帳變了'
$Q -d postgres -c 'drop database if exists tz_all' -c 'create database tz_all template t'
$Q -d t -c 'truncate auth.users, profiles cascade'
for x in 022_024_多人打底 040_042_邀請與權限 051_合起來結 060_代購 070_正卡紀錄; do node "supabase/tests/$x.cjs" > "$W/o" 2>&1 || { grep '✗' "$W/o" || tail -5 "$W/o"; no "$x"; }; ok "$x（$(grep -c '^✓' "$W/o") 項）"; done
$Q -d postgres -c 'drop database t' -c 'alter database tz_all rename to t' -c 'drop database if exists tz_052' -c 'create database tz_052 template t'
run(){ $Q -d t -c "$(cat "$1")" > /dev/null || no "$1"; }
# 040_042 退完一定要重跑 023、024，再刪掉只有新版在用的那幾支（指令寫在 rollback/040_042.sql 最後一行）
# 060 沒有等 052：052 先套、後套都套得起來，退回去也對得起來
run supabase/migrations/052_admin_household.sql; cat_ > "$W/c52"; run supabase/rollback/070.sql; run supabase/rollback/060.sql; run supabase/migrations/060_purchasing_agent.sql; run supabase/migrations/070_primary_card.sql
cat_ | diff "$W/c52" - > "$W/df" && ok '052 和 060 誰先套都一樣' || { head "$W/df"; no '052 和 060 互相影響'; }
$Q -d postgres -c 'drop database t' -c 'create database t template tz_052'; 
run supabase/rollback/070.sql; run supabase/rollback/060.sql; run supabase/rollback/053.sql; run supabase/rollback/051.sql; run supabase/rollback/040_042.sql; run supabase/migrations/023_expense_version.sql; run supabase/migrations/024_save_expense.sql
sed -n 's/^--  *\(drop function if exists public.can_see_expense.*\)$/\1/p' supabase/rollback/040_042.sql > "$W/drop"; [ -s "$W/drop" ] || no '找不到要刪的那幾支'; run "$W/drop"
run supabase/rollback/022_024.sql; run supabase/rollback/020_032.sql
# confirm_settlement 刻意不退：只是多核對登入的人
cat_ | grep -v '^fn confirm_settlement' > "$W/c2"; grep -v '^fn confirm_settlement' "$W/c0" | diff - "$W/c2" > "$W/df" && ok '倒著退回：除了刻意留著的 confirm_settlement，結構跟沒套過一樣' || { head -20 "$W/df"; no '退回後結構不一樣'; }
data | diff "$W/d0" - && ok '退回後原本的帳一列都沒少' || no '退回後帳變了'
up; cat_ | diff "$W/c1" - > "$W/df" && ok '退回後可以再照順序套一次' || { head "$W/df"; no '再套一次不一樣'; }
$Q -d postgres -c 'drop database t' -c 'drop database tz_052'; rm -rf "$W"; echo 全部通過
