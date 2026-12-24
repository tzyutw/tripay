D="$(cd "$(dirname "$0")" && pwd)"
P="psql -h /tmp/pg -p 5544 -U postgres"; $P -q -c "drop database if exists t" -c "create database t"
sed '/^create role/d' "$D/boot.sql" | $P -d t -q -v ON_ERROR_STOP=1 -f -
for f in "$D"/../../supabase/migrations/*.sql; do
  case $f in */013_*) $P -d t -qc 'create policy "expense_splits: owner delete" on expense_splits for delete using (false)';; esac
  sed -E 's/^( *)drop policy (if exists )?/\1drop policy if exists /I' $f | $P -d t -q -v ON_ERROR_STOP=1 -f - 2>&1 | grep -v NOTICE | sed "s|^|$(basename $f) |" | head -3; done
