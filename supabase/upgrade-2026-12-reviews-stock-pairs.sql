-- Review photos, a 7-day "How is your plant?" email, back-in-stock alerts and
-- "Goes well with" suggestions. Additive only; safe to run more than once.

-- ─── Goes well with ─────────────────────────────────────────────────────────
alter table public.products add column if not exists pairs_with text[] not null default '{}';

-- ─── Review photos ─────────────────────────────────────────────────────────
-- Customers upload up to 3 photos to review-photos/<review id>/<file> within an
-- hour of writing a review that is still waiting for approval. Photos show on
-- the site only with an approved review.
alter table public.reviews add column if not exists photos text[] not null default '{}';
do $$ begin
  alter table public.reviews add constraint reviews_photos_max check (cardinality(photos) <= 3);
exception when duplicate_object then null; end $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('review-photos', 'review-photos', true, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 3145728,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

create or replace function public.review_photo_upload_ok(p_name text)
returns boolean
language plpgsql stable security definer set search_path = public, storage
as $$
declare
  v_folder text := split_part(coalesce(p_name, ''), '/', 1);
  v_id uuid;
begin
  if p_name !~ '^[0-9a-f-]{36}/[a-z0-9-]{1,40}\.(jpg|jpeg|png|webp)$' then return false; end if;
  v_id := v_folder::uuid;
  if not exists (select 1 from public.reviews r where r.id = v_id and r.status = 'pending'
                 and r.created_at > now() - interval '1 hour') then
    return false;
  end if;
  return (select count(*) from storage.objects o
          where o.bucket_id = 'review-photos' and o.name like v_folder || '/%') < 3;
end $$;
revoke execute on function public.review_photo_upload_ok(text) from public;
grant execute on function public.review_photo_upload_ok(text) to anon, authenticated;

drop policy if exists "Customers add review photos" on storage.objects;
create policy "Customers add review photos" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'review-photos' and public.review_photo_upload_ok(name));
drop policy if exists "Admins manage review photos" on storage.objects;
create policy "Admins manage review photos" on storage.objects
  for delete to authenticated using (bucket_id = 'review-photos' and public.is_admin());

-- submit_review now also returns the review id (for the photo upload).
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
  v_id     uuid;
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
    set author_name = excluded.author_name, rating = excluded.rating, body = excluded.body
  returning id into v_id;
  return jsonb_build_object('ok', true, 'review_id', v_id);
end $$;

-- After uploading, the customer attaches the photos (same order number + phone).
create or replace function public.attach_review_photos(p_reference text, p_phone text, p_product_id text, p_paths text[])
returns integer
language plpgsql security definer set search_path = public, storage
as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_review public.reviews%rowtype;
  v_paths  text[];
begin
  select r.* into v_review from public.reviews r join public.orders o on o.id = r.order_id
  where o.reference = upper(btrim(coalesce(p_reference, ''))) and right(o.phone_digits, 10) = right(v_digits, 10)
    and char_length(v_digits) >= 8 and r.product_id = p_product_id and r.status = 'pending';
  if not found then raise exception 'We couldn''t find that review'; end if;
  select coalesce(array_agg(o.name order by o.created_at), '{}') into v_paths from storage.objects o
  where o.bucket_id = 'review-photos' and o.name = any (coalesce(p_paths, '{}'))
    and o.name like v_review.id::text || '/%';
  v_paths := v_paths[1:3];
  update public.reviews set photos = v_paths where id = v_review.id;
  return cardinality(v_paths);
end $$;
revoke execute on function public.attach_review_photos(text, text, text, text[]) from public;
grant execute on function public.attach_review_photos(text, text, text, text[]) to anon, authenticated;

-- ─── "How is your plant?" 7 days after delivery ────────────────────────────
alter table public.orders add column if not exists review_asked_at timestamptz;

-- Called by the shop function's notify route (every 2 minutes). Hands over
-- orders delivered 7-30 days ago, with an email, not yet asked and with no
-- review; marks them asked. finish_review_request(false) un-marks a failed send.
create or replace function public.claim_review_requests(p_limit integer default 10)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_result jsonb;
begin
  with due as (
    select o.id from public.orders o
    where o.status = 'delivered' and o.email <> '' and o.review_asked_at is null
      and not exists (select 1 from public.reviews r where r.order_id = o.id)
      and (select max(e.created_at) from public.order_events e where e.order_id = o.id and e.status = 'delivered')
          between now() - interval '30 days' and now() - interval '7 days'
    order by o.id limit greatest(1, least(coalesce(p_limit, 10), 50))
    for update skip locked
  ), marked as (
    update public.orders o set review_asked_at = now() from due where o.id = due.id
    returning o.id, o.reference, o.customer_name, o.email, o.items
  )
  select coalesce(jsonb_agg(to_jsonb(m)), '[]'::jsonb) into v_result from marked m;
  return v_result;
