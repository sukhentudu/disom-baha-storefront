-- Later roadmap, round B: newsletter campaigns sent through the shop's Gmail
-- (to subscribers only, each with a one-click unsubscribe link) and webhooks
-- that tell another service when an order is placed or changes status.
-- Safe to run more than once.

-- ─── Unsubscribe ────────────────────────────────────────────────────────────
alter table public.newsletter_subscribers add column if not exists unsubscribe_token uuid not null default gen_random_uuid();
create unique index if not exists newsletter_unsubscribe_token_idx on public.newsletter_subscribers (unsubscribe_token);

-- The link in every campaign email: unsubscribe.html?t=<token>.
create or replace function public.newsletter_unsubscribe(p_token uuid)
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  update public.newsletter_subscribers set status = 'unsubscribed', updated_at = now()
   where unsubscribe_token = p_token and status = 'subscribed';
  return found or exists (select 1 from public.newsletter_subscribers where unsubscribe_token = p_token);
end $$;
revoke execute on function public.newsletter_unsubscribe(uuid) from public;
grant execute on function public.newsletter_unsubscribe(uuid) to anon, authenticated;

-- ─── Campaigns ──────────────────────────────────────────────────────────────
create table if not exists public.email_campaigns (
  id         uuid primary key default gen_random_uuid(),
  subject    text not null check (char_length(btrim(subject)) between 1 and 150),
  body       text not null check (char_length(body) between 1 and 20000),
  status     text not null default 'draft' check (status in ('draft', 'sending', 'sent')),
  sent       integer not null default 0,
  created_at timestamptz not null default now(),
  sent_at    timestamptz,
  created_by text not null default ''
);
alter table public.email_campaigns enable row level security;
drop policy if exists "Admins manage campaigns" on public.email_campaigns;
create policy "Admins manage campaigns" on public.email_campaigns for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.email_campaigns from anon;
grant select, insert, update, delete on public.email_campaigns to authenticated;

-- Who each campaign went to (written by the shop function), so nobody gets
-- the same campaign twice and the daily Gmail limit can be respected.
create table if not exists public.email_sends (
  campaign_id   uuid not null references public.email_campaigns (id) on delete cascade,
  subscriber_id uuid not null,
  sent_at       timestamptz not null default now(),
  primary key (campaign_id, subscriber_id)
);
create index if not exists email_sends_time_idx on public.email_sends (sent_at);
alter table public.email_sends enable row level security;
drop policy if exists "Admins read sends" on public.email_sends;
create policy "Admins read sends" on public.email_sends for select to authenticated using (public.is_admin());
revoke all on public.email_sends from anon;
revoke insert, update, delete on public.email_sends from authenticated;
grant select on public.email_sends to authenticated;

-- ─── Webhooks ───────────────────────────────────────────────────────────────
create table if not exists public.webhooks (
  id         uuid primary key default gen_random_uuid(),
  url        text not null check (url ~ '^https://[^\s"''<>]+$' and char_length(url) between 12 and 500),
  events     text[] not null default '{order.created,order.status}' check (events <@ array['order.created', 'order.status']),
  secret     text not null default encode(extensions.gen_random_bytes(24), 'hex'),
  note       text not null default '' check (char_length(note) <= 200),
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.webhooks enable row level security;
drop policy if exists "Admins manage webhooks" on public.webhooks;
create policy "Admins manage webhooks" on public.webhooks for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.webhooks from anon;
grant select, insert, update, delete on public.webhooks to authenticated;

create table if not exists public.webhook_deliveries (
  id         bigint generated always as identity primary key,
  webhook_id uuid references public.webhooks (id) on delete cascade,
  event      text not null,
  reference  text not null default '',
  request_id bigint,
  created_at timestamptz not null default now()
);
create index if not exists webhook_deliveries_time_idx on public.webhook_deliveries (created_at desc);
alter table public.webhook_deliveries enable row level security;
drop policy if exists "Admins read deliveries" on public.webhook_deliveries;
create policy "Admins read deliveries" on public.webhook_deliveries for select to authenticated using (public.is_admin());
revoke all on public.webhook_deliveries from anon;
revoke insert, update, delete on public.webhook_deliveries from authenticated;
grant select on public.webhook_deliveries to authenticated;

-- On every order event: post a signed JSON message to each active webhook.
-- Header X-Disom-Signature = HMAC-SHA256 of the body text with the webhook's
-- secret. No phone numbers, emails or addresses are sent. Never blocks the
-- order: a failure is only logged.
create or replace function public.order_event_webhooks()
returns trigger
language plpgsql security definer set search_path = public, extensions
as $$
declare
  o public.orders;
  w public.webhooks;
  v_event text;
  v_body jsonb;
  v_request bigint;
begin
  select * into o from public.orders where id = new.order_id;
  if not found then return new; end if;
  v_event := case when new.status = 'new' then 'order.created' else 'order.status' end;
  v_body := jsonb_build_object('event', v_event, 'reference', o.reference, 'status', new.status, 'payment_status', o.payment_status,
    'total', o.subtotal, 'shipping_fee', o.shipping_fee, 'discount', o.discount, 'coupon', o.coupon_code, 'city', o.city, 'state', o.state,
    'items', (select coalesce(jsonb_agg(jsonb_build_object('product_id', l ->> 'product_id', 'name', l ->> 'name', 'quantity', (l ->> 'quantity')::int)), '[]') from jsonb_array_elements(o.items) l),
    'at', new.created_at);
  for w in select * from public.webhooks where is_active and v_event = any (events) loop
    begin
      v_request := null;
      if to_regproc('net.http_post') is not null then
        select net.http_post(url := w.url, body := v_body,
          headers := jsonb_build_object('Content-Type', 'application/json', 'X-Disom-Event', v_event,
                                        'X-Disom-Signature', encode(hmac(v_body::text, w.secret, 'sha256'), 'hex')),
          timeout_milliseconds := 5000) into v_request;
      end if;
      insert into public.webhook_deliveries (webhook_id, event, reference, request_id) values (w.id, v_event, o.reference, v_request);
    exception when others then
      raise warning 'webhook % failed: %', w.id, sqlerrm;
    end;
  end loop;
  return new;
end $$;
revoke execute on function public.order_event_webhooks() from public, anon, authenticated;
drop trigger if exists order_events_webhooks on public.order_events;
create trigger order_events_webhooks after insert on public.order_events for each row execute function public.order_event_webhooks();
