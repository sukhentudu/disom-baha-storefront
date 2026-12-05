-- Catalogue tools: suppliers and a stock adjustment history. Stock changes made
-- in Inventory go through adjust_stock(), which changes products.stock and
-- writes the history row in one step. Admins only. Safe to run more than once.

create table if not exists public.suppliers (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(btrim(name)) between 1 and 120),
  contact_name text not null default '' check (char_length(contact_name) <= 120),
  phone        text not null default '' check (char_length(phone) <= 40),
  email        text not null default '' check (char_length(email) <= 160),
  notes        text not null default '' check (char_length(notes) <= 1000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
alter table public.suppliers enable row level security;
drop policy if exists "Admins manage suppliers" on public.suppliers;
create policy "Admins manage suppliers" on public.suppliers
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.suppliers from anon;
grant select, insert, update, delete on public.suppliers to authenticated;
drop trigger if exists suppliers_touch on public.suppliers;
create trigger suppliers_touch before update on public.suppliers
  for each row execute function public.touch_updated_at();

create table if not exists public.stock_adjustments (
  id          bigint generated always as identity primary key,
  product_id  text not null references public.products (id) on delete cascade,
  change      integer not null check (change <> 0 and abs(change) <= 100000),
  reason      text not null check (reason in ('received', 'damaged', 'sold_offline', 'returned', 'correction', 'other')),
  note        text not null default '' check (char_length(note) <= 500),
  supplier_id uuid references public.suppliers (id) on delete set null,
  stock_after integer not null,
  created_at  timestamptz not null default now(),
  created_by  text not null default ''
);
create index if not exists stock_adjustments_product_idx on public.stock_adjustments (product_id, created_at desc);
create index if not exists stock_adjustments_time_idx on public.stock_adjustments (created_at desc);
alter table public.stock_adjustments enable row level security;
drop policy if exists "Admins read stock adjustments" on public.stock_adjustments;
create policy "Admins read stock adjustments" on public.stock_adjustments
  for select to authenticated using (public.is_admin());
revoke all on public.stock_adjustments from anon;
revoke insert, update, delete on public.stock_adjustments from authenticated;
grant select on public.stock_adjustments to authenticated;

-- Adds (or removes) stock and records why. A plant whose stock is not tracked
-- (empty) starts from 0. Stock never goes below zero. Returns the new stock.
create or replace function public.adjust_stock(p_product text, p_change integer, p_reason text, p_note text default '', p_supplier uuid default null)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_stock integer;
  v_after integer;
begin
  if not public.is_admin() then raise exception 'Not authorised'; end if;
  if p_change is null or p_change = 0 then raise exception 'Enter how many plants to add or remove'; end if;
  select stock into v_stock from public.products where id = p_product for update;
  if not found then raise exception 'Product not found'; end if;
  v_after := coalesce(v_stock, 0) + p_change;
  if v_after < 0 then raise exception 'Only % in stock: cannot remove %', coalesce(v_stock, 0), -p_change; end if;
  update public.products set stock = v_after where id = p_product;
  insert into public.stock_adjustments (product_id, change, reason, note, supplier_id, stock_after, created_by)
  values (p_product, p_change, p_reason, left(coalesce(p_note, ''), 500), case when p_reason = 'received' then p_supplier end, v_after, coalesce(public.cms_actor_email(), ''));
  return v_after;
end $$;
revoke execute on function public.adjust_stock(text, integer, text, text, uuid) from public, anon;
grant execute on function public.adjust_stock(text, integer, text, text, uuid) to authenticated;
