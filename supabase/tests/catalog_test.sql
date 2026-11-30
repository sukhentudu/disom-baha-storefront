-- Tests for supabase/upgrade-2026-11-catalog.sql (categories, collections,
-- product photos, extra product fields). Runs after admin_mfa_test.sql and
-- reuses its helpers and users. Any failed check stops the run.
\set ON_ERROR_STOP on
\set QUIET on
\set admin '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal2"}'
\set customer '{"sub":"22222222-2222-2222-2222-222222222222","email":"customer@example.com","role":"authenticated"}'

-- Products as the existing admin creates them (no status column in its form).
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
insert into public.products (id, name, price, categories, is_active, stock) values
  ('snake', 'Snake Plant', 399, '{indoor,low-light}', true, 10),
  ('monstera', 'Monstera', 899, '{indoor}', true, 5),
  ('zz', 'ZZ Plant', 749, '{indoor,low-maintenance}', false, 3);
select test.ok((select status from public.products where id = 'snake') = 'active' and (select status from public.products where id = 'zz') = 'draft', 'existing products get a status that matches is_active (hidden stays hidden)');

-- status ⇄ is_active stay in step whichever one changes.
update public.products set status = 'archived' where id = 'monstera';
select test.ok(not (select is_active from public.products where id = 'monstera'), 'archiving a product takes it off sale');
update public.products set is_active = true where id = 'monstera';
select test.ok((select status from public.products where id = 'monstera') = 'active', 'the old on/off switch still works and updates status');
insert into public.products (id, name, price, status) values ('draft-pot', 'Draft pot', 199, 'draft');
select test.ok(not (select is_active from public.products where id = 'draft-pot'), 'a new draft product is not on sale');

-- New fields and their checks.
update public.products set sku = 'SNK-01', compare_at_price = 499, tags = '{gift,beginner}', weight_g = 1800, dimensions = '30 × 15 cm', seo = '{"title":"Snake plant online"}' where id = 'snake';
select test.ok((select compare_at_price from public.products where id = 'snake') = 499, 'SKU, sale price, tags, weight, dimensions and SEO can be saved');
select test.fails($$update public.products set sku = 'snk-01' where id = 'monstera'$$, 'duplicate key', 'SKUs are unique (ignoring case)');
select test.fails($$update public.products set sku = 'bad sku!' where id = 'monstera'$$, 'products_sku_check', 'badly formed SKU refused');
select test.fails($$update public.products set status = 'deleted' where id = 'monstera'$$, 'products_status_check', 'unknown status refused');
select test.fails($$update public.products set seo = '{"og_image":"javascript:alert(1)"}' where id = 'monstera'$$, 'code', 'unsafe link in product SEO refused');

-- Categories.
select test.ok((select count(*) from public.categories) = 8, 'the 8 categories the storefront already uses are created');
insert into public.categories (slug, name, parent_id) values ('succulents', 'Succulents', (select id from public.categories where slug = 'indoor'));
select test.ok((select p.slug from public.categories c join public.categories p on p.id = c.parent_id where c.slug = 'succulents') = 'indoor', 'categories can be nested');
select test.fails($$update public.categories set parent_id = (select id from public.categories where slug = 'succulents') where slug = 'indoor'$$, 'inside itself', 'a category cannot be placed inside its own sub-category');
select test.fails($$insert into public.categories (slug, name) values ('Bad Slug', 'x')$$, 'categories_slug_check', 'badly formed category address refused');
select test.fails($$insert into public.categories (slug, name, image) values ('x', 'x', 'javascript:1')$$, 'categories_image_check', 'unsafe category image refused');
update public.categories set is_visible = false where slug = 'bright-light';

-- Collections: by hand and by rule.
insert into public.collections (slug, name) values ('best-sellers', 'Best sellers') returning id as best_id \gset
insert into public.collection_products (collection_id, product_id, position) values (:'best_id', 'monstera', 1), (:'best_id', 'snake', 2), (:'best_id', 'zz', 3);
insert into public.collections (slug, name, rule) values ('indoor-plants', 'Indoor plants', '{"type":"category","value":"indoor"}');
insert into public.collections (slug, name, rule) values ('gifts', 'Gifts', '{"type":"tag","value":"gift"}');
insert into public.collections (slug, name, rule) values ('under-500', 'Under ₹500', '{"type":"max_price","value":500}');
insert into public.collections (slug, name, rule, is_visible) values ('hidden', 'Hidden', '{"type":"new","days":30}', false);
select test.fails($$insert into public.collections (slug, name, rule) values ('bad', 'Bad', '{"type":"sql","value":"x"}')$$, 'unknown collection rule', 'unknown collection rule refused');
select test.fails($$insert into public.collections (slug, name, rule) values ('bad', 'Bad', '{"type":"max_price","value":"cheap"}')$$, 'whole number', 'invalid rule value refused');

-- Photos.
insert into public.product_images (product_id, url, alt, position) values ('snake', 'https://example.com/a.jpg', 'Snake plant in a basket', 1), ('zz', 'https://example.com/b.jpg', 'ZZ', 1);
select test.fails($$insert into public.product_images (product_id, url) values ('snake', 'http://example.com/x.jpg')$$, 'product_images_url_check', 'non-https photo refused');

-- ── What visitors see ──────────────────────────────────────────────────────
reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.ok((select string_agg(product_id, ',' order by pos) from public.collection_product_ids('best-sellers')) = 'monstera,snake', 'hand-picked collection keeps its order and leaves out products not on sale');
select test.ok((select string_agg(product_id, ',' order by product_id) from public.collection_product_ids('indoor-plants')) = 'monstera,snake', 'category rule picks matching products on sale');
select test.ok((select string_agg(product_id, ',') from public.collection_product_ids('gifts')) = 'snake', 'tag rule works');
select test.ok((select string_agg(product_id, ',') from public.collection_product_ids('under-500')) = 'snake', 'max price rule works');
select test.ok((select count(*) from public.collection_product_ids('hidden')) = 0, 'hidden collections return nothing');
select test.ok((select count(*) from public.collections where slug = 'hidden') = 0, 'visitors cannot see hidden collections');
select test.ok((select count(*) from public.categories where slug = 'bright-light') = 0 and (select count(*) from public.categories) = 8, 'visitors see visible categories only');
select test.ok((select count(*) from public.product_images where product_id = 'zz') = 0 and (select count(*) from public.product_images where product_id = 'snake') = 1, 'visitors see photos of products on sale only');
select test.fails($$insert into public.categories (slug, name) values ('evil', 'Evil')$$, 'permission denied', 'visitors cannot add categories');
select test.fails($$delete from public.collection_products$$, 'permission denied', 'visitors cannot change collections');

reset role;
set role authenticated;
select set_config('request.jwt.claims', :'customer', false);
select test.fails($$insert into public.collections (slug, name) values ('evil', 'Evil')$$, 'row-level security', 'signed-in customers cannot add collections');
select test.fails($$insert into public.product_images (product_id, url) values ('snake', 'https://example.com/x.jpg')$$, 'row-level security', 'signed-in customers cannot add photos');
select set_config('request.jwt.claims', :'admin', false);
select test.ok((select count(*) from public.cms_audit_log where entity in ('categories', 'collections')) >= 6, 'category and collection changes are in the audit log');
reset role;

\echo 'ALL CATALOGUE TESTS PASSED'
