-- ═══ Self-updating bestsellers (December 2026) ═══
-- The homepage "bestsellers" row ranks plants by real sales. Safe to run twice.
-- Score = units sold in confirmed/paid/shipped/delivered orders (not refunded)
-- over the last 30 days, each sale weighted 0.5 ^ (age in days / 30), so a
-- sale this week counts about twice one from a month ago. Visitors only get
-- product ids in rank order and a "trending" flag, never sales numbers.
-- Hidden (bestseller_hidden), inactive and out-of-stock plants are skipped.

alter table public.products add column if not exists bestseller_hidden boolean not null default false;

create or replace function public.bestseller_ids(p_limit integer default 10)
returns table (product_id text, trending boolean)
language sql stable security definer set search_path = '' as $$
  with lines as (
    select l.value ->> 'product_id' as pid,
           greatest(coalesce((l.value ->> 'quantity')::integer, 1), 0) as qty,
           extract(epoch from now() - o.created_at) / 86400.0 as age_days
      from public.orders o, jsonb_array_elements(o.items) l
     where o.created_at > now() - interval '30 days'
       and o.status in ('confirmed', 'paid', 'shipped', 'delivered')
       and coalesce(o.payment_status, '') <> 'refunded'
  ), scored as (
    select pid, sum(qty * power(0.5, age_days / 30.0)) as score,
           sum(qty) filter (where age_days <= 7) as week_units, sum(qty) as month_units
      from lines group by pid
  )
  select s.pid, coalesce(s.week_units * 2 >= s.month_units, false)
    from scored s
    join public.products p on p.id = s.pid
   where p.is_active and not p.bestseller_hidden and coalesce(p.stock, 1) > 0 and s.score > 0
   order by s.score desc, s.pid
   limit least(greatest(coalesce(p_limit, 10), 1), 10);
$$;

revoke execute on function public.bestseller_ids(integer) from public;
grant execute on function public.bestseller_ids(integer) to anon, authenticated;
