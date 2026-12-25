#!/usr/bin/env bash
# 020／021／030／032 上正式之前的演練：套用 → 原本的帳沒變 → 舊版 App 照樣寫得進去 → 四組測試 → 退回 → 跟沒套過一樣 → 再套一次。
# 用法：先在 /tmp/pg（埠 5544）開暫時的 Postgres，postgres 不要是 superuser（跟 Supabase 一樣）：
#   以另一個 superuser 跑 create role postgres login createdb createrole bypassrls;，再跑 過夜/工具/boot.sql 第一行，
#   最後 grant anon, authenticated, service_role, supabase_auth_admin to postgres with set true, inherit true;，然後 bash supabase/tests/套用與退回.sh
# 不連任何正式或測試資料庫。
set -euo pipefail
cd "$(dirname "$0")/../.."
Q="psql -h /tmp/pg -p 5544 -U postgres -X -q -t -A -v ON_ERROR_STOP=1"; W=$(mktemp -d)
export PGOPTIONS='-c client_min_messages=warning'
NEW=(020_person_account_and_card_holder 021_card_holder_functions 030_household 032_household_invite)
ok(){ echo "✓ $1"; }; no(){ echo "✗ $1"; exit 1; }
same(){ diff "$1" "$2" > "$W/diff" && ok "$3" || { head -20 "$W/diff"; no "$3"; }; }
[ "$($Q -d postgres -c "select rolsuper from pg_roles where rolname='postgres'")" = f ] || no 'postgres 是 superuser，量不出權限不夠的問題'

# 資料庫結構（欄位、函式、政策、觸發器、限制、索引、權限）
cat > "$W/cat.sql" <<'S'
select k||' '||v from (
select 'col' k, format('%s.%s %s %s %s',table_name,column_name,data_type,is_nullable,column_default) v from information_schema.columns where table_schema='public'
union all select 'fn', format('%s %s %s %s %s',p.oid::regprocedure,p.prosecdef,p.proconfig,p.proacl,md5(p.prosrc)) from pg_proc p where pronamespace='public'::regnamespace
union all select 'pol', format('%s|%s|%s|%s|%s|%s',tablename,policyname,cmd,roles,qual,with_check) from pg_policies where schemaname='public'
union all select 'trg', pg_get_triggerdef(oid) from pg_trigger where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace='public'::regnamespace)
union all select 'con', format('%s|%s|%s',conrelid::regclass,conname,pg_get_constraintdef(oid)) from pg_constraint where connamespace='public'::regnamespace
union all select 'idx', indexdef from pg_indexes where schemaname='public'
union all select 'acl', format('%s|%s|%s',relname,relrowsecurity,relacl) from pg_class where relnamespace='public'::regnamespace and relkind='r') x order by k, v collate "C";
S
# 原本就有的表，每一列的內容（新加的兩個欄位拿掉再比）
data(){ for t in profiles people cards trips trip_members expenses expense_splits settlements settlement_items audit_log; do
  $Q -d "$1" -c "select '$t', count(*), md5(coalesce(string_agg((to_jsonb(x) - 'account_id' - 'card_holder_id')::text, ',' order by to_jsonb(x)->>'id'), '')) from public.$t x"; done; }
# 整個檔當成一句送出去，跟 Supabase 工具的送法一樣
up(){ for f in "${NEW[@]}"; do $Q -d "$1" -c "$(cat supabase/migrations/$f.sql)"; done; }

# ── 現在的正式資料庫：001～019 ＋ 每週備份（031）
mkdir -p "$W/m/過夜/工具" "$W/m/supabase/migrations"; cp 過夜/工具/{mkdb.sh,boot.sql} "$W/m/過夜/工具/"; cp supabase/migrations/0[01]*.sql "$W/m/supabase/migrations/"
bash "$W/m/過夜/工具/mkdb.sh" | tee "$W/mk"; [ ! -s "$W/mk" ] || no '001～019 套不起來'
$Q -d t <<'S'
create schema backup;
create table backup.snapshots (taken_at timestamptz not null, table_name text not null, row_count int not null, rows jsonb not null, primary key (taken_at, table_name));
create function backup.take_snapshot() returns timestamptz language plpgsql set search_path = '' as $$
declare v_at timestamptz := clock_timestamp(); v_sql text;
begin
  select string_agg(format('select $1, %L, count(*)::int, coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t', c.relname, c.relname), ' union all ')
    into v_sql from pg_catalog.pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r';
  execute 'insert into backup.snapshots (taken_at, table_name, row_count, rows) ' || v_sql using v_at;
  return v_at;
