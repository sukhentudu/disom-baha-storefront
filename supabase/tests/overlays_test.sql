-- Tests for supabase/upgrade-2026-12-overlays.sql (overlays for the storefront
-- pages, publishing their values to site_settings, the revision counter).
-- Runs after catalog_test.sql and reuses its helpers and users.
\set ON_ERROR_STOP on
\set QUIET on
\set admin '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal2"}'
\set customer '{"sub":"22222222-2222-2222-2222-222222222222","email":"customer@example.com","role":"authenticated"}'

-- What the site already has (set by the Pages screen before overlays existed).
insert into public.site_settings (key, value) values ('hero_note', 'Picked with care.'), ('hero_caption_big', 'Old caption')
on conflict (key) do update set value = excluded.value;

set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
insert into public.cms_pages (slug, title, kind, target_path, draft) values ('overlay-index', 'Homepage', 'overlay', 'index.html',
  '{"v":1,"sections":[
     {"type":"bind-text","id":"c-hero_title","props":{"target":"c:hero_title","value":"Bring *green* home"},"style":{"mobile":{"align":"center"}}},
     {"type":"bind-image","id":"src-hero_image","props":{"target":"src:hero_image","value":"https://example.com/hero.jpg"}},
     {"type":"bind-text","id":"c-hero_caption_big","props":{"target":"c:hero_caption_big","reset":true}},
     {"type":"bind-section","id":"section-promises","props":{"target":"section:promises"},"style":{"desktop":{"bg":"surface-warm","padTop":"lg"}}}]}')
  returning id as ov, revision as rev0 \gset
select test.ok(:rev0 = 0, 'a new overlay starts at revision 0');
select test.fails($$insert into public.cms_pages (slug, title, kind) values ('overlay-x', 'x', 'overlay')$$, 'cms_pages_target_check', 'an overlay needs a target page');
select test.fails($$insert into public.cms_pages (slug, title, kind, target_path) values ('overlay-y', 'y', 'overlay', '../admin/index.html')$$, 'cms_pages_target_check', 'an overlay target must be a plain page name');
select test.fails($$insert into public.cms_pages (slug, title, kind, target_path) values ('overlay-z', 'z', 'overlay', 'index.html')$$, 'duplicate', 'one overlay per storefront page');
select test.fails($$insert into public.cms_pages (slug, title, target_path) values ('plain', 'p', 'index.html')$$, 'cms_pages_target_check', 'a builder page has no target');

-- Revision counter.
update public.cms_pages set draft = jsonb_set(draft, '{sections,0,props,value}', '"Bring a little *green* home"') where id = :'ov';
select test.ok((select revision from public.cms_pages where id = :'ov') = 1, 'saving the draft counts the revision up');
update public.cms_pages set title = title where id = :'ov';
select test.ok((select revision from public.cms_pages where id = :'ov') = 1, 'changes that are not the draft leave the revision alone');
select test.ok((select count(*) from public.cms_pages where id = :'ov' and revision = 0) = 0, 'a save from a stale editor (revision 0) matches no row');

-- Nothing is public before publishing; values not yet in site_settings.
reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.ok(public.cms_get_overlay('index.html') is null, 'an unpublished overlay is invisible');
select test.ok((select value from public.site_settings where key = 'hero_note') = 'Picked with care.', 'drafts never touch site settings');
select test.ok(not exists (select 1 from public.site_settings where key = 'hero_title'), 'draft text is not live');

-- Publish.
reset role;
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
select (public.cms_publish_page(:'ov', 'First overlay') ->> 'version')::int as v1 \gset
select test.ok(:v1 = 1, 'an overlay publishes through the normal publish function');

reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.ok((select value from public.site_settings where key = 'hero_title') = 'Bring a little *green* home', 'publishing writes overlay text to site settings');
select test.ok((select value from public.site_settings where key = 'hero_image') = 'https://example.com/hero.jpg', 'and images');
select test.ok(not exists (select 1 from public.site_settings where key = 'hero_caption_big'), '“use the original” removes the saved value');
select test.ok((select value from public.site_settings where key = 'hero_note') = 'Picked with care.', 'values the overlay never touched stay');
select test.ok(public.cms_get_overlay('index.html') #>> '{doc,sections,3,style,desktop,bg}' = 'surface-warm', 'visitors read the published overlay with its styles');
select test.ok(public.cms_get_overlay('INDEX.HTML') is not null, 'the page name is case-insensitive');
select test.ok(public.cms_get_page('overlay-index') is null, 'an overlay is never a page of its own');
select test.ok(not exists (select 1 from public.cms_list_published() where slug = 'overlay-index'), 'overlays are not listed as pages');
select test.fails($$update public.cms_pages set title = 'x'$$, 'permission denied', 'visitors cannot change overlays');
reset role;
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
select test.fails($$update public.cms_pages set target_path = 'track.html' where kind = 'overlay'$$, 'permission denied', 'an overlay can''t be moved to another page');

-- Second version: drops the image, changes the title.
reset role;
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
update public.cms_pages set draft = '{"v":1,"sections":[{"type":"bind-text","id":"c-hero_title","props":{"target":"c:hero_title","value":"Version two"}}]}' where id = :'ov';
select public.cms_publish_page(:'ov', 'Second');
select test.ok((select value from public.site_settings where key = 'hero_title') = 'Version two', 'a new version replaces the text');
select test.ok(not exists (select 1 from public.site_settings where key = 'hero_image'), 'a value the new version dropped goes back to the original');

-- Rollback to version 1.
select public.cms_restore_page_version(:'ov', 1, true);
select test.ok((select value from public.site_settings where key = 'hero_title') = 'Bring a little *green* home'
               and (select value from public.site_settings where key = 'hero_image') = 'https://example.com/hero.jpg', 'restoring version 1 and publishing puts its values back');

-- Unsafe values are refused.
select test.fails($$update public.cms_pages set draft = '{"v":1,"sections":[{"type":"bind-text","id":"x","props":{"target":"c:hero_title","value":"<script>alert(1)</script>"}}]}' where kind = 'overlay'$$, 'code', 'script in overlay text is refused');
select test.fails($$update public.cms_pages set draft = '{"v":1,"sections":[{"type":"bind-image","id":"x","props":{"target":"src:hero_image","value":"javascript:alert(1)"}}]}' where kind = 'overlay'$$, 'code', 'a script address is refused');
update public.cms_pages set draft = '{"v":1,"sections":[{"type":"bind-image","id":"x","props":{"target":"src:hero_image","value":"http://insecure.example.com/a.jpg"}}]}' where id = :'ov';
select test.fails($$select public.cms_publish_page('$$ || :'ov' || $$')$$, 'not a safe address', 'a non-https image address is refused at publish');
select test.ok((select value from public.site_settings where key = 'hero_title') = 'Bring a little *green* home', 'a refused publish changes nothing');

-- Customers can't do any of it.
reset role;
set role authenticated;
select set_config('request.jwt.claims', :'customer', false);
select test.ok((select count(*) from public.cms_pages where kind = 'overlay') = 0, 'customers cannot see overlay drafts');
select test.fails($$select public.cms_publish_page('$$ || :'ov' || $$')$$, 'admin', 'customers cannot publish overlays');
reset role;

\echo 'ALL OVERLAY TESTS PASSED'
