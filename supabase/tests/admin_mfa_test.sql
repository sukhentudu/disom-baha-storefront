-- Tests for supabase/upgrade-2026-11-admin-mfa.sql (two-step login for admins).
-- Run with supabase/tests/run-local.sh after cms_core_test.sql (it reuses its
-- test helpers and users). Any failed check stops the run with an error.
\set ON_ERROR_STOP on
\set QUIET on

\set admin_aal1 '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal1"}'
\set admin_aal2 '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal2"}'
\set admin_noaal '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated"}'
\set customer_aal2 '{"sub":"22222222-2222-2222-2222-222222222222","email":"customer@example.com","role":"authenticated","aal":"aal2"}'

-- ── Without two-step login nothing changes ─────────────────────────────────
set role authenticated;
select set_config('request.jwt.claims', :'admin_noaal', false);
select test.ok(public.is_admin(), 'admin without two-step login is an admin (no aal claim)');
select set_config('request.jwt.claims', :'admin_aal1', false);
select test.ok(public.is_admin(), 'admin without two-step login is an admin (aal1)');

-- An unfinished setup (unverified factor) does not lock the admin out.
reset role;
insert into auth.mfa_factors (user_id, status) values ('11111111-1111-1111-1111-111111111111', 'unverified');
set role authenticated;
select set_config('request.jwt.claims', :'admin_aal1', false);
select test.ok(public.is_admin(), 'an unverified (unfinished) factor does not require the code yet');

-- ── With two-step login the code is required ───────────────────────────────
reset role;
insert into auth.mfa_factors (user_id, status) values ('11111111-1111-1111-1111-111111111111', 'verified');
set role authenticated;
select set_config('request.jwt.claims', :'admin_aal1', false);
select test.ok(not public.is_admin(), 'admin with two-step login is NOT an admin before entering the code');
select test.ok((select count(*) from public.cms_pages) = 0, 'password-only session sees no CMS drafts');
select test.fails($$insert into public.cms_pages (slug, title) values ('mfa-check', 'x')$$, 'row-level security', 'password-only session cannot create pages');
select test.fails($$select public.cms_publish_global('theme')$$, 'only an admin', 'password-only session cannot publish');
select set_config('request.jwt.claims', :'admin_noaal', false);
select test.ok(not public.is_admin(), 'a token without an aal claim counts as password-only');

select set_config('request.jwt.claims', :'admin_aal2', false);
select test.ok(public.is_admin(), 'admin with two-step login is an admin after entering the code');
insert into public.cms_pages (slug, title) values ('mfa-check', 'MFA check');
select test.ok((select count(*) from public.cms_pages where slug = 'mfa-check') = 1, 'after the code the admin can create pages');
delete from public.cms_pages where slug = 'mfa-check';

-- ── A second factor never makes a non-admin an admin ───────────────────────
reset role;
insert into auth.mfa_factors (user_id, status) values ('22222222-2222-2222-2222-222222222222', 'verified');
set role authenticated;
select set_config('request.jwt.claims', :'customer_aal2', false);
select test.ok(not public.is_admin(), 'a customer with two-step login is still not an admin');

reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.ok(not public.is_admin(), 'visitors are never admins');
reset role;

\echo 'ALL ADMIN MFA TESTS PASSED'
