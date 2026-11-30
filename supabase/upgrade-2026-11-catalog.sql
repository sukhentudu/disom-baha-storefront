-- Disom Baha catalogue: categories, collections, product photos and extra
-- product fields (CMS Phase 2.4). Safe to run again. Additive only:
-- checkout (place_order) and the storefront keep working unchanged.
--
--   categories            nested (parent_id), slug, image, description, SEO,
--                          order, visibility. Products keep naming their
--                          categories by slug in products.categories, exactly as
--                          the storefront filters already do.
--   collections           curated groups with a banner, description and SEO;
--                          products chosen by hand (collection_products, in
--                          order) or by a rule (category, tag, featured, new,
--                          price up to).
--   product_images        several photos per product, ordered, with alt text.
--                          products.image stays the main photo.
--   products (new fields) status (draft / active / archived, kept in sync with
--                          is_active), sku, compare_at_price (the "was" price),
--                          tags, weight_g, dimensions, shipping_note, care, seo.
--
-- Visitors read visible categories and collections, and photos of products on
-- sale. Only admins (is_admin()) can change anything; changes are recorded in
-- cms_audit_log.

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
