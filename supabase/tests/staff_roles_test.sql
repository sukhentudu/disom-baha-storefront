-- Tests for supabase/upgrade-2026-12-staff-roles.sql (runs last).
\set ON_ERROR_STOP on
\set QUIET on
\set admin '{"sub":"11111111-1111-1111-1111-111111111111","email":"admin@example.com","role":"authenticated","aal":"aal2"}'
\set packer '{"sub":"33333333-3333-3333-3333-333333333333","email":"packer@example.com","role":"authenticated"}'
\set support '{"sub":"44444444-4444-4444-4444-444444444444","email":"support@example.com","role":"authenticated"}'

reset role;
insert into auth.users (id, email) values ('33333333-3333-3333-3333-333333333333', 'packer@example.com'), ('44444444-4444-4444-4444-444444444444', 'support@example.com') on conflict do nothing;
insert into public.orders (id, reference, customer_name, phone, phone_digits, address, city, state, pincode, items, subtotal)
values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'DBH-20261207-ST1', 'Asha', '+91 98765 43210', '919876543210', '1 Lane', 'Bolpur', 'WB', '731204', '[]', 199);
insert into public.contact_messages (name, contact, message) values ('Ravi', 'r@example.com', 'Do you deliver to Siliguri?');

set role authenticated;
select set_config('request.jwt.claims', :'packer', false);
select test.fails($$select public.add_staff_by_email('packer@example.com', 'packer')$$, 'Not authorised', 'staff cannot add staff');
select set_config('request.jwt.claims', :'admin', false);
select public.add_staff_by_email('PACKER@example.com', 'packer');
select public.add_staff_by_email('support@example.com', 'support');
select test.fails($$select public.add_staff_by_email('support@example.com', 'manager')$$, 'Packer or Support', 'only the two roles exist');
select test.ok(public.my_admin_role() = 'owner', 'the owner is the owner');

select set_config('request.jwt.claims', :'packer', false);
select test.ok(public.my_admin_role() = 'packer' and not public.is_admin(), 'a packer is not an owner');
select test.ok((select count(*) from public.orders where reference = 'DBH-20261207-ST1') = 1, 'packers see orders');
update public.orders set tracking = 'Delhivery: 1234567890' where reference = 'DBH-20261207-ST1';
select public.set_order_status('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'shipped');
reset role;
select test.ok((select tracking = 'Delhivery: 1234567890' and status = 'shipped' from public.orders where reference = 'DBH-20261207-ST1'), 'packers add tracking and mark shipped');
set role authenticated;
select set_config('request.jwt.claims', :'packer', false);
select test.fails($$select public.set_order_status('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'cancelled')$$, 'Not authorised', 'packers cannot cancel');
select test.ok((select count(*) from public.contact_messages) = 0, 'packers do not see messages');
select test.fails($$select public.admin_chat_reply(gen_random_uuid(), 'hi')$$, 'Not authorised', 'packers cannot reply to chats');
select test.ok((select count(*) from public.staff_users) = 1, 'staff see only their own role');

select set_config('request.jwt.claims', :'support', false);
select test.ok(public.my_admin_role() = 'support', 'support has its role');
select test.ok((select count(*) from public.contact_messages) = 1, 'support sees messages');
select test.ok(public.admin_chat_reply(gen_random_uuid(), 'hi') = '{}'::jsonb, 'support can reply to chats');
select test.fails($$select public.set_order_status('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'delivered')$$, 'Not authorised', 'support cannot change orders');
update public.orders set tracking = 'x' where reference = 'DBH-20261207-ST1';
reset role;
select test.ok((select tracking from public.orders where reference = 'DBH-20261207-ST1') = 'Delhivery: 1234567890', 'support cannot edit orders');

set role authenticated;
select set_config('request.jwt.claims', :'admin', false);
delete from public.staff_users where email = 'packer@example.com';
select set_config('request.jwt.claims', :'packer', false);
select test.ok(public.my_admin_role() is null and (select count(*) from public.orders) = 0, 'removed staff lose access at once');
reset role;
delete from public.orders where id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
\echo staff_roles: all checks passed