end $$;
-- 假的舊帳：一趟旅遊、一份帳單（有副卡刷的）、一次確認過的結算
insert into auth.users(id,email,raw_user_meta_data) values ('00000000-0000-4000-8000-000000000001','zz@example.test','{"full_name":"ZZ主人"}');
insert into people(id,owner_id,name,emoji) values ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','ZZ主人',''),('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000001','ZZ小美','👨‍👩‍👧');
insert into cards(id,owner_id,nickname,last4,is_primary,parent_card_id,holder_person_id) values ('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000001','主卡','1111',true,null,'00000000-0000-4000-8000-000000000011'),
 ('00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000001','副卡','2222',false,'00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000012');
insert into trips(id,owner_id,name,currency,start_date,end_date,kind,card_id) values ('00000000-0000-4000-8000-000000000031','00000000-0000-4000-8000-000000000001','ZZ行程','JPY','2026-11-01','2026-11-05','trip',null),
 ('00000000-0000-4000-8000-000000000032','00000000-0000-4000-8000-000000000001','ZZ帳單','TWD','2026-11-01','2026-11-30','statement','00000000-0000-4000-8000-000000000021');
insert into trip_members(id,trip_id,name,sort_order,person_id) select ('00000000-0000-4000-8000-00000000'||t||'0'||k)::uuid, ('00000000-0000-4000-8000-0000000000'||t)::uuid, 'ZZ'||k, k, ('00000000-0000-4000-8000-00000000001'||k)::uuid
  from unnest(array[31,32]) t, unnest(array[1,2]) k;
insert into expenses(id,trip_id,payer_member_id,title,expense_date,twd_amount,foreign_amount,payment_method,card_id,created_by)
  select gen_random_uuid(), ('00000000-0000-4000-8000-0000000000'||t)::uuid, ('00000000-0000-4000-8000-00000000'||t||'01')::uuid, 'ZZ'||n, '2026-11-02', case when n=3 then null else n*100+1 end, n*400, 'credit_card',
         case when t=32 then '00000000-0000-4000-8000-000000000022'::uuid end, '00000000-0000-4000-8000-000000000001' from unnest(array[31,32]) t, generate_series(1,20) n;
insert into expense_splits(expense_id,member_id) select e.id, m.id from expenses e join trip_members m using (trip_id);
insert into settlements(id,trip_id,status,created_by) values ('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000031','draft','00000000-0000-4000-8000-000000000001');
insert into settlement_items(settlement_id,from_member_id,to_member_id,amount) values ('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000003102','00000000-0000-4000-8000-000000003101',1050);
S
$Q -d t -f "$W/cat.sql" > "$W/cat0"; data t > "$W/data0"
[ "$(grep -c . "$W/data0")" = 10 ] && grep -q '^expenses|40|' "$W/data0" || no '假的舊帳沒放進去'

echo '── 套用'
up t; $Q -d t -f "$W/cat.sql" > "$W/cat1"
data t | grep -v '^audit_log' > "$W/data1"; grep -v '^audit_log' "$W/data0" | diff - "$W/data1" && ok '原本每張表的每一列都沒變（40 筆消費、80 筆分帳、結算）' || no '原本的帳變了'
[ "$($Q -d t -c "select count(*) from expenses where card_holder_id='00000000-0000-4000-8000-000000000012'")" = 20 ] && ok '舊的副卡消費補上持卡人 20 筆' || no '持卡人沒補上'
if LC_ALL=C comm -23 <(LC_ALL=C sort "$W/cat0") <(LC_ALL=C sort "$W/cat1") | grep -v '^acl' | grep .; then no '原本的結構被改掉'; else ok '原本的欄位、函式、政策、索引、權限都還在，只有新增'; fi
[ "$($Q -d t -c "select backup.take_snapshot(); select count(distinct table_name) from backup.snapshots" | tail -1)" = "$($Q -d t -c "select count(*) from pg_class where relnamespace='public'::regnamespace and relkind='r'")" ] && ok '每週備份會包含新的表' || no '備份漏了表'
if $Q -d t -c "$(cat supabase/migrations/030_household.sql)" 2>/dev/null; then no '重複套用沒被擋'; fi
$Q -d t -f "$W/cat.sql" > "$W/cat2"; same "$W/cat1" "$W/cat2" '套到一半失敗會整支取消，不會留半套'

