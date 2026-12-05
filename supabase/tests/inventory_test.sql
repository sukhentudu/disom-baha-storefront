-- Tests for supabase/upgrade-2026-12-inventory.sql. Runs after returns_test.sql
-- and reuses its helpers and users.
\set ON_ERROR_STOP on
\set QUIET on
\set admin '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal2"}'
\set customer '{"sub":"22222222-2222-2222-2222-222222222222","email":"customer@example.com","role":"authenticated"}'

reset role;
delete from public.products where id in ('inv-tulsi', 'inv-rose');
insert into public.products (id, name, price, stock) values ('inv-tulsi', 'Tulsi', 149, 3), ('inv-rose', 'Rose', 399, null);

set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
insert into public.suppliers (name, phone) values ('Green Nursery', '+91 90000 00000');
select test.ok(public.adjust_stock('inv-tulsi', 10, 'received', 'Weekly delivery', (select id from public.suppliers limit 1)) = 13, 'receiving stock adds to it and returns the new count');
select test.ok(public.adjust_stock('inv-tulsi', -2, 'damaged', 'Broken in transit') = 11, 'damaged plants come off stock');
select test.ok(public.adjust_stock('inv-rose', 5, 'correction', 'Stock count') = 5, 'a plant without tracked stock starts from zero');
select test.fails($$select public.adjust_stock('inv-tulsi', -50, 'damaged')$$, 'cannot remove', 'stock never goes below zero');
select test.fails($$select public.adjust_stock('inv-tulsi', 0, 'other')$$, 'how many', 'a zero change is refused');
select test.fails($$select public.adjust_stock('inv-tulsi', 1, 'stolen')$$, 'check', 'unknown reasons are refused');
select test.fails($$select public.adjust_stock('nope', 1, 'other')$$, 'not found', 'unknown products are refused');
select test.ok((select stock from public.products where id = 'inv-tulsi') = 11, 'a refused change leaves stock as it was');
select test.ok((select string_agg(reason || ':' || change || '>' || stock_after || ':' || (supplier_id is not null)::text || ':' || created_by, ',' order by id) from public.stock_adjustments)
  = 'received:10>13:true:admin@example.com,damaged:-2>11:false:admin@example.com,correction:5>5:false:admin@example.com',
  'every change is recorded with the stock after it, the supplier for receipts and who made it');
select test.fails($$insert into public.stock_adjustments (product_id, change, reason, stock_after) values ('inv-tulsi', 99, 'other', 99)$$, 'permission denied', 'the history can only be written through adjust_stock');

select set_config('request.jwt.claims', :'customer', false);
select test.fails($$select public.adjust_stock('inv-tulsi', 5, 'received')$$, 'Not authorised', 'customers cannot change stock');
select test.ok((select count(*) from public.suppliers) = 0 and (select count(*) from public.stock_adjustments) = 0, 'customers see no suppliers or stock history');

reset role;
set role anon;
select set_config('request.jwt.claims', '', false);
select test.fails('select * from public.suppliers', 'permission denied', 'visitors cannot read suppliers');
select test.fails($$select public.adjust_stock('inv-tulsi', 5, 'received')$$, 'permission denied', 'visitors cannot change stock');
reset role;
delete from public.products where id in ('inv-tulsi', 'inv-rose');
\echo inventory: all checks passed
