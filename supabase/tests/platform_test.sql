-- Tests for supabase/upgrade-2026-12-platform.sql. Runs after inventory_test.sql
-- and reuses its helpers and users.
\set ON_ERROR_STOP on
\set QUIET on
\set admin '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal2"}'
\set customer '{"sub":"22222222-2222-2222-2222-222222222222","email":"customer@example.com","role":"authenticated"}'

set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
-- Blog categories
insert into public.posts (slug, title, category) values ('watering-test', 'Watering', 'care-basics');
select test.fails($$insert into public.posts (slug, title, category) values ('bad-cat', 'x', 'Not A Slug!')$$, 'posts_category_check', 'a category must be a short slug');
-- Login history
select public.record_admin_login('Mozilla/5.0 Test');
select public.record_admin_login('Mozilla/5.0 Test');
select test.ok((select count(*) from public.admin_logins) = 1, 'a sign-in is recorded once (reloads within 10 minutes are skipped)');
select test.ok((select email || '|' || user_agent from public.admin_logins) = 'admin@example.com|Mozilla/5.0 Test', 'the sign-in keeps the email and browser');
-- Scheduled publishing
insert into public.cms_pages (slug, title, draft) values ('spring-sale', 'Spring sale', '{"v":1,"sections":[]}') returning id as sale_id \gset
insert into public.cms_pages (slug, title, draft) values ('later-sale', 'Later sale', '{"v":1,"sections":[]}') returning id as later_id \gset
select public.cms_schedule_page(:'sale_id', now() + interval '1 hour');
select public.cms_schedule_page(:'later_id', now() + interval '1 day');
select test.fails(format('select public.cms_schedule_page(%L, now() - interval ''1 hour'')', :'later_id'), 'future', 'a time in the past is refused');
select test.ok((select count(*) from public.cms_audit_log where action = 'schedule') = 2, 'scheduling is recorded in the activity log');
select test.fails($$select public.cms_publish_page_internal('00000000-0000-0000-0000-000000000000')$$, 'permission denied', 'admins cannot call the internal publish directly');
select test.fails($$select public.cms_publish_scheduled()$$, 'permission denied', 'admins cannot run the scheduler directly');

select set_config('request.jwt.claims', :'customer', false);
select test.ok((select count(*) from public.admin_logins) = 0, 'customers cannot read the login history');
select public.record_admin_login('x');
select test.fails(format('select public.cms_publish_page(%L)', :'later_id'), 'admin', 'customers still cannot publish');
select test.fails(format('select public.cms_schedule_page(%L, null)', :'later_id'), 'admin', 'customers cannot schedule');

reset role;
update public.cms_pages set publish_at = now() - interval '1 minute' where id = :'sale_id'; -- time passes
select test.ok(public.cms_publish_scheduled() = 1, 'the scheduler publishes pages whose time has passed');
select test.ok((select status = 'published' and publish_at is null and published_version = 1 from public.cms_pages where id = :'sale_id'), 'the scheduled page is live and its schedule cleared');
select test.ok((select status <> 'published' and publish_at is not null from public.cms_pages where id = :'later_id'), 'a page scheduled for later waits');
select test.ok((select note from public.cms_versions where entity = 'page' and entity_id = :'sale_id') = 'Scheduled publish', 'the version history says it was scheduled');
select test.ok((select count(*) from public.admin_logins) = 1, 'a customer cannot add to the login history');

set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
select test.ok((public.cms_publish_page(:'later_id') ->> 'version')::int = 1, 'admins still publish straight away');
reset role;
delete from public.posts where slug = 'watering-test';
\echo platform: all checks passed
