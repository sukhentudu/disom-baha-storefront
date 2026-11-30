#!/usr/bin/env bash
# Runs the SQL tests on a THROWAWAY local Postgres 16+ database.
# Never point this at the real Supabase project.
#
#   PGHOST=/tmp/pgsock PGPORT=55432 PGUSER=postgres supabase/tests/run-local.sh
#
# It creates (and afterwards drops) the database "disom_cms_test".
set -euo pipefail
set -o pipefail
cd "$(dirname "$0")/.."
DB=disom_cms_test

psql -X -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
trap 'psql -X -q -d postgres -c "drop database if exists $DB"' EXIT

run() { psql -X -q -v ON_ERROR_STOP=1 -d "$DB" "$@"; }

run -f tests/supabase-stubs.sql
# The parts of schema.sql the CMS depends on: admins, is_admin(), touch_updated_at().
sed -n '/^create table if not exists public.admin_users/,/^end \$\$;/p' schema.sql | run
run -c "grant execute on function public.is_admin() to anon, authenticated;"
run -f upgrade-2026-11-cms-core.sql
run -f upgrade-2026-11-cms-core.sql   # must be safe to run twice
run -f upgrade-2026-11-admin-mfa.sql
run -f upgrade-2026-11-admin-mfa.sql
for t in tests/cms_core_test.sql tests/admin_mfa_test.sql; do
  run -o /dev/null -f "$t" 2>&1 | sed "s/^psql:[^ ]* NOTICE:  /  /"
done
