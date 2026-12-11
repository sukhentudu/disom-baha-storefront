-- Tests for supabase/upgrade-2026-12-bestsellers.sql. Runs last.
\set ON_ERROR_STOP on
\set QUIET on
reset role;
delete from public.order_events where order_id in (select id from public.orders where reference like 'DBH-20261210-BS%');
delete from public.orders where reference like 'DBH-20261210-BS%';
insert into public.products (id, name, price, stock) values ('bs-a', 'A', 100, 5), ('bs-b', 'B', 100, 5), ('bs-c', 'C', 100, 0), ('bs-d', 'D', 100, 5)
  on conflict (id) do update set stock = excluded.stock, bestseller_hidden = false, is_active = true;
update public.products set bestseller_hidden = true where id = 'bs-d';
insert into public.orders (reference, customer_name, phone, phone_digits, email, address, city, state, pincode, items, subtotal, status, created_at) values
 ('DBH-20261210-BS1', 'X', '+91 1', '911', 'x@example.com', 'a', 'b', 'c', '731204', '[{"product_id":"bs-a","quantity":2}]', 200, 'paid', now() - interval '25 days'),
 ('DBH-20261210-BS2', 'X', '+91 1', '911', 'x@example.com', 'a', 'b', 'c', '731204', '[{"product_id":"bs-b","quantity":2},{"product_id":"bs-c","quantity":9},{"product_id":"bs-d","quantity":9}]', 200, 'delivered', now() - interval '1 day'),
 ('DBH-20261210-BS3', 'X', '+91 1', '911', 'x@example.com', 'a', 'b', 'c', '731204', '[{"product_id":"bs-a","quantity":50}]', 200, 'cancelled', now()),
 ('DBH-20261210-BS4', 'X', '+91 1', '911', 'x@example.com', 'a', 'b', 'c', '731204', '[{"product_id":"bs-a","quantity":50}]', 200, 'delivered', now() - interval '40 days');
set role anon;
select test.ok((select array_agg(product_id order by ord) from (select product_id, row_number() over () ord from public.bestseller_ids(10) where product_id like 'bs-%') t) = array['bs-b', 'bs-a'],
  'recent sales rank first; cancelled, old, out-of-stock and hidden plants are skipped');
select test.ok((select trending from public.bestseller_ids(10) where product_id = 'bs-b') and not (select trending from public.bestseller_ids(10) where product_id = 'bs-a'), 'plants selling this week are trending');
select test.ok((select count(*) from public.bestseller_ids(50)) <= 10, 'never more than 10');
reset role;
