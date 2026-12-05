-- Platform roadmap (admin side): blog categories, admin login history and
-- scheduled publishing. Safe to run more than once.

-- Blog categories: each journal post can have one category (a short slug).
alter table public.posts add column if not exists category text not null default '';
do $$ begin
  alter table public.posts add constraint posts_category_check check (category = '' or category ~ '^[a-z0-9-]{1,40}$');
exception when duplicate_object then null; end $$;

-- Login history: the admin page records each sign-in (time, email, browser).
create table if not exists public.admin_logins (
  id         bigint generated always as identity primary key,
  user_id    uuid,
  email      text not null default '',
  user_agent text not null default '' check (char_length(user_agent) <= 300),
  at         timestamptz not null default now()
);
create index if not exists admin_logins_at_idx on public.admin_logins (at desc);
alter table public.admin_logins enable row level security;
drop policy if exists "Admins read logins" on public.admin_logins;
create policy "Admins read logins" on public.admin_logins for select to authenticated using (public.is_admin());
revoke all on public.admin_logins from anon;
revoke insert, update, delete on public.admin_logins from authenticated;
grant select on public.admin_logins to authenticated;

create or replace function public.record_admin_login(p_user_agent text default '')
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then return; end if;
  -- One row per sign-in: skip repeats within 10 minutes (page reloads).
  if exists (select 1 from public.admin_logins where user_id = auth.uid() and at > now() - interval '10 minutes') then return; end if;
  insert into public.admin_logins (user_id, email, user_agent)
  values (auth.uid(), coalesce(public.cms_actor_email(), ''), left(coalesce(p_user_agent, ''), 300));
end $$;
revoke execute on function public.record_admin_login(text) from public, anon;
grant execute on function public.record_admin_login(text) to authenticated;

-- Scheduled publishing. cms_publish_page keeps its admin check and now calls
-- cms_publish_page_internal, which only the database itself may run. A job
-- every 5 minutes publishes pages whose publish_at has passed.
create or replace function public.cms_publish_page_internal(p_id uuid, p_note text default '')
returns jsonb
language plpgsql security definer set search_path = ''
as $function$
declare
  r public.cms_pages;
  v_doc jsonb;
  v_version integer;
  v_old_slug text;
begin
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
end $function$;
revoke execute on function public.cms_publish_page_internal(uuid, text) from public, anon, authenticated;

create or replace function public.cms_publish_page(p_id uuid, p_note text default '')
returns jsonb
language plpgsql security definer set search_path = ''
as $function$
begin
  perform public.cms_require_admin();
  return public.cms_publish_page_internal(p_id, p_note);
end $function$;

create or replace function public.cms_publish_scheduled()
returns integer
language plpgsql security definer set search_path = ''
as $function$
declare
  r record;
  n integer := 0;
begin
  for r in select id from public.cms_pages where publish_at is not null and publish_at <= now() and status <> 'archived' order by publish_at loop
    begin
      perform public.cms_publish_page_internal(r.id, 'Scheduled publish');
      n := n + 1;
    exception when others then
      -- A page that fails its checks keeps its schedule cleared and stays a draft.
      update public.cms_pages set publish_at = null where id = r.id;
      insert into public.cms_audit_log (action, entity, entity_id, detail)
      values ('schedule_failed', 'cms_pages', r.id::text, jsonb_build_object('error', left(sqlerrm, 300)));
    end;
  end loop;
  return n;
end $function$;
revoke execute on function public.cms_publish_scheduled() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'publish-scheduled-pages';
    perform cron.schedule('publish-scheduled-pages', '*/5 * * * *', 'select public.cms_publish_scheduled()');
  end if;
end $$;

-- Admins set or clear a page's publish time through this function (the column
-- is not directly editable). The time must be in the future.
create or replace function public.cms_schedule_page(p_id uuid, p_at timestamptz)
returns void
language plpgsql security definer set search_path = ''
as $function$
begin
  perform public.cms_require_admin();
  if p_at is not null and p_at <= now() then
    raise exception 'CMS: choose a time in the future' using errcode = '22023';
  end if;
  update public.cms_pages set publish_at = p_at where id = p_id and status <> 'archived';
  if not found then raise exception 'CMS: page not found or archived' using errcode = 'P0002'; end if;
  insert into public.cms_audit_log (actor, actor_email, action, entity, entity_id, detail)
  values ((select auth.uid()), public.cms_actor_email(), case when p_at is null then 'unschedule' else 'schedule' end, 'cms_pages', p_id::text, jsonb_build_object('publish_at', p_at));
end $function$;
revoke execute on function public.cms_schedule_page(uuid, timestamptz) from public, anon;
grant execute on function public.cms_schedule_page(uuid, timestamptz) to authenticated;
