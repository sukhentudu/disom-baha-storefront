-- Visitors could not read reviews.photos, so the product page's reviews
-- request failed ("permission denied") and no reviews showed. Safe to run twice.
grant select (photos) on public.reviews to anon, authenticated;
