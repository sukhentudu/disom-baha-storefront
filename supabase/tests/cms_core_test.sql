-- Tests for supabase/upgrade-2026-11-cms-core.sql. Run with supabase/tests/run-local.sh
-- (a throwaway local Postgres). Any failed check stops the run with an error.
\set ON_ERROR_STOP on
\set QUIET on

create schema test;
grant usage on schema test to anon, authenticated;

create function test.ok(p_cond boolean, p_what text) returns void language plpgsql as $$
begin
  if p_cond is not true then raise exception 'FAILED: %', p_what; end if;
  raise notice 'ok - %', p_what;
end $$;

-- Runs p_sql and passes only if it fails with a message containing p_expect.
create function test.fails(p_sql text, p_expect text, p_what text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(lower(p_expect) in lower(sqlerrm)) = 0 then
      raise exception 'FAILED: % (wrong error: %)', p_what, sqlerrm;
    end if;
    raise notice 'ok - %', p_what;
    return;
  end;
  raise exception 'FAILED: % (it was allowed)', p_what;
end $$;
grant execute on all functions in schema test to anon, authenticated;

insert into auth.users values
  ('11111111-1111-1111-1111-111111111111', 'admin@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'customer@example.com');
insert into public.admin_users (user_id, email) values ('11111111-1111-1111-1111-111111111111', 'admin@example.com');

\set admin '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated"}'
\set customer '{"sub":"22222222-2222-2222-2222-222222222222","email":"customer@example.com","role":"authenticated"}'

-- ── Drafts are private ─────────────────────────────────────────────────────
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
insert into public.cms_pages (slug, title, draft) values ('about', 'About us',
  '{"v":1,"title":"About us","seo":{"title":"About Disom Baha","og_image":"https://example.com/a.jpg"},"sections":[
     {"type":"heading","id":"h1","props":{"text":"Version one","level":1},"style":{"desktop":{"paddingTop":"md","color":"#243b31"}}},
     {"type":"button","id":"b1","props":{"label":"Shop","href":"/shop/"}}]}')
  returning id as page_id \gset
select test.ok(:'page_id' is not null, 'admin creates a draft page');

reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.fails('select * from public.cms_pages', 'permission denied', 'visitor cannot read the pages table');
select test.ok(public.cms_get_page('about') is null, 'unpublished page is invisible to visitors');
select test.fails($$select public.cms_publish_page('$$ || :'page_id' || $$')$$, 'permission denied', 'visitor cannot publish');

reset role;
set role authenticated;
select set_config('request.jwt.claims', :'customer', false);
select test.ok((select count(*) from public.cms_pages) = 0, 'signed-in customer sees no pages (row-level security)');
select test.fails($$insert into public.cms_pages (slug, title) values ('evil', 'x')$$, 'row-level security', 'customer cannot create pages');
select test.fails($$select public.cms_publish_page('$$ || :'page_id' || $$')$$, 'only an admin', 'customer cannot publish');

-- ── Validation ─────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', :'admin', false);
select test.fails($$update public.cms_pages set draft = '{"v":1,"sections":[{"type":"button","id":"b","props":{"href":"javascript:alert(1)"}}]}' where slug = 'about'$$, 'code', 'javascript: link refused');
select test.fails($$update public.cms_pages set draft = '{"v":1,"sections":[{"type":"button","id":"b","props":{"href":"http://plain.example"}}]}' where slug = 'about'$$, 'safe link', 'non-https link refused');
select test.fails($$update public.cms_pages set draft = '{"v":1,"sections":[{"type":"text","id":"t","props":{"text":"<script>x</script>"}}]}' where slug = 'about'$$, 'code', 'script tag in text refused');
select test.fails($$update public.cms_pages set draft = '{"v":1,"sections":[{"type":"box","id":"x","style":{"desktop":{"background":"url(https://e.com/x.png)"}}}]}' where slug = 'about'$$, 'unsafe value', 'url() in a style refused');
select test.fails($$update public.cms_pages set draft = '{"v":1,"sections":[{"type":"box","id":"x","style":{"desktop":{"color":"red;}body{"}}}]}' where slug = 'about'$$, 'unsafe value', 'CSS injection in a style refused');
select test.fails($$update public.cms_pages set draft = '{"v":1,"sections":[{"type":"box","id":"x","style":{"watch":{"color":"red"}}}]}' where slug = 'about'$$, 'not a device', 'unknown device refused');
select test.fails($$update public.cms_pages set draft = '{"v":1,"sections":[{"type":"Box!","id":"x"}]}' where slug = 'about'$$, 'invalid type', 'invalid component type refused');
select test.fails($$update public.cms_pages set draft = '{"v":1,"sections":[{"type":"box","id":"x","html":"<b>"}]}' where slug = 'about'$$, 'unknown field', 'unknown component field refused');
select test.fails($$update public.cms_pages set draft = '{"v":1,"sections":[{"type":"box","id":"x"},{"type":"box","id":"x"}]}' where slug = 'about'$$, 'share the id', 'duplicate section ids refused');
select test.fails($$update public.cms_pages set draft = '{"v":2,"sections":[]}' where slug = 'about'$$, 'format version', 'unknown format version refused');
select test.fails($$update public.cms_pages set draft = '{"v":1,"sections":[{"type":"a","id":"1","children":[{"type":"a","id":"2","children":[{"type":"a","id":"3","children":[{"type":"a","id":"4","children":[{"type":"a","id":"5","children":[{"type":"a","id":"6","children":[{"type":"a","id":"7","children":[{"type":"a","id":"8","children":[{"type":"a","id":"9"}]}]}]}]}]}]}]}]}]}' where slug = 'about'$$, 'nested too deeply', 'over-deep nesting refused');
select test.fails($$insert into public.cms_pages (slug, title) values ('admin', 'x')$$, 'reserved', 'reserved address refused');
select test.fails($$insert into public.cms_pages (slug, title) values ('About Us', 'x')$$, 'lowercase', 'badly formed address refused');
select test.fails($$insert into public.cms_pages (slug, title) values ('about', 'x')$$, 'duplicate key', 'duplicate address refused');
select test.fails($$update public.cms_pages set published = '{"v":1,"sections":[]}' where slug = 'about'$$, 'permission denied', 'admin cannot write the live copy directly');
select test.fails($$update public.cms_pages set status = 'published' where slug = 'about'$$, 'permission denied', 'admin cannot set the status directly');

-- ── Publish, edit, publish, restore ────────────────────────────────────────
select test.ok((public.cms_publish_page(:'page_id', 'first') ->> 'version')::int = 1, 'publish creates version 1');
reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.ok(public.cms_get_page('about') #>> '{doc,sections,0,props,text}' = 'Version one', 'visitor sees the published page');
select test.ok(public.cms_get_page('/about/') ->> 'version' = '1', 'trailing and leading slashes are ignored');
select test.ok((select count(*) from public.cms_list_published()) = 1, 'published list has the page');

reset role;
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
update public.cms_pages set draft = jsonb_set(draft, '{sections,0,props,text}', '"Version two"') where id = :'page_id';
reset role;
set role anon;
select test.ok(public.cms_get_page('about') #>> '{doc,sections,0,props,text}' = 'Version one', 'draft edits do not reach visitors');

reset role;
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
select test.ok((public.cms_publish_page(:'page_id') ->> 'version')::int = 2, 'second publish creates version 2');

-- A failed publish (reusable section missing) leaves version 2 live.
update public.cms_pages set draft = jsonb_set(draft, '{sections}', (draft -> 'sections') || '[{"type":"ref","id":"r1","ref":"33333333-3333-3333-3333-333333333333"}]') where id = :'page_id';
select test.fails($$select public.cms_publish_page('$$ || :'page_id' || $$')$$, 'no longer exists', 'publish with a missing reusable section fails');
reset role;
set role anon;
select test.ok(public.cms_get_page('about') ->> 'version' = '2', 'failed publish leaves the last good version live');

reset role;
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
select test.ok((public.cms_restore_page_version(:'page_id', 1, true) ->> 'version')::int = 3, 'restore version 1 and publish it as version 3');
reset role;
set role anon;
select test.ok(public.cms_get_page('about') #>> '{doc,sections,0,props,text}' = 'Version one', 'restored content is live');

-- ── Reusable sections are copied in at publish ─────────────────────────────
reset role;
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
insert into public.cms_sections (name, doc) values ('Trust badges', '{"type":"trust-badges","id":"tb","props":{"items":["Safe packaging"]}}')
  returning id as section_id \gset
update public.cms_pages set draft = jsonb_set(draft, '{sections}', (draft -> 'sections') || jsonb_build_array(jsonb_build_object('type', 'ref', 'id', 'slot1', 'ref', :'section_id'))) where id = :'page_id';
select public.cms_publish_page(:'page_id');
update public.cms_sections set doc = '{"type":"trust-badges","id":"tb","props":{"items":["Changed later"]}}' where id = :'section_id';
reset role;
set role anon;
select test.ok(public.cms_get_page('about') #>> '{doc,sections,2,type}' = 'trust-badges'
           and public.cms_get_page('about') #>> '{doc,sections,2,id}' = 'slot1'
           and public.cms_get_page('about') #>> '{doc,sections,2,props,items,0}' = 'Safe packaging',
               'reusable section is copied into the page at publish and later edits wait for the next publish');

-- ── Address change makes a redirect ────────────────────────────────────────
reset role;
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
update public.cms_pages set slug = 'about-us' where id = :'page_id';
select public.cms_publish_page(:'page_id');
reset role;
set role anon;
select test.ok(public.cms_get_page('about') is null and public.cms_get_page('about-us') is not null, 'page moves to its new address');
select test.ok((select to_path from public.cms_redirects where from_path = '/about/') = '/about-us/', 'old address redirects to the new one (visible to visitors)');

-- ── Unpublish, delete, archive ─────────────────────────────────────────────
reset role;
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
select test.fails($$delete from public.cms_pages where slug = 'about-us'$$, 'unpublish the page', 'a published page cannot be deleted');
insert into public.cms_pages (slug, title, draft) values ('faq', 'FAQ', '{"v":1,"sections":[]}') returning id as faq_id \gset
select public.cms_publish_page(:'faq_id');
select public.cms_archive_page(:'faq_id');
select test.fails($$select public.cms_publish_page('$$ || :'faq_id' || $$')$$, 'archived', 'an archived page must be restored before publishing');
select public.cms_unpublish_page(:'page_id');
reset role;
set role anon;
select test.ok(public.cms_get_page('about-us') is null and public.cms_get_page('faq') is null, 'unpublished and archived pages disappear for visitors');
reset role;
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
delete from public.cms_pages where id = :'page_id';
select test.ok((select count(*) from public.cms_pages where id = :'page_id') = 0, 'an unpublished page can be deleted');
select test.ok((select count(*) from public.cms_versions where entity_id = :'page_id') = 5, 'its version history is kept');

-- ── Globals (navigation, theme, site) ──────────────────────────────────────
update public.cms_globals set draft = '{"tokens":{"primary":"#243b31"}}' where key = 'theme';
select test.fails($$update public.cms_globals set draft = '{"items":[{"label":"x","href":"javascript:1"}]}' where key = 'header'$$, 'code', 'unsafe navigation link refused');
select public.cms_publish_global('theme');
reset role;
set role anon;
select test.ok(public.cms_get_globals() #>> '{theme,doc,tokens,primary}' = '#243b31', 'published theme is public');
select test.ok(not (public.cms_get_globals() ? 'header'), 'unpublished globals stay private');
select test.fails('select * from public.cms_globals', 'permission denied', 'visitor cannot read global drafts');

-- ── History and audit log are admin-only ───────────────────────────────────
select test.fails('select * from public.cms_versions', 'permission denied', 'visitor cannot read versions');
select test.fails('select * from public.cms_audit_log', 'permission denied', 'visitor cannot read the audit log');
reset role;
set role authenticated;
select set_config('request.jwt.claims', :'customer', false);
select test.ok((select count(*) from public.cms_versions) = 0 and (select count(*) from public.cms_audit_log) = 0, 'customer sees no versions or audit entries');
select test.fails($$insert into public.cms_audit_log (action, entity) values ('x', 'y')$$, 'permission denied', 'nobody can write the audit log directly');
select set_config('request.jwt.claims', :'admin', false);
select test.ok((select count(*) from public.cms_audit_log where action = 'publish' and actor_email = 'admin@example.com') >= 5, 'publishes are in the audit log with who did them');
reset role;

\echo 'ALL CMS CORE TESTS PASSED'
