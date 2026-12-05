-- Tests for supabase/upgrade-2026-12-returns.sql. Runs after
-- banner_analytics_test.sql and reuses its helpers and users.
\set ON_ERROR_STOP on
\set QUIET on
\set admin '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal2"}'
\set customer '{"sub":"22222222-2222-2222-2222-222222222222","email":"customer@example.com","role":"authenticated"}'

reset role;
insert into public.orders (id, reference, customer_name, phone, phone_digits, address, city, state, pincode, items, subtotal)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'DBH-20261204-TEST1', 'Asha', '+91 98765 43210', '919876543210', '1 Leaf Lane', 'Pune', 'Maharashtra', '411001', '[]', 549);

set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
insert into public.order_returns (order_id, kind, reason, refund_amount) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'refund', 'Arrived with broken stems', 549);
select test.ok((select status from public.order_returns) = 'requested', 'a new case starts as requested');
update public.order_returns set status = 'completed', note = 'Refunded by UPI';
select test.ok((select updated_at >= created_at and status = 'completed' from public.order_returns), 'admins move a case along');
select test.fails($$update public.order_returns set status = 'lost'$$, 'check', 'unknown statuses are refused');
select test.fails($$insert into public.order_returns (order_id, kind) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'exchange')$$, 'check', 'unknown kinds are refused');
select test.fails($$insert into public.order_returns (order_id, refund_amount) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', -5)$$, 'check', 'a negative refund is refused');

select set_config('request.jwt.claims', :'customer', false);
select test.ok((select count(*) from public.order_returns) = 0, 'customers cannot see return cases');
select test.fails($$insert into public.order_returns (order_id) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc')$$, 'row-level security', 'customers cannot open cases');

reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.fails('select * from public.order_returns', 'permission denied', 'visitors cannot read return cases');

reset role;
delete from public.orders where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
select test.ok((select count(*) from public.order_returns) = 0, 'deleting an order deletes its cases');
\echo returns: all checks passed
