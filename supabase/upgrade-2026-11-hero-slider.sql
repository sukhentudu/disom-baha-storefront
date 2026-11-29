-- Disom Baha upgrade, November 2026: homepage hero slider, featured plants
-- and safer image uploads.
--
-- Already included in schema.sql. Run this file on its own only on a database
-- that was set up from an older schema.sql. It is safe to run more than once.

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
