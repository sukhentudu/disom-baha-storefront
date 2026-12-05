-- Later roadmap, round A: shipping zones and rates, discount coupons, gift
-- cards and referral codes. All prices are worked out in the database, so a
-- visitor cannot change what they pay. Safe to run more than once.
--
-- orders.subtotal stays the amount the customer pays (everything else already
-- uses it as the total); the new columns explain it: plants − discount + shipping.

alter table public.orders add column if not exists shipping_fee integer not null default 0;
alter table public.orders add column if not exists discount integer not null default 0;
alter table public.orders add column if not exists coupon_code text not null default '';

-- ─── Shipping zones ─────────────────────────────────────────────────────────
-- A zone matches by PIN-code prefix first, then by state; a zone with neither
-- is the catch-all "rest of India". With no zones at all, delivery stays free.
create table if not exists public.shipping_zones (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(btrim(name)) between 1 and 80),
  states       text[] not null default '{}',
  pin_prefixes text[] not null default '{}',
  fee          integer not null default 0 check (fee between 0 and 100000),
  free_over    integer check (free_over is null or free_over between 0 and 10000000),
  days         text not null default '' check (char_length(days) <= 60),
  is_active    boolean not null default true,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (array_position(pin_prefixes, null) is null and coalesce(array_length(pin_prefixes, 1), 0) <= 200),
  check (coalesce(array_length(states, 1), 0) <= 40)
);
alter table public.shipping_zones enable row level security;
drop policy if exists "Anyone reads active zones" on public.shipping_zones;
create policy "Anyone reads active zones" on public.shipping_zones for select using (is_active or public.is_admin());
drop policy if exists "Admins manage zones" on public.shipping_zones;
create policy "Admins manage zones" on public.shipping_zones for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.shipping_zones to anon, authenticated;
grant insert, update, delete on public.shipping_zones to authenticated;
drop trigger if exists shipping_zones_touch on public.shipping_zones;
create trigger shipping_zones_touch before update on public.shipping_zones for each row execute function public.touch_updated_at();

-- ─── Coupons, gift cards and referral codes ─────────────────────────────────
-- kind: percent (value = % off plants), fixed (value = ₹ off), free_shipping,
-- gift_card (value = remaining balance, spent across orders). A referral code
-- is a coupon with the referring customer's name and phone. Codes are never
-- readable by visitors; checkout only learns whether a code applies.
create table if not exists public.coupons (
  code        text primary key check (code ~ '^[A-Z0-9-]{3,30}$'),
  kind        text not null check (kind in ('percent', 'fixed', 'free_shipping', 'gift_card')),
  value       integer not null default 0 check (value between 0 and 10000000),
  min_order   integer not null default 0 check (min_order between 0 and 10000000),
  max_uses    integer check (max_uses is null or max_uses between 1 and 1000000),
  uses        integer not null default 0,
  starts_at   timestamptz,
  ends_at     timestamptz,
  is_active   boolean not null default true,
  owner_name  text not null default '' check (char_length(owner_name) <= 120),
  owner_phone text not null default '' check (char_length(owner_phone) <= 30),
  note        text not null default '' check (char_length(note) <= 300),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (kind <> 'percent' or value between 1 and 90)
);
alter table public.coupons enable row level security;
drop policy if exists "Admins manage coupons" on public.coupons;
create policy "Admins manage coupons" on public.coupons for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.coupons from anon;
grant select, insert, update, delete on public.coupons to authenticated;
drop trigger if exists coupons_touch on public.coupons;
create trigger coupons_touch before update on public.coupons for each row execute function public.touch_updated_at();

