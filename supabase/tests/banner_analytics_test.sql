-- Tests for supabase/upgrade-2026-12-banner-analytics.sql. Runs after
-- newsletter_test.sql and reuses its helpers and users.
\set ON_ERROR_STOP on
\set QUIET on
\set admin '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal2"}'
\set customer '{"sub":"22222222-2222-2222-2222-222222222222","email":"customer@example.com","role":"authenticated"}'

reset role;
delete from public.hero_slides;
insert into public.hero_slides (id, draft, published) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '{}', '{"plant_name":"Monstera"}');
insert into public.site_settings (key, value) values ('page_banners', '[{"id":"pb-herbs","type":"category","title":"Herbs"}]')
  on conflict (key) do update set value = excluded.value;

set role anon;
select set_config('request.jwt.claims', '', false);
select public.track_banner('slide:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'view');
select public.track_banner('slide:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'view');
select public.track_banner('slide:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'click');
select public.track_banner('banner:pb-herbs', 'view');
select public.track_banner('banner:pb-unknown', 'view');
select public.track_banner('slide:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'view');
select public.track_banner('banner:<script>', 'view');
select public.track_banner('banner:pb-herbs', 'share');
select test.fails('select * from public.banner_stats_daily', 'permission denied', 'visitors cannot read banner analytics');
select test.fails($$insert into public.banner_stats_daily (day, banner, kind, count) values (current_date, 'banner:pb-herbs', 'view', 999)$$, 'permission denied', 'visitors can only add through the function');
select public.track_page_view('shop', '');
select public.track_page_view('help', 'google.com');
select public.track_page_view('admin', '');

reset role;
set role authenticated;
select set_config('request.jwt.claims', :'customer', false);
select test.ok((select count(*) from public.banner_stats_daily) = 0, 'signed-in customers cannot read banner analytics');
select set_config('request.jwt.claims', :'admin', false);
select test.ok((select string_agg(banner || '=' || kind || ':' || count, ',' order by banner, kind) from public.banner_stats_daily)
  = 'banner:pb-herbs=view:1,slide:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa=click:1,slide:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa=view:2',
  'views and clicks are counted per day for existing banners only; unknown ids and kinds are ignored');
select test.ok((select string_agg(path, ',' order by path) from public.page_views_daily) = 'help,shop', 'page views count the newer pages, not unknown ones');
reset role;
\echo banner analytics: all checks passed
