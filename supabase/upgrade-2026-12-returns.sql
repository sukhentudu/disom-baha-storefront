-- Returns & Refunds: a case per customer request (a replacement under the
-- 7-day plant promise, or a refund), linked to its order. Admins only:
-- visitors and customers can neither read nor write cases. Recording a refund
-- here does not move money; the admin refunds in Razorpay or by UPI.
-- Safe to run more than once.

create table if not exists public.order_returns (
  id            uuid primary key default gen_random_uuid(),
  order_id      uuid not null references public.orders (id) on delete cascade,
  kind          text not null default 'replacement' check (kind in ('replacement', 'refund')),
  status        text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'completed')),
  reason        text not null default '' check (char_length(reason) <= 1000),
  refund_amount integer check (refund_amount is null or refund_amount between 0 and 10000000),
  note          text not null default '' check (char_length(note) <= 2000),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists order_returns_order_idx on public.order_returns (order_id);
create index if not exists order_returns_status_idx on public.order_returns (status, created_at desc);

alter table public.order_returns enable row level security;
drop policy if exists "Admins manage returns" on public.order_returns;
create policy "Admins manage returns" on public.order_returns
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.order_returns from anon;
grant select, insert, update, delete on public.order_returns to authenticated;

drop trigger if exists order_returns_touch on public.order_returns;
create trigger order_returns_touch before update on public.order_returns
  for each row execute function public.touch_updated_at();
