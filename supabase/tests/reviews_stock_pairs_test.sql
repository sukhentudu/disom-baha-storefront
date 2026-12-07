-- Tests for supabase/upgrade-2026-12-reviews-stock-pairs.sql. Runs last and
-- reuses the helpers and users of the earlier tests.
\set ON_ERROR_STOP on
\set QUIET on
\set admin '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal2"}'

reset role;
insert into public.products (id, name, price, stock) values ('rsp-tulsi', 'Tulsi', 149, 0), ('rsp-pot', 'Clay pot', 99, 5)
  on conflict (id) do update set stock = excluded.stock;
update public.products set pairs_with = array['rsp-pot'] where id = 'rsp-tulsi';
select test.ok((select pairs_with = array['rsp-pot'] from public.products where id = 'rsp-tulsi'), 'a plant can list what goes well with it');
insert into public.orders (id, reference, customer_name, phone, phone_digits, email, address, city, state, pincode, items, subtotal, status)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'DBH-20261207-RSP1', 'Meera Das', '+91 98765 22222', '919876522222', 'meera@example.com', '1 Lane', 'Bolpur', 'West Bengal', '731204',
        '[{"product_id":"rsp-tulsi","name":"Tulsi","quantity":1}]', 149, 'delivered');

-- Reviews with photos
set role anon;
select set_config('request.jwt.claims', '', false);
select (public.submit_review('DBH-20261207-RSP1', '98765 22222', 'rsp-tulsi', 5, 'Arrived healthy and green.', '') ->> 'review_id') as rid \gset
select test.ok(:'rid' ~ '^[0-9a-f-]{36}$', 'submit_review returns the review id');
insert into storage.objects (bucket_id, name) values ('review-photos', :'rid' || '/a1.jpg'), ('review-photos', :'rid' || '/a2.webp'), ('review-photos', :'rid' || '/a3.png');
select test.fails(format($$insert into storage.objects (bucket_id, name) values ('review-photos', '%s/a4.jpg')$$, :'rid'), 'row-level security', 'no more than 3 photos per review');
select test.fails($$insert into storage.objects (bucket_id, name) values ('review-photos', '00000000-0000-4000-8000-000000000000/x.jpg')$$, 'row-level security', 'photos only go to a real pending review');
select test.fails(format($$insert into storage.objects (bucket_id, name) values ('review-photos', '%s/../evil.html')$$, :'rid'), 'row-level security', 'odd file names are refused');
select test.ok(public.attach_review_photos('DBH-20261207-RSP1', '9876522222', 'rsp-tulsi', array[:'rid' || '/a1.jpg', :'rid' || '/a2.webp', 'someone-else/x.jpg']) = 2, 'only the review''s own uploaded photos attach');
select test.fails($$select public.attach_review_photos('DBH-20261207-RSP1', '1111111111', 'rsp-tulsi', '{}')$$, 'couldn''t find', 'a wrong phone cannot attach photos');
reset role;
update public.reviews set status = 'approved';
set role anon;
select test.fails(format($$insert into storage.objects (bucket_id, name) values ('review-photos', '%s/a5.jpg')$$, :'rid'), 'row-level security', 'no uploads once the review is approved');
select test.ok((select cardinality(photos) from public.reviews) = 2, 'visitors see the photos of approved reviews');

-- 7-day review request
reset role;
update public.reviews set status = 'pending';
delete from public.reviews;
insert into public.order_events (order_id, status, created_at) values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'delivered', now() - interval '3 days');
select test.ok(jsonb_array_length(public.claim_review_requests(10)) = 0, 'no request before 7 days');
update public.order_events set created_at = now() - interval '8 days' where order_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
select test.ok((public.claim_review_requests(10) -> 0 ->> 'reference') = 'DBH-20261207-RSP1', '7 days after delivery the order is handed over for the email');
select test.ok(jsonb_array_length(public.claim_review_requests(10)) = 0, 'each order is asked once');
select public.finish_review_request('dddddddd-dddd-4ddd-8ddd-dddddddddddd', false);
select test.ok(jsonb_array_length(public.claim_review_requests(10)) = 1, 'a failed email is tried again');
set role anon;
select test.fails('select public.claim_review_requests(10)', 'permission denied', 'visitors cannot claim review requests');

-- Back in stock
select test.ok((public.request_stock_alert('rsp-tulsi', 'Leaf@Example.com') ->> 'kind') = 'email', 'an email alert is saved');
select test.ok((public.request_stock_alert('rsp-tulsi', '98765 33333') ->> 'kind') = 'whatsapp', 'a phone alert is saved');
select public.request_stock_alert('rsp-tulsi', 'leaf@example.com');
select test.fails($$select public.request_stock_alert('rsp-pot', 'a@example.com')$$, 'in stock now', 'in-stock plants need no alert');
select test.fails($$select public.request_stock_alert('rsp-tulsi', 'hello')$$, 'email address', 'nonsense contacts are refused');
select test.fails('select * from public.stock_alerts', 'permission denied', 'visitors cannot read alerts');
reset role;
select test.ok((select count(*) from public.stock_alerts) = 2 and (select contact from public.stock_alerts where kind = 'whatsapp') = '919876533333', 'duplicates are ignored and phones get the country code');
select test.ok(jsonb_array_length(public.claim_stock_alerts(20)) = 0, 'nothing is sent while sold out');
update public.products set stock = 4 where id = 'rsp-tulsi';
select test.ok((public.claim_stock_alerts(20) -> 0 ->> 'email') = 'leaf@example.com', 'back in stock: the email alert is handed over (WhatsApp ones stay for the admin)');
select test.ok(jsonb_array_length(public.claim_stock_alerts(20)) = 0, 'each alert is sent once');
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
select test.ok((select count(*) from public.stock_alerts) = 2, 'admins see the alerts');
reset role;
delete from public.orders where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
delete from public.products where id in ('rsp-tulsi', 'rsp-pot');
\echo reviews_stock_pairs: all checks passed