end $$;

create or replace function public.finish_review_request(p_order_id uuid, p_sent boolean)
returns void
language sql security definer set search_path = public
as $$ update public.orders set review_asked_at = null where id = p_order_id and not p_sent; $$;

revoke execute on function public.claim_review_requests(integer) from public, anon, authenticated;
revoke execute on function public.finish_review_request(uuid, boolean) from public, anon, authenticated;

-- ─── Back in stock alerts ──────────────────────────────────────────────────
create table if not exists public.stock_alerts (
  id          uuid primary key default gen_random_uuid(),
  product_id  text not null references public.products (id) on update cascade on delete cascade,
  contact     text not null check (char_length(contact) between 5 and 120),
  kind        text not null check (kind in ('email', 'whatsapp')),
  created_at  timestamptz not null default now(),
  notified_at timestamptz
);
create unique index if not exists stock_alerts_open_idx on public.stock_alerts (product_id, contact) where notified_at is null;
create index if not exists stock_alerts_product_idx on public.stock_alerts (product_id, created_at desc);
alter table public.stock_alerts enable row level security;
drop policy if exists "Admins read stock alerts" on public.stock_alerts;
create policy "Admins read stock alerts" on public.stock_alerts for select to authenticated using (public.is_admin());
drop policy if exists "Admins update stock alerts" on public.stock_alerts;
create policy "Admins update stock alerts" on public.stock_alerts for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Admins delete stock alerts" on public.stock_alerts;
create policy "Admins delete stock alerts" on public.stock_alerts for delete to authenticated using (public.is_admin());
grant select, update, delete on public.stock_alerts to authenticated;

-- A visitor asks to be told when a sold-out plant is back (email or WhatsApp).
create or replace function public.request_stock_alert(p_product_id text, p_contact text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_contact text := lower(btrim(coalesce(p_contact, '')));
  v_digits  text := regexp_replace(coalesce(p_contact, ''), '\D', '', 'g');
  v_kind    text;
begin
  if not exists (select 1 from public.products where id = p_product_id and is_active and stock = 0) then
    raise exception 'This plant is in stock now. You can order it straight away.';
  end if;
  if v_contact ~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' and char_length(v_contact) <= 120 then
    v_kind := 'email';
  elsif v_contact !~ '[a-z@]' and char_length(v_digits) between 10 and 13 then
    v_kind := 'whatsapp';
    v_contact := case when char_length(v_digits) = 10 then '91' || v_digits else v_digits end;
  else
    raise exception 'Please enter an email address or a 10-digit phone number';
  end if;
  if (select count(*) from public.stock_alerts where contact = v_contact and notified_at is null) >= 10
     or (select count(*) from public.stock_alerts where product_id = p_product_id and notified_at is null) >= 1000 then
    raise exception 'Too many requests. Please message us on WhatsApp instead.';
  end if;
  insert into public.stock_alerts (product_id, contact, kind) values (p_product_id, v_contact, v_kind)
  on conflict (product_id, contact) where notified_at is null do nothing;
  return jsonb_build_object('ok', true, 'kind', v_kind);
end $$;
revoke execute on function public.request_stock_alert(text, text) from public;
grant execute on function public.request_stock_alert(text, text) to anon, authenticated;

-- Email alerts for plants that are back in stock, for the notify route.
create or replace function public.claim_stock_alerts(p_limit integer default 20)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_result jsonb;
begin
  with due as (
    select a.id from public.stock_alerts a join public.products p on p.id = a.product_id
    where a.kind = 'email' and a.notified_at is null and p.is_active and coalesce(p.stock, 1) > 0
    order by a.created_at limit greatest(1, least(coalesce(p_limit, 20), 50))
    for update of a skip locked
  ), marked as (
    update public.stock_alerts a set notified_at = now() from due where a.id = due.id
    returning a.id, a.product_id, a.contact
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'product_id', m.product_id, 'email', m.contact, 'name', p.name)), '[]'::jsonb)
  into v_result from marked m join public.products p on p.id = m.product_id;
  return v_result;
end $$;

create or replace function public.finish_stock_alert(p_id uuid, p_sent boolean)
returns void
language sql security definer set search_path = public
as $$ update public.stock_alerts set notified_at = null where id = p_id and not p_sent; $$;

revoke execute on function public.claim_stock_alerts(integer) from public, anon, authenticated;
revoke execute on function public.finish_stock_alert(uuid, boolean) from public, anon, authenticated;
