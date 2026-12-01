-- Tests for supabase/upgrade-2026-12-media.sql (media library and the
-- "where is this image used" check). Runs after overlays_test.sql and reuses
-- its helpers and users.
\set ON_ERROR_STOP on
\set QUIET on
\set admin '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal2"}'
\set customer '{"sub":"22222222-2222-2222-2222-222222222222","email":"customer@example.com","role":"authenticated"}'
\set img 'https://example.supabase.co/storage/v1/object/public/site-images/pages/fern.webp'

set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
insert into public.cms_media (path, url, alt, folder, width, height, bytes, mime)
values ('pages/fern.webp', :'img', 'A fern', 'pages', 1600, 1200, 180000, 'image/webp') returning id as media \gset
select test.ok((select created_by from public.cms_media where id = :'media') = 'admin@example.com', 'the uploader is recorded');
select test.fails($$insert into public.cms_media (path, url) values ('../etc/passwd', 'https://x.example/a.png')$$, 'cms_media_path_check', 'a path outside a folder is refused');
select test.fails($$insert into public.cms_media (path, url) values ('pages/a.png', 'javascript:alert(1)')$$, 'cms_media_url_check', 'only https addresses');
select test.fails($$insert into public.cms_media (path, url, mime) values ('pages/b.svg', 'https://x.example/b.svg', 'image/svg+xml')$$, 'cms_media_mime_check', 'only PNG, JPG and WebP');
select test.fails($$insert into public.cms_media (path, url) values ('pages/fern.webp', 'https://x.example/again.webp')$$, 'duplicate', 'one row per file');
update public.cms_media set alt = 'A Boston fern', path = 'other/x.webp' where id = :'media';
select test.ok((select alt || '|' || path from public.cms_media where id = :'media') = 'A Boston fern|pages/fern.webp', 'alt text can change; the file path cannot');
select test.ok(exists (select 1 from public.cms_audit_log where entity = 'cms_media'), 'media changes are in the audit log');

-- Usage: nowhere yet.
select test.ok((select count(*) from public.cms_media_usage(:'img')) = 0, 'a new image is used nowhere');
-- Used in a builder page, a site setting and a product.
insert into public.cms_pages (slug, title, draft) values ('ferns', 'Ferns',
  jsonb_build_object('v', 1, 'sections', jsonb_build_array(jsonb_build_object('type', 'image', 'id', 'i1', 'props', jsonb_build_object('image', :'img')))));
reset role;
insert into public.site_settings (key, value) values ('hero_image', :'img') on conflict (key) do update set value = excluded.value;
update public.products set image = :'img' where id = (select id from public.products order by id limit 1);
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
select test.ok((select count(*) from public.cms_media_usage(:'img')) = 3, 'usage finds the page, the site text and the product');
select test.ok(exists (select 1 from public.cms_media_usage(:'img') where place = 'Website Builder page' and label = 'Ferns'), 'usage names the page');
select test.ok((select count(*) from public.cms_media_usage('')) = 0, 'an empty address matches nothing');

-- Visitors and customers.
reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.fails('select * from public.cms_media', 'permission denied', 'visitors cannot read the media table');
select test.fails($$select * from public.cms_media_usage('x')$$, 'permission denied', 'visitors cannot run the usage check');
reset role;
set role authenticated;
select set_config('request.jwt.claims', :'customer', false);
select test.ok((select count(*) from public.cms_media) = 0, 'customers see no media');
select test.fails($$select * from public.cms_media_usage('x')$$, 'admin', 'customers cannot run the usage check');
select test.fails($$insert into public.cms_media (path, url) values ('pages/c.png', 'https://x.example/c.png')$$, 'row-level security', 'customers cannot add media');
reset role;

\echo 'ALL MEDIA TESTS PASSED'