create table if not exists public.coupon_redemptions (
  id         bigint generated always as identity primary key,
  code       text not null,
  order_id   uuid references public.orders (id) on delete set null,
  amount     integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists coupon_redemptions_code_idx on public.coupon_redemptions (code, created_at desc);
alter table public.coupon_redemptions enable row level security;
drop policy if exists "Admins read redemptions" on public.coupon_redemptions;
create policy "Admins read redemptions" on public.coupon_redemptions for select to authenticated using (public.is_admin());
revoke all on public.coupon_redemptions from anon;
revoke insert, update, delete on public.coupon_redemptions from authenticated;
grant select on public.coupon_redemptions to authenticated;

-- Shipping and discount for a basket. p_commit = true (only from place_order)
-- uses the coupon: counts the use and spends a gift card's balance.
create or replace function public.checkout_extras(p_items_total integer, p_state text, p_pincode text, p_coupon text, p_commit boolean default false)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  z public.shipping_zones;
  c public.coupons;
  v_state text := lower(btrim(coalesce(p_state, '')));
  v_pin text := btrim(coalesce(p_pincode, ''));
  v_code text := upper(btrim(coalesce(p_coupon, '')));
  v_ship integer := 0;
  v_days text := '';
  v_zone text := '';
  v_discount integer := 0;
  v_message text := '';
  v_applied text := '';
begin
  select * into z from public.shipping_zones s
   where s.is_active and (
     exists (select 1 from unnest(s.pin_prefixes) p where p <> '' and v_pin like p || '%')
     or exists (select 1 from unnest(s.states) st where lower(btrim(st)) = v_state)
     or (coalesce(array_length(s.pin_prefixes, 1), 0) = 0 and coalesce(array_length(s.states, 1), 0) = 0))
   order by (exists (select 1 from unnest(s.pin_prefixes) p where p <> '' and v_pin like p || '%')) desc,
            (exists (select 1 from unnest(s.states) st where lower(btrim(st)) = v_state)) desc, s.sort_order, s.created_at
   limit 1;
  if found then
    v_zone := z.name; v_days := z.days;
    v_ship := case when z.free_over is not null and p_items_total >= z.free_over then 0 else z.fee end;
  end if;

  if v_code <> '' then
    select * into c from public.coupons where code = v_code for update;
    if not found or not c.is_active then v_message := 'That code is not valid.';
    elsif c.starts_at is not null and c.starts_at > now() then v_message := 'That code is not active yet.';
    elsif c.ends_at is not null and c.ends_at < now() then v_message := 'That code has expired.';
    elsif c.max_uses is not null and c.uses >= c.max_uses then v_message := 'That code has been used up.';
    elsif p_items_total < c.min_order then v_message := format('That code needs an order of at least ₹%s.', c.min_order);
    elsif c.kind = 'gift_card' and c.value <= 0 then v_message := 'That gift card has no balance left.';
    else
      v_applied := c.code;
      if c.kind = 'percent' then v_discount := floor(p_items_total * c.value / 100.0);
      elsif c.kind = 'fixed' then v_discount := least(c.value, p_items_total);
      elsif c.kind = 'free_shipping' then v_discount := v_ship;
      elsif c.kind = 'gift_card' then v_discount := least(c.value, p_items_total + v_ship);
      end if;
      v_message := case c.kind when 'gift_card' then format('Gift card applied: ₹%s off.', v_discount) when 'free_shipping' then 'Free delivery applied.' else format('Code applied: ₹%s off.', v_discount) end;
      if p_commit then
        update public.coupons set uses = uses + 1,
               value = case when kind = 'gift_card' then value - v_discount else value end
         where code = c.code;
      end if;
    end if;
  end if;
  return jsonb_build_object('shipping', v_ship, 'discount', v_discount, 'coupon', v_applied, 'message', v_message, 'days', v_days, 'zone', v_zone,
                            'total', greatest(0, p_items_total + v_ship - v_discount));
end $$;
revoke execute on function public.checkout_extras(integer, text, text, text, boolean) from public, anon, authenticated;

-- What checkout shows before the order is placed: plants total, delivery,
-- discount and total. Read-only; prices come from the products table.
create or replace function public.quote_order(p_items jsonb, p_state text default '', p_pincode text default '', p_coupon text default '')
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_item jsonb;
  v_product public.products%rowtype;
  v_qty integer;
  v_extra integer;
  v_total integer := 0;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 30 then
    raise exception 'Your bag is empty or too large';
  end if;
  if char_length(coalesce(p_coupon, '')) > 40 or char_length(coalesce(p_state, '')) > 80 or char_length(coalesce(p_pincode, '')) > 10 then
    raise exception 'Please check your details';
  end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    select * into v_product from public.products where id = v_item ->> 'id' and is_active;
    if not found then raise exception 'A product in your bag is no longer available'; end if;
    v_qty := least(greatest(coalesce((v_item ->> 'quantity')::integer, 1), 1), 50);
    select coalesce((opt ->> 'extra')::numeric, 0)::integer into v_extra
      from jsonb_array_elements(v_product.size_options) opt where opt ->> 'label' = btrim(coalesce(v_item ->> 'size', '')) limit 1;
    v_total := v_total + (v_product.price + coalesce(v_extra, 0)) * v_qty;
  end loop;
  return jsonb_build_object('items_total', v_total) || public.checkout_extras(v_total, p_state, p_pincode, p_coupon, false);
end $$;
revoke execute on function public.quote_order(jsonb, text, text, text) from public;
grant execute on function public.quote_order(jsonb, text, text, text) to anon, authenticated;

-- place_order: the same checks as before, plus shipping and the coupon.
create or replace function public.place_order(p_reference text, p_customer jsonb, p_items jsonb)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_name     text := btrim(coalesce(p_customer ->> 'name', ''));
  v_phone    text := btrim(coalesce(p_customer ->> 'phone', ''));
  v_address  text := btrim(coalesce(p_customer ->> 'address', ''));
  v_city     text := btrim(coalesce(p_customer ->> 'city', ''));
  v_state    text := btrim(coalesce(p_customer ->> 'state', ''));
  v_pincode  text := btrim(coalesce(p_customer ->> 'pincode', ''));
  v_payment  text := btrim(coalesce(p_customer ->> 'payment', ''));
  v_email    text := lower(btrim(coalesce(p_customer ->> 'email', '')));
  v_coupon   text := upper(btrim(coalesce(p_customer ->> 'coupon', '')));
  v_digits   text;
  v_item     jsonb;
  v_product  public.products%rowtype;
  v_qty      integer;
  v_size     text;
  v_color    text;
  v_extra    integer;
  v_unit     integer;
  v_lines    jsonb := '[]'::jsonb;
  v_subtotal integer := 0;
  v_taken    jsonb := '{}'::jsonb;
  v_left     integer;
  v_extras   jsonb;
  v_order_id uuid;
begin
  if p_reference is null or p_reference !~ '^DBH-[0-9]{8}-[A-Z0-9]{1,8}$' then
    raise exception 'Invalid order reference';
  end if;
  v_digits := regexp_replace(v_phone, '\D', '', 'g');
  if char_length(v_name) not between 1 and 120
     or char_length(v_phone) > 30 or char_length(v_digits) not between 8 and 15
     or char_length(v_address) not between 1 and 300
     or char_length(v_city) not between 1 and 80
     or char_length(v_state) not between 1 and 80
     or v_pincode !~ '^[0-9]{6}$'
     or char_length(v_payment) > 60
     or char_length(v_coupon) > 40
     or (v_email <> '' and (char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')) then
    raise exception 'Please check your delivery details';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 30 then
    raise exception 'Your bag is empty or too large';
  end if;

  if (select count(*) from public.orders
      where phone_digits = v_digits and created_at > now() - interval '1 hour') >= 5
     or (select count(*) from public.orders where created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Too many order requests right now. Please message us on WhatsApp.';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
                order by value ->> 'id', value ->> 'size', value ->> 'color' loop
    select * into v_product from public.products where id = v_item ->> 'id' and is_active for update;
    if not found then
      raise exception 'A product in your bag is no longer available';
    end if;

    v_qty := (v_item ->> 'quantity')::integer;
    if v_qty is null or v_qty not between 1 and 50 then
      raise exception 'Invalid quantity for %', v_product.name;
    end if;
    if v_product.stock is not null and v_qty > v_product.stock then
      v_left := v_product.stock + coalesce((v_taken ->> v_product.id)::integer, 0);
      if v_left = 0 then
        raise exception '% just sold out', v_product.name;
      end if;
      raise exception 'Only % of % left', v_left, v_product.name;
    end if;

    v_size := btrim(coalesce(v_item ->> 'size', ''));
    v_extra := 0;
    if jsonb_array_length(v_product.size_options) > 0 then
      select coalesce((opt ->> 'extra')::numeric, 0)::integer into v_extra
      from jsonb_array_elements(v_product.size_options) as opt
      where opt ->> 'label' = v_size
      limit 1;
      if not found then
        raise exception 'Unknown size for %', v_product.name;
      end if;
    end if;

    v_color := btrim(coalesce(v_item ->> 'color', ''));
    if cardinality(v_product.pot_colors) > 0 and not (v_color = any (v_product.pot_colors)) then
      raise exception 'Unknown pot colour for %', v_product.name;
    end if;

    update public.products set stock = stock - v_qty where id = v_product.id and stock is not null;
    v_taken := v_taken || jsonb_build_object(v_product.id, coalesce((v_taken ->> v_product.id)::integer, 0) + v_qty);

    v_unit := v_product.price + v_extra;
    v_subtotal := v_subtotal + v_unit * v_qty;
    v_lines := v_lines || jsonb_build_object(
      'product_id', v_product.id, 'name', v_product.name, 'size', v_size, 'color', v_color,
      'quantity', v_qty, 'unit_price', v_unit, 'line_total', v_unit * v_qty);
  end loop;

  -- A code that no longer applies is dropped (the order still goes through at full price).
  v_extras := public.checkout_extras(v_subtotal, v_state, v_pincode, v_coupon, true);

  insert into public.orders (reference, customer_name, phone, phone_digits, email, address, city, state,
                             pincode, payment_preference, items, subtotal, shipping_fee, discount, coupon_code,
                             stock_deducted, reserved_until)
  values (p_reference, v_name, v_phone, v_digits, v_email, v_address, v_city, v_state,
          v_pincode, v_payment, v_lines, (v_extras ->> 'total')::integer, (v_extras ->> 'shipping')::integer,
          (v_extras ->> 'discount')::integer, v_extras ->> 'coupon', true,
          now() + case when v_payment ilike 'online%' then interval '30 minutes' else interval '24 hours' end)
  returning id into v_order_id;
  if v_extras ->> 'coupon' <> '' then
    insert into public.coupon_redemptions (code, order_id, amount) values (v_extras ->> 'coupon', v_order_id, (v_extras ->> 'discount')::integer);
  end if;
  return p_reference;
end $$;
revoke execute on function public.place_order(text, jsonb, jsonb) from public;
grant execute on function public.place_order(text, jsonb, jsonb) to anon, authenticated;
