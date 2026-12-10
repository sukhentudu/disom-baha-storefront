-- Disom Baha admin database for Supabase.
-- Paste this whole file into Supabase → SQL Editor → New query, then click Run.
-- It is safe to run again after an update: it creates what is missing and
-- replaces functions and policies.
--
-- Security model
--   • Visitors (the "anon" role) can only READ live products, published
--     journal posts, SEO text and site settings.
--   • Visitors can only WRITE through the place_order, submit_contact_message
--     and track_page_view functions, which validate every field and recompute
--     prices from the products table.
--   • Everything else (orders, customers, messages, analytics) is readable and
--     editable only by signed-in users listed in admin_users.

-- ─── Admins ────────────────────────────────────────────────────────────────

create table if not exists public.admin_users (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  email      text not null,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.admin_users where user_id = auth.uid());
$$;

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ─── Products ──────────────────────────────────────────────────────────────

create table if not exists public.products (
  id           text primary key check (id ~ '^[a-z0-9-]{1,60}$'),
  name         text not null check (char_length(name) between 1 and 120),
  botanical    text not null default '',
  price        integer not null check (price >= 0),
  image        text not null default '',
  tag          text not null default '',
  is_demo      boolean not null default false,
  light        text not null default '',
  light_filter text not null default '' check (light_filter in ('', 'low', 'medium', 'bright')),
  water        text not null default '',
  water_filter text not null default '' check (water_filter in ('', 'infrequent', 'medium', 'frequent')),
  humidity     text not null default '',
  size_options jsonb not null default '[]'::jsonb check (jsonb_typeof(size_options) = 'array'),
  pot_colors   text[] not null default array['Sage green', 'Warm white', 'Terracotta'],
  height       text not null default '',
  pot_diameter text not null default '',
  includes     text not null default '',
  stock        integer check (stock is null or stock >= 0),
  categories   text[] not null default '{}',
  description  text not null default '',
  review       text not null default '',
  review_by    text not null default '',
  is_active    boolean not null default true,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

drop trigger if exists products_touch on public.products;
create trigger products_touch before update on public.products
  for each row execute function public.touch_updated_at();

-- ─── Orders ────────────────────────────────────────────────────────────────

create table if not exists public.orders (
  id                 uuid primary key default gen_random_uuid(),
  reference          text not null unique check (reference ~ '^DBH-[0-9]{8}-[A-Z0-9]{1,8}$'),
  status             text not null default 'new'
                     check (status in ('new', 'confirmed', 'paid', 'shipped', 'delivered', 'cancelled')),
  customer_name      text not null,
  phone              text not null,
  phone_digits       text not null,
  address            text not null,
  city               text not null,
  state              text not null,
  pincode            text not null,
  payment_preference text not null default '',
  items              jsonb not null,
  subtotal           integer not null,
  admin_note         text not null default '',
  tracking           text not null default '',
  stock_deducted     boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists orders_created_at_idx on public.orders (created_at desc);
create index if not exists orders_phone_digits_idx on public.orders (phone_digits);

-- Online payments (Razorpay). payment_status: unpaid = WhatsApp-era order,
-- pending = checkout started, paid, failed, refunded.
alter table public.orders add column if not exists email text not null default '';
alter table public.orders add column if not exists payment_status text not null default 'unpaid';
alter table public.orders add column if not exists razorpay_order_id text;
alter table public.orders add column if not exists razorpay_payment_id text;
alter table public.orders add column if not exists paid_at timestamptz;
do $$ begin
  alter table public.orders add constraint orders_payment_status_check
    check (payment_status in ('unpaid', 'pending', 'paid', 'failed', 'refunded'));
exception when duplicate_object then null; end $$;
create unique index if not exists orders_razorpay_order_id_idx on public.orders (razorpay_order_id)
  where razorpay_order_id is not null;

drop trigger if exists orders_touch on public.orders;
create trigger orders_touch before update on public.orders
  for each row execute function public.touch_updated_at();

-- Customers are worked out from orders, grouped by phone number.
create or replace view public.customer_summary with (security_invoker = true) as
select
  phone_digits,
  (array_agg(customer_name order by created_at desc))[1] as name,
  (array_agg(phone order by created_at desc))[1]         as phone,
  (array_agg(city order by created_at desc))[1]          as city,
  (array_agg(state order by created_at desc))[1]         as state,
  count(*)                                               as order_count,
  coalesce(sum(subtotal) filter (where payment_status = 'paid'
    or (payment_status = 'unpaid' and status in ('confirmed', 'paid', 'shipped', 'delivered'))), 0) as total_spent,
  min(created_at)                                        as first_order_at,
  max(created_at)                                        as last_order_at,
  (array_agg(email order by created_at desc) filter (where email <> ''))[1] as email
from public.orders
where payment_status <> 'pending' and payment_status <> 'failed'
group by phone_digits;

-- ─── Contact messages ──────────────────────────────────────────────────────

create table if not exists public.contact_messages (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  contact    text not null,
  message    text not null,
  status     text not null default 'new' check (status in ('new', 'read', 'archived')),
  created_at timestamptz not null default now()
);

create index if not exists contact_messages_created_at_idx on public.contact_messages (created_at desc);

-- ─── Content: journal posts, site settings, SEO ────────────────────────────

create table if not exists public.posts (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique check (slug ~ '^[a-z0-9-]{1,80}$'),
  title        text not null check (char_length(title) between 1 and 160),
  meta_line    text not null default '',
  image        text not null default '',
  excerpt      text not null default '',
  body         text not null default '',
  is_published boolean not null default false,
  sort_order   integer not null default 0,
  published_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

drop trigger if exists posts_touch on public.posts;
create trigger posts_touch before update on public.posts
  for each row execute function public.touch_updated_at();

create table if not exists public.site_settings (
  key        text primary key check (key ~ '^[a-z0-9_]{1,60}$'),
  value      text not null default '',
  updated_at timestamptz not null default now()
);

drop trigger if exists site_settings_touch on public.site_settings;
create trigger site_settings_touch before update on public.site_settings
  for each row execute function public.touch_updated_at();

create table if not exists public.page_seo (
  path        text primary key check (path ~ '^[a-z0-9-]{1,40}\.html$'),
  title       text not null default '',
  description text not null default '',
  updated_at  timestamptz not null default now()
);

drop trigger if exists page_seo_touch on public.page_seo;
create trigger page_seo_touch before update on public.page_seo
  for each row execute function public.touch_updated_at();

insert into public.site_settings (key, value) values
  ('announcement', 'Free delivery across India|Orders & payments coordinated by our WhatsApp concierge'),
  ('catalog_note', ''),
  ('checkout_mode', 'whatsapp')
on conflict (key) do nothing;

insert into public.page_seo (path, title, description) values
  ('index.html', 'Disom Baha — Bring nature home',
   'Bring home happy plants with Disom Baha. Shop thoughtful indoor plants, woven planters, and gardening essentials, delivered across India.'),
  ('product.html', 'Shop plants — Disom Baha',
   'Find your next leafy friend at Disom Baha, with free delivery across India.'),
  ('policies.html', 'Delivery & plant promise — Disom Baha',
   'Free delivery across India, PIN-code confirmation, and the Disom Baha 7-day plant replacement promise.'),
  ('journal.html', 'Plant care journal — Disom Baha',
   'Friendly plant care guides from Disom Baha: light, watering, and styling tips for every home.')
on conflict (path) do nothing;

-- ─── Analytics (daily counts only; no personal data, no IP addresses) ──────

create table if not exists public.page_views_daily (
  day      date not null,
  path     text not null,
  referrer text not null default '',
  views    integer not null default 0,
  primary key (day, path, referrer)
);

-- ─── Row-level security ────────────────────────────────────────────────────

alter table public.admin_users      enable row level security;
alter table public.products         enable row level security;
alter table public.orders           enable row level security;
alter table public.contact_messages enable row level security;
alter table public.posts            enable row level security;
alter table public.site_settings    enable row level security;
alter table public.page_seo         enable row level security;
alter table public.page_views_daily enable row level security;

drop policy if exists "Admins read admins" on public.admin_users;
create policy "Admins read admins" on public.admin_users
  for select to authenticated using (public.is_admin());

drop policy if exists "Anyone reads live products" on public.products;
create policy "Anyone reads live products" on public.products
  for select using (is_active or public.is_admin());
drop policy if exists "Admins manage products" on public.products;
create policy "Admins manage products" on public.products
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins read orders" on public.orders;
create policy "Admins read orders" on public.orders
  for select to authenticated using (public.is_admin());
drop policy if exists "Admins edit order notes" on public.orders;
create policy "Admins edit order notes" on public.orders
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Admins delete orders" on public.orders;
create policy "Admins delete orders" on public.orders
  for delete to authenticated using (public.is_admin());

drop policy if exists "Admins read messages" on public.contact_messages;
create policy "Admins read messages" on public.contact_messages
  for select to authenticated using (public.is_admin());
drop policy if exists "Admins update messages" on public.contact_messages;
create policy "Admins update messages" on public.contact_messages
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Admins delete messages" on public.contact_messages;
create policy "Admins delete messages" on public.contact_messages
  for delete to authenticated using (public.is_admin());

drop policy if exists "Anyone reads published posts" on public.posts;
create policy "Anyone reads published posts" on public.posts
  for select using (is_published or public.is_admin());
drop policy if exists "Admins manage posts" on public.posts;
create policy "Admins manage posts" on public.posts
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Anyone reads settings" on public.site_settings;
create policy "Anyone reads settings" on public.site_settings for select using (true);
drop policy if exists "Admins manage settings" on public.site_settings;
create policy "Admins manage settings" on public.site_settings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Anyone reads SEO" on public.page_seo;
create policy "Anyone reads SEO" on public.page_seo for select using (true);
drop policy if exists "Admins manage SEO" on public.page_seo;
create policy "Admins manage SEO" on public.page_seo
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins read analytics" on public.page_views_daily;
create policy "Admins read analytics" on public.page_views_daily
  for select to authenticated using (public.is_admin());

-- Order status and stock go through set_order_status, so admins may only edit
-- the note and tracking columns directly. Visitors get no table writes at all.
revoke insert, update, delete on public.orders from anon, authenticated;
grant update (admin_note, tracking) on public.orders to authenticated;
grant delete on public.orders to authenticated;
revoke insert, update, delete on public.contact_messages from anon, authenticated;
grant update (status) on public.contact_messages to authenticated;
grant delete on public.contact_messages to authenticated;
revoke insert, update, delete on public.admin_users from anon, authenticated;
revoke insert, update, delete on public.page_views_daily from anon, authenticated;
revoke all on public.customer_summary from anon;
grant select on public.customer_summary to authenticated;

-- ─── Visitor functions ─────────────────────────────────────────────────────

-- public.place_order(…) is defined in the "Stock holds, order events, reviews
-- and search" section at the end of this file.

create or replace function public.submit_contact_message(p_name text, p_contact text, p_message text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_name    text := btrim(coalesce(p_name, ''));
  v_contact text := btrim(coalesce(p_contact, ''));
  v_message text := btrim(coalesce(p_message, ''));
begin
  if char_length(v_name) not between 1 and 120
     or char_length(v_contact) not between 5 and 120
     or char_length(v_message) not between 1 and 2000 then
    raise exception 'Please fill in your name, phone or email, and a message';
  end if;
  if (select count(*) from public.contact_messages
      where lower(contact) = lower(v_contact) and created_at > now() - interval '1 hour') >= 3
     or (select count(*) from public.contact_messages where created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Too many messages right now. Please message us on WhatsApp.';
  end if;
  insert into public.contact_messages (name, contact, message) values (v_name, v_contact, v_message);
end $$;

create or replace function public.track_page_view(p_path text, p_referrer text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_ref text := lower(btrim(coalesce(p_referrer, '')));
begin
  if p_path is null or p_path !~ '^(index|policies|journal|product)(/[a-z0-9-]{1,80})?$' then
    return;
  end if;
  if v_ref !~ '^[a-z0-9.-]{0,100}$' then
    v_ref := 'other';
  end if;
  insert into public.page_views_daily as v (day, path, referrer, views)
  values ((now() at time zone 'Asia/Kolkata')::date, p_path, v_ref, 1)
  on conflict (day, path, referrer) do update set views = v.views + 1;
end $$;

-- Lets a customer see their order's progress with its reference and phone
-- number. Returns no address, phone or email.
-- public.track_order(…) is defined in the "Stock holds, order events, reviews
-- and search" section at the end of this file.

-- ─── Payment functions (called only by the 'shop' server function) ─────────

-- Marks a Razorpay order as paid. Safe to call more than once. Takes the
-- items off stock; if stock ran short, the order is kept for the admin with
-- a note instead of failing a payment the customer has already made.
-- public.mark_order_paid(…) is defined in the "Stock holds, order events, reviews
-- and search" section at the end of this file.

-- Records a failed or refunded Razorpay payment. A refund cancels the order
-- and puts its items back in stock.
create or replace function public.set_order_payment_state(p_razorpay_order_id text, p_payment_status text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_line  jsonb;
begin
  if p_payment_status not in ('failed', 'refunded') then
    raise exception 'Unsupported payment state %', p_payment_status;
  end if;
  select * into v_order from public.orders where razorpay_order_id = p_razorpay_order_id for update;
  if not found then
    raise exception 'Unknown payment order';
  end if;
  if p_payment_status = 'failed' then
    if v_order.payment_status = 'pending' then
      update public.orders set payment_status = 'failed' where id = v_order.id;
    end if;
  elsif v_order.payment_status <> 'refunded' then
    if v_order.stock_deducted then
      for v_line in select value from jsonb_array_elements(v_order.items) loop
        update public.products set stock = stock + (v_line ->> 'quantity')::integer
        where id = v_line ->> 'product_id' and stock is not null;
      end loop;
    end if;
    update public.orders set payment_status = 'refunded', status = 'cancelled', stock_deducted = false
    where id = v_order.id;
  end if;
  return jsonb_build_object('reference', v_order.reference);
end $$;

-- ─── Admin functions ───────────────────────────────────────────────────────

-- Changes an order's status. Stock is taken off when an order is first
-- confirmed (or moved straight to paid/shipped/delivered) and put back if it
-- is cancelled or reopened.
-- public.set_order_status(…) is defined in the "Stock holds, order events, reviews
-- and search" section at the end of this file.

create or replace function public.add_admin_by_email(p_email text)
returns void
language plpgsql security definer set search_path = public, auth
as $$
declare
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Not authorised';
  end if;
  select id into v_id from auth.users where lower(email) = lower(btrim(p_email));
  if v_id is null then
    raise exception 'No account uses that email yet. Create the user in Supabase → Authentication → Users first.';
  end if;
  insert into public.admin_users (user_id, email) values (v_id, lower(btrim(p_email)))
  on conflict (user_id) do nothing;
end $$;

create or replace function public.remove_admin(p_user_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Not authorised';
  end if;
  if (select count(*) from public.admin_users) <= 1 then
    raise exception 'You cannot remove the last admin';
  end if;
  delete from public.admin_users where user_id = p_user_id;
end $$;

revoke execute on function public.add_admin_by_email(text) from public, anon;
revoke execute on function public.remove_admin(uuid) from public, anon;
grant execute on function public.add_admin_by_email(text) to authenticated;
grant execute on function public.remove_admin(uuid) to authenticated;
grant execute on function public.submit_contact_message(text, text, text) to anon, authenticated;
grant execute on function public.track_page_view(text, text) to anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;
revoke execute on function public.set_order_payment_state(text, text) from public, anon, authenticated;
grant execute on function public.set_order_payment_state(text, text) to service_role;

-- ─── Customer chat (customers sign in with Google) ─────────────────────────
-- One conversation per signed-in customer. Customers can only read their own
-- conversation and can only post through chat_send; admins read and reply to
-- all of them. Messages are delivered live with Supabase Realtime.

create table if not exists public.chat_threads (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null unique references auth.users (id) on delete cascade,
  customer_name   text not null default '',
  customer_email  text not null default '',
  status          text not null default 'open' check (status in ('open', 'closed')),
  blocked         boolean not null default false,
  admin_unread    boolean not null default false,
  customer_unread boolean not null default false,
  last_sender     text not null default 'customer' check (last_sender in ('customer', 'admin')),
  last_message_at timestamptz not null default now(),
  created_at      timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id         uuid primary key default gen_random_uuid(),
  thread_id  uuid not null references public.chat_threads (id) on delete cascade,
  sender     text not null check (sender in ('customer', 'admin')),
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists chat_messages_thread_idx on public.chat_messages (thread_id, created_at);
create index if not exists chat_threads_last_message_idx on public.chat_threads (last_message_at desc);

alter table public.chat_threads  enable row level security;
alter table public.chat_messages enable row level security;

drop policy if exists "Customers read their conversation" on public.chat_threads;
create policy "Customers read their conversation" on public.chat_threads
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists "Admins update conversations" on public.chat_threads;
create policy "Admins update conversations" on public.chat_threads
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Admins delete conversations" on public.chat_threads;
create policy "Admins delete conversations" on public.chat_threads
  for delete to authenticated using (public.is_admin());

drop policy if exists "Customers read their messages" on public.chat_messages;
create policy "Customers read their messages" on public.chat_messages
  for select to authenticated using (
    public.is_admin()
    or exists (select 1 from public.chat_threads t where t.id = thread_id and t.user_id = auth.uid()));

revoke insert, update, delete on public.chat_messages from anon, authenticated;
revoke insert, update, delete on public.chat_threads from anon, authenticated;
revoke select on public.chat_threads, public.chat_messages from anon;
grant update (status, blocked, admin_unread) on public.chat_threads to authenticated;
grant delete on public.chat_threads to authenticated;

insert into public.site_settings (key, value) values ('chat_enabled', 'false') on conflict (key) do nothing;

-- A signed-in customer sends a message. Creates their conversation the first
-- time. notify_owner is true only for the first message the admin hasn't read.
create or replace function public.chat_send(p_body text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_body   text := btrim(coalesce(p_body, ''));
  v_email  text;
  v_meta   jsonb;
  v_thread public.chat_threads%rowtype;
  v_msg    public.chat_messages%rowtype;
  v_notify boolean;
begin
  if v_uid is null then
    raise exception 'Please sign in to chat';
  end if;
  if char_length(v_body) not between 1 and 2000 then
    raise exception 'Please write a message (up to 2000 characters)';
  end if;
  select email, coalesce(raw_user_meta_data, '{}'::jsonb) into v_email, v_meta from auth.users where id = v_uid;

  select * into v_thread from public.chat_threads where user_id = v_uid for update;
  if not found then
    insert into public.chat_threads (user_id, customer_name, customer_email)
    values (v_uid, left(coalesce(v_meta ->> 'full_name', v_meta ->> 'name', ''), 120), coalesce(v_email, ''))
    returning * into v_thread;
  end if;
  if v_thread.blocked then
    raise exception 'Chat isn''t available for this account. Please contact us on WhatsApp.';
  end if;
  if (select count(*) from public.chat_messages
      where thread_id = v_thread.id and sender = 'customer' and created_at > now() - interval '10 minutes') >= 20 then
    raise exception 'You''re sending messages very quickly. Please wait a few minutes.';
  end if;

  v_notify := not v_thread.admin_unread;
  insert into public.chat_messages (thread_id, sender, body) values (v_thread.id, 'customer', v_body)
  returning * into v_msg;
  update public.chat_threads set admin_unread = true, customer_unread = false, status = 'open',
    last_sender = 'customer', last_message_at = v_msg.created_at
  where id = v_thread.id;
  return jsonb_build_object('message', to_jsonb(v_msg), 'notify_owner', v_notify,
    'customer_name', v_thread.customer_name, 'customer_email', v_thread.customer_email);
end $$;

-- The customer has seen the admin's replies.
create or replace function public.chat_mark_read()
returns void
language sql security definer set search_path = public
as $$
  update public.chat_threads set customer_unread = false where user_id = auth.uid();
$$;

-- An admin replies. notify_customer is true only for the first reply the
-- customer hasn't read, so a burst of replies sends one email.
create or replace function public.admin_chat_reply(p_thread_id uuid, p_body text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_body   text := btrim(coalesce(p_body, ''));
  v_thread public.chat_threads%rowtype;
  v_msg    public.chat_messages%rowtype;
  v_notify boolean;
begin
  if not public.is_admin() then
    raise exception 'Not authorised';
  end if;
  if char_length(v_body) not between 1 and 2000 then
    raise exception 'Please write a reply (up to 2000 characters)';
  end if;
  select * into v_thread from public.chat_threads where id = p_thread_id for update;
  if not found then
    raise exception 'Conversation not found';
  end if;
  v_notify := not v_thread.customer_unread;
  insert into public.chat_messages (thread_id, sender, body) values (v_thread.id, 'admin', v_body)
  returning * into v_msg;
  update public.chat_threads set customer_unread = true, admin_unread = false,
    last_sender = 'admin', last_message_at = v_msg.created_at
  where id = v_thread.id;
  return jsonb_build_object('message', to_jsonb(v_msg), 'notify_customer', v_notify,
    'customer_name', v_thread.customer_name, 'customer_email', v_thread.customer_email);
end $$;

revoke execute on function public.chat_send(text) from public, anon;
revoke execute on function public.chat_mark_read() from public, anon;
revoke execute on function public.admin_chat_reply(uuid, text) from public, anon;
grant execute on function public.chat_send(text) to authenticated;
grant execute on function public.chat_mark_read() to authenticated;
grant execute on function public.admin_chat_reply(uuid, text) to authenticated;

-- Live updates for the chat box and the admin panel (Realtime respects the
-- row-level security above).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.chat_messages;
    exception when duplicate_object then null; end;
    begin
      alter publication supabase_realtime add table public.chat_threads;
    exception when duplicate_object then null; end;
  end if;
end $$;

-- ─── Image storage ─────────────────────────────────────────────────────────

insert into storage.buckets (id, name, public)
values ('site-images', 'site-images', true)
on conflict (id) do nothing;

drop policy if exists "Admins list site images" on storage.objects;
create policy "Admins list site images" on storage.objects
  for select to authenticated using (bucket_id = 'site-images' and public.is_admin());
drop policy if exists "Admins upload site images" on storage.objects;
create policy "Admins upload site images" on storage.objects
  for insert to authenticated with check (bucket_id = 'site-images' and public.is_admin());
drop policy if exists "Admins replace site images" on storage.objects;
create policy "Admins replace site images" on storage.objects
  for update to authenticated using (bucket_id = 'site-images' and public.is_admin());
drop policy if exists "Admins delete site images" on storage.objects;
create policy "Admins delete site images" on storage.objects
  for delete to authenticated using (bucket_id = 'site-images' and public.is_admin());

-- ═══ Stock holds, order events, reviews and search (November 2026) ═══════
--
-- The scheduled email job below calls this project's own server function URL;
-- change the address if you set the site up on a different Supabase project.

-- ─── Extensions ────────────────────────────────────────────────────────────

create extension if not exists pg_trgm with schema extensions;
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- ─── Stock holds ───────────────────────────────────────────────────────────
-- Stock is taken off as soon as an order is placed, so two people can never
-- buy the last plant. Unpaid online orders hold it for 30 minutes and
-- WhatsApp orders for 24 hours; after that release_expired_reservations()
-- puts it back. products.stock is therefore always "available to buy".

alter table public.orders add column if not exists reserved_until timestamptz;
create index if not exists orders_reserved_until_idx on public.orders (reserved_until)
  where reserved_until is not null;

-- A Razorpay payment can only ever be attached to one order.
create unique index if not exists orders_razorpay_payment_id_idx on public.orders (razorpay_payment_id)
  where razorpay_payment_id is not null;

create or replace function public.place_order(p_reference text, p_customer jsonb, p_items jsonb)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_name     text := btrim(coalesce(p_customer ->> 'name', ''));
  v_phone    text := btrim(coalesce(p_customer ->> 'phone', ''));
  v_address  text := btrim(coalesce(p_customer ->> 'address', ''));
  v_city     text := btrim(coalesce(p_customer ->> 'city', ''));
  v_state    text := btrim(coalesce(p_customer ->> 'state', ''));
  v_pincode  text := btrim(coalesce(p_customer ->> 'pincode', ''));
  v_payment  text := btrim(coalesce(p_customer ->> 'payment', ''));
  v_email    text := lower(btrim(coalesce(p_customer ->> 'email', '')));
  v_digits   text;
  v_item     jsonb;
  v_product  public.products%rowtype;
  v_qty      integer;
  v_size     text;
  v_color    text;
  v_extra    integer;
  v_unit     integer;
  v_lines    jsonb := '[]'::jsonb;
  v_subtotal integer := 0;
  v_taken    jsonb := '{}'::jsonb;
  v_left     integer;
begin
  if p_reference is null or p_reference !~ '^DBH-[0-9]{8}-[A-Z0-9]{1,8}$' then
    raise exception 'Invalid order reference';
  end if;
  v_digits := regexp_replace(v_phone, '\D', '', 'g');
  if char_length(v_name) not between 1 and 120
     or char_length(v_phone) > 30 or char_length(v_digits) not between 8 and 15
     or char_length(v_address) not between 1 and 300
     or char_length(v_city) not between 1 and 80
     or char_length(v_state) not between 1 and 80
     or v_pincode !~ '^[0-9]{6}$'
     or char_length(v_payment) > 60
     or (v_email <> '' and (char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')) then
    raise exception 'Please check your delivery details';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 30 then
    raise exception 'Your bag is empty or too large';
  end if;

  -- Basic flood protection.
  if (select count(*) from public.orders
      where phone_digits = v_digits and created_at > now() - interval '1 hour') >= 5
     or (select count(*) from public.orders where created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Too many order requests right now. Please message us on WhatsApp.';
  end if;

  -- Lines are handled in product order so that two checkouts lock the same
  -- products in the same order and can never deadlock.
  for v_item in select value from jsonb_array_elements(p_items)
                order by value ->> 'id', value ->> 'size', value ->> 'color' loop
    select * into v_product from public.products where id = v_item ->> 'id' and is_active for update;
    if not found then
      raise exception 'A product in your bag is no longer available';
    end if;

    v_qty := (v_item ->> 'quantity')::integer;
    if v_qty is null or v_qty not between 1 and 50 then
      raise exception 'Invalid quantity for %', v_product.name;
    end if;
    -- v_product.stock already reflects earlier lines of this bag (same plant,
    -- another size), because each line is taken off below.
    if v_product.stock is not null and v_qty > v_product.stock then
      -- Report what was available before this bag's earlier lines.
      v_left := v_product.stock + coalesce((v_taken ->> v_product.id)::integer, 0);
      if v_left = 0 then
        raise exception '% just sold out', v_product.name;
      end if;
      raise exception 'Only % of % left', v_left, v_product.name;
    end if;

    v_size := btrim(coalesce(v_item ->> 'size', ''));
    v_extra := 0;
    if jsonb_array_length(v_product.size_options) > 0 then
      select coalesce((opt ->> 'extra')::numeric, 0)::integer into v_extra
      from jsonb_array_elements(v_product.size_options) as opt
      where opt ->> 'label' = v_size
      limit 1;
      if not found then
        raise exception 'Unknown size for %', v_product.name;
      end if;
    end if;

    v_color := btrim(coalesce(v_item ->> 'color', ''));
    if cardinality(v_product.pot_colors) > 0 and not (v_color = any (v_product.pot_colors)) then
      raise exception 'Unknown pot colour for %', v_product.name;
    end if;

    update public.products set stock = stock - v_qty where id = v_product.id and stock is not null;
    v_taken := v_taken || jsonb_build_object(v_product.id, coalesce((v_taken ->> v_product.id)::integer, 0) + v_qty);

    v_unit := v_product.price + v_extra;
    v_subtotal := v_subtotal + v_unit * v_qty;
    v_lines := v_lines || jsonb_build_object(
      'product_id', v_product.id, 'name', v_product.name, 'size', v_size, 'color', v_color,
      'quantity', v_qty, 'unit_price', v_unit, 'line_total', v_unit * v_qty);
  end loop;

  insert into public.orders (reference, customer_name, phone, phone_digits, email, address, city, state,
                             pincode, payment_preference, items, subtotal, stock_deducted, reserved_until)
  values (p_reference, v_name, v_phone, v_digits, v_email, v_address, v_city, v_state,
          v_pincode, v_payment, v_lines, v_subtotal, true,
          now() + case when v_payment ilike 'online%' then interval '30 minutes' else interval '24 hours' end);
  return p_reference;
end $$;

-- Puts stock back for orders nobody paid for or confirmed in time. Runs every
-- five minutes (see the cron jobs at the end). Returns how many it released.
create or replace function public.release_expired_reservations()
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_line  jsonb;
  v_count integer := 0;
begin
  for v_order in
    select * from public.orders
    where stock_deducted and status = 'new' and payment_status in ('unpaid', 'pending', 'failed')
      and reserved_until < now()
    order by created_at
    for update skip locked
  loop
    for v_line in select value from jsonb_array_elements(v_order.items) order by value ->> 'product_id' loop
      update public.products set stock = stock + (v_line ->> 'quantity')::integer
      where id = v_line ->> 'product_id' and stock is not null;
    end loop;
    update public.orders set
      stock_deducted = false,
      reserved_until = null,
      admin_note = concat_ws(E'\n', nullif(admin_note, ''),
        format('Stock hold released %s: not paid or confirmed in time.', to_char(now() at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')))
    where id = v_order.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- Marks a Razorpay order as paid. Safe to call more than once. Stock is
-- normally already held; if the hold had expired, it is taken off again, and
-- if stock ran short the order is kept for the admin with a note instead of
-- failing a payment the customer has already made.
create or replace function public.mark_order_paid(p_razorpay_order_id text, p_payment_id text, p_amount_paise bigint)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_line  jsonb;
  v_left  integer;
  v_short text := '';
begin
  select * into v_order from public.orders where razorpay_order_id = p_razorpay_order_id for update;
  if not found then
    raise exception 'Unknown payment order';
  end if;
  if v_order.payment_status in ('paid', 'refunded') then
    return jsonb_build_object('reference', v_order.reference, 'newly_paid', false);
  end if;
  if p_amount_paise is distinct from v_order.subtotal::bigint * 100 then
    raise exception 'Paid amount does not match the order';
  end if;

  if not v_order.stock_deducted then
    for v_line in select value from jsonb_array_elements(v_order.items) order by value ->> 'product_id' loop
      select stock into v_left from public.products where id = v_line ->> 'product_id' for update;
      if v_left is not null and v_left < (v_line ->> 'quantity')::integer then
        v_short := v_short || format('%s (%s left); ', v_line ->> 'name', v_left);
      end if;
    end loop;
    if v_short = '' then
      for v_line in select value from jsonb_array_elements(v_order.items) order by value ->> 'product_id' loop
        update public.products set stock = stock - (v_line ->> 'quantity')::integer
        where id = v_line ->> 'product_id' and stock is not null;
      end loop;
    end if;
  end if;

  update public.orders set
    payment_status      = 'paid',
    razorpay_payment_id = p_payment_id,
    paid_at             = now(),
    reserved_until      = null,
    status              = case when status = 'new' then 'paid' else status end,
    stock_deducted      = stock_deducted or v_short = '',
    admin_note          = case when v_short = '' then admin_note
                          when admin_note = '' then 'Paid online, but stock was short: ' || v_short || 'restock or refund.'
                          else admin_note || E'\n' || 'Paid online, but stock was short: ' || v_short || 'restock or refund.' end
  where id = v_order.id;
  return jsonb_build_object('reference', v_order.reference, 'newly_paid', true, 'stock_ok', v_short = '');
end $$;

-- Changes an order's status. New orders already hold their stock; if the hold
-- expired, confirming takes the stock off again (or refuses if it ran out).
-- Cancelling or reopening puts the stock back.
create or replace function public.set_order_status(p_order_id uuid, p_status text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_line  jsonb;
  v_left  integer;
begin
  if not public.is_admin() then
    raise exception 'Not authorised';
  end if;
  if p_status not in ('new', 'confirmed', 'paid', 'shipped', 'delivered', 'cancelled') then
    raise exception 'Unknown status %', p_status;
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;

  if p_status in ('confirmed', 'paid', 'shipped', 'delivered') and not v_order.stock_deducted then
    for v_line in select value from jsonb_array_elements(v_order.items) order by value ->> 'product_id' loop
      select stock into v_left from public.products where id = v_line ->> 'product_id' for update;
      if v_left is not null and v_left < (v_line ->> 'quantity')::integer then
        raise exception 'Not enough stock for % (% left). Update the stock first.', v_line ->> 'name', v_left;
      end if;
      update public.products set stock = stock - (v_line ->> 'quantity')::integer
      where id = v_line ->> 'product_id' and stock is not null;
    end loop;
    update public.orders set stock_deducted = true where id = p_order_id;
  elsif p_status in ('new', 'cancelled') and v_order.stock_deducted then
    for v_line in select value from jsonb_array_elements(v_order.items) order by value ->> 'product_id' loop
      update public.products set stock = stock + (v_line ->> 'quantity')::integer
      where id = v_line ->> 'product_id' and stock is not null;
    end loop;
    update public.orders set stock_deducted = false where id = p_order_id;
  end if;

  -- Reopening an order does not start a new hold; confirm it to take stock off.
  update public.orders set status = p_status, reserved_until = null where id = p_order_id;
end $$;

-- ─── Order events and status emails ────────────────────────────────────────
-- Every status change is recorded. Changes the customer should hear about are
-- queued; the 'shop' server function's notify route sends them a minute later
-- (so the admin has time to add the courier tracking number).

create table if not exists public.order_events (
  id              bigint generated always as identity primary key,
  order_id        uuid not null references public.orders (id) on delete cascade,
  status          text not null,
  created_at      timestamptz not null default now(),
  notify_state    text not null default 'none'
                  check (notify_state in ('none', 'queued', 'sending', 'sent', 'skipped', 'failed')),
  notify_attempts integer not null default 0,
  claimed_at      timestamptz,
  notified_at     timestamptz
);
create index if not exists order_events_order_idx on public.order_events (order_id, id);
create index if not exists order_events_queue_idx on public.order_events (id)
  where notify_state in ('queued', 'sending');

create or replace function public.record_order_event()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.order_events (order_id, status) values (new.id, new.status);
  elsif new.status is distinct from old.status then
    insert into public.order_events (order_id, status, notify_state)
    values (new.id, new.status,
            case when new.status in ('confirmed', 'shipped', 'delivered', 'cancelled') and new.email <> ''
                 then 'queued' else 'none' end);
  end if;
  return null;
end $$;

drop trigger if exists orders_record_event on public.orders;
create trigger orders_record_event after insert or update of status on public.orders
  for each row execute function public.record_order_event();

-- One-time backfill for orders placed before events existed.
insert into public.order_events (order_id, status, created_at)
select o.id, 'new', o.created_at from public.orders o
where not exists (select 1 from public.order_events e where e.order_id = o.id);
insert into public.order_events (order_id, status, created_at)
select o.id, o.status, o.updated_at from public.orders o
where o.status <> 'new'
  and not exists (select 1 from public.order_events e where e.order_id = o.id and e.status = o.status);

-- Hands the server function a batch of emails to send. Superseded events
-- (e.g. "shipped" when the order is already "delivered") are skipped, and
-- sends that crashed part-way are retried up to three times.
create or replace function public.claim_order_notifications(p_limit integer default 20)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_result jsonb;
begin
  update public.order_events e set notify_state = 'skipped'
  where e.notify_state = 'queued'
    and exists (select 1 from public.order_events later
                where later.order_id = e.order_id and later.id > e.id and later.status <> 'new');

  update public.order_events set notify_state = case when notify_attempts >= 3 then 'failed' else 'queued' end
  where notify_state = 'sending' and claimed_at < now() - interval '10 minutes';

  with picked as (
    select e.id from public.order_events e
    where e.notify_state = 'queued' and e.created_at < now() - interval '1 minute'
    order by e.id
    limit greatest(1, least(coalesce(p_limit, 20), 50))
    for update skip locked
  ), claimed as (
    update public.order_events e
    set notify_state = 'sending', notify_attempts = e.notify_attempts + 1, claimed_at = now()
    from picked where e.id = picked.id
    returning e.id, e.order_id, e.status
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'event_id', c.id, 'status', c.status,
    'reference', o.reference, 'customer_name', o.customer_name, 'email', o.email,
    'tracking', o.tracking, 'items', o.items, 'subtotal', o.subtotal,
    'payment_status', o.payment_status) order by c.id), '[]'::jsonb)
  into v_result
  from claimed c join public.orders o on o.id = c.order_id;
  return v_result;
end $$;

create or replace function public.finish_order_notification(p_event_id bigint, p_sent boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  update public.order_events set
    notify_state = case when p_sent then 'sent' when notify_attempts >= 3 then 'failed' else 'queued' end,
    notified_at  = case when p_sent then now() else notified_at end
  where id = p_event_id and notify_state = 'sending';
end $$;

-- ─── Reviews ───────────────────────────────────────────────────────────────
-- Only someone who ordered a plant (order number + phone) can review it, once
-- it has shipped. Reviews show on the site after an admin approves them.

create table if not exists public.reviews (
  id          uuid primary key default gen_random_uuid(),
  product_id  text not null references public.products (id) on update cascade on delete cascade,
  order_id    uuid not null references public.orders (id) on delete cascade,
  author_name text not null check (char_length(author_name) between 1 and 60),
  city        text not null default '',
  rating      smallint not null check (rating between 1 and 5),
  body        text not null check (char_length(body) between 10 and 1000),
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (order_id, product_id)
);
create index if not exists reviews_product_idx on public.reviews (product_id, created_at desc) where status = 'approved';
create index if not exists reviews_status_idx on public.reviews (status, created_at desc);

drop trigger if exists reviews_touch on public.reviews;
create trigger reviews_touch before update on public.reviews
  for each row execute function public.touch_updated_at();

create or replace view public.product_ratings with (security_invoker = true) as
select product_id, round(avg(rating)::numeric, 1) as average_rating, count(*)::integer as review_count
from public.reviews
where status = 'approved'
group by product_id;

create or replace function public.submit_review(p_reference text, p_phone text, p_product_id text,
                                                p_rating integer, p_body text, p_name text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_order  public.orders%rowtype;
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_body   text := btrim(coalesce(p_body, ''));
  v_name   text := btrim(coalesce(p_name, ''));
  v_status text;
begin
  if char_length(v_digits) < 8 or p_reference is null then
    raise exception 'We couldn''t find that order';
  end if;
  select * into v_order from public.orders
  where reference = upper(btrim(p_reference)) and right(phone_digits, 10) = right(v_digits, 10);
  if not found then
    raise exception 'We couldn''t find that order';
  end if;
  if v_order.status not in ('shipped', 'delivered') then
    raise exception 'You can review your plants once your order has shipped';
  end if;
  if not exists (select 1 from jsonb_array_elements(v_order.items) l where l ->> 'product_id' = p_product_id) then
    raise exception 'That plant isn''t part of this order';
  end if;
  if p_rating is null or p_rating not between 1 and 5 then
    raise exception 'Please choose a rating from 1 to 5';
  end if;
  if char_length(v_body) not between 10 and 1000 then
    raise exception 'Please write between 10 and 1000 characters';
  end if;
  if v_name = '' then
    v_name := split_part(btrim(v_order.customer_name), ' ', 1);
  end if;
  if char_length(v_name) > 60 then
    raise exception 'Please use a shorter name';
  end if;

  select status into v_status from public.reviews where order_id = v_order.id and product_id = p_product_id;
  if v_status is not null and v_status <> 'pending' then
    raise exception 'You''ve already reviewed this plant. Thank you!';
  end if;

  insert into public.reviews (product_id, order_id, author_name, city, rating, body)
  values (p_product_id, v_order.id, v_name, v_order.city, p_rating, v_body)
  on conflict (order_id, product_id) do update
    set author_name = excluded.author_name, rating = excluded.rating, body = excluded.body;
  return jsonb_build_object('ok', true);
end $$;

-- ─── Order tracking (adds the timeline and which plants can be reviewed) ───

create or replace function public.track_order(p_reference text, p_phone text)
returns jsonb
language plpgsql
stable security definer set search_path = public
as $$
declare
  v_order  public.orders%rowtype;
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if char_length(v_digits) < 8 or p_reference is null then
    return null;
  end if;
  select * into v_order from public.orders
  where reference = upper(btrim(p_reference))
    and right(phone_digits, 10) = right(v_digits, 10)
    and payment_status <> 'pending';
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'reference', v_order.reference, 'status', v_order.status, 'payment_status', v_order.payment_status,
    'subtotal', v_order.subtotal, 'tracking', v_order.tracking, 'city', v_order.city,
    'created_at', v_order.created_at, 'paid_at', v_order.paid_at,
    'items', (select jsonb_agg(jsonb_build_object('product_id', l ->> 'product_id', 'name', l ->> 'name',
                                                  'size', l ->> 'size', 'color', l ->> 'color',
                                                  'quantity', (l ->> 'quantity')::integer, 'line_total', (l ->> 'line_total')::integer))
              from jsonb_array_elements(v_order.items) as l),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('status', e.status, 'at', e.created_at) order by e.id), '[]'::jsonb)
               from public.order_events e where e.order_id = v_order.id),
    'can_review', v_order.status in ('shipped', 'delivered'),
    'reviewed', (select coalesce(jsonb_agg(r.product_id), '[]'::jsonb)
                 from public.reviews r where r.order_id = v_order.id and r.status <> 'pending'));
end $$;

-- ─── Product search ────────────────────────────────────────────────────────
-- The storefront filters in the browser while the catalog is small. This is
-- the server-side search for when it grows past a few hundred plants.

create index if not exists products_search_idx on public.products
  using gin (to_tsvector('simple', name || ' ' || botanical || ' ' || tag || ' ' || description));
create index if not exists products_name_trgm_idx on public.products
  using gin ((name || ' ' || botanical) extensions.gin_trgm_ops);

create or replace function public.search_products(p_query text, p_limit integer default 24, p_offset integer default 0)
returns setof public.products
language sql stable security invoker set search_path = public, extensions
as $$
  select p.* from public.products p
  where p.is_active
    and (coalesce(btrim(p_query), '') = ''
         or to_tsvector('simple', p.name || ' ' || p.botanical || ' ' || p.tag || ' ' || p.description)
            @@ websearch_to_tsquery('simple', p_query)
         or p_query <% (p.name || ' ' || p.botanical)
         or (p.name || ' ' || p.botanical) ilike '%' || p_query || '%')
  order by
    ts_rank(to_tsvector('simple', p.name || ' ' || p.botanical || ' ' || p.tag || ' ' || p.description),
            websearch_to_tsquery('simple', coalesce(p_query, ''))) desc,
    word_similarity(coalesce(p_query, ''), p.name || ' ' || p.botanical) desc,
    p.sort_order, p.name
  limit least(greatest(coalesce(p_limit, 24), 1), 100) offset greatest(coalesce(p_offset, 0), 0);
$$;

-- ─── Security for the new tables and functions ─────────────────────────────

alter table public.order_events enable row level security;
alter table public.reviews      enable row level security;

drop policy if exists "Admins read order events" on public.order_events;
create policy "Admins read order events" on public.order_events
  for select to authenticated using (public.is_admin());
revoke insert, update, delete on public.order_events from anon, authenticated;

drop policy if exists "Anyone reads approved reviews" on public.reviews;
create policy "Anyone reads approved reviews" on public.reviews
  for select using (status = 'approved' or public.is_admin());
drop policy if exists "Admins moderate reviews" on public.reviews;
create policy "Admins moderate reviews" on public.reviews
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Admins delete reviews" on public.reviews;
create policy "Admins delete reviews" on public.reviews
  for delete to authenticated using (public.is_admin());
-- Visitors see reviews without the order they came from.
revoke all on public.reviews from anon;
grant select (id, product_id, author_name, city, rating, body, status, created_at) on public.reviews to anon;
revoke insert, update, delete on public.reviews from anon, authenticated;
grant update (status) on public.reviews to authenticated;
grant delete on public.reviews to authenticated;
grant select on public.product_ratings to anon, authenticated;

grant execute on function public.submit_review(text, text, text, integer, text, text) to anon, authenticated;
grant execute on function public.search_products(text, integer, integer) to anon, authenticated;
revoke execute on function public.release_expired_reservations() from public, anon, authenticated;
revoke execute on function public.claim_order_notifications(integer) from public, anon, authenticated;
revoke execute on function public.finish_order_notification(bigint, boolean) from public, anon, authenticated;
revoke execute on function public.record_order_event() from public, anon, authenticated;
grant execute on function public.claim_order_notifications(integer) to service_role;
grant execute on function public.finish_order_notification(bigint, boolean) to service_role;

-- ─── Scheduled jobs ────────────────────────────────────────────────────────

select cron.schedule('release-stock-holds', '*/5 * * * *', 'select public.release_expired_reservations()');
select cron.schedule('send-order-emails', '*/2 * * * *', $job$
  select net.http_post(
    url := 'https://prpnlxxplddmarxnugsw.supabase.co/functions/v1/shop/notify',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 30000)
$job$);

-- Access to the order functions defined above.
revoke execute on function public.set_order_status(uuid, text) from public, anon;
grant execute on function public.set_order_status(uuid, text) to authenticated;
grant execute on function public.place_order(text, jsonb, jsonb) to anon, authenticated;
grant execute on function public.track_order(text, text) to anon, authenticated;
revoke execute on function public.mark_order_paid(text, text, bigint) from public, anon, authenticated;
grant execute on function public.mark_order_paid(text, text, bigint) to service_role;

-- ═══ Homepage hero slider, featured plants, upload limits (November 2026) ═══

-- ─── Hero slider ───────────────────────────────────────────────────────────
-- Each slide keeps the admin's working copy in `draft` and what visitors see
-- in `published`. Saving a draft never changes the live homepage; publishing
-- copies draft → published. Visitors read published, active slides only,
-- through get_hero_slides(); the table itself is admin-only.

create table if not exists public.hero_slides (
  id           uuid primary key default gen_random_uuid(),
  draft        jsonb not null default '{}'::jsonb,
  published    jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  published_at timestamptz
);

-- Checks every field of a slide. Returns the slide unchanged or raises.
create or replace function public.check_hero_slide(p jsonb)
returns jsonb
language plpgsql immutable set search_path = public
as $$
declare
  v_key   text;
  v_text  text;
  v_num   numeric;
  v_link  constant text := '^(https://[^\s"''<>]+|#[A-Za-z0-9_-]*|[a-z0-9-]+\.html([?#][^\s"''<>]*)?|\?[^\s"''<>]*)$';
  v_image constant text := '^(https://[^\s"''()<>]+|assets/[A-Za-z0-9_./-]+)$';
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'A slide must be an object';
  end if;
  if char_length(btrim(coalesce(p ->> 'plant_name', ''))) not between 1 and 80 then
    raise exception 'Please give the slide a plant name (up to 80 characters)';
  end if;
  foreach v_key in array array['botanical_name', 'common_name', 'image_alt', 'headline', 'description',
                                'shop_text', 'explore_text', 'shop_url', 'explore_url', 'image', 'image_mobile'] loop
    if p ? v_key and jsonb_typeof(p -> v_key) not in ('string', 'null') then
      raise exception 'Slide field % must be text', v_key;
    end if;
  end loop;
  if char_length(coalesce(p ->> 'botanical_name', '')) > 80 or char_length(coalesce(p ->> 'common_name', '')) > 80 then
    raise exception 'Plant names can be up to 80 characters';
  end if;
  if char_length(coalesce(p ->> 'headline', '')) > 200 then raise exception 'The headline can be up to 200 characters'; end if;
  if char_length(coalesce(p ->> 'description', '')) > 400 then raise exception 'The description can be up to 400 characters'; end if;
  if char_length(coalesce(p ->> 'image_alt', '')) > 160 then raise exception 'The image description can be up to 160 characters'; end if;
  if char_length(coalesce(p ->> 'shop_text', '')) > 40 or char_length(coalesce(p ->> 'explore_text', '')) > 40 then
    raise exception 'Button text can be up to 40 characters';
  end if;
  foreach v_key in array array['shop_url', 'explore_url'] loop
    v_text := coalesce(p ->> v_key, '');
    if v_text <> '' and (char_length(v_text) > 300 or v_text !~ v_link) then
      raise exception 'Button links must start with https://, #, or be a page like index.html#shop';
    end if;
  end loop;
  foreach v_key in array array['image', 'image_mobile'] loop
    v_text := coalesce(p ->> v_key, '');
    if v_text <> '' and (char_length(v_text) > 500 or v_text !~ v_image) then
      raise exception 'Images must be uploaded, or be an https:// address';
    end if;
  end loop;
  if coalesce(p ->> 'emphasis', 'green-italic') not in ('green-italic', 'green', 'italic') then
    raise exception 'Unknown headline style';
  end if;
  -- Numbers: [field, lowest, highest]
  for v_key, v_text in select * from (values
      ('x', '0,100'), ('y', '0,100'), ('width', '20,100'), ('scale', '50,200'), ('rotation', '-45,45'),
      ('m_x', '0,100'), ('m_y', '0,100'), ('m_width', '30,140'), ('m_scale', '50,200'),
      ('duration', '3,30'), ('order', '0,999')) as t(k, r) loop
    if p ? v_key and jsonb_typeof(p -> v_key) <> 'null' then
      if jsonb_typeof(p -> v_key) <> 'number' then raise exception 'Slide field % must be a number', v_key; end if;
      v_num := (p ->> v_key)::numeric;
      if v_num < split_part(v_text, ',', 1)::numeric or v_num > split_part(v_text, ',', 2)::numeric then
        raise exception 'Slide field % must be between % and %', v_key, split_part(v_text, ',', 1), split_part(v_text, ',', 2);
      end if;
    end if;
  end loop;
  foreach v_key in array array['active', 'foreground', 'fade'] loop
    if p ? v_key and jsonb_typeof(p -> v_key) <> 'boolean' then
      raise exception 'Slide field % must be on or off', v_key;
    end if;
  end loop;
  return p;
end $$;

create or replace function public.hero_slides_before_write()
returns trigger
language plpgsql set search_path = public
as $$
begin
  perform public.check_hero_slide(new.draft);
  if new.published is not null then perform public.check_hero_slide(new.published); end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists hero_slides_check on public.hero_slides;
create trigger hero_slides_check before insert or update on public.hero_slides
  for each row execute function public.hero_slides_before_write();

-- What visitors see: published, active slides in their saved order.
create or replace function public.get_hero_slides()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(s.published || jsonb_build_object('id', s.id)
           order by coalesce((s.published ->> 'order')::numeric, 0), s.created_at), '[]'::jsonb)
  from public.hero_slides s
  where s.published is not null
    and coalesce((s.published ->> 'active')::boolean, true);
$$;

create or replace function public.publish_hero_slide(p_id uuid)
returns timestamptz
language plpgsql security definer set search_path = public
as $$
declare v_at timestamptz := now();
begin
  if not public.is_admin() then raise exception 'Not authorised'; end if;
  update public.hero_slides set published = draft, published_at = v_at where id = p_id;
  if not found then raise exception 'Slide not found'; end if;
  return v_at;
end $$;

create or replace function public.publish_all_hero_slides()
returns integer
language plpgsql security definer set search_path = public
as $$
declare v_count integer;
begin
  if not public.is_admin() then raise exception 'Not authorised'; end if;
  update public.hero_slides set published = draft, published_at = now()
  where published is distinct from draft;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

alter table public.hero_slides enable row level security;
drop policy if exists "Admins manage hero slides" on public.hero_slides;
create policy "Admins manage hero slides" on public.hero_slides
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.hero_slides from anon;
grant select, insert, update, delete on public.hero_slides to authenticated;

revoke execute on function public.publish_hero_slide(uuid) from public, anon;
revoke execute on function public.publish_all_hero_slides() from public, anon;
grant execute on function public.publish_hero_slide(uuid) to authenticated;
grant execute on function public.publish_all_hero_slides() to authenticated;
grant execute on function public.get_hero_slides() to anon, authenticated;
revoke execute on function public.hero_slides_before_write() from public, anon, authenticated;

-- The first three slides (only when the table is empty).
insert into public.hero_slides (draft, published, published_at)
select d, d, now() from (values
  (jsonb_build_object(
    'plant_name', 'Petrea volubilis', 'botanical_name', 'Petrea volubilis', 'common_name', 'Queen''s Wreath',
    'image', 'assets/hero/petrea-volubilis.webp', 'image_mobile', 'assets/hero/petrea-volubilis-mobile.webp',
    'image_alt', 'Cascading purple Petrea volubilis flowers',
    'headline', E'Bring a little\n*green* into your life.', 'emphasis', 'green-italic',
    'description', 'Thoughtfully grown plants for slower mornings, brighter corners, and happier homes.',
    'shop_text', 'Shop Plants', 'shop_url', '#shop', 'explore_text', 'Explore Collections', 'explore_url', '#categories',
    'x', 67, 'y', 55, 'width', 36, 'scale', 100, 'rotation', 0,
    'm_x', 50, 'm_y', 52, 'm_width', 100, 'm_scale', 100,
    'foreground', true, 'fade', false, 'duration', null, 'order', 1, 'active', true)),
  (jsonb_build_object(
    'plant_name', 'Bougainvillea', 'botanical_name', 'Bougainvillea glabra', 'common_name', 'Bougainvillea',
    'image', 'assets/hero/bougainvillea-glabra.webp', 'image_mobile', 'assets/hero/bougainvillea-glabra-mobile.webp',
    'image_alt', 'A flowering branch of magenta Bougainvillea glabra',
    'headline', E'Bring a little\n*green* into your life.', 'emphasis', 'green-italic',
    'description', 'Thoughtfully grown plants for slower mornings, brighter corners, and happier homes.',
    'shop_text', 'Shop Plants', 'shop_url', '#shop', 'explore_text', 'Explore Collections', 'explore_url', '#categories',
    'x', 79, 'y', 42, 'width', 46, 'scale', 100, 'rotation', 0,
    'm_x', 58, 'm_y', 48, 'm_width', 112, 'm_scale', 100,
    'foreground', true, 'fade', false, 'duration', null, 'order', 2, 'active', true)),
  (jsonb_build_object(
    'plant_name', 'Monstera deliciosa', 'botanical_name', 'Monstera deliciosa', 'common_name', 'Swiss Cheese Plant',
    'image', 'assets/hero/monstera-deliciosa.webp', 'image_mobile', 'assets/hero/monstera-deliciosa-mobile.webp',
    'image_alt', 'Glossy split leaves of a Monstera deliciosa',
    'headline', E'Bring a little\n*green* into your life.', 'emphasis', 'green-italic',
    'description', 'Thoughtfully grown plants for slower mornings, brighter corners, and happier homes.',
    'shop_text', 'Shop Plants', 'shop_url', '#shop', 'explore_text', 'Explore Collections', 'explore_url', '#categories',
    'x', 82, 'y', 50, 'width', 37, 'scale', 100, 'rotation', 0,
    'm_x', 62, 'm_y', 50, 'm_width', 96, 'm_scale', 100,
    'foreground', true, 'fade', false, 'duration', null, 'order', 3, 'active', true))
) as seed(d)
where not exists (select 1 from public.hero_slides);

-- ─── Featured plants ───────────────────────────────────────────────────────
-- Featured plants are listed first in "The bestsellers", in featured_order.

alter table public.products add column if not exists is_featured boolean not null default false;
alter table public.products add column if not exists featured_order integer not null default 0;

-- ─── Image uploads ─────────────────────────────────────────────────────────
-- Only real image formats, up to 10 MB each, in the public image store.

update storage.buckets
set file_size_limit = 10485760, allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp']
where id = 'site-images';

-- ─── Homepage publish history ─────────────────────────────────────────────
create table if not exists public.homepage_versions (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  created_by text not null default '',
  reason     text not null default '',
  live_hash  text not null,
  snapshot   jsonb not null
);

create index if not exists homepage_versions_created_idx on public.homepage_versions (created_at desc);

alter table public.homepage_versions enable row level security;
drop policy if exists "Admins read homepage versions" on public.homepage_versions;
create policy "Admins read homepage versions" on public.homepage_versions
  for select to authenticated using (public.is_admin());
revoke all on public.homepage_versions from anon, authenticated;
grant select on public.homepage_versions to authenticated;

-- Settings that switch shop features on or off; never part of a version.
create or replace function public.homepage_excluded_setting(p_key text)
returns boolean
language sql immutable set search_path = public
as $$ select p_key in ('checkout_mode', 'chat_enabled'); $$;

-- The current homepage as one JSON document (the backup file format).
create or replace function public.homepage_current_snapshot()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'format', 'disom-baha-homepage-backup',
    'version', 1,
    'taken_at', now(),
    'slides', (select coalesce(jsonb_agg(jsonb_build_object(
                  'id', s.id, 'draft', s.draft, 'published', s.published,
                  'created_at', s.created_at, 'published_at', s.published_at) order by s.created_at, s.id), '[]'::jsonb)
               from public.hero_slides s),
    'settings', (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
                 from public.site_settings where not public.homepage_excluded_setting(key)),
    'featured', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'is_featured', is_featured, 'featured_order', featured_order) order by id), '[]'::jsonb)
                 from public.products));
$$;

-- What visitors can see (published slides only; drafts never count), used
-- to tell whether anything live has changed.
create or replace function public.homepage_live_hash(p_snapshot jsonb)
returns text
language sql immutable set search_path = public
as $$
  select md5(jsonb_build_object(
    'slides', (select coalesce(jsonb_agg(jsonb_build_object('id', e ->> 'id', 'published', e -> 'published') order by e ->> 'id'), '[]'::jsonb)
               from jsonb_array_elements(coalesce(p_snapshot -> 'slides', '[]'::jsonb)) e
               where jsonb_typeof(e -> 'published') = 'object'),
    'settings', coalesce(p_snapshot -> 'settings', '{}'::jsonb),
    'featured', coalesce(p_snapshot -> 'featured', '[]'::jsonb))::text);
$$;

-- Saves a version if something live changed. Merges with the newest version
-- when that one is under two minutes old and was saved automatically.
create or replace function public.homepage_save_version(p_reason text default 'Homepage updated')
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  v_snapshot jsonb := public.homepage_current_snapshot();
  v_hash     text := public.homepage_live_hash(v_snapshot);
  v_latest   public.homepage_versions%rowtype;
  v_by       text := coalesce((select email from auth.users where id = auth.uid()), '');
  v_id       bigint;
begin
  select * into v_latest from public.homepage_versions order by id desc limit 1;
  if found and v_latest.live_hash = v_hash then
    return v_latest.id;
  end if;
  if found and v_latest.created_at > now() - interval '2 minutes'
     and v_latest.reason = p_reason and v_latest.created_by = v_by
     and (select count(*) from public.homepage_versions) > 1 then
    update public.homepage_versions set snapshot = v_snapshot, live_hash = v_hash, created_at = now()
    where id = v_latest.id;
    return v_latest.id;
  end if;
  insert into public.homepage_versions (created_by, reason, live_hash, snapshot)
  values (v_by, left(coalesce(p_reason, ''), 120), v_hash, v_snapshot)
  returning id into v_id;
  delete from public.homepage_versions
  where id not in (select id from public.homepage_versions order by id desc limit 20);
  return v_id;
end $$;

-- Saves versions automatically after live changes. Skipped while a restore
-- runs (the restore saves its own version at the end).
create or replace function public.homepage_after_change()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(current_setting('disombaha.restoring', true), '') = 'on' then
    return null;
  end if;
  perform public.homepage_save_version(tg_argv[0]);
  return null;
end $$;

drop trigger if exists homepage_version_slides on public.hero_slides;
create trigger homepage_version_slides after insert or update or delete on public.hero_slides
  for each statement execute function public.homepage_after_change('Slides changed');
drop trigger if exists homepage_version_settings on public.site_settings;
create trigger homepage_version_settings after insert or update or delete on public.site_settings
  for each statement execute function public.homepage_after_change('Website text changed');
drop trigger if exists homepage_version_featured on public.products;
create trigger homepage_version_featured after update of is_featured, featured_order on public.products
  for each statement execute function public.homepage_after_change('Featured plants changed');

-- Puts the homepage back to a version or a backup file. Slides that are not
-- in it are removed, its slides and website text are written back (every
-- slide is checked by check_hero_slide), and featured choices are applied to
-- products that still exist. The state before the restore is saved first.
create or replace function public.homepage_restore(p_snapshot jsonb, p_label text default 'a backup file')
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  v_slide jsonb;
  v_ids   uuid[];
  v_key   text;
  v_value jsonb;
  v_item  jsonb;
begin
  if not public.is_admin() then
    raise exception 'Not authorised';
  end if;
  if jsonb_typeof(p_snapshot) is distinct from 'object' or p_snapshot ->> 'format' is distinct from 'disom-baha-homepage-backup'
     or jsonb_typeof(p_snapshot -> 'slides') is distinct from 'array' or jsonb_typeof(p_snapshot -> 'settings') is distinct from 'object' then
    raise exception 'This is not a Disom Baha homepage backup';
  end if;
  if jsonb_array_length(p_snapshot -> 'slides') > 50 then
    raise exception 'A backup can hold at most 50 slides';
  end if;

  perform public.homepage_save_version('Before restoring ' || left(coalesce(p_label, ''), 80));
  perform set_config('disombaha.restoring', 'on', true);

  select coalesce(array_agg((e ->> 'id')::uuid), '{}') into v_ids
  from jsonb_array_elements(p_snapshot -> 'slides') e;
  delete from public.hero_slides where not (id = any (v_ids));
  for v_slide in select value from jsonb_array_elements(p_snapshot -> 'slides') loop
    insert into public.hero_slides (id, draft, published, created_at, published_at)
    values ((v_slide ->> 'id')::uuid, v_slide -> 'draft',
            case when jsonb_typeof(v_slide -> 'published') = 'object' then v_slide -> 'published' end,
            coalesce((v_slide ->> 'created_at')::timestamptz, now()), (v_slide ->> 'published_at')::timestamptz)
    on conflict (id) do update set draft = excluded.draft, published = excluded.published,
      published_at = excluded.published_at;
  end loop;

  delete from public.site_settings
  where not public.homepage_excluded_setting(key) and not (p_snapshot -> 'settings' ? key);
  for v_key, v_value in select key, value from jsonb_each(p_snapshot -> 'settings') loop
    if not public.homepage_excluded_setting(v_key) then
      if jsonb_typeof(v_value) <> 'string' then
        raise exception 'Setting % in the backup is not text', v_key;
      end if;
      insert into public.site_settings (key, value) values (v_key, v_value #>> '{}')
      on conflict (key) do update set value = excluded.value;
    end if;
  end loop;

  for v_item in select value from jsonb_array_elements(coalesce(p_snapshot -> 'featured', '[]'::jsonb)) loop
    update public.products
    set is_featured = coalesce((v_item ->> 'is_featured')::boolean, false),
        featured_order = coalesce((v_item ->> 'featured_order')::integer, 0)
    where id = v_item ->> 'id';
  end loop;

  perform set_config('disombaha.restoring', 'off', true);
  return public.homepage_save_version('Restored ' || left(coalesce(p_label, ''), 80));
end $$;

-- Restores a saved version by its number.
create or replace function public.homepage_restore_version(p_id bigint)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  v_snapshot jsonb;
  v_at       timestamptz;
begin
  if not public.is_admin() then
    raise exception 'Not authorised';
  end if;
  select snapshot, created_at into v_snapshot, v_at from public.homepage_versions where id = p_id;
  if not found then
    raise exception 'That version no longer exists';
  end if;
  return public.homepage_restore(v_snapshot, 'version #' || p_id || ' (' || to_char(v_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI') || ')');
end $$;

-- The current homepage, for the "Download backup" button.
create or replace function public.homepage_export()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Not authorised';
  end if;
  return public.homepage_current_snapshot();
end $$;

revoke execute on function public.homepage_current_snapshot() from public, anon, authenticated;
revoke execute on function public.homepage_save_version(text) from public, anon, authenticated;
revoke execute on function public.homepage_after_change() from public, anon, authenticated;
revoke execute on function public.homepage_restore(jsonb, text) from public, anon;
revoke execute on function public.homepage_restore_version(bigint) from public, anon;
revoke execute on function public.homepage_export() from public, anon;
grant execute on function public.homepage_restore(jsonb, text) to authenticated;
grant execute on function public.homepage_restore_version(bigint) to authenticated;
grant execute on function public.homepage_export() to authenticated;

-- ═══ CMS core: pages, globals, reusable sections, versions, audit log (November 2026) ═══
-- Same as supabase/upgrade-2026-11-cms-core.sql; tests in supabase/tests/.

-- ─── Validation ────────────────────────────────────────────────────────────

-- A link someone can click or an image address. Same rules as the homepage
-- admin, plus site paths (/about/), mail and phone links.
create or replace function public.cms_safe_link(p_value text)
returns boolean language sql immutable set search_path = '' as $$
  select p_value = ''
      or p_value ~ '^https://[^\s"''<>]+$'
      or p_value ~ '^/[A-Za-z0-9/_.~%-]*([?#][^\s"''<>]*)?$'
      or p_value ~ '^#[A-Za-z0-9_-]*$'
      or p_value ~ '^[a-z0-9-]+\.html([?#][^\s"''<>]*)?$'
      or p_value ~ '^\?[^\s"''<>]*$'
      or p_value ~ '^assets/[A-Za-z0-9._/-]+$'
      or p_value ~ '^mailto:[^\s"''<>]+@[^\s"''<>]+$'
      or p_value ~ '^tel:\+?[0-9 -]{3,20}$';
$$;

-- Any value inside props / seo / globals: objects, arrays, text, numbers.
-- Values under link-like keys must be safe links; script-like text is refused.
create or replace function public.cms_check_values(p_value jsonb, p_key text, p_path text, p_depth integer)
returns void language plpgsql immutable set search_path = '' as $$
declare
  k text;
  v jsonb;
  s text;
begin
  if p_depth > 8 then
    raise exception 'CMS: % is nested too deeply', p_path using errcode = '22023';
  end if;
  case jsonb_typeof(p_value)
    when 'object' then
      for k, v in select key, value from jsonb_each(p_value) loop
        if k !~ '^[A-Za-z][A-Za-z0-9_-]{0,59}$' then
          raise exception 'CMS: % has an invalid field name', p_path using errcode = '22023';
        end if;
        perform public.cms_check_values(v, k, p_path || '.' || k, p_depth + 1);
      end loop;
    when 'array' then
      if jsonb_array_length(p_value) > 500 then
        raise exception 'CMS: % has too many items', p_path using errcode = '22023';
      end if;
      for v in select value from jsonb_array_elements(p_value) loop
        perform public.cms_check_values(v, p_key, p_path || '[]', p_depth + 1);
      end loop;
    when 'string' then
      s := p_value #>> '{}';
      if char_length(s) > 20000 then
        raise exception 'CMS: % is too long', p_path using errcode = '22023';
      end if;
      if s ~* '<\s*/?\s*(script|iframe|object|embed|style)\y' or s ~* 'javascript:' then
        raise exception 'CMS: % contains code, which is not allowed', p_path using errcode = '22023';
      end if;
      if lower(coalesce(p_key, '')) ~ '(href|url|link|src|image)$' and not public.cms_safe_link(s) then
        raise exception 'CMS: % is not a safe link (use https://, /path, #anchor, mailto: or tel:)', p_path using errcode = '22023';
      end if;
    else
      null; -- numbers, booleans and null are fine
  end case;
end $$;

-- One component in a page: {type, id, props?, style?, children?, ref?, ...}.
create or replace function public.cms_check_node(p_node jsonb, p_depth integer, p_path text)
returns void language plpgsql immutable set search_path = '' as $$
declare
  k text;
  dev text;
  props jsonb;
  val jsonb;
  s text;
begin
  if jsonb_typeof(p_node) is distinct from 'object' then
    raise exception 'CMS: % must be an object', p_path using errcode = '22023';
  end if;
  if p_depth > 8 then
    raise exception 'CMS: % is nested too deeply', p_path using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_node) loop
    if k not in ('type', 'id', 'v', 'name', 'props', 'style', 'children', 'ref', 'hidden', 'locked') then
      raise exception 'CMS: % has an unknown field "%"', p_path, k using errcode = '22023';
    end if;
  end loop;
  if coalesce(p_node->>'type', '') !~ '^[a-z][a-z0-9-]{0,39}$' then
    raise exception 'CMS: % has a missing or invalid type', p_path using errcode = '22023';
  end if;
  if coalesce(p_node->>'id', '') !~ '^[A-Za-z0-9_-]{1,40}$' then
    raise exception 'CMS: % has a missing or invalid id', p_path using errcode = '22023';
  end if;
  if p_node ? 'v' and jsonb_typeof(p_node->'v') is distinct from 'number' then
    raise exception 'CMS: % has an invalid component version', p_path using errcode = '22023';
  end if;
  if p_node ? 'name' and (jsonb_typeof(p_node->'name') is distinct from 'string' or char_length(p_node->>'name') > 80) then
    raise exception 'CMS: % has an invalid name', p_path using errcode = '22023';
  end if;
  if p_node ? 'hidden' and jsonb_typeof(p_node->'hidden') is distinct from 'boolean'
     or p_node ? 'locked' and jsonb_typeof(p_node->'locked') is distinct from 'boolean' then
    raise exception 'CMS: % has an invalid hidden/locked value', p_path using errcode = '22023';
  end if;
  if p_node ? 'ref' and coalesce(p_node->>'ref', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'CMS: % has an invalid reusable section reference', p_path using errcode = '22023';
  end if;
  if p_node ? 'props' then
    if jsonb_typeof(p_node->'props') is distinct from 'object' then
      raise exception 'CMS: %.props must be an object', p_path using errcode = '22023';
    end if;
    perform public.cms_check_values(p_node->'props', null, p_path || '.props', 0);
  end if;
  -- Style: {desktop|tablet|mobile: {property: value}} with plain values only.
  if p_node ? 'style' then
    if jsonb_typeof(p_node->'style') is distinct from 'object' then
      raise exception 'CMS: %.style must be an object', p_path using errcode = '22023';
    end if;
    for dev, props in select key, value from jsonb_each(p_node->'style') loop
      if dev not in ('desktop', 'tablet', 'mobile') then
        raise exception 'CMS: %.style.% is not a device (desktop, tablet, mobile)', p_path, dev using errcode = '22023';
      end if;
      if jsonb_typeof(props) is distinct from 'object' then
        raise exception 'CMS: %.style.% must be an object', p_path, dev using errcode = '22023';
      end if;
      for k, val in select key, value from jsonb_each(props) loop
        if k !~ '^[a-zA-Z]{1,40}$' then
          raise exception 'CMS: %.style.% has an invalid property', p_path, dev using errcode = '22023';
        end if;
        if jsonb_typeof(val) not in ('string', 'number', 'boolean', 'null') then
          raise exception 'CMS: %.style.%.% must be a plain value', p_path, dev, k using errcode = '22023';
        end if;
        s := val #>> '{}';
        if jsonb_typeof(val) = 'string'
           and (s !~ '^[A-Za-z0-9 #%.,()/+-]{0,80}$' or s ~* '(url|expression|image-set|attr|var)\s*\(') then
          raise exception 'CMS: %.style.%.% has an unsafe value', p_path, dev, k using errcode = '22023';
        end if;
      end loop;
    end loop;
  end if;
  if p_node ? 'children' then
    if jsonb_typeof(p_node->'children') is distinct from 'array' or jsonb_array_length(p_node->'children') > 100 then
      raise exception 'CMS: %.children must be a list of at most 100 items', p_path using errcode = '22023';
    end if;
    for val in select value from jsonb_array_elements(p_node->'children') loop
      perform public.cms_check_node(val, p_depth + 1, p_path || '.' || (p_node->>'id'));
    end loop;
  end if;
end $$;

-- A whole page document: {v: 1, title?, seo?, settings?, sections: [...]}.
create or replace function public.cms_validate_doc(p_doc jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare
  k text;
  node jsonb;
  ids text[] := '{}';
begin
  if jsonb_typeof(p_doc) is distinct from 'object' then
    raise exception 'CMS: a page must be an object' using errcode = '22023';
  end if;
  if octet_length(p_doc::text) > 600000 then
    raise exception 'CMS: the page is too large (over 600 KB)' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_doc) loop
    if k not in ('v', 'title', 'seo', 'settings', 'sections') then
      raise exception 'CMS: the page has an unknown field "%"', k using errcode = '22023';
    end if;
  end loop;
  if (p_doc->>'v') is distinct from '1' then
    raise exception 'CMS: unsupported page format version (expected v: 1)' using errcode = '22023';
  end if;
  if p_doc ? 'title' and (jsonb_typeof(p_doc->'title') is distinct from 'string' or char_length(p_doc->>'title') > 160) then
    raise exception 'CMS: the page title must be text of at most 160 characters' using errcode = '22023';
  end if;
  if p_doc ? 'seo' then
    if jsonb_typeof(p_doc->'seo') is distinct from 'object' then
      raise exception 'CMS: seo must be an object' using errcode = '22023';
    end if;
    perform public.cms_check_values(p_doc->'seo', null, 'seo', 0);
  end if;
  if p_doc ? 'settings' then
    if jsonb_typeof(p_doc->'settings') is distinct from 'object' then
      raise exception 'CMS: settings must be an object' using errcode = '22023';
    end if;
    perform public.cms_check_values(p_doc->'settings', null, 'settings', 0);
  end if;
  if jsonb_typeof(p_doc->'sections') is distinct from 'array' then
    raise exception 'CMS: the page needs a sections list' using errcode = '22023';
  end if;
  if jsonb_array_length(p_doc->'sections') > 200 then
    raise exception 'CMS: a page can hold at most 200 sections' using errcode = '22023';
  end if;
  for node in select value from jsonb_array_elements(p_doc->'sections') loop
    perform public.cms_check_node(node, 1, 'section');
    if (node->>'id') = any(ids) then
      raise exception 'CMS: two sections share the id "%"', node->>'id' using errcode = '22023';
    end if;
    ids := ids || (node->>'id');
  end loop;
end $$;

-- Page addresses: lowercase words separated by - and /, e.g. about or
-- plant-care/watering. Names used by the site's own files and by other
-- content types are reserved.
create or replace function public.cms_check_slug(p_slug text)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*){0,3}$' or char_length(p_slug) > 120 then
    raise exception 'CMS: the address "%" must be lowercase words joined by - (and / for sub-pages)', p_slug using errcode = '22023';
  end if;
  if split_part(p_slug, '/', 1) in ('admin', 'assets', 'supabase', 'shared', 'docs', 'api', 'index', 'page',
       'product', 'products', 'plants', 'journal', 'blog', 'policies', 'track', 'collections', 'categories',
       'cart', 'checkout', 'account', 'search', 'sitemap', 'robots', '404') then
    raise exception 'CMS: the address "%" is reserved by the website', p_slug using errcode = '22023';
  end if;
end $$;

-- ─── Tables ────────────────────────────────────────────────────────────────

create table if not exists public.cms_pages (
  id                uuid primary key default gen_random_uuid(),
  slug              text not null unique,
  title             text not null default '' check (char_length(title) <= 160),
  template          text not null default 'default' check (template ~ '^[a-z0-9-]{1,40}$'),
  status            text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  draft             jsonb not null default '{"v": 1, "sections": []}'::jsonb,
  published         jsonb,
  published_slug    text unique,
  published_title   text,
  published_version integer,
  published_at      timestamptz,
  publish_at        timestamptz,            -- scheduled publishing (used from Phase 8)
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        text not null default ''
);

-- Site-wide published content: header/footer navigation, theme tokens and
-- general site settings. Same draft / published model as pages.
create table if not exists public.cms_globals (
  key               text primary key check (key ~ '^[a-z][a-z0-9_-]{0,39}$'),
  draft             jsonb not null default '{}'::jsonb,
  published         jsonb,
  published_version integer,
  published_at      timestamptz,
  updated_at        timestamptz not null default now(),
  updated_by        text not null default ''
);

-- Reusable sections and page templates. A page section {"type":"ref","ref":<id>}
-- is replaced by the section's content when the page is published.
create table if not exists public.cms_sections (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 1 and 80),
  kind       text not null default 'section' check (kind in ('section', 'template')),
  doc        jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);

create table if not exists public.cms_redirects (
  from_path  text primary key check (from_path ~ '^/[a-z0-9/_-]*$' and char_length(from_path) <= 200),
  to_path    text not null check (char_length(to_path) <= 500 and public.cms_safe_link(to_path) and to_path <> ''),
  code       smallint not null default 301 check (code in (301, 302)),
  note       text not null default '',
  created_at timestamptz not null default now()
);

-- Every publish of a page or global, for preview and restore.
create table if not exists public.cms_versions (
  id         bigint generated always as identity primary key,
  entity     text not null check (entity in ('page', 'global')),
  entity_id  text not null,
  version    integer not null,
  doc        jsonb not null,
  note       text not null default '',
  created_at timestamptz not null default now(),
  created_by text not null default '',
  unique (entity, entity_id, version)
);

-- Who changed what. Written by triggers and the publish functions only.
create table if not exists public.cms_audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor       uuid,
  actor_email text not null default '',
  action      text not null,
  entity      text not null,
  entity_id   text not null default '',
  detail      jsonb not null default '{}'::jsonb
);

create index if not exists cms_audit_log_at_idx on public.cms_audit_log (at desc);
create index if not exists cms_versions_entity_idx on public.cms_versions (entity, entity_id, version desc);
create index if not exists cms_pages_published_idx on public.cms_pages (published_slug) where status = 'published';

-- ─── Triggers ──────────────────────────────────────────────────────────────

create or replace function public.cms_actor_email()
returns text language sql stable set search_path = '' as $$
  select coalesce(nullif((select auth.jwt()) ->> 'email', ''), 'system');
$$;

create or replace function public.cms_pages_before_write()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.published is not null then
      raise exception 'CMS: unpublish the page "%" before deleting it', old.slug using errcode = '55000';
    end if;
    return old;
  end if;
  perform public.cms_check_slug(new.slug);
  perform public.cms_validate_doc(new.draft);
  new.updated_at := now();
  new.updated_by := public.cms_actor_email();
  return new;
end $$;

drop trigger if exists cms_pages_before_write on public.cms_pages;
create trigger cms_pages_before_write before insert or update or delete on public.cms_pages
  for each row execute function public.cms_pages_before_write();

create or replace function public.cms_globals_before_write()
returns trigger language plpgsql set search_path = '' as $$
begin
  if jsonb_typeof(new.draft) is distinct from 'object' then
    raise exception 'CMS: "%" must be an object', new.key using errcode = '22023';
  end if;
  if octet_length(new.draft::text) > 300000 then
    raise exception 'CMS: "%" is too large', new.key using errcode = '22023';
  end if;
  perform public.cms_check_values(new.draft, null, new.key, 0);
  new.updated_at := now();
  new.updated_by := public.cms_actor_email();
  return new;
end $$;

drop trigger if exists cms_globals_before_write on public.cms_globals;
create trigger cms_globals_before_write before insert or update on public.cms_globals
  for each row execute function public.cms_globals_before_write();

create or replace function public.cms_sections_before_write()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.kind = 'template' then
    perform public.cms_validate_doc(new.doc);
  else
    perform public.cms_check_node(new.doc, 1, 'section');
    if new.doc->>'type' = 'ref' then
      raise exception 'CMS: a reusable section cannot point at another reusable section' using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  new.updated_by := public.cms_actor_email();
  return new;
end $$;

drop trigger if exists cms_sections_before_write on public.cms_sections;
create trigger cms_sections_before_write before insert or update on public.cms_sections
  for each row execute function public.cms_sections_before_write();

-- Audit: one row per change, listing which fields changed (not their content).
create or replace function public.cms_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_id text;
  v_changed jsonb := '[]'::jsonb;
begin
  if tg_op = 'DELETE' then
    v_id := coalesce(to_jsonb(old) ->> 'id', to_jsonb(old) ->> 'key', to_jsonb(old) ->> 'from_path');
  else
    v_id := coalesce(to_jsonb(new) ->> 'id', to_jsonb(new) ->> 'key', to_jsonb(new) ->> 'from_path');
  end if;
  if tg_op = 'UPDATE' then
    select coalesce(jsonb_agg(n.key), '[]'::jsonb) into v_changed
      from jsonb_each(to_jsonb(new)) n
      where n.key not in ('updated_at', 'updated_by')
        and n.value is distinct from to_jsonb(old) -> n.key;
    if v_changed = '[]'::jsonb then
      return null;
    end if;
  end if;
  insert into public.cms_audit_log (actor, actor_email, action, entity, entity_id, detail)
  values ((select auth.uid()), public.cms_actor_email(), lower(tg_op), tg_table_name, coalesce(v_id, ''),
          case when tg_op = 'UPDATE' then jsonb_build_object('changed', v_changed) else '{}'::jsonb end);
  return null;
end $$;

drop trigger if exists cms_pages_audit on public.cms_pages;
create trigger cms_pages_audit after insert or update or delete on public.cms_pages
  for each row execute function public.cms_audit();
drop trigger if exists cms_globals_audit on public.cms_globals;
create trigger cms_globals_audit after insert or update or delete on public.cms_globals
  for each row execute function public.cms_audit();
drop trigger if exists cms_sections_audit on public.cms_sections;
create trigger cms_sections_audit after insert or update or delete on public.cms_sections
  for each row execute function public.cms_audit();
drop trigger if exists cms_redirects_audit on public.cms_redirects;
create trigger cms_redirects_audit after insert or update or delete on public.cms_redirects
  for each row execute function public.cms_audit();

-- ─── Publishing (admin only) ───────────────────────────────────────────────

create or replace function public.cms_require_admin()
returns void language plpgsql stable set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Only an admin can do this' using errcode = '42501';
  end if;
end $$;

-- Top-level {"type":"ref","ref":<section id>} nodes become the section's own
-- content (keeping the page's id for that slot), so a published page never
-- depends on anything that can change after publishing.
create or replace function public.cms_resolve_sections(p_doc jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  node jsonb;
  shared jsonb;
  result jsonb := '[]'::jsonb;
begin
  for node in select value from jsonb_array_elements(p_doc -> 'sections') loop
    if node ->> 'type' = 'ref' then
      select s.doc into shared from public.cms_sections s
        where s.id = (node ->> 'ref')::uuid and s.kind = 'section';
      if shared is null then
        raise exception 'CMS: section "%" uses a reusable section that no longer exists', node ->> 'id' using errcode = '22023';
      end if;
      node := shared || jsonb_build_object('id', node ->> 'id');
    end if;
    result := result || jsonb_build_array(node);
  end loop;
  return jsonb_set(p_doc, '{sections}', result);
end $$;

create or replace function public.cms_publish_page(p_id uuid, p_note text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.cms_pages;
  v_doc jsonb;
  v_version integer;
  v_old_slug text;
begin
  perform public.cms_require_admin();
  select * into r from public.cms_pages where id = p_id for update;
  if not found then
    raise exception 'CMS: page not found' using errcode = 'P0002';
  end if;
  if r.status = 'archived' then
    raise exception 'CMS: restore the archived page "%" before publishing it', r.slug using errcode = '55000';
  end if;
  perform public.cms_check_slug(r.slug);
  perform public.cms_validate_doc(r.draft);
  v_doc := public.cms_resolve_sections(r.draft);
  perform public.cms_validate_doc(v_doc);
  v_version := coalesce((select max(version) from public.cms_versions
                         where entity = 'page' and entity_id = p_id::text), 0) + 1;
  v_old_slug := r.published_slug;

  insert into public.cms_versions (entity, entity_id, version, doc, note, created_by)
  values ('page', p_id::text, v_version,
          jsonb_build_object('slug', r.slug, 'title', r.title, 'template', r.template, 'doc', v_doc),
          left(coalesce(p_note, ''), 200), public.cms_actor_email());

  update public.cms_pages
     set published = v_doc, published_slug = r.slug, published_title = r.title,
         published_version = v_version, published_at = now(), status = 'published', publish_at = null
   where id = p_id;

  -- The address changed: send the old one to the new one.
  if v_old_slug is not null and v_old_slug <> r.slug then
    insert into public.cms_redirects (from_path, to_path, code, note)
    values ('/' || v_old_slug || '/', '/' || r.slug || '/', 301, 'Automatic: page address changed')
    on conflict (from_path) do update set to_path = excluded.to_path, code = 301, note = excluded.note;
    delete from public.cms_redirects where from_path = '/' || r.slug || '/';
  end if;

  insert into public.cms_audit_log (actor, actor_email, action, entity, entity_id, detail)
  values ((select auth.uid()), public.cms_actor_email(), 'publish', 'cms_pages', p_id::text,
          jsonb_build_object('version', v_version, 'slug', r.slug));
  return jsonb_build_object('version', v_version, 'slug', r.slug, 'published_at', now());
end $$;

create or replace function public.cms_unpublish_page(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.cms_require_admin();
  update public.cms_pages
     set published = null, published_slug = null, published_title = null, status = 'draft', publish_at = null
   where id = p_id;
  if not found then
    raise exception 'CMS: page not found' using errcode = 'P0002';
  end if;
  insert into public.cms_audit_log (actor, actor_email, action, entity, entity_id)
  values ((select auth.uid()), public.cms_actor_email(), 'unpublish', 'cms_pages', p_id::text);
end $$;

create or replace function public.cms_archive_page(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.cms_require_admin();
  update public.cms_pages
     set published = null, published_slug = null, published_title = null, status = 'archived', publish_at = null
   where id = p_id;
  if not found then
    raise exception 'CMS: page not found' using errcode = 'P0002';
  end if;
  insert into public.cms_audit_log (actor, actor_email, action, entity, entity_id)
  values ((select auth.uid()), public.cms_actor_email(), 'archive', 'cms_pages', p_id::text);
end $$;

-- Puts an earlier version back into the draft (and publishes it if asked).
-- The archived state is lifted so the page can be published again.
create or replace function public.cms_restore_page_version(p_id uuid, p_version integer, p_publish boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  perform public.cms_require_admin();
  select doc into v from public.cms_versions
   where entity = 'page' and entity_id = p_id::text and version = p_version;
  if v is null then
    raise exception 'CMS: version % of this page does not exist', p_version using errcode = 'P0002';
  end if;
  update public.cms_pages
     set draft = v -> 'doc', title = coalesce(v ->> 'title', title),
         status = case when status = 'archived' then 'draft' else status end
   where id = p_id;
  insert into public.cms_audit_log (actor, actor_email, action, entity, entity_id, detail)
  values ((select auth.uid()), public.cms_actor_email(), 'restore', 'cms_pages', p_id::text,
          jsonb_build_object('version', p_version, 'published', p_publish));
  if p_publish then
    return public.cms_publish_page(p_id, 'Restored version ' || p_version);
  end if;
  return jsonb_build_object('restored', p_version);
end $$;

create or replace function public.cms_publish_global(p_key text, p_note text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.cms_globals;
  v_version integer;
begin
  perform public.cms_require_admin();
  select * into r from public.cms_globals where key = p_key for update;
  if not found then
    raise exception 'CMS: "%" not found', p_key using errcode = 'P0002';
  end if;
  perform public.cms_check_values(r.draft, null, r.key, 0);
  v_version := coalesce((select max(version) from public.cms_versions
                         where entity = 'global' and entity_id = p_key), 0) + 1;
  insert into public.cms_versions (entity, entity_id, version, doc, note, created_by)
  values ('global', p_key, v_version, r.draft, left(coalesce(p_note, ''), 200), public.cms_actor_email());
  update public.cms_globals
     set published = r.draft, published_version = v_version, published_at = now()
   where key = p_key;
  insert into public.cms_audit_log (actor, actor_email, action, entity, entity_id, detail)
  values ((select auth.uid()), public.cms_actor_email(), 'publish', 'cms_globals', p_key,
          jsonb_build_object('version', v_version));
  return jsonb_build_object('version', v_version, 'key', p_key, 'published_at', now());
end $$;

create or replace function public.cms_restore_global_version(p_key text, p_version integer, p_publish boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
begin
  perform public.cms_require_admin();
  select doc into v from public.cms_versions
   where entity = 'global' and entity_id = p_key and version = p_version;
  if v is null then
    raise exception 'CMS: version % of "%" does not exist', p_version, p_key using errcode = 'P0002';
  end if;
  update public.cms_globals set draft = v where key = p_key;
  insert into public.cms_audit_log (actor, actor_email, action, entity, entity_id, detail)
  values ((select auth.uid()), public.cms_actor_email(), 'restore', 'cms_globals', p_key,
          jsonb_build_object('version', p_version, 'published', p_publish));
  if p_publish then
    return public.cms_publish_global(p_key, 'Restored version ' || p_version);
  end if;
  return jsonb_build_object('restored', p_version);
end $$;

-- ─── Public reads (published content only) ─────────────────────────────────

create or replace function public.cms_get_page(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('slug', p.published_slug, 'title', p.published_title,
                            'template', p.template, 'version', p.published_version,
                            'published_at', p.published_at, 'doc', p.published)
    from public.cms_pages p
   where p.status = 'published'
     and p.published_slug = lower(trim(both '/' from coalesce(p_slug, '')));
$$;

create or replace function public.cms_list_published()
returns table (slug text, title text, version integer, published_at timestamptz, seo jsonb)
language sql stable security definer set search_path = '' as $$
  select p.published_slug, p.published_title, p.published_version, p.published_at,
         coalesce(p.published -> 'seo', '{}'::jsonb)
    from public.cms_pages p
   where p.status = 'published' and p.published is not null
   order by p.published_slug;
$$;

create or replace function public.cms_get_globals()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(g.key, jsonb_build_object('version', g.published_version,
                                   'published_at', g.published_at, 'doc', g.published)), '{}'::jsonb)
    from public.cms_globals g
   where g.published is not null;
$$;

-- ─── Security ──────────────────────────────────────────────────────────────

alter table public.cms_pages     enable row level security;
alter table public.cms_globals   enable row level security;
alter table public.cms_sections  enable row level security;
alter table public.cms_redirects enable row level security;
alter table public.cms_versions  enable row level security;
alter table public.cms_audit_log enable row level security;

drop policy if exists "Admins manage CMS pages" on public.cms_pages;
create policy "Admins manage CMS pages" on public.cms_pages
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Admins manage CMS globals" on public.cms_globals;
create policy "Admins manage CMS globals" on public.cms_globals
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Admins manage reusable sections" on public.cms_sections;
create policy "Admins manage reusable sections" on public.cms_sections
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Anyone reads redirects" on public.cms_redirects;
create policy "Anyone reads redirects" on public.cms_redirects for select using (true);
drop policy if exists "Admins manage redirects" on public.cms_redirects;
create policy "Admins manage redirects" on public.cms_redirects
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Admins read CMS versions" on public.cms_versions;
create policy "Admins read CMS versions" on public.cms_versions
  for select to authenticated using (public.is_admin());
drop policy if exists "Admins read the CMS audit log" on public.cms_audit_log;
create policy "Admins read the CMS audit log" on public.cms_audit_log
  for select to authenticated using (public.is_admin());

-- Visitors: nothing but redirects. Admins (through RLS): drafts only; the
-- published columns change only through the functions above.
revoke all on public.cms_pages, public.cms_globals, public.cms_sections, public.cms_redirects,
              public.cms_versions, public.cms_audit_log from anon, authenticated;
grant select on public.cms_redirects to anon, authenticated;
grant select, delete on public.cms_pages to authenticated;
grant insert (slug, title, template, draft) on public.cms_pages to authenticated;
grant update (slug, title, template, draft) on public.cms_pages to authenticated;
grant select on public.cms_globals to authenticated;
grant insert (key, draft) on public.cms_globals to authenticated;
grant update (draft) on public.cms_globals to authenticated;
grant select, insert, update, delete on public.cms_sections to authenticated;
grant insert, update, delete on public.cms_redirects to authenticated;
grant select on public.cms_versions, public.cms_audit_log to authenticated;

revoke execute on function public.cms_audit() from public, anon, authenticated;
revoke execute on function public.cms_publish_page(uuid, text) from public, anon;
revoke execute on function public.cms_unpublish_page(uuid) from public, anon;
revoke execute on function public.cms_archive_page(uuid) from public, anon;
revoke execute on function public.cms_restore_page_version(uuid, integer, boolean) from public, anon;
revoke execute on function public.cms_publish_global(text, text) from public, anon;
revoke execute on function public.cms_restore_global_version(text, integer, boolean) from public, anon;
grant execute on function public.cms_publish_page(uuid, text) to authenticated;
grant execute on function public.cms_unpublish_page(uuid) to authenticated;
grant execute on function public.cms_archive_page(uuid) to authenticated;
grant execute on function public.cms_restore_page_version(uuid, integer, boolean) to authenticated;
grant execute on function public.cms_publish_global(text, text) to authenticated;
grant execute on function public.cms_restore_global_version(text, integer, boolean) to authenticated;
grant execute on function public.cms_get_page(text) to anon, authenticated;
grant execute on function public.cms_list_published() to anon, authenticated;
grant execute on function public.cms_get_globals() to anon, authenticated;

-- Starting globals (empty drafts; nothing is published until an admin does it).
insert into public.cms_globals (key, draft) values
  ('header', '{"items": []}'::jsonb),
  ('footer', '{"columns": []}'::jsonb),
  ('theme',  '{"tokens": {}}'::jsonb),
  ('site',   '{}'::jsonb)
on conflict (key) do nothing;

-- ═══ Two-step login (MFA) for admins (November 2026) ═══
-- Same as supabase/upgrade-2026-11-admin-mfa.sql; tests in supabase/tests/admin_mfa_test.sql.

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.admin_users where user_id = auth.uid())
     and (
       coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2'
       or not exists (select 1 from auth.mfa_factors f
                       where f.user_id = auth.uid() and f.status = 'verified')
     );
$$;

grant execute on function public.is_admin() to anon, authenticated;

-- ═══ Catalogue: categories, collections, product photos, extra product fields (November 2026) ═══
-- Same as supabase/upgrade-2026-11-catalog.sql; tests in supabase/tests/catalog_test.sql.

-- ─── Products: extra fields ────────────────────────────────────────────────

alter table public.products add column if not exists status text;
alter table public.products add column if not exists sku text;
alter table public.products add column if not exists compare_at_price integer;
alter table public.products add column if not exists tags text[] not null default '{}';
alter table public.products add column if not exists weight_g integer;
alter table public.products add column if not exists dimensions text not null default '';
alter table public.products add column if not exists shipping_note text not null default '';
alter table public.products add column if not exists care text not null default '';
alter table public.products add column if not exists seo jsonb not null default '{}'::jsonb;

update public.products set status = case when is_active then 'active' else 'draft' end where status is null;
alter table public.products alter column status set default 'active';
alter table public.products alter column status set not null;

do $$ begin
  alter table public.products add constraint products_status_check check (status in ('draft', 'active', 'archived'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.products add constraint products_sku_check check (sku is null or sku ~ '^[A-Za-z0-9._-]{1,40}$');
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.products add constraint products_compare_at_check check (compare_at_price is null or compare_at_price > 0);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.products add constraint products_weight_check check (weight_g is null or weight_g between 0 and 1000000);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.products add constraint products_seo_check check (jsonb_typeof(seo) = 'object');
exception when duplicate_object then null; end $$;
create unique index if not exists products_sku_key on public.products (lower(sku)) where sku is not null;

-- status and is_active describe the same thing; keep them in step whichever
-- one a screen changes. Only 'active' products are on sale (is_active).
create or replace function public.products_sync_status()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    -- Screens written before this column existed send only is_active; the
    -- column default ('active') must not switch a hidden product on.
    if new.status is null or (new.status = 'active' and not new.is_active) then
      new.status := case when new.is_active then 'active' else 'draft' end;
    end if;
    new.is_active := new.status = 'active';
  elsif new.status is distinct from old.status then
    new.is_active := new.status = 'active';
  elsif new.is_active is distinct from old.is_active then
    new.status := case when new.is_active then 'active' when old.status = 'archived' then 'archived' else 'draft' end;
  end if;
  if new.seo is null then new.seo := '{}'::jsonb; end if;
  perform public.cms_check_values(new.seo, null, 'product seo', 0);
  return new;
end $$;

drop trigger if exists products_sync_status on public.products;
create trigger products_sync_status before insert or update on public.products
  for each row execute function public.products_sync_status();

-- ─── Categories ────────────────────────────────────────────────────────────

create table if not exists public.categories (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  name        text not null check (char_length(name) between 1 and 80),
  description text not null default '' check (char_length(description) <= 2000),
  image       text not null default '' check (public.cms_safe_link(image)),
  parent_id   uuid references public.categories (id) on delete set null,
  sort_order  integer not null default 0,
  is_visible  boolean not null default true,
  seo         jsonb not null default '{}'::jsonb check (jsonb_typeof(seo) = 'object'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists categories_parent_idx on public.categories (parent_id, sort_order);

-- A category cannot sit inside itself or one of its own sub-categories.
create or replace function public.categories_before_write()
returns trigger language plpgsql set search_path = '' as $$
declare
  cursor_id uuid := new.parent_id;
  depth integer := 0;
begin
  while cursor_id is not null loop
    if cursor_id = new.id then
      raise exception 'A category cannot be placed inside itself or one of its sub-categories' using errcode = '22023';
    end if;
    depth := depth + 1;
    if depth > 5 then
      raise exception 'Categories can be nested at most 5 levels deep' using errcode = '22023';
    end if;
    select parent_id into cursor_id from public.categories where id = cursor_id;
  end loop;
  perform public.cms_check_values(new.seo, null, 'category seo', 0);
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists categories_before_write on public.categories;
create trigger categories_before_write before insert or update on public.categories
  for each row execute function public.categories_before_write();

-- Starting categories: the slugs the storefront already uses for filters.
insert into public.categories (slug, name, sort_order) values
  ('indoor', 'Indoor plants', 10),
  ('pet-friendly', 'Pet friendly', 20),
  ('low-maintenance', 'Low maintenance', 30),
  ('air-purifying', 'Air purifying', 40),
  ('pots-planters', 'Pots & planters', 50),
  ('low-light', 'Low light', 60),
  ('medium-light', 'Medium light', 70),
  ('bright-light', 'Bright light', 80)
on conflict (slug) do nothing;

-- ─── Collections ───────────────────────────────────────────────────────────

create table if not exists public.collections (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  name        text not null check (char_length(name) between 1 and 80),
  description text not null default '' check (char_length(description) <= 2000),
  image       text not null default '' check (public.cms_safe_link(image)),
  banner      text not null default '' check (public.cms_safe_link(banner)),
  rule        jsonb check (rule is null or jsonb_typeof(rule) = 'object'),
  sort_order  integer not null default 0,
  is_visible  boolean not null default true,
  seo         jsonb not null default '{}'::jsonb check (jsonb_typeof(seo) = 'object'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.collection_products (
  collection_id uuid not null references public.collections (id) on delete cascade,
  product_id    text not null references public.products (id) on delete cascade,
  position      integer not null default 0,
  primary key (collection_id, product_id)
);
create index if not exists collection_products_order_idx on public.collection_products (collection_id, position);

-- A rule picks products automatically instead of by hand:
--   {"type":"category","value":"indoor"}  {"type":"tag","value":"gift"}
--   {"type":"featured"}  {"type":"new","days":30}  {"type":"max_price","value":500}
create or replace function public.collections_before_write()
returns trigger language plpgsql set search_path = '' as $$
declare
  t text := new.rule ->> 'type';
begin
  if new.rule is not null then
    if t is null or t not in ('category', 'tag', 'featured', 'new', 'max_price') then
      raise exception 'Unknown collection rule (use category, tag, featured, new or max_price)' using errcode = '22023';
    end if;
    if t in ('category', 'tag') and coalesce(new.rule ->> 'value', '') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
      raise exception 'A % rule needs a value like "indoor"', t using errcode = '22023';
    end if;
    if t = 'max_price' and coalesce(new.rule ->> 'value', '') !~ '^[0-9]{1,7}$' then
      raise exception 'A max_price rule needs a whole number of rupees' using errcode = '22023';
    end if;
    if t = 'new' and coalesce(new.rule ->> 'days', '30') !~ '^[0-9]{1,3}$' then
      raise exception 'A new rule needs a number of days' using errcode = '22023';
    end if;
  end if;
  perform public.cms_check_values(new.seo, null, 'collection seo', 0);
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists collections_before_write on public.collections;
create trigger collections_before_write before insert or update on public.collections
  for each row execute function public.collections_before_write();

-- Products of a visible collection, in order: the hand-picked list, or the
-- rule's matches (newest first). Only products on sale are returned.
create or replace function public.collection_product_ids(p_slug text)
returns table (product_id text, pos integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.collections;
begin
  select * into c from public.collections where slug = p_slug and is_visible;
  if not found then return; end if;
  if c.rule is null then
    return query
      select cp.product_id, cp.position from public.collection_products cp
        join public.products p on p.id = cp.product_id and p.is_active
       where cp.collection_id = c.id order by cp.position, cp.product_id;
  else
    return query
      select p.id, (row_number() over (order by p.created_at desc, p.id))::integer
        from public.products p
       where p.is_active and case c.rule ->> 'type'
               when 'category' then (c.rule ->> 'value') = any(p.categories)
               when 'tag' then (c.rule ->> 'value') = any(p.tags)
               when 'featured' then coalesce(p.is_featured, false)
               when 'new' then p.created_at > now() - make_interval(days => coalesce((c.rule ->> 'days')::integer, 30))
               when 'max_price' then p.price <= (c.rule ->> 'value')::integer
               else false end
       order by 2 limit 200;
  end if;
end $$;

-- ─── Product photos ────────────────────────────────────────────────────────

create table if not exists public.product_images (
  id         uuid primary key default gen_random_uuid(),
  product_id text not null references public.products (id) on delete cascade,
  url        text not null check (url <> '' and public.cms_safe_link(url)),
  alt        text not null default '' check (char_length(alt) <= 200),
  position   integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists product_images_product_idx on public.product_images (product_id, position);

-- ─── Audit ─────────────────────────────────────────────────────────────────

drop trigger if exists categories_audit on public.categories;
create trigger categories_audit after insert or update or delete on public.categories
  for each row execute function public.cms_audit();
drop trigger if exists collections_audit on public.collections;
create trigger collections_audit after insert or update or delete on public.collections
  for each row execute function public.cms_audit();

-- ─── Security ──────────────────────────────────────────────────────────────

alter table public.categories          enable row level security;
alter table public.collections         enable row level security;
alter table public.collection_products enable row level security;
alter table public.product_images      enable row level security;

drop policy if exists "Anyone reads visible categories" on public.categories;
create policy "Anyone reads visible categories" on public.categories for select using (is_visible or public.is_admin());
drop policy if exists "Admins manage categories" on public.categories;
create policy "Admins manage categories" on public.categories
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Anyone reads visible collections" on public.collections;
create policy "Anyone reads visible collections" on public.collections for select using (is_visible or public.is_admin());
drop policy if exists "Admins manage collections" on public.collections;
create policy "Admins manage collections" on public.collections
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Anyone reads products of visible collections" on public.collection_products;
create policy "Anyone reads products of visible collections" on public.collection_products for select
  using (public.is_admin() or exists (select 1 from public.collections c where c.id = collection_id and c.is_visible));
drop policy if exists "Admins manage collection products" on public.collection_products;
create policy "Admins manage collection products" on public.collection_products
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Anyone reads photos of products on sale" on public.product_images;
create policy "Anyone reads photos of products on sale" on public.product_images for select
  using (public.is_admin() or exists (select 1 from public.products p where p.id = product_id and p.is_active));
drop policy if exists "Admins manage product photos" on public.product_images;
create policy "Admins manage product photos" on public.product_images
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

revoke all on public.categories, public.collections, public.collection_products, public.product_images from anon, authenticated;
grant select on public.categories, public.collections, public.collection_products, public.product_images to anon, authenticated;
grant insert, update, delete on public.categories, public.collections, public.collection_products, public.product_images to authenticated;

revoke execute on function public.collection_product_ids(text) from public;
grant execute on function public.collection_product_ids(text) to anon, authenticated;
revoke execute on function public.products_sync_status() from public, anon, authenticated;

-- ─── CMS overlays for the storefront pages, draft revisions (2026-12) ───────
-- Same as supabase/upgrade-2026-12-overlays.sql; tests in supabase/tests/overlays_test.sql.

-- ─── Columns ────────────────────────────────────────────────────────────────

alter table public.cms_pages add column if not exists kind text not null default 'page';
alter table public.cms_pages add column if not exists target_path text;
alter table public.cms_pages add column if not exists revision integer not null default 0;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'cms_pages_kind_check') then
    alter table public.cms_pages add constraint cms_pages_kind_check check (kind in ('page', 'overlay'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cms_pages_target_check') then
    alter table public.cms_pages add constraint cms_pages_target_check
      check ((kind = 'overlay') = (target_path is not null)
             and (target_path is null or target_path ~ '^[a-z0-9-]{1,40}\.html$'));
  end if;
end $$;
create unique index if not exists cms_pages_target_path_key on public.cms_pages (target_path) where target_path is not null;

-- Admins set the kind and target when creating an overlay; neither changes later.
-- (Publishing columns stay writable only through the publish functions.)
grant insert (kind, target_path) on public.cms_pages to authenticated;

-- ─── Revision: every draft save counts up, so two open editors can't silently
-- overwrite each other (the editor saves "where revision = what I loaded").

create or replace function public.cms_pages_count_revision()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.draft is distinct from old.draft or new.title is distinct from old.title or new.slug is distinct from old.slug then
    new.revision := coalesce(old.revision, 0) + 1;
  else
    new.revision := old.revision;
  end if;
  return new;
end $$;

drop trigger if exists cms_pages_revision on public.cms_pages;
create trigger cms_pages_revision before update on public.cms_pages
  for each row execute function public.cms_pages_count_revision();

-- ─── Publishing an overlay writes its values to site_settings ──────────────

create or replace function public.cms_overlay_sync_settings()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  n jsonb;
  t text;
  k text;
  v text;
  kept text[] := '{}';
begin
  if new.kind <> 'overlay' or new.published is null or new.published is not distinct from old.published then
    return new;
  end if;
  for n in select value from jsonb_array_elements(coalesce(new.published -> 'sections', '[]'::jsonb)) loop
    t := n #>> '{props,target}';
    continue when t is null or t !~ '^(c|src|bg|href):[a-z0-9_]{1,60}$';
    k := split_part(t, ':', 2);
    if (n #>> '{props,reset}') = 'true' then
      delete from public.site_settings where key = k;
    elsif jsonb_typeof(n #> '{props,value}') = 'string' then
      v := n #>> '{props,value}';
      if t ~ '^(src|bg|href):' and not public.cms_safe_link(v) then
        raise exception 'CMS: % is not a safe address', t using errcode = '22023';
      end if;
      insert into public.site_settings (key, value) values (k, v)
      on conflict (key) do update set value = excluded.value;
      kept := kept || k;
    end if;
  end loop;
  -- Values the previous version set and this one no longer has go back to the original.
  if old.published is not null then
    for n in select value from jsonb_array_elements(coalesce(old.published -> 'sections', '[]'::jsonb)) loop
      t := n #>> '{props,target}';
      continue when t is null or t !~ '^(c|src|bg|href):[a-z0-9_]{1,60}$';
      k := split_part(t, ':', 2);
      if jsonb_typeof(n #> '{props,value}') = 'string' and not (k = any (kept)) then
        delete from public.site_settings where key = k;
      end if;
    end loop;
  end if;
  return new;
end $$;

drop trigger if exists cms_pages_overlay_settings on public.cms_pages;
create trigger cms_pages_overlay_settings after update of published on public.cms_pages
  for each row execute function public.cms_overlay_sync_settings();

-- ─── Public reading ─────────────────────────────────────────────────────────

-- Builder pages only (an overlay is never a page of its own).
create or replace function public.cms_get_page(p_slug text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('slug', p.published_slug, 'title', p.published_title,
                            'template', p.template, 'version', p.published_version,
                            'published_at', p.published_at, 'doc', p.published)
    from public.cms_pages p
   where p.status = 'published' and p.kind = 'page'
     and p.published_slug = lower(trim(both '/' from coalesce(p_slug, '')));
$$;

create or replace function public.cms_list_published()
returns table (slug text, title text, version integer, published_at timestamptz, seo jsonb)
language sql stable security definer set search_path = '' as $$
  select p.published_slug, p.published_title, p.published_version, p.published_at,
         coalesce(p.published -> 'seo', '{}'::jsonb)
    from public.cms_pages p
   where p.status = 'published' and p.published is not null and p.kind = 'page'
   order by p.published_slug;
$$;

-- The published overlay of one storefront page (styles, and the values the
-- page already gets from site_settings).
create or replace function public.cms_get_overlay(p_path text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('path', p.target_path, 'version', p.published_version,
                            'published_at', p.published_at, 'doc', p.published)
    from public.cms_pages p
   where p.kind = 'overlay' and p.status = 'published' and p.published is not null
     and p.target_path = lower(coalesce(p_path, ''));
$$;

revoke execute on function public.cms_get_overlay(text) from public;
grant execute on function public.cms_get_overlay(text) to anon, authenticated;
grant execute on function public.cms_get_page(text) to anon, authenticated;
grant execute on function public.cms_list_published() to anon, authenticated;
revoke execute on function public.cms_overlay_sync_settings() from public, anon, authenticated;
revoke execute on function public.cms_pages_count_revision() from public, anon, authenticated;

-- ─── CMS media library (2026-12) ─────────────────────────────────────────────
-- Same as supabase/upgrade-2026-12-media.sql; tests in supabase/tests/media_test.sql.

create table if not exists public.cms_media (
  id         uuid primary key default gen_random_uuid(),
  path       text not null unique check (path ~ '^[a-z0-9-]{1,40}/[A-Za-z0-9._-]{1,120}$'),
  url        text not null check (url ~ '^https://[^\s"''<>]+$' and char_length(url) <= 500),
  alt        text not null default '' check (char_length(alt) <= 300),
  folder     text not null default 'general' check (folder ~ '^[a-z0-9-]{1,40}$'),
  width      integer check (width between 1 and 20000),
  height     integer check (height between 1 and 20000),
  bytes      integer check (bytes between 0 and 20971520),
  mime       text check (mime in ('image/png', 'image/jpeg', 'image/webp')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by text not null default ''
);
create index if not exists cms_media_folder_idx on public.cms_media (folder, created_at desc);

alter table public.cms_media enable row level security;
drop policy if exists "Admins manage media" on public.cms_media;
create policy "Admins manage media" on public.cms_media
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.cms_media from anon;
grant select, insert, update, delete on public.cms_media to authenticated;

create or replace function public.cms_media_before_write()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := public.cms_actor_email();
  else
    new.path := old.path;           -- a row always describes the same file
    new.created_by := old.created_by;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists cms_media_before_write on public.cms_media;
create trigger cms_media_before_write before insert or update on public.cms_media
  for each row execute function public.cms_media_before_write();

drop trigger if exists cms_media_audit on public.cms_media;
create trigger cms_media_audit after insert or update or delete on public.cms_media
  for each row execute function public.cms_audit();

-- Where is this image used? (Admins only.)
create or replace function public.cms_media_usage(p_url text)
returns table (place text, label text)
language plpgsql stable security definer set search_path = '' as $$
declare
  u text := coalesce(p_url, '');
begin
  perform public.cms_require_admin();
  if u = '' then return; end if;
  return query
    select case when p.kind = 'overlay' then 'Visual Editor' else 'Website Builder page' end,
           coalesce(nullif(p.title, ''), p.slug)
      from public.cms_pages p
     where strpos(p.draft::text, u) > 0 or strpos(coalesce(p.published::text, ''), u) > 0
    union all
    select 'Saved section', s.name from public.cms_sections s where strpos(s.doc::text, u) > 0
    union all
    select 'Site-wide content', g.key from public.cms_globals g
     where strpos(g.draft::text, u) > 0 or strpos(coalesce(g.published::text, ''), u) > 0
    union all
    select 'Page text & photos', st.key from public.site_settings st where strpos(st.value, u) > 0
    union all
    select 'Product photo', pr.name from public.products pr where pr.image = u
    union all
    select 'Product photo', pr.name from public.product_images pi join public.products pr on pr.id = pi.product_id where pi.url = u
    union all
    select 'Category', c.name from public.categories c where c.image = u
    union all
    select 'Collection', co.name from public.collections co where co.banner = u
    union all
    select 'Journal post', po.title from public.posts po where po.image = u
    union all
    select 'Homepage slide', coalesce(h.draft ->> 'title', h.published ->> 'title', 'Slide')
      from public.hero_slides h where strpos(h.draft::text, u) > 0 or strpos(coalesce(h.published::text, ''), u) > 0;
end $$;

revoke execute on function public.cms_media_usage(text) from public, anon;
grant execute on function public.cms_media_usage(text) to authenticated;
revoke execute on function public.cms_media_before_write() from public, anon, authenticated;

-- ─── Newsletter sign-ups (2026-12) ───────────────────────────────────────────
-- Same as supabase/upgrade-2026-12-newsletter.sql; tests in supabase/tests/newsletter_test.sql.

create table if not exists public.newsletter_subscribers (
  id           uuid primary key default gen_random_uuid(),
  email        text not null unique check (email = lower(email) and email ~ '^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,180}\.[a-z]{2,24}$'),
  status       text not null default 'subscribed' check (status in ('subscribed', 'unsubscribed')),
  source_page  text not null default '' check (source_page ~ '^[a-z0-9./?=_-]{0,80}$'),
  consented_at timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.newsletter_subscribers enable row level security;
drop policy if exists "Admins manage newsletter sign-ups" on public.newsletter_subscribers;
create policy "Admins manage newsletter sign-ups" on public.newsletter_subscribers
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.newsletter_subscribers from anon;
grant select, update, delete on public.newsletter_subscribers to authenticated;

create or replace function public.subscribe_newsletter(p_email text, p_source text default '')
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email  text := lower(btrim(coalesce(p_email, '')));
  v_source text := lower(left(btrim(coalesce(p_source, '')), 80));
begin
  if v_email !~ '^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,180}\.[a-z]{2,24}$' then
    raise exception 'Please enter a valid email address' using errcode = '22023';
  end if;
  if v_source !~ '^[a-z0-9./?=_-]{0,80}$' then
    v_source := '';
  end if;
  if (select count(*) from public.newsletter_subscribers where updated_at > now() - interval '1 minute') >= 30 then
    raise exception 'Too many sign-ups right now. Please try again in a minute.' using errcode = '54000';
  end if;
  insert into public.newsletter_subscribers (email, source_page) values (v_email, v_source)
  on conflict (email) do update
     set status = 'subscribed', consented_at = now(), updated_at = now(),
         source_page = coalesce(nullif(excluded.source_page, ''), public.newsletter_subscribers.source_page)
   where public.newsletter_subscribers.updated_at < now() - interval '10 minutes'
      or public.newsletter_subscribers.status = 'unsubscribed';
end $$;

revoke execute on function public.subscribe_newsletter(text, text) from public;
grant execute on function public.subscribe_newsletter(text, text) to anon, authenticated;

-- ═══ Self-updating bestsellers (December 2026) ═══
-- The homepage "bestsellers" row ranks plants by real sales. Safe to run twice.
-- Score = units sold in confirmed/paid/shipped/delivered orders (not refunded)
-- over the last 30 days, each sale weighted 0.5 ^ (age in days / 30), so a
-- sale this week counts about twice one from a month ago. Visitors only get
-- product ids in rank order and a "trending" flag, never sales numbers.
-- Hidden (bestseller_hidden), inactive and out-of-stock plants are skipped.

alter table public.products add column if not exists bestseller_hidden boolean not null default false;

create or replace function public.bestseller_ids(p_limit integer default 10)
returns table (product_id text, trending boolean)
language sql stable security definer set search_path = '' as $$
  with lines as (
    select l.value ->> 'product_id' as pid,
           greatest(coalesce((l.value ->> 'quantity')::integer, 1), 0) as qty,
           extract(epoch from now() - o.created_at) / 86400.0 as age_days
      from public.orders o, jsonb_array_elements(o.items) l
     where o.created_at > now() - interval '30 days'
       and o.status in ('confirmed', 'paid', 'shipped', 'delivered')
       and coalesce(o.payment_status, '') <> 'refunded'
  ), scored as (
    select pid, sum(qty * power(0.5, age_days / 30.0)) as score,
           sum(qty) filter (where age_days <= 7) as week_units, sum(qty) as month_units
      from lines group by pid
  )
  select s.pid, coalesce(s.week_units * 2 >= s.month_units, false)
    from scored s
    join public.products p on p.id = s.pid
   where p.is_active and not p.bestseller_hidden and coalesce(p.stock, 1) > 0 and s.score > 0
   order by s.score desc, s.pid
   limit least(greatest(coalesce(p_limit, 10), 1), 10);
$$;

revoke execute on function public.bestseller_ids(integer) from public;
grant execute on function public.bestseller_ids(integer) to anon, authenticated;

-- Review photos readable by visitors (upgrade-2026-12-review-photos-read.sql)
grant select (photos) on public.reviews to anon, authenticated;
