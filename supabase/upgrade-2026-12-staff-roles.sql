-- Staff roles: helpers who sign in to the admin with limited access.
--   packer : orders (read, add tracking/notes, mark Confirmed/Shipped/Delivered;
--            never cancel or delete), packing slips, labels, stock list.
--   support: messages, chat (read and reply), reviews (approve/hide), orders
--            read-only.
-- Owners stay in admin_users; is_admin() is unchanged, so every existing rule
-- still means "owner only". Staff get only the extra rules below.
-- Additive; safe to run more than once.

create table if not exists public.staff_users (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  email      text not null,
  role       text not null check (role in ('packer', 'support')),
  created_at timestamptz not null default now()
);
alter table public.staff_users enable row level security;
drop policy if exists "Owners manage staff" on public.staff_users;
create policy "Owners manage staff" on public.staff_users
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Staff read their own role" on public.staff_users;
create policy "Staff read their own role" on public.staff_users
  for select to authenticated using (user_id = auth.uid());
grant select, delete on public.staff_users to authenticated;

-- Same two-step login rule as is_admin().
create or replace function public.has_staff_role(p_role text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.staff_users where user_id = auth.uid() and role = p_role)
     and (
       coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2'
       or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
     );
$$;
grant execute on function public.has_staff_role(text) to authenticated;

create or replace function public.my_admin_role()
returns text
language sql stable security definer set search_path = public
as $$
  select case when public.is_admin() then 'owner'
              when public.has_staff_role('packer') then 'packer'
              when public.has_staff_role('support') then 'support' end;
$$;
grant execute on function public.my_admin_role() to authenticated;

create or replace function public.add_staff_by_email(p_email text, p_role text)
returns void
language plpgsql security definer set search_path = public, auth
as $$
declare v_id uuid;
begin
  if not public.is_admin() then raise exception 'Not authorised'; end if;
  if p_role not in ('packer', 'support') then raise exception 'Choose Packer or Support'; end if;
  select id into v_id from auth.users where lower(email) = lower(btrim(p_email));
  if v_id is null then
    raise exception 'No account uses that email yet. Create the user in Supabase → Authentication → Users first.';
  end if;
  if exists (select 1 from public.admin_users where user_id = v_id) then
    raise exception 'That person is already an owner (full access).';
  end if;
  insert into public.staff_users (user_id, email, role) values (v_id, lower(btrim(p_email)), p_role)
  on conflict (user_id) do update set role = excluded.role;
end $$;
revoke execute on function public.add_staff_by_email(text, text) from public, anon;
grant execute on function public.add_staff_by_email(text, text) to authenticated;

-- ─── Extra rules for staff ─────────────────────────────────────────────────
drop policy if exists "Staff read orders" on public.orders;
create policy "Staff read orders" on public.orders
  for select to authenticated using (public.has_staff_role('packer') or public.has_staff_role('support'));
drop policy if exists "Packers edit order notes" on public.orders;
create policy "Packers edit order notes" on public.orders
  for update to authenticated using (public.has_staff_role('packer')) with check (public.has_staff_role('packer'));

drop policy if exists "Support reads messages" on public.contact_messages;
create policy "Support reads messages" on public.contact_messages
  for select to authenticated using (public.has_staff_role('support'));
drop policy if exists "Support updates messages" on public.contact_messages;
create policy "Support updates messages" on public.contact_messages
  for update to authenticated using (public.has_staff_role('support')) with check (public.has_staff_role('support'));

drop policy if exists "Support reads conversations" on public.chat_threads;
create policy "Support reads conversations" on public.chat_threads
  for select to authenticated using (public.has_staff_role('support'));
drop policy if exists "Support updates conversations" on public.chat_threads;
create policy "Support updates conversations" on public.chat_threads
  for update to authenticated using (public.has_staff_role('support')) with check (public.has_staff_role('support'));
drop policy if exists "Support reads chat messages" on public.chat_messages;
create policy "Support reads chat messages" on public.chat_messages
  for select to authenticated using (public.has_staff_role('support'));

drop policy if exists "Support reads reviews" on public.reviews;
create policy "Support reads reviews" on public.reviews
  for select to authenticated using (public.has_staff_role('support'));
drop policy if exists "Support moderates reviews" on public.reviews;
create policy "Support moderates reviews" on public.reviews
  for update to authenticated using (public.has_staff_role('support')) with check (public.has_staff_role('support'));

-- Packers may move an order to Confirmed, Shipped or Delivered, and support
-- may reply to chats: the guard at the top of those two functions is widened
-- for exactly that; the rest of each function is left as it is.
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.set_order_status(uuid, text)'::regprocedure);
  if position('has_staff_role' in v_def) = 0 then
    v_def := replace(v_def, 'if not public.is_admin() then',
      'if not (public.is_admin() or (public.has_staff_role(''packer'') and p_status in (''confirmed'', ''shipped'', ''delivered''))) then');
    if position('has_staff_role' in v_def) = 0 then raise exception 'set_order_status guard not found'; end if;
    execute v_def;
  end if;
  v_def := pg_get_functiondef('public.admin_chat_reply(uuid, text)'::regprocedure);
  if position('has_staff_role' in v_def) = 0 then
    v_def := replace(v_def, 'if not public.is_admin() then', 'if not (public.is_admin() or public.has_staff_role(''support'')) then');
    if position('has_staff_role' in v_def) = 0 then raise exception 'admin_chat_reply guard not found'; end if;
    execute v_def;
  end if;
end $$;
