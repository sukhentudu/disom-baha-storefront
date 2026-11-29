# DISOM BAHA — Project Status

Last audited: 2026-11-29  
Repository: `sukhentudu/disom-baha-storefront`  
Default branch: `main`

## Project overview

DISOM BAHA is a plant e-commerce storefront. The repository documentation describes a static website deployed on GitHub Pages, with Supabase used for database-backed administration and server-side shop functions.

## Confirmed technology and deployment

| Area | Confirmed implementation |
|---|---|
| Storefront | HTML, CSS and browser JavaScript |
| Website hosting | GitHub Pages |
| Deployment | GitHub Actions workflow: `.github/workflows/pages.yml` |
| Availability checks | GitHub Actions workflow: `.github/workflows/uptime.yml` |
| Database | Supabase (PostgreSQL) |
| Database schema and policies | `supabase/schema.sql` plus SQL upgrade files |
| Server-side functions | Supabase Edge Function under `supabase/functions/shop/` |
| Admin interface | Custom files under `admin/` |
| Shop configuration | `site-config.js` |
| Product demo data | `catalog.js` |
| Payments | Razorpay integration is documented in `ADMIN-SETUP.md` |
| Customer authentication/chat | Supabase Auth and Google sign-in are documented in `ADMIN-SETUP.md` |

No `package.json` exists at the repository root. Do not assume this project uses npm, Vite, React, Next.js or another bundler.

## Confirmed website and admin capabilities

The repository's `README.md` and `ADMIN-SETUP.md` describe:

- Storefront pages for homepage, product detail, journal, policies and order tracking.
- Admin areas for dashboard, orders, products, customers, messages, chat, reviews, content, homepage management, pages, SEO, analytics, uptime and team administration.
- Product management including images, pricing, sizes, pot colours and stock.
- Supabase-backed order, customer, content and analytics data.
- Razorpay payments and order tracking through a Supabase Edge Function.
- Optional Google Sheets CSV catalog source (documented as not configured in the setup guide).
- GitHub Pages deployment from `main`.

These are documented project capabilities. Their current live configuration and end-to-end production readiness have not been independently verified in this repository-only audit.

## Key repository paths

- `index.html`, `styles.css`, `script.js`, `homepage.js`, `product.html`, `journal.html`, `policies.html`, `track.html`
- `catalog.js`, `site-config.js`, `chat.js`
- `admin/index.html`, `admin/admin.js`, `admin/admin.css`, `admin/homepage-admin.js`
- `supabase/schema.sql`
- `supabase/upgrade-2026-11-hero-slider.sql`
- `supabase/upgrade-2026-11-stock-reviews.sql`
- `supabase/functions/shop/index.ts`, `handler.ts`, `handler_test.ts`
- `.github/workflows/pages.yml`, `.github/workflows/uptime.yml`
- `README.md`, `ADMIN-SETUP.md`, `CATALOG-SHEET-SETUP.md`

## Known facts and unverified items

1. GitHub repository visibility was **Public** at the time of this audit. Public visibility means committed source and assets can be read by anyone.
2. `site-config.js` contains a Supabase publishable/anon key. The file comments and setup guide state that this key is intended to be public. Never put a Supabase service-role/secret key in client-side files or Git.
3. The repository audit did not inspect Supabase dashboard settings, live database contents, Razorpay dashboard configuration, Gmail credentials, Google OAuth settings, DNS settings or production payment flows.
4. The audit did not run the website locally, execute the Edge Function tests or perform a security review of every database policy and server function.
5. No root `package.json` was found. Determine the documented/runtime test commands before installing any dependencies.
6. Existing remote branches include several `claude/*` feature branches. Check their ancestry and pull-request status before reusing, merging or deleting them.

## Immediate priorities

- [ ] Review repository visibility and decide whether source code should remain public.
- [ ] Audit the current and historical Git contents for accidentally committed secrets; rotate any credential found.
- [ ] Confirm that production Supabase RLS policies and Edge Function secrets are configured securely.
- [ ] Verify GitHub Pages deployment and the custom domain.
- [ ] Establish a repeatable local smoke-test process for storefront and admin.
- [ ] Verify Razorpay test-mode and live-mode flows separately before accepting live payments.
- [ ] Keep this status file updated after each major feature or architecture change.
