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
# The products table and its visitor rule, as in schema.sql + the hero-slider upgrade.
{ sed -n '/^create table if not exists public.products (/,/^);/p' schema.sql
  echo "alter table public.products add column if not exists is_featured boolean not null default false;"
  echo "alter table public.products enable row level security;"
  echo "create policy \"Anyone reads live products\" on public.products for select using (is_active or public.is_admin());"
  echo "create policy \"Admins manage products\" on public.products for all to authenticated using (public.is_admin()) with check (public.is_admin());"
  echo "grant select on public.products to anon, authenticated; grant insert, update, delete on public.products to authenticated;"
} | run
run -f upgrade-2026-11-catalog.sql
run -f upgrade-2026-11-catalog.sql
# site_settings and its rules, as in schema.sql (the overlays publish into it).
{ sed -n '/^create table if not exists public.site_settings (/,/^);/p' schema.sql
  echo "alter table public.site_settings enable row level security;"
  sed -n '/^drop policy if exists "Anyone reads settings"/,/with check (public.is_admin());/p' schema.sql
  echo "grant select on public.site_settings to anon, authenticated; grant insert, update, delete on public.site_settings to authenticated;"
} | run
run -f upgrade-2026-12-overlays.sql
run -f upgrade-2026-12-overlays.sql
# Journal posts and homepage slides (the media usage check looks in them), as in schema.sql.
{ sed -n '/^create table if not exists public.posts (/,/^);/p' schema.sql
  sed -n '/^create table if not exists public.hero_slides (/,/^);/p' schema.sql
  echo "grant select on public.posts to anon; grant select, insert, update, delete on public.posts to authenticated;"
} | run
run -f upgrade-2026-12-media.sql
run -f upgrade-2026-12-media.sql
run -f upgrade-2026-12-newsletter.sql
run -f upgrade-2026-12-newsletter.sql
# Daily page views, as in schema.sql (the banner analytics upgrade also widens track_page_view).
{ sed -n '/^create table if not exists public.page_views_daily (/,/^);/p' schema.sql
  echo "alter table public.page_views_daily enable row level security;"
  echo "create policy \"Admins read analytics\" on public.page_views_daily for select to authenticated using (public.is_admin());"
  echo "grant select on public.page_views_daily to authenticated;"
} | run
run -f upgrade-2026-12-banner-analytics.sql
run -f upgrade-2026-12-banner-analytics.sql
# Orders, as in schema.sql (return cases belong to an order).
{ sed -n '/^create table if not exists public.orders (/,/^);/p' schema.sql
  grep '^alter table public.orders add column' schema.sql
} | run
run -f upgrade-2026-12-returns.sql
run -f upgrade-2026-12-returns.sql
run -f upgrade-2026-12-inventory.sql
run -f upgrade-2026-12-inventory.sql
run -f upgrade-2026-12-platform.sql
run -f upgrade-2026-12-platform.sql
run -f upgrade-2026-12-checkout-extras.sql
run -f upgrade-2026-12-checkout-extras.sql
# Order events, as in schema.sql (webhooks fire on them); pgcrypto lives in "extensions" on Supabase.
run -c "create schema if not exists extensions; create extension if not exists pgcrypto with schema extensions;"
sed -n '/^create table if not exists public.order_events (/,/^);/p' schema.sql | run
run -f upgrade-2026-12-email-webhooks.sql
run -f upgrade-2026-12-email-webhooks.sql
# Supabase storage (buckets + objects, simplified) and reviews, as in schema.sql.
run -c "create schema if not exists storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]); create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, created_at timestamptz not null default now()); alter table storage.objects enable row level security; grant usage on schema storage to anon, authenticated; grant select, insert, delete on storage.objects to anon, authenticated; create policy \"Anyone reads objects\" on storage.objects for select using (true);"
{ sed -n '/^create table if not exists public.reviews (/,/^);/p' schema.sql
  echo "alter table public.reviews enable row level security; grant select on public.reviews to anon, authenticated;"
  sed -n '/^drop policy if exists "Anyone reads approved reviews"/,+2p' schema.sql
} | run
run -f upgrade-2026-12-reviews-stock-pairs.sql
run -f upgrade-2026-12-reviews-stock-pairs.sql
for t in tests/cms_core_test.sql tests/admin_mfa_test.sql tests/catalog_test.sql tests/overlays_test.sql tests/media_test.sql tests/newsletter_test.sql tests/banner_analytics_test.sql tests/returns_test.sql tests/inventory_test.sql tests/platform_test.sql tests/checkout_extras_test.sql tests/email_webhooks_test.sql tests/reviews_stock_pairs_test.sql; do
  run -o /dev/null -f "$t" 2>&1 | sed "s/^psql:[^ ]* NOTICE:  /  /"
done
# Every page the Website Builder can make passes the database's checks.
DOCS="${TMPDIR:-/tmp}/cms-sample-docs.json"
node ../tests/node/cms-sample-docs.js > "$DOCS"
run <<SQL
\\set docs \`cat "$DOCS"\`
select count(*) as builder_pages_valid from (select public.cms_validate_doc(d) from jsonb_array_elements(:'docs'::jsonb) d) x;
select count(*) as builder_sections_valid from (select public.cms_check_node(s, 1, 'section') from jsonb_array_elements(:'docs'::jsonb) d, jsonb_array_elements(d->'sections') s) x;
SQL