echo '── 現在的正式版 App（不知道新欄位）照樣寫得進去'
$Q -d t <<'S' > "$W/old"
begin; set local role authenticated; set local statement_timeout='8s'; set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}';
insert into trips(id,owner_id,name,currency,start_date,end_date) values ('00000000-0000-4000-8000-000000000051','00000000-0000-4000-8000-000000000001','ZZ新行程','KRW','2026-12-01','2026-12-05') returning id;
insert into people(owner_id,name,emoji) values ('00000000-0000-4000-8000-000000000001','ZZ新朋友','') returning name;
insert into trip_members(id,trip_id,name,sort_order) values ('00000000-0000-4000-8000-000000000061','00000000-0000-4000-8000-000000000051','ZZ甲',0),('00000000-0000-4000-8000-000000000062','00000000-0000-4000-8000-000000000051','ZZ乙',1) returning name;
insert into expenses(id,trip_id,payer_member_id,title,expense_date,twd_amount,payment_method,created_by) values ('00000000-0000-4000-8000-000000000071','00000000-0000-4000-8000-000000000051','00000000-0000-4000-8000-000000000061','ZZ飯','2026-12-01',300,'cash','00000000-0000-4000-8000-000000000001') returning id;
insert into expense_splits(expense_id,member_id) values ('00000000-0000-4000-8000-000000000071','00000000-0000-4000-8000-000000000061'),('00000000-0000-4000-8000-000000000071','00000000-0000-4000-8000-000000000062') returning id;
update expenses set twd_amount=400 where id='00000000-0000-4000-8000-000000000071' returning twd_amount;
insert into settlements(id,trip_id,status,created_by) values ('00000000-0000-4000-8000-000000000081','00000000-0000-4000-8000-000000000051','draft','00000000-0000-4000-8000-000000000001') returning id;
insert into settlement_items(settlement_id,from_member_id,to_member_id,amount) values ('00000000-0000-4000-8000-000000000081','00000000-0000-4000-8000-000000000062','00000000-0000-4000-8000-000000000061',200) returning amount;
with d as (delete from expense_splits where expense_id='00000000-0000-4000-8000-000000000071' returning 1) select 'splits', count(*) from d;
with d as (delete from expenses where id='00000000-0000-4000-8000-000000000071' returning 1) select 'exp', count(*) from d;
select 'read', count(*) from trips t join trip_members m on m.trip_id=t.id;
rollback;
S
grep -qx 'splits|2' "$W/old" && grep -qx 'exp|1' "$W/old" && grep -qx '400.*' "$W/old" && ok '建行程、加人、記一筆、分帳、改、結算、刪除（影響列數都對）' || { cat "$W/old"; no '舊版寫入'; }

echo '── 四組測試（各用一份複本）'
$Q -d postgres -c 'drop database if exists tz_keep' -c 'alter database t rename to tz_keep'
fresh(){ $Q -d postgres -c 'drop database if exists t' -c 'create database t template tz_keep'; $Q -d t -c 'truncate auth.users, profiles cascade'; }
fresh; $Q -d t -f supabase/tests/030_household_test.sql > "$W/a" 2>&1 || { tail -5 "$W/a"; no '030'; }; grep -q ALL-PASS "$W/a" && ok '日常' || no '030 沒跑完'
$Q -d t -f supabase/tests/032_household_invite_test.sql > "$W/b" 2>&1 || { tail -5 "$W/b"; no '032'; }; grep -q ALL-PASS "$W/b" && ok '日常邀請' || no '032 沒跑完'
node supabase/tests/032_同時按.cjs > "$W/c" || { grep '✗' "$W/c"; no '同時按'; }; ok "兩支手機同時按（$(grep -c '^✓' "$W/c") 項）"
fresh; node 過夜/工具/測試_020_021.cjs > "$W/d" 2>&1 || { grep '✗' "$W/d" || tail -5 "$W/d"; no '副卡'; }; ok "副卡持卡人（$(grep -c '^✓' "$W/d") 項）"

echo '── 退回'
$Q -d postgres -c 'drop database t' -c 'alter database tz_keep rename to t'
$Q -d t -c "$(cat supabase/rollback/020_032.sql)"
$Q -d t -f "$W/cat.sql" > "$W/cat3"; same "$W/cat0" "$W/cat3" '結構跟沒套過完全一樣'
data t | grep -v '^audit_log' > "$W/data3"; grep -v '^audit_log' "$W/data0" | diff - "$W/data3" && ok '原本的帳一列都沒少' || no '退回後帳變了'
up t; $Q -d t -f "$W/cat.sql" > "$W/cat4"; same "$W/cat1" "$W/cat4" '退回後可以再套一次'
$Q -d postgres -c 'drop database t'; rm -rf "$W"; echo 全部通過
