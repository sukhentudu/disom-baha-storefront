-- Disom Baha CMS: media library (unified visual editing engine plan, database
-- change 4; approved by the owner on 2026-12-01).
--
-- One row per image in the existing public "site-images" storage bucket: its
-- address, alt text, folder, size. The files themselves stay where they are.
-- cms_media_usage(url) lists every place an image is used (pages, overlays,
-- saved sections, site text, products, extra product photos, categories,
-- collections, journal posts, homepage slides), so the admin can check before
-- deleting. Admins only: visitors never read this table.
--
-- Additive only: a new table and functions. Safe to run more than once.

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
