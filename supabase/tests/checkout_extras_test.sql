-- Tests for supabase/upgrade-2026-12-checkout-extras.sql. Runs after
-- platform_test.sql and reuses its helpers and users.
\set ON_ERROR_STOP on
\set QUIET on
\set admin '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal2"}'
\set customer '{"sub":"22222222-2222-2222-2222-222222222222","email":"customer@example.com","role":"authenticated"}'

reset role;
delete from public.orders; delete from public.products where id like 'chk-%';
insert into public.products (id, name, price, stock, size_options, pot_colors) values
  ('chk-tulsi', 'Tulsi', 200, 50, '[{"label":"4 inch","extra":0},{"label":"6 inch","extra":100}]', '{}'),
  ('chk-rose', 'Rose', 500, 50, '[]', '{}');
\set cust_mh '{"name":"Asha","phone":"+91 98765 43210","address":"1 Leaf Lane","city":"Pune","state":"Maharashtra","pincode":"411001","payment":"UPI"}'
\set items '[{"id":"chk-tulsi","size":"6 inch","quantity":2},{"id":"chk-rose","quantity":1}]'

set role anon;
select set_config('request.jwt.claims', '', false);
-- No zones: delivery stays free, as today.
select test.ok((public.quote_order(:'items', 'Maharashtra', '411001') ->> 'total')::int = 1100 and (public.quote_order(:'items', 'Maharashtra', '411001') ->> 'shipping')::int = 0, 'with no zones delivery is free and the total is the plants (2×300 + 500)');

reset role;
set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
insert into public.shipping_zones (name, pin_prefixes, fee, days, sort_order) values ('Pune city', '{411}', 40, '1–2 days', 1);
insert into public.shipping_zones (name, states, fee, free_over, days, sort_order) values ('North-east', '{Assam,Meghalaya}', 150, 2000, '6–8 days', 2);
insert into public.shipping_zones (name, fee, free_over, days, sort_order) values ('Rest of India', 90, 1500, '3–5 days', 3);
insert into public.coupons (code, kind, value, min_order) values ('WELCOME10', 'percent', 10, 0), ('BIG500', 'fixed', 500, 3000), ('FREESHIP', 'free_shipping', 0, 0), ('GIFT-ASHA-123456', 'gift_card', 300, 0);
insert into public.coupons (code, kind, value, max_uses, owner_name, owner_phone) values ('RAVI-FRIEND', 'percent', 5, 1, 'Ravi', '+91 90000 00000');
insert into public.coupons (code, kind, value, ends_at) values ('OLD', 'fixed', 50, now() - interval '1 day');
select test.fails($$insert into public.coupons (code, kind, value) values ('bad code', 'fixed', 10)$$, 'coupons_code_check', 'codes are capital letters, numbers and dashes');
select test.fails($$insert into public.coupons (code, kind, value) values ('TOOMUCH', 'percent', 95)$$, 'check', 'a percent coupon cannot be over 90%');

reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.ok((public.quote_order(:'items', 'Maharashtra', '411001') ->> 'shipping')::int = 40, 'a PIN prefix zone wins (Pune ₹40)');
select test.ok((public.quote_order(:'items', 'Kerala', '682001') ->> 'shipping')::int = 90, 'other places use the catch-all zone (₹90)');
select test.ok((public.quote_order(:'items', 'assam', '781001') ->> 'shipping')::int = 150, 'a state zone matches regardless of capitals (₹150)');
select test.ok((public.quote_order('[{"id":"chk-rose","quantity":3}]', 'Kerala', '682001') ->> 'shipping')::int = 0, 'free delivery over the zone''s amount (₹1,500)');
select test.ok((public.quote_order(:'items', 'Kerala', '682001', 'welcome10') ->> 'discount')::int = 110 and (public.quote_order(:'items', 'Kerala', '682001', 'welcome10') ->> 'total')::int = 1080, 'a 10% code takes 10% off the plants (any capitals)');
select test.ok(public.quote_order(:'items', 'Kerala', '682001', 'BIG500') ->> 'message' like '%at least ₹3000%' and (public.quote_order(:'items', 'Kerala', '682001', 'BIG500') ->> 'discount')::int = 0, 'a minimum order is enforced');
select test.ok((public.quote_order(:'items', 'Kerala', '682001', 'FREESHIP') ->> 'total')::int = 1100, 'free delivery code removes the delivery charge');
select test.ok(public.quote_order(:'items', 'Kerala', '682001', 'OLD') ->> 'message' = 'That code has expired.', 'expired codes are refused');
select test.ok(public.quote_order(:'items', 'Kerala', '682001', 'NOPE') ->> 'message' = 'That code is not valid.', 'unknown codes are refused');
select test.fails('select * from public.coupons', 'permission denied', 'visitors cannot read the codes');
select test.fails($$select public.checkout_extras(100, '', '', 'WELCOME10', true)$$, 'permission denied', 'visitors cannot use a code without placing an order');

-- Placing orders: totals come from the database, codes are used up.
select public.place_order('DBH-20261205-A1', (:'cust_mh')::jsonb || '{"coupon":"GIFT-ASHA-123456"}', :'items');
select public.place_order('DBH-20261205-A2', ((:'cust_mh')::jsonb || '{"coupon":"RAVI-FRIEND","phone":"+91 98765 43211"}'), '[{"id":"chk-rose","quantity":1}]');
select public.place_order('DBH-20261205-A3', ((:'cust_mh')::jsonb || '{"coupon":"RAVI-FRIEND","phone":"+91 98765 43212"}'), '[{"id":"chk-rose","quantity":1}]');
select public.place_order('DBH-20261205-A4', ((:'cust_mh')::jsonb || '{"coupon":"GIFT-ASHA-123456","phone":"+91 98765 43213","state":"Kerala","pincode":"682001"}'), '[{"id":"chk-rose","quantity":1}]');
reset role;
select test.ok((select subtotal || '/' || shipping_fee || '/' || discount || '/' || coupon_code from public.orders where reference = 'DBH-20261205-A1') = '840/40/300/GIFT-ASHA-123456', 'the order total is plants + delivery − gift card (1100 + 40 − 300)');
select test.ok((select subtotal || '/' || discount || '/' || coupon_code from public.orders where reference = 'DBH-20261205-A2') = '515/25/RAVI-FRIEND' and (select coupon_code from public.orders where reference = 'DBH-20261205-A3') = '', 'a one-use referral code works once, then the order goes through at full price');
select test.ok((select value from public.coupons where code = 'GIFT-ASHA-123456') = 0 and (select subtotal || '/' || discount from public.orders where reference = 'DBH-20261205-A4') = '590/0', 'a gift card balance is spent and cannot be spent twice');
select test.ok((select string_agg(code || ':' || amount, ',' order by id) from public.coupon_redemptions) = 'GIFT-ASHA-123456:300,RAVI-FRIEND:25', 'each use is recorded with its amount');

set role authenticated;
select set_config('request.jwt.claims', :'customer', false);
select test.ok((select count(*) from public.coupons) = 0 and (select count(*) from public.coupon_redemptions) = 0, 'customers cannot read codes or their use');
select test.fails($$insert into public.shipping_zones (name) values ('x')$$, 'row-level security', 'customers cannot change delivery charges');
reset role;
delete from public.orders; delete from public.products where id like 'chk-%';
\echo checkout extras: all checks passed
