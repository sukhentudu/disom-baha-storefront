-- Tests for supabase/upgrade-2026-12-newsletter.sql. Runs after media_test.sql
-- and reuses its helpers and users.
\set ON_ERROR_STOP on
\set QUIET on
\set admin '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal2"}'
\set customer '{"sub":"22222222-2222-2222-2222-222222222222","email":"customer@example.com","role":"authenticated"}'

set role anon;
select set_config('request.jwt.claims', '', false);
select public.subscribe_newsletter('  Asha@Example.COM ', 'page.html?p=gifts');
select test.fails($$select public.subscribe_newsletter('not an email')$$, 'valid email', 'a wrong address is refused');
select test.fails($$select public.subscribe_newsletter('<script>@x.com')$$, 'valid email', 'script-like input is refused');
select public.subscribe_newsletter('asha@example.com', 'index.html');
select test.fails('select * from public.newsletter_subscribers', 'permission denied', 'visitors cannot read the sign-ups');
select test.fails($$insert into public.newsletter_subscribers (email) values ('x@example.com')$$, 'permission denied', 'visitors can only sign up through the function');

reset role;
set role authenticated;
select set_config('request.jwt.claims', :'customer', false);
select test.ok((select count(*) from public.newsletter_subscribers) = 0, 'signed-in customers cannot see the sign-ups');

select set_config('request.jwt.claims', :'admin', false);
select test.ok((select count(*) from public.newsletter_subscribers) = 1, 'signing up twice keeps one row');
select test.ok((select email || '|' || source_page from public.newsletter_subscribers) = 'asha@example.com|page.html?p=gifts', 'the email is stored in lower case with the page it came from');
update public.newsletter_subscribers set status = 'unsubscribed';
reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select public.subscribe_newsletter('asha@example.com', 'index.html');
reset role;
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
select test.ok((select status from public.newsletter_subscribers) = 'subscribed', 'signing up again after unsubscribing subscribes again');
delete from public.newsletter_subscribers;
select test.ok((select count(*) from public.newsletter_subscribers) = 0, 'admins can remove sign-ups');

-- Flood protection.
reset role;
insert into public.newsletter_subscribers (email) select 'flood' || g || '@example.com' from generate_series(1, 30) g;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.fails($$select public.subscribe_newsletter('late@example.com')$$, 'too many', 'more than 30 sign-ups a minute are refused');
reset role;

\echo 'ALL NEWSLETTER TESTS PASSED'
