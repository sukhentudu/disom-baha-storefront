-- Banner analytics: daily view and click counts per banner (hero slides and
-- the category / product / video banners). Counts only: no personal data, no
-- IP addresses. Visitors can only add to the count of a banner that exists;
-- only admins read the numbers. Also counts page views on the newer pages.
-- Safe to run more than once.

create table if not exists public.banner_stats_daily (
  day    date not null,
  banner text not null check (banner ~ '^(slide|banner):[A-Za-z0-9_-]{1,64}$'),
  kind   text not null check (kind in ('view', 'click')),
  count  integer not null default 0,
  primary key (day, banner, kind)
);
alter table public.banner_stats_daily enable row level security;
drop policy if exists "Admins read banner analytics" on public.banner_stats_daily;
create policy "Admins read banner analytics" on public.banner_stats_daily
  for select to authenticated using (public.is_admin());
revoke insert, update, delete on public.banner_stats_daily from anon, authenticated;
grant select on public.banner_stats_daily to authenticated;

create or replace function public.track_banner(p_banner text, p_kind text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_id text;
  v_exists boolean := false;
begin
  if p_kind is null or p_kind not in ('view', 'click') or p_banner is null then return; end if;
  if p_banner ~ '^slide:[0-9a-f-]{36}$' then
    v_id := substr(p_banner, 7);
    select exists (select 1 from public.hero_slides s where s.id::text = v_id) into v_exists;
  elsif p_banner ~ '^banner:[A-Za-z0-9_-]{1,64}$' then
    v_id := substr(p_banner, 8);
    begin
      select exists (
        select 1 from public.site_settings s, jsonb_array_elements(s.value::jsonb) b
         where s.key = 'page_banners' and jsonb_typeof(s.value::jsonb) = 'array' and b ->> 'id' = v_id
      ) into v_exists;
    exception when others then v_exists := false;
    end;
  end if;
  if not v_exists then return; end if;
  insert into public.banner_stats_daily as t (day, banner, kind, count)
  values ((now() at time zone 'Asia/Kolkata')::date, p_banner, p_kind, 1)
  on conflict (day, banner, kind) do update set count = t.count + 1;
end $$;
revoke execute on function public.track_banner(text, text) from public;
grant execute on function public.track_banner(text, text) to anon, authenticated;

-- Page views: also count the shop, categories, collections, help, about,
-- favourites, credits and track pages.
create or replace function public.track_page_view(p_path text, p_referrer text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_ref text := lower(btrim(coalesce(p_referrer, '')));
begin
  if p_path is null or p_path !~ '^(index|policies|journal|shop|categories|collections|help|about|favourites|credits|track|product)(/[a-z0-9-]{1,80})?$' then
    return;
  end if;
  if v_ref !~ '^[a-z0-9.-]{0,100}$' then
    v_ref := 'other';
  end if;
  insert into public.page_views_daily as v (day, path, referrer, views)
  values ((now() at time zone 'Asia/Kolkata')::date, p_path, v_ref, 1)
  on conflict (day, path, referrer) do update set views = v.views + 1;
end $$;
