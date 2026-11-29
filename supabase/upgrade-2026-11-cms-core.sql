-- Disom Baha CMS core (Phase 2, increment 1). Safe to run again.
--
-- Adds CMS pages, site-wide content (navigation, theme, site settings),
-- reusable sections, redirects, version history and an audit log.
-- Nothing existing is changed: products, orders, customers, stock,
-- site_settings, hero_slides and homepage_versions keep working as before.
--
-- Model
--   • Every page and global keeps a `draft` (the admin's working copy) and a
--     `published` copy (what visitors get). Visitors can never read drafts:
--     the tables are closed to them, and public reads go through
--     cms_get_page / cms_list_published / cms_get_globals, which return
--     published content only.
--   • Content is structured JSON checked by cms_validate_doc: component
--     types, ids, props and per-device style values. No HTML, CSS or script
--     is stored; link-like values must be safe links.
--   • Publishing is one database function: it validates, copies reusable
--     sections into the page, saves a numbered version and swaps the live
--     copy in a single transaction. A failed publish leaves the last good
--     version live.
--   • Only admins (is_admin()) can write. The published columns can only be
--     changed by the publish / unpublish / restore functions.
--
-- Public API (anon + authenticated):
--   cms_get_page(slug)        -> {slug, title, version, published_at, doc} or null
--   cms_list_published()      -> slug, title, version, published_at, seo
--   cms_get_globals()         -> {key: {version, published_at, doc}}
--   table cms_redirects       -> readable by everyone (paths only)
-- Admin API (authenticated, checked with is_admin()):
--   cms_publish_page(id, note)                 cms_unpublish_page(id)
--   cms_archive_page(id)                       cms_restore_page_version(id, version, publish)
--   cms_publish_global(key, note)              cms_restore_global_version(key, version, publish)
--   tables cms_pages, cms_globals, cms_sections, cms_redirects (drafts via REST)
--   tables cms_versions, cms_audit_log (read only)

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
