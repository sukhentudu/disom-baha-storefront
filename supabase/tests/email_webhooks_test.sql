-- Tests for supabase/upgrade-2026-12-email-webhooks.sql. Runs after
-- checkout_extras_test.sql and reuses its helpers and users.
\set ON_ERROR_STOP on
\set QUIET on
\set admin '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal2"}'
\set customer '{"sub":"22222222-2222-2222-2222-222222222222","email":"customer@example.com","role":"authenticated"}'

reset role;
delete from public.newsletter_subscribers;
insert into public.newsletter_subscribers (email) values ('leaf@example.com') returning unsubscribe_token as tok \gset
set role anon;
select set_config('request.jwt.claims', '', false);
select test.ok(public.newsletter_unsubscribe(:'tok'), 'the unsubscribe link works');
select test.ok(public.newsletter_unsubscribe(:'tok'), 'using it again is fine');
select test.ok(not public.newsletter_unsubscribe(gen_random_uuid()), 'an unknown link does nothing');
reset role;
select test.ok((select status from public.newsletter_subscribers) = 'unsubscribed', 'the subscriber is unsubscribed');

set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
insert into public.email_campaigns (subject, body) values ('Monsoon care', 'Hello') returning id as camp \gset
select test.fails($$insert into public.email_campaigns (subject, body) values ('', 'x')$$, 'check', 'a campaign needs a subject');
select test.fails(format('insert into public.email_sends (campaign_id, subscriber_id) values (%L, gen_random_uuid())', :'camp'), 'permission denied', 'only the shop function records sends');
insert into public.webhooks (url, note) values ('https://hooks.example.com/disom', 'Sheet') returning id as hook \gset
select test.fails($$insert into public.webhooks (url) values ('http://insecure.example.com')$$, 'check', 'webhooks must use https');
select test.fails($$insert into public.webhooks (url, events) values ('https://x.example.com', '{order.deleted}')$$, 'check', 'unknown events are refused');
select test.ok((select char_length(secret) from public.webhooks where id = :'hook') = 48, 'each webhook gets its own secret');

reset role;
insert into public.orders (id, reference, customer_name, phone, phone_digits, address, city, state, pincode, items, subtotal)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'DBH-20261205-W1', 'Asha', '+91 98765 43210', '919876543210', '1 Leaf Lane', 'Pune', 'Maharashtra', '411001', '[{"product_id":"tulsi","name":"Tulsi","quantity":2}]', 298);
insert into public.order_events (order_id, status) values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'new'), ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'shipped');
select test.ok((select string_agg(event || ':' || reference, ',' order by id) from public.webhook_deliveries) = 'order.created:DBH-20261205-W1,order.status:DBH-20261205-W1', 'each order event is sent to the webhook');
update public.webhooks set is_active = false;
insert into public.order_events (order_id, status) values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'delivered');
select test.ok((select count(*) from public.webhook_deliveries) = 2, 'a switched-off webhook gets nothing');

set role authenticated;
select set_config('request.jwt.claims', :'customer', false);
select test.ok((select count(*) from public.webhooks) = 0 and (select count(*) from public.email_campaigns) = 0 and (select count(*) from public.webhook_deliveries) = 0, 'customers see no webhooks, secrets or campaigns');
reset role;
set role anon;
select test.fails('select * from public.webhooks', 'permission denied', 'visitors cannot read webhooks');
reset role;
delete from public.orders where reference = 'DBH-20261205-W1';
\echo email & webhooks: all checks passed
