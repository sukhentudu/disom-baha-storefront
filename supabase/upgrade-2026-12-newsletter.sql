-- Disom Baha: newsletter sign-ups for the Website Builder's Newsletter section
-- (unified visual editing engine plan, phase 8; the owner chose to store
-- sign-ups in Supabase on 2026-12-01).
--
-- Visitors can only add their own email through subscribe_newsletter(), which
-- checks the address, records the consent time and the page, and limits how
-- often it can be used (like submit_contact_message). Only admins can read,
-- export or remove sign-ups. Additive only; safe to run more than once.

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
