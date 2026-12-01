-- Disom Baha CMS: overlays for the hand-written storefront pages, and a
-- revision counter against lost drafts (unified visual editing engine plan,
-- database changes 1, 2 and 5; approved by the owner on 2026-12-01).
--
-- Additive only: new columns with defaults, new functions and triggers. No
-- existing row changes meaning; products, orders, customers and reviews are
-- untouched. Safe to run more than once.
--
-- An overlay is a cms_pages row with kind = 'overlay' and target_path =
-- 'index.html' (etc.). Its document uses the normal page schema; each node is a
-- bind-text / bind-image / bind-link / bind-section node whose props.target
-- points at something already in the HTML:
--   c:<key>    text marked data-c="<key>"          src:<key>  image data-c-src
--   bg:<key>   background image data-c-bg           href:<key> link data-c-href
--   section:<id>  a section marked data-home-section / data-cms-section
-- props.value holds the owner's text, image or link; props.reset = true means
-- "back to the original". Styles are the usual per-device style choices.
--
-- Publishing an overlay (the existing cms_publish_page) also writes its values
-- to site_settings, which the storefront already reads, so script.js keeps
-- working unchanged. Restoring an older version and publishing it puts that
-- version's values back.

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
