# AGENTS.md — instructions for any AI coding agent working on Disom Baha

Read this whole file before changing anything. Then read the handover documents in `docs/ai-handover-system/`: `AI_HANDOVER.md` (handover protocol between AI tools), `PROJECT_STATUS.md`, `DEVELOPMENT_RULES.md`, `CHANGELOG.md` and, for CMS work, `docs/cms/README.md` (all in the website folder / repository root).

## The project in one paragraph

Disom Baha (https://disombaha.com) is an Indian online plant shop. The website is **plain static HTML, CSS and JavaScript, with no build step, no framework and no `package.json`**. It is hosted on **GitHub Pages** from the repository `sukhentudu/disom-baha-storefront` (branch `main`). All live data comes from **Supabase** (Postgres database, login, file storage, one server function) in the browser. Payments use Razorpay through the Supabase Edge Function `shop`. The owner manages day-to-day content in the admin panel at `/admin/`.

## Do not

- Do not add React, Vue, Next.js, Vite, npm packages, a bundler or a build step. The owner explicitly decided: **plain JavaScript only**. One small library from a CDN is acceptable only if pinned to an exact version with an `integrity` hash, like the Supabase client in `admin/index.html`.
- Do not put secrets in any file: no Supabase `service_role`/secret key, Razorpay secret, Gmail password, GitHub token. The **publishable** Supabase key in `site-config.js` is public by design and is fine.
- Do not weaken database security (row-level security policies, `is_admin()` checks, `revoke`/`grant` lines) to make something work.
- Do not change product `id` values. They appear in URLs, carts and past orders.
- Do not rename or move existing pages (`index.html`, `product.html`, `journal.html`, `policies.html`, `track.html`, `admin/`). Their URLs are live and indexed.
- Do not edit `main` directly. Use a branch and a pull request.
- Do not run SQL against the real database unless the owner asks, and never destructive SQL (`drop`, `delete`, `truncate`) on real data.
- Do not invent data (fake sales, reviews, visitor numbers).

## File map

| Path | What it does |
| --- | --- |
| `index.html` | Homepage. Text with `data-c="key"` can be overridden from admin (stored in `site_settings`). |
| `product.html` | Product detail page (`product.html?product=snake`). |
| `journal.html`, `policies.html`, `privacy.html`, `terms.html`, `refunds.html`, `shipping.html`, `contact.html`, `track.html` | Plant care journal, delivery & policies, privacy policy, terms, refunds & cancellation, shipping, contact us, order tracking. |
| `shop.html`, `collections.html`, `categories.html`, `help.html`, `about.html`, `favourites.html`, `credits.html` | Shop all page (collection links `shop.html?light=low` etc. title the page), (search, filters, category chips; `?category=<slug>`) collections landing page, and photo credits for Wikimedia Commons images. |
| `styles.css` | All storefront styles. **Every colour is a token** in `:root`: brand roles `--color-*` (text, bg, surface, primary, accent, border, …) and palette shades `--palette-*`. Never add a hard-coded colour outside `:root` (the token test fails); reuse a role, or add a palette token. |
| `script.js` | Storefront logic: catalogue loading from Supabase, filters, cart, checkout (`place_order`), settings-driven text, breadcrumbs. |
| `homepage.js` | Homepage hero carousel and section order (from `hero_slides` + `site_settings`). |
| `chat.js` | Chat box: the customer types a message and Send opens WhatsApp with it filled in; Google sign-in is not used (it is off in Supabase Auth). A conversation from an earlier sign-in still opens. |
| `catalog.js` | Demo catalogue used only when Supabase is not configured. |
| `site-config.js` | Supabase URL + publishable key, site URL. |
| `admin/index.html`, `admin/admin.js`, `admin/admin.css` | Admin panel: orders, products, customers, messages, chat, reviews, content, pages, SEO, analytics, uptime, team. |
| `admin/admin.css` design tokens | The admin's colours, radii, shadows and spacing are CSS variables (`--color-*`, `--tint-*`, `--status-*`, `--radius-*`, `--shadow-*`, `--space-*`) in the "DISOM BAHA admin design tokens" block. Use them instead of new hard-coded values. Icons: `icon("name")` from `admin/icons.js`. |
| `admin/` navigation | Sidebar in `admin/index.html` (flat list with expandable `details.nav-grp` groups); a screen is a `<section data-section="x">` plus a menu link `data-nav="x"` and a loader in the `sections` map in `admin.js`. Unbuilt features are listed on the Platform Roadmap (`#roadmap`), never as menu links or fake screens. Don't add a second menu link to a screen that already has one (old addresses such as `#orders-pending` keep working through `ORDER_VIEWS` / `VIEW_ALIASES`). |
| `admin/catalog-admin.js` | Categories, Collections and the product editor's extra photos (registers its screens in `sections`; exposes `window.catalogAdmin` to `admin.js`). |
| `shared/editor-engine.js`, `shared/editor-inspector.js` | The shared visual editing engine (`window.DisomEditor`): document, selection, undo/redo, autosave, structure operations, publish checks, device frames; and the property/style inspector built from component schemas. Both admin workspaces use them; never add a second history or inspector to a workspace. Unit tests: `node tests/node/editor-engine.test.js`. |
| `admin/builder.js` | Website Builder: pages list, workspace (library, layers, saved sections, canvas, property/style/page panels, undo/redo, autosave, preview, publish, versions). Exposes `window.cmsBuilder` and `window.cmsFitFrame`. |
| `admin/simple-mode.js`, `admin/builder-wp.js` | Simple mode (default short menu + task home; "Show all tools" switches, saved in localStorage `disom-admin-mode`) and the WordPress-style builder layer (full screen, "+" inserter, List view, settings panel toggle, keyboard shortcuts). Tests set `disom-admin-mode=all` via `fake-supabase.js` unless they test Simple mode. |
| `admin/order-print.js` | Orders list tick boxes and printing of packing slips / address labels through a hidden `#print-area` (print CSS in `admin.css`). |
| `admin/stock-alerts.js` | Inventory → "Customers waiting for a plant" (table `stock_alerts`; email ones are sent by the shop function's notify route). |
| `admin/order-alerts.js`, `shared/courier.js` | New-order chime / notification while the admin is open; courier tracking links from the order's tracking text. `scripts/build-seo.js` also writes `google-feed.xml` for Google Merchant Center. |
| `admin/menu-families.js` | Full admin menu families: one menu link per family of related screens and the tab strip `#screen-tabs` under the top bar (table `FAMILIES`). Member links stay in the page with class `fam-member` (hidden by CSS); a new screen that belongs with others goes into a family here. Staff limits via `menuFamilies.applyRole()`. |
| `admin/staff-roles.js` | Staff roles (Packer, Support; table `staff_users`): menu and screen limits in the admin. The database rules in `supabase/upgrade-2026-12-staff-roles.sql` are what enforce them; owners stay in `admin_users` and `is_admin()` is unchanged. |
| `admin/gutenberg.html`, `admin/gutenberg.js`, `admin/gutenberg.css` | Optional WordPress block editor (Gutenberg) for Website Builder pages; saves `wp-block` sections rendered by `shared/cms-components.js` through `sanitizeWpHtml`. Its own CSP allows inline styles; the main admin does not. |
| `shared/phone-landing.js` | Phones only: a visitor arriving on the home page from outside is sent to Shop All once per visit (bots, internal links and ?/# URLs are left alone). |
| `admin/visual-editor.js` | Live Visual Editor on the shared engine: storefront pages in a same-origin frame with a floating toolbar; edits are bind-* nodes in the page's overlay (`cms_pages` kind `overlay`), draft-first; publishing writes values to `site_settings` and styles reach visitors through `shared/site-overlay.js`. Builder pages open in direct mode. |
| `shared/theme-mode.js` | Light / dark mode for visitors (in `<head>`, not deferred). Owner switch: `cms_globals.theme.darkMode` (`off` / `toggle` / `system`). Dark colours: the `:root[data-theme="dark"]` block in `styles.css` (same rule: no hard-coded colours outside token blocks). |
| `shared/site-overlay.js` | Read-only overlay reader on the 5 storefront pages (published styles; `?cms-preview=1` shows the admin's draft). Also builds the overlay CSS inside the editor. Mark new editable sections with `data-cms-section="name"`. |
| `shared/cms-components.js` | The CMS section library (`window.DisomCMS`): fields, defaults, renderer and per-device style → CSS, shared by `page.html` and the builder. Add a section here; `tests/node/cms-sample-docs.js` then checks it against the database's validation. |
| `page.html`, `shared/cms-page.js` | Public pages made in the builder (`page.html?p=slug`), the draft preview (`?preview=1`) and the builder canvas (`?builder=1`, postMessage from the admin only, same origin). |
| `admin/media.js` | Media Library and the image picker (`window.DisomMedia`: `upload`, `prepare`, `pick`). `uploadImage()` in admin.js goes through it, so every upload is resized/WebP'd and listed in `cms_media`. |
| `admin/site-globals.js` | Theme Settings and Navigation: drafts of `cms_globals` theme / header / footer with live preview (`?globals-preview=1`), publish and history. The storefront applies them through `shared/site-overlay.js`. |
| `admin/newsletter.js` | Customer Care → Newsletter: sign-ups from the Newsletter section (`newsletter_subscribers`), CSV export, unsubscribe, remove. |
| `admin/homepage-admin.js` | Homepage Management: hero slider, sections, featured plants, promo banners, history & backups. |
| `supabase/schema.sql` | Full database setup, safe to re-run. `supabase/upgrade-*.sql` are the individual upgrades (already applied to production). |
| `supabase/functions/shop/` | Edge Function (Deno/TypeScript): Razorpay create/verify/webhook, contact form, chat, order emails. Deployed separately to Supabase. |
| `supabase/tests/` | SQL tests on a throwaway local Postgres (`run-local.sh`). |
| `tests/browser/` | Browser tests run with Playwright against a local copy of the site, using `fake-supabase.js` instead of the real Supabase (`admin-mfa.test.js`, `admin-shell.test.js`, `storefront-tokens.test.js`, `catalog-admin.test.js`, `website-builder.test.js`, `builder-components.test.js`, `builder-workspace.test.js`, `visual-editor.test.js`, `media-library.test.js`, `site-globals.test.js`, `newsletter.test.js`, `dark-mode.test.js`, `shop-page.test.js`, `mobile-app.test.js`, `admin-mobile.test.js`, `page-banners.test.js`, `orders-workflow.test.js`, `catalogue-tools.test.js`, `platform.test.js`, `seo-tools.test.js`, `menus-themes.test.js`, `checkout-extras.test.js`, `email-webhooks.test.js`, `simple-mode.test.js`, `footer-extra.test.js`, `order-tools.test.js`, `shop-extras.test.js`, `courier-alerts.test.js`, `staff-roles.test.js`, `gutenberg.test.js`, `site-search.test.js`, `product-gallery.test.js`, `admin-paging.test.js`, `menu-families.test.js`, `chat-whatsapp.test.js`; e.g. `node tests/browser/admin-shell.test.js http://localhost:8765`). |
| `docs/ai-handover-system/` | Handover protocol, project status, development rules, changelog. |
| `docs/cms/README.md` | CMS content model, publishing and public API. |
| `.github/workflows/pages.yml` | Publishes the site to GitHub Pages on every push to `main`. |
| `.github/workflows/uptime.yml` | Hourly uptime/SSL/database check. |
| `ADMIN-SETUP.md` | Owner's setup guide (Supabase, domain, payments, chat, homepage management). |

## How data flows

- Pages ship with sensible default text in the HTML. On load, `script.js` fetches `site_settings`, products, SEO etc. from Supabase with the publishable key and replaces the defaults. **So most content changes are made in the admin panel, not in code.**
- Visitors can only read public data. Everything else goes through database functions that validate input: `place_order`, `track_order`, `submit_review`, `submit_contact_message`, `cms_get_page`, … Admins are users listed in `admin_users`, and every admin action is checked in the database with `is_admin()`.
- Prices are always recomputed in the database (`place_order`); never trust prices from the browser.

## Database (Supabase project `prpnlxxplddmarxnugsw`, Mumbai, Free plan)

Main tables: `products`, `orders`, `order_events`, `reviews`, `posts`, `site_settings`, `page_seo`, `hero_slides`, `homepage_versions`, `chat_threads`, `chat_messages`, `contact_messages`, `page_views_daily`, `admin_users`; CMS tables `cms_pages`, `cms_globals`, `cms_sections`, `cms_redirects`, `cms_versions`, `cms_audit_log`.

To change the database:
1. Write a new file `supabase/upgrade-YYYY-MM-<name>.sql` that is **additive** and **safe to run twice** (`create … if not exists`, `create or replace`, `drop policy if exists` before `create policy`). Append the same SQL to `supabase/schema.sql`.
2. Add tests in `supabase/tests/` and run them on a local Postgres (see `docs/cms/README.md`).
3. The owner (or an agent they authorise) runs the file in Supabase → SQL Editor. Say clearly in the pull request that this manual step is needed.

## How to test a change

- Serve the folder locally so relative paths work: `python3 -m http.server 8000`, then open http://localhost:8000/ (the admin is at /admin/). The live Supabase data loads normally.
- Check the browser console for errors on: home (desktop and phone width), `product.html?product=snake`, `journal.html`, `policies.html`, `track.html`, `/admin/`.
- Check desktop (about 1150–1440 px) and phone (about 390 px) layouts for any visual change.
- Don't place real orders on the live site to test; checkout writes real rows.

## How changes go live

Push a branch → open a pull request → review → merge into `main` → GitHub Actions publishes in 1–2 minutes. Database changes are separate (see above). Content changes in the admin are instant and need no deploy.

## CMS project status (big ongoing project)

The owner is building a CMS + visual page builder + visual editor + headless content API, in 10 phases. Approved decisions:

1. **Builder:** plain JavaScript + a small drag-and-drop library (SortableJS), component registry shared by storefront and admin, property inspector, reusable sections, responsive controls, undo/redo, live preview. No React migration.
2. **URLs:** clean URLs (`/about/`, `/collections/indoor-plants/`) generated by the GitHub Pages workflow at deploy time from published Supabase content; keep all existing URLs; redirects where needed.
3. **Security:** MFA (authenticator app) for admins; leaked-password protection is NOT available on the Free plan; only admins write CMS content; never expose service-role keys.
4. **Hosting/plan:** stay on Supabase Free; optimise images in the browser (resize + WebP) before upload.
5. **Variants:** per-size stock only where needed; products without variants keep today's checkout path, with tests for holds, deductions, failures and concurrent orders.
6. Draft → preview → publish → restore for everything; content changes must not need a code deploy.

Progress:
- Phase 1 (audit): done.
- Phase 2.1 (CMS database core: pages, globals, reusable sections, redirects, versions, audit log, publish/restore functions, public read functions): done (pull request #14).
- Phase 2.2 (two-step login for admins, Security & Profile screen): done.
- Phase 2.3 (design tokens for storefront and admin, no visible change on the storefront): done.
- Next: 2.4 categories, collections, product images, extra product fields · 2.5 media library + image optimisation. Then phases 3–10: dashboard, content management screens, visual builder, visual editor, headless API, theme/SEO/publishing, testing, docs.

Work in small, tested pull requests and update `docs/ai-handover-system/CHANGELOG.md` and `docs/ai-handover-system/PROJECT_STATUS.md` with each one.
