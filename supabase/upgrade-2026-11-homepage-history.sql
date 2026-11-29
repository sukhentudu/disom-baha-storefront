-- Disom Baha upgrade, November 2026: homepage publish history, restore and
-- backup files.
--
-- Already included in schema.sql. Run this file on its own on a database set
-- up before this change. It is safe to run more than once.
--
-- Every change that reaches the live homepage (publishing slides, deleting a
-- slide, saving homepage/page text or sections, choosing featured plants)
-- saves a version: the published slides with their drafts, the website text
-- in site_settings and the featured-plant choices. Changes within two minutes
-- are merged into one version; the newest 20 are kept. Saving a draft alone
-- does not create a version. An admin can restore any version, or a backup
-- file downloaded from the admin panel; the state before a restore is saved
-- first, so a restore can be undone too.
--
-- checkout_mode and chat_enabled are never captured or restored: they switch
-- payments and chat on or off and belong to Content, not to the homepage.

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
