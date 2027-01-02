# Changelog

This changelog records meaningful project and development-process changes. Add newest entries first. Do not invent historical entries from commit titles alone; link to the relevant pull request or commit where available.

## 2027-01-01

### Product photos: 14 main plant photos updated to studio woven-basket style (Batch 1)
- Replaced 14 raw product photos under `assets/products/` (`aglaonema`, `aloe-vera`, `aparajita`, `areca-palm`, `bougainvillea`, `hibiscus`, `ixora`, `jade-plant`, `jasmine`, `mammillaria`, `marigold`, `orchid`, `rose`, `syngonium`) with realistic `900×900` WebP studio photographs matching the woven water-hyacinth basket and warm cream background aesthetic.
- Remaining 14 main photos and 7-angle extra gallery sets per plant (`product_images`) are tracked for subsequent batches.

## 2026-12-23

### Chat box: WhatsApp instead of Google sign-in
- Customers type their message in the chat box; Send (or Enter) opens WhatsApp to the shop's number with the message filled in (`wa.me/<number>?text=…`), and they confirm the send in WhatsApp. An empty message opens nothing.
- "Continue with Google" led to Supabase's "Unsupported provider: provider is not enabled" page (Google sign-in and new sign-ups are off in Supabase Auth). The chat box now sends to WhatsApp (`whatsapp_number` from Admin → Content), with a send button in the floating WhatsApp button's green; the extra "Prefer WhatsApp?" link is gone.
- `chat.js` no longer loads the Supabase sign-in library or calls Google; a conversation from an earlier sign-in (stored session) still opens as before. `signIn()` and the `.chat-google` / `.chat-alt` styles are removed.
- New `tests/browser/chat-whatsapp.test.js` (desktop and phone; works with the sign-in library blocked). All 35 browser tests pass.

## 2026-12-18

### Admin menu: 36 links, tabs for related screens (step 3 of the menu cleanup)
- The full menu ("Show all tools") goes from 72 links to 36, in the same 8 groups. Related screens share one menu link and a tab strip under the top bar: Categories & Collections, Stock, All Customers, Inbox, Discounts & Coupons, Email & Campaigns, Homepage, Publishing, Blog Posts, SEO, Sales Reports, General Settings, Users & Security, Integrations.
- New `admin/menu-families.js` holds the family table. Member links stay in the page with class `fam-member` (hidden by CSS) because the breadcrumb, admin search, badges and staff roles read them; every address (`#drafts`, `#sitemap`, `#orders-pending`, …) still opens its screen with the family link highlighted and its tab selected. It wraps `updateShell()` to draw the tabs.
- Family links show the total of their screens' badges (Inbox = messages + chats), each tab its own; the group badge does not count them twice (`.fam-badge`, not `.nav-badge`).
- Staff: `staff-roles.js` calls `menuFamilies.applyRole()`; a family link shows if the role may open any of its screens and opens the first allowed one, and tabs it may not open are hidden.
- Simple mode is unchanged (no tab strip). No screen, address or database change.
- New `tests/browser/menu-families.test.js`; `staff-roles.test.js` checks family links and tabs per role; `admin-mfa.test.js` reaches Security through Users & Security. All 34 browser tests pass.
- Design and plan: `docs/superpowers/specs/2026-12-18-admin-menu-step3-design.md`, `docs/superpowers/plans/2026-12-18-admin-menu-step3.md`.

## 2026-12-17

### Admin: no more blocked-script error in the console
- Pages, SEO checks and the Visual Editor read storefront pages with `DOMParser` for their default text. Chrome checked the font link's `onload="this.media='all'"` against the admin's stricter CSP and logged "Executing inline event handler violates … script-src", which failed `admin-shell`, `website-builder`, `site-globals` and `visual-editor`. New `parseStorePage()` in `admin/admin.js` strips inline `on…=` attributes before parsing. The CSP is unchanged. All 33 browser tests pass.

### Orders and Customers load 50 at a time
- `admin/admin.js`: the Orders and Customers screens fetch one page of 50 (`range` + `count: "exact"`) with status, payment and search filters applied in the database (`.or(... ilike ...)`, phone digits from 4 digits up), instead of loading up to 2,000 orders / 5,000 customers and filtering in the browser. Previous / Next under each table; search waits 300 ms after typing. CSV export still gets every matching row (up to 5,000). Orders beyond the 2,000th now show. Returns, Payments and printing look orders up through `knownOrder()`. Search now matches one column at a time (a name or a city, not "name city" together).
- Review fixes: Returns always reads current orders; a page left empty by a delete moves back to the last page with rows; Previous / Next change the page only once it has loaded; printing follows the table order and drops deleted orders; old addresses such as `#orders-pending` highlight their screen's menu link; the fake's `or` throws on operators it does not model.
- `tests/browser/fake-supabase.js` models `range`, simple `or` filters and the total count before limit; new `tests/browser/admin-paging.test.js`.

### Admin menu: 8 groups instead of 13 (step 2 of the menu cleanup)
- Sidebar groups are now Orders, Products, Customers & Support, Marketing, Website, Content & SEO, Reports, Settings. Customer Support joined Customers; Publish Manager joined Website; SEO joined Content; Users & Permissions and Integrations & API joined Settings. No screen, link or address changed.

### Admin menu: fewer duplicate links (step 1 of the menu cleanup)
- Sidebar goes from 83 to 73 links. Removed the four "Soon" placeholders (API Keys, Shipping Integrations, Roles & Permissions, Currency & Tax; they stay on the Platform Roadmap), the four order-status shortcuts (Pending / Processing / Shipped / Delivered: use the status filter on All Orders) and Support Tickets / Contact Form Submissions (same screens as Customer Inquiries / Messages). Old addresses such as `#orders-pending` and `#support-tickets` still work. Tests updated; `admin-shell` and `website-builder` already failed before this change on an inline event handler blocked by the CSP.

## 2026-12-11

### Shopping animations, round 2
- `shared/motion.js` + styles: second product photo on hover (first `product_images` row, fetched on first hover), price count-up on size change, bag badge jiggle when the count rises, cards settle in on load/filter, chip colour transitions, hero parallax, ticker glow on hover, sprout loader while the product grid is empty, pull-to-refresh leaf (iPhone / installed app only; Android Chrome has its own), review stars fill in view, swipe left to remove a bag item on phones, tilting watering can on the Plant Care journal. No free-delivery progress bar: delivery is already free across India.

### Shopping animations
- New `shared/motion.js` (loaded on every storefront page) plus a "Shopping animations" block at the end of `styles.css`: add-to-bag photo flies into the bag and the count pops, sections/cards fade up on scroll, heart pop, card lift/press, page fade (cross-document view transitions), springy bag drawer, swaying stamp leaf and logo breeze on hover, shimmer while photos load, button press, leaf confetti after an order. All off with reduced motion and inside the admin editors.

## 2026-12-10

### Self-updating bestsellers
- Homepage "The bestsellers" ranks plants by real sales of the last 30 days (database function `bestseller_ids`, recent sales weigh more; visitors never see sales numbers). 5 to 10 plants: pinned (featured) first, then ranked, topped up to 5. More than 5 scroll sideways in an endless loop (pauses on hover/touch, manual scroll, off for reduced motion). "#1 Bestseller" / "Trending" badges. Admin → Featured Plants gains a Hide column (`products.bestseller_hidden`). Needs `supabase/upgrade-2026-12-bestsellers.sql` run in the SQL Editor.

## 2026-12-10

### Liquid glass
- Search panel and its backdrop use a frosted "liquid glass" look (blur + translucent panel); the header turns to glass when the page scrolls; no lingering focus ring on header icons after a mouse click (keyboard focus ring kept). CSS only, tokens only.

## 2026-12-10

### Sample reviews removed from demo plants
- The placeholder "Demo review" text is deleted from the four demo plants in `catalog.js` (PR 90 only hid it). The product page still skips any review on a plant marked demo (a sheet or database row may carry one), and otherwise shows "No verified reviews yet" when there is none.

## 2026-12-09

### Demo notes removed from the shop
- No "demo" wording for shoppers: price note is "Final amount confirmed in WhatsApp", stock reads "In stock", no DEMO tag on cards or "demo plants" count, no automatic catalogue note, no "demo order request" at checkout or in the WhatsApp message. Sample reviews on demo plants are not shown (no fake reviews); the product page shows "No verified reviews yet". Product text that itself says "(demo)" is product content, edited in Admin → Products.

### Product photos: no "Demo product image" box
- The "Demo product image" label on product photos is hidden (`styles.css`); the demo price note beside the price still marks demo products.

### Updates show at once
- `sw.js` (cache v2): styles and scripts now load from the network first (saved copy only offline), so visitors who installed the offline helper see site updates immediately instead of an older saved copy. Images keep the fast cache.

### Photo labels moved to the bottom-left
- Product photo labels (e.g. "Air purifying", "Easy care") now sit at the bottom-left as small rounded pills on product pages and shop cards, so the logo in the top-left of product photos stays visible (`styles.css`).

### Product photo gallery
- Product pages now show the extra photos saved in Admin (table `product_images`, which the site never loaded before): arrows on the photo, thumbnails below, swipe on phones, arrow keys, and the "01 / 07" count (`setupProductGallery()` in `script.js`). Plants with one photo look as before. Tests: `tests/browser/product-gallery.test.js` (6).

### Removed: slide preview cards and "How it works"
- Homepage no longer has the slide preview cards under the banner or the "How it works (Auto Slider)" strip (`index.html`); their admin settings are gone too (Homepage sections list, "Show slide preview cards" option, "How it works" text fields, `homepage.js` default order). The hero slider itself is unchanged.

### Shop filters like a shopping app
- Shop page: a bar with a round search box, a "Filters" button (badge = number of chosen filters) and Sort (Recommended, price low/high, name). Filters open in a side panel on computers and a bottom sheet on phones, with Clear all and "Show N plants" (`buildFilterSheet()` in `script.js`; the fields stay in the same form). Category chips scroll in one row on phones. Tests: shop-page (44).

### Phones: Shop All first
- The phone app bar's Categories tab is now Shop All (`shop.html`, active on shop, categories, collections and product pages); the Search tab is `#search` and opens the universal search.
- `shared/phone-landing.js` (loaded first on `index.html`): on screens up to 720 px, a visitor arriving from outside (link, Google, typed address) is sent to `shop.html` once per visit; links inside the site, URLs with ?/# and search-engine bots are left alone. Tests: mobile-app (20), site-search.

### Simple mode: Home shows the full dashboard
- In Simple mode, Home now shows the full dashboard (sales and visitors, inventory alerts, recent orders, content status, quick actions, live preview) instead of the short to-do page; the menu item keeps the name Home (`admin/admin.css`). Tests: simple-mode (8).

## 2026-12-08

### Universal search
- The header search icon, the phone app's Search tab, "/" and Ctrl+K open one search box (end of `script.js`, styles in `styles.css`) instead of jumping to the shop: plants (from the loaded catalogue), categories and plant-care guides (loaded on first open), and the site's pages (shipping, refunds, track order, contact…). Enter opens the first result; "See all plants" opens `shop.html?q=`. Tests: `tests/browser/site-search.test.js` (10); all 31 browser suites pass.

### Homepage polish
- Hero: soft cream wash behind the text on wide screens so the headline stays readable over photos; larger, clearer trust strip; rounded category tiles, product photos and journal images with gentle hover lifts; the "Plant questions?" band is a rounded card. CSS only (`styles.css`, tokens only).

### Header polish
- Header: hairline and soft shadow once scrolled, accent underline on menu hover and for the current page (`aria-current`, set in `script.js`), round hover on icons, accent count badges, tagline hidden below 1280 px (it repeats the hero), one-line announcement bar on phones. Tests: footer-extra (18).

## 2026-12-07

### Footer clean-up
- One layout: logo, tagline and all contact details (WhatsApp, phone, email, city/address, Google badge) in the first column, then Company (now also Shop, Plant Care Journal, Photo Credits), Help, Shipping & Returns and Legal. The old row of links is hidden; any extra link added in Admin → Site settings is folded into Company. Stacks on smaller screens. Tests: footer-extra (16).

### Footer links in four columns
- Footer links are now four columns: Company (About Us, Contact Us), Help (Help & FAQ, Track your Order), Shipping & Returns (Shipping, Return, Refund & Cancellation), Legal (Store Policies, Privacy, Terms); 2 × 2 on tablets and phones. Tests: footer-extra (16).

### Footer links in two columns
- The footer Help list is now two columns, "Help" (About Us, Track your Order, Help & FAQ, Contact Us) and "Policies" (Store, Shipping, Return, Refund & Cancellation, Privacy, Terms), with small accent-underlined headings and a hover nudge; left-aligned on phones.

### WordPress block editor (Gutenberg) for Website Builder pages
- `admin/gutenberg.html` + `gutenberg.js` + `gutenberg.css`: the WordPress block editor (Automattic's Isolated Block Editor 2.31.0, GPL, with React 18.3.1, from jsDelivr with integrity hashes; about 4 MB, loaded only on this page). Owners only (`my_admin_role()`). Safe core blocks only (paragraph, heading, list, quote, image, gallery, buttons, columns, group, cover, media & text, table, details, separator, spacer, code…); no Custom HTML or embeds. Image Upload saves to `site-images/wordpress/` and the Media Library. Save draft (revision-checked), Publish (normal `cms_publish_page`), Ctrl+S.
- Storage: each top-level block is a `wp-block` section (`props.html`, max 20,000 characters) in `cms_pages.draft`; sections from the normal builder are kept above. No database change. `shared/cms-components.js` renders `wp-block` through an allowlist sanitizer (`sanitizeWpHtml`); `shared/cms-page.js` loads `@wordpress/block-library@9.24.0` styles only on pages with WordPress blocks. The normal builder shows these blocks but does not offer them in its library.
- This page's CSP allows inline styles (the WordPress editor needs them); the rest of the admin keeps its stricter CSP.
- Website Builder: "WordPress editor" on each page and "New page in WordPress editor". To go back, just use Edit / Create page as before.
- Tests: `tests/browser/gutenberg.test.js` (11, needs internet for the editor files); all 30 browser suites pass.

### Staff roles (Packer, Support)
- Database (`supabase/upgrade-2026-12-staff-roles.sql`, applied): `staff_users` (packer / support), `has_staff_role()` (same two-step login rule as `is_admin()`), `my_admin_role()`, `add_staff_by_email()`. `is_admin()` and all owner rules are unchanged; staff get only extra rules: packers read orders, edit tracking/notes and may set Confirmed/Shipped/Delivered through `set_order_status` (never cancel or delete); support reads orders, handles messages, chat (including `admin_chat_reply`) and reviews. Only the first guard line of those two functions was widened.
- Admin (`admin/staff-roles.js`): sign-in uses `my_admin_role()`; staff see only their screens (packer: Orders, Inventory; support: Messages, Chat, Reviews, Orders read-only) and land on the first; Team screen adds and removes staff.
- Tests: `supabase/tests/staff_roles_test.sql`, `tests/browser/staff-roles.test.js` (9); all 29 browser suites pass.

### Courier tracking links, Google Shopping feed, new-order alerts, daily summary
- `shared/courier.js`: the order's "Courier / tracking" text (e.g. "Delhivery: 1234567890") becomes a tracking link on the tracking page and in the Dispatched WhatsApp message (Delhivery, Shiprocket, Blue Dart direct; any other number via 17TRACK). No courier API account needed.
- `scripts/build-seo.js` also writes `google-feed.xml` (Google Merchant Center product feed) at each deploy and daily; demo products and products without a photo are left out.
- Admin: "Turn on order alerts" on Orders (`admin/order-alerts.js`): while the admin is open, a chime, a browser notification and the count in the tab title for each new order (unfinished checkouts ignored).
- Shop function (deployed, version 7): the notify route sends the owner a morning summary once a day after 8 am IST (yesterday's orders and sales, orders to pack, low stock, unanswered messages and chats, pending reviews, customers waiting for stock). Admin → Content → Daily summary email turns it off (`site_settings` `daily_summary`, `daily_summary_sent`).
- Tests: `tests/browser/courier-alerts.test.js` (9), shop function (15); fake-supabase models `gt`; all 28 browser suites pass.

### Review photos, 7-day review email, back-in-stock alerts, Goes well with
- Database (`supabase/upgrade-2026-12-reviews-stock-pairs.sql`, applied): `products.pairs_with`; `reviews.photos` (max 3) with a public `review-photos` bucket that accepts uploads only into a pending review's folder within an hour (max 3, 3 MB, JPEG/PNG/WebP); `submit_review` returns the review id; `attach_review_photos()`; `orders.review_asked_at` + `claim_review_requests()` / `finish_review_request()`; `stock_alerts` (admin-only) + `request_stock_alert()` (visitors, sold-out plants only, email or phone) + `claim_stock_alerts()` / `finish_stock_alert()`.
- Shop function (deployed, version 6): the notify route (every 2 minutes) also sends "How is your plant settling in?" 7 days after delivery (orders with an email and no review) and back-in-stock emails.
- Website: review form takes up to 3 photos (shrunk to 1600 px JPEG in the browser); approved review photos on product pages; "Tell me when it's back" on sold-out plants; "Goes well with" on product pages and in the bag (admin pairs, else same-category in-stock plants) with one-tap add. Product page no longer says free delivery.
- Admin: product editor "Goes well with"; Reviews show photos (deleting a review removes them); Inventory lists customers waiting for a plant (WhatsApp button once back, Done) (`admin/stock-alerts.js`).
- Tests: `supabase/tests/reviews_stock_pairs_test.sql`, shop function (14), `tests/browser/shop-extras.test.js` (16); all 27 browser suites pass.

### Policy page cleanup, WhatsApp order updates, packing slips and labels
- `policies.html` no longer says "demo": delivery (charges at checkout, 1-3 day dispatch, 3-7 day delivery), safe packing, 7-day replacement (`#returns`), payment & confirmation, cancellations & refunds, linking the Shipping and Refund pages. `about.html` no longer promises free delivery. (An unpublished admin draft overlay of the policies page still edits the old badge text; it does nothing unless published.)
- Admin order view: "Send an update on WhatsApp" buttons (Order confirmed, Dispatched with the tracking number, Delivered) open WhatsApp with a ready message and the tracking link (`orderUpdateMessage()` in `admin/admin.js`). Automatic sending would need the paid WhatsApp Business API.
- Orders list: tick boxes, "Print packing slips" and "Print address labels" (`admin/order-print.js`, A4, two labels across). With nothing ticked, orders shown that are confirmed or paid are printed. The shop's address and phone come from Admin → Content.
- Tests: `tests/browser/order-tools.test.js` (10).

### About Us in the footer Help column
- The existing `about.html` is now also the first link in the footer Help column.

### Contact Us page
- New `contact.html`: WhatsApp button, phone / email / address from Admin → Content (hidden until set), order-help links and the existing message form (saved to Messages in the admin). Linked from the footer Help column and the sitemap.
- Tests: footer-extra (15).

### Shipping Policy page
- New `shipping.html` (India only, charges shown at checkout from shipping zones or free, dispatch in 1-3 working days, delivery in 3-7 working days, packing, tracking, receiving, transit damage). Linked from the footer Help column and the sitemap. Owner should review the timelines.
- Tests: footer-extra (13).

### Refund & Cancellation Policy page
- New `refunds.html` (free cancellation before dispatch, shop cancellations refunded in full, 7-day damaged-plant replacement or refund, what is not refundable, refunds to the original method started within 2 working days, coupons and gift cards). Linked from the footer Help column and the sitemap. Owner should review the timelines.
- Tests: footer-extra (12).

### Terms & Conditions page
- New `terms.html` (orders confirmed before acceptance, living plants vary, prices and Razorpay, codes, delivery, 7-day replacement, cancellation before dispatch, reviews, site content, liability within the Consumer Protection Act 2019, Indian law). Linked from the footer Help column and the sitemap. Owner should review the wording.
- Tests: footer-extra (11).

### Privacy Policy page
- New `privacy.html` (what is collected for orders, payments, messages, reviews, newsletter and visit counts; who it is shared with; browser storage; retention; rights under the DPDP Act 2023; security; grievance contact). Linked from the footer Help column and added to the sitemap (`scripts/build-seo.js`). Owner should review the wording.
- Tests: footer-extra (10).

### Footer: address, phone, Google rating badge, Help column
- Every page's footer keeps its links and adds a row (`renderFooterExtra()` in `script.js`): shop address with a pin icon, "Talk to us" phone (tap to call), a Google rating badge (stars filled to the rating, opens the reviews link) and a Help column (Store Policies, Track your Order, Return Policy → `policies.html#returns`, Help & FAQ).
- Admin → Content → "Contact details in the footer" has the new fields (`contact_address`, `contact_phone`, `google_rating`, `google_review_count`, `google_reviews_url` in `site_settings`). Anything blank stays hidden; the badge needs both rating and review count, so no made-up rating is shown.
- Tests: `tests/browser/footer-extra.test.js` (9).

## 2026-12-06

### Simple admin and a WordPress-style editor
- Admin opens in Simple mode (`admin/simple-mode.js`): a short menu (Home, Orders, Plants, Stock, Edit website, Banners, Messages, Discounts, Settings), a "what needs doing" home with big task buttons, and "Show all tools" / "Simple menu" to switch (remembered per browser).
- Website Builder (`admin/builder-wp.js`) works like the WordPress block editor: full screen with a back arrow, "+" block inserter (Blocks / Patterns / Page layouts / My patterns), List view, settings panel (Block / Style) that opens when a block is picked, "Save draft" and Publish; shortcuts `/` (insert), Ctrl+S (save), Ctrl+C / Ctrl+V (copy and paste a block), Ctrl+Shift+D (duplicate), also from inside the page canvas (`shared/cms-page.js`).
- Tests: `tests/browser/simple-mode.test.js` (9), builder-workspace (35); all 24 browser suites pass.

### Later roadmap B and C: email, payments, webhooks, apps, AI images, offline app
- Database (`supabase/upgrade-2026-12-email-webhooks.sql`, applied): newsletter `unsubscribe_token` + `newsletter_unsubscribe()`, `email_campaigns`, `email_sends`, `webhooks` (https only, own secret), `webhook_deliveries`, and an `order_events` trigger that posts signed JSON (no phone, email or address) through pg_net.
- Shop function (deployed, version 5; also carries round A's receipt lines and ₹0 gift-card orders): admin-only `admin-health`, `send-campaign` (subscribers only, batches of 20, 450 a day, unsubscribe footer), `abandoned-email`, `ai-image` (OpenAI gpt-image-1 with OPENAI_API_KEY, 30 a day).
- Admin: Email Marketing, Campaigns, Payment Gateways, Webhooks, Third-party Apps; Abandoned Carts email reminders; AI Image in the Website Builder saves to the Media Library (folder ai-images).
- Website: `unsubscribe.html`; `sw.js` + `offline.html` (pages network-first with offline fallback, assets cached; never the admin or the database); Android install banner.
- Later now holds only Currency & tax (GST, owner's decision), courier integrations and roles & permissions; API keys are Not planned.
- Tests: `supabase/tests/email_webhooks_test.sql`, shop function tests (13), `tests/browser/email-webhooks.test.js` (15), mobile-app (18), builder-workspace; all 23 browser suites pass.

## 2026-12-05

### Later roadmap A: shipping, coupons, gift cards, referrals, abandoned carts
- Database (`supabase/upgrade-2026-12-checkout-extras.sql`, applied): `shipping_zones` (PIN prefix, state or catch-all; fee, free-over, delivery time), `coupons` (percent, fixed, free delivery, gift card balance; min order, use limit, dates; referral owner), `coupon_redemptions`, `quote_order()` for checkout and `checkout_extras()` (database only). `place_order` keeps every earlier check and now adds delivery and the code; `orders.subtotal` stays the amount paid, with new `shipping_fee`, `discount`, `coupon_code`. With no zones delivery stays free.
- Website: coupon / gift card field at checkout; the review shows delivery, discount and total from the database; WhatsApp message and online payment carry them. A gift card covering everything confirms the order without Razorpay.
- Admin: Shipping & Delivery (zones, check an address), Discounts & Coupons, Gift Cards (random codes, balances), Referral Programme, Abandoned Carts (WhatsApp / email follow-up); order view and receipts list delivery and discount. Currency & tax (GST) waits for the owner's decision.
- Tests: `supabase/tests/checkout_extras_test.sql`, `tests/browser/checkout-extras.test.js` (16), shop function test for receipt lines. The shop function itself is redeployed in round B.

### Menus & themes
- Navigation: Add Dropdown and Add Mega Menu work; each extra header link can have dropdown items (one per line, "Label | address | photo"), shown as a dropdown or, for mega menus, a wide three-column panel with photos. Addresses and photos are checked before publishing; the top link may be empty when it has items. The side list's Mobile Navigation, Dropdown Menus, Mega Menus and Breadcrumbs entries work.
- Website: `shared/site-overlay.js` draws published dropdowns; `script.js` binds menus added after load (`window.disomBindNavMenus`).
- Theme & Appearance: Theme Library with five ready-made colour themes (original, Terracotta Sun, Sage Mist, Monsoon Teal, Marigold Festival) applied as a draft, then published. Every Planned roadmap item is now Done. Test: `tests/browser/menus-themes.test.js` (16).

### SEO tools
- Admin → SEO: Meta Titles & Descriptions (opens the SEO screen), Sitemap (what is listed), Redirects (add / delete in `cms_redirects`, safe addresses only), Structured Data (what is added, preview per plant), Search Console (verification code, a whole pasted tag is accepted).
- `scripts/build-seo.js` runs in the Pages deploy and on a new daily schedule (20:23 UTC): writes `sitemap.xml` from live plants, categories, collections, guides and builder pages (55 addresses today), and adds the Search Console tag to `index.html`.
- Website: `404.html` (page not found) follows redirects to this site only; JSON-LD Organization + WebSite search on the home page and Product (price, SKU, stock) on plant pages, with `<` escaped; `shop.html?q=` searches. Roadmap item Done. Test: `tests/browser/seo-tools.test.js` (18).

### Platform roadmap: customers, content, reports, publishing, settings
- 23 menu items built (`admin/platform-admin.js`): Customer Groups, Customer Activity, Customer Inquiries; Blog Categories, FAQs, and Plant Care Guides / Support Tickets / Contact Form Submissions opening their existing screens under their own names; Sales Analytics, Revenue Reports, Product Performance, Customer Analytics, Conversion Reports; Publishing Status, Drafts, Scheduled Publishing, Rollback; General Settings, Store Information, Notifications (browser pop-ups), Backup & Restore (restore adds or updates, never deletes), Activity Logs, Login History.
- Website: the Help page shows the saved FAQs and store details; the journal has category chips (`journal.html?category=…`).
- Database (`supabase/upgrade-2026-12-platform.sql`, applied): `posts.category`, `admin_logins` + `record_admin_login()`, `cms_schedule_page()`, and a pg_cron job every 5 minutes (`cms_publish_scheduled()`). `cms_publish_page` keeps its admin check and now calls `cms_publish_page_internal`, which only the database can run. Roles & Permissions moved to Later.
- Tests: `supabase/tests/platform_test.sql`, `tests/browser/platform.test.js` (46); all 19 browser suites pass.

### Catalogue tools
- Products: Product Variants (sizes with extra price and pot colours for every plant, edited in place), Inventory (stock, value, low / out / not tracked with a saved low-stock level, menu badge, Adjust: received with supplier, damaged, sold offline, returned, stock count, other; CSV), Stock Adjustments (history with reason, supplier, stock after, who; CSV), Suppliers. Analytics: Inventory Reports (plants sold, sales, stock value, best sellers, no sales, changes by reason; 7/30/90 days). Database (`supabase/upgrade-2026-12-inventory.sql`, applied): `suppliers`, `stock_adjustments` and `adjust_stock()`, which changes stock and writes the history together, never below zero; admins only. Roadmap item Done. Tests: `supabase/tests/inventory_test.sql`, `tests/browser/catalogue-tools.test.js` (21); the browser fake can stand in for database functions.

### Orders workflow
- Sales & Orders: Pending, Processing (confirmed or paid), Shipped and Delivered open the Orders screen filtered, with their own title and menu highlight. New Returns & Refunds screen (`order_returns`, admins only; `supabase/upgrade-2026-12-returns.sql`, applied): replacement or refund cases per order, requested → approved → completed or rejected, refund capped at the order total, open-case badge; recording a refund moves no money. New Payments screen from orders: paid online, pay later confirmed, awaiting confirmation, failed attempts, refunded, by period, with CSV export. Roadmap item Done. Tests: `supabase/tests/returns_test.sql`, `tests/browser/orders-workflow.test.js` (15).

## 2026-12-04

### Banner analytics
- New `supabase/upgrade-2026-12-banner-analytics.sql` (applied): `banner_stats_daily` (daily view and click counts per banner, admins read only) and `track_banner()`, which only counts hero slides and page banners that exist; `track_page_view` now also counts the shop, categories, collections, help, about, favourites, credits and track pages. Website: a banner counts one view per visit when half of it is on screen and a click on its button; never in previews or editors. Admin → Banners & Sliders → Banner Analytics: views, clicks and click rate per banner for 7, 30 or 90 days. Roadmap item Done. Tests: `supabase/tests/banner_analytics_test.sql`, `page-banners.test.js` (17); the browser fake now models `gte`.

### Your collections on the website
- Visible collections from Admin → Products → Collections appear on `collections.html` after the four built-in ones and open `shop.html?collection=<slug>` with their plants in order (hand-picked order or rule, via `collection_product_ids()`), name, description, breadcrumb and page title. Choosing a category chip leaves the collection. The builder's Collections block links there too. Roadmap item moved to Done. Checks in `shop-page.test.js`.

### Platform Roadmap brought up to date
- Admin → Platform Roadmap now lists everything built (storefront pages, plant catalogue, phone app layout, admin on phones, banners, breadcrumb styles, glass effect, dark mode) and groups every "Soon" menu item into Next, Planned and Later. Dashboard content status shows 12 built-in pages and the collections status.

### Category, product and video banners
- Banners & Sliders: the Category, Product and Video tabs work (were Soon). Add, edit, hide or delete banners; saved to `site_settings.page_banners` and live on save. Website: category banners above the shop list for that category, product banners under a product's details (one product or every product page), video banners (muted, looping, with a cover image) under the home hero. Image, video and link addresses are checked in the admin and again on the website. Banner Analytics stays Soon. Test: `tests/browser/page-banners.test.js`.

### Website Builder in the owner's reference look
- Selected section on the canvas: green outline with handles, label pill with grip, icon toolbar at its top right (Duplicate, Hide, Lock, Move up/down, Delete) and a "+ Add section" pill. Inspector tabs read Content, Design, Layout, Responsive, Advanced (Style renamed Design, also in the Visual Editor). Filled green tabs, block tiles with drag grips, group headings, "Page:" picker, "AI Image" card marked Soon (not built), Publish with icon. Checks in `builder-workspace.test.js`.

### Admin on phones
- Navigation Menus stacks into one column on phones (it kept a fixed side column and overflowed). The visual editor and page builder open with the phone-size preview on a phone. Built-in menu list shows the current links. New `tests/browser/admin-mobile.test.js`: every admin screen fits an iPhone width, and a change can be made and published from the phone.

### Breadcrumb styles
- Admin → Navigation → Breadcrumbs: Enable on/off and six styles (Classic, Filled / Pill, Arrow, Minimal, Icon + Text, Modern) with a preview. Saved in the header settings (`cms_globals.header.breadcrumbs`), live on Publish; `shared/site-overlay.js` sets `<html data-crumbs>` / `data-crumbs-off`, styles use tokens only. Checks in `site-globals.test.js`.

### Phone: favourites heart in the top bar, Help back in the tab bar
- On phones the favourites heart (with count) shows in the top bar to the right of the logo; the bottom tab bar is Home, Categories, Search, Bag, Help (Help bottom right). The Saved tab is removed.

### Favourites
- Hearts on plant cards are now saved in the browser (`disom-favourites` in localStorage) and listed on the new `favourites.html`. A heart icon with a count in the header (every page) and a "Saved" tab in the phone tab bar open it; Help moved from the phone tab bar to the top menu only. Bag count badge now targets the bag button explicitly. Checks in `shop-page.test.js` and `mobile-app.test.js`.

### Breadcrumbs on the new pages
- Breadcrumbs on Shop all (with category or collection views), Categories, Collections, Help, About us and Photo credits; Plant care already had one. Product pages' trail now goes through Shop all. Proper names for the five plant categories. Duplicate hidden breadcrumb slots removed. Checks in `tests/browser/shop-page.test.js`.

### Phones always get the latest version
- The Pages deploy stamps every local script and stylesheet link with `?v=<commit>` so phones and browsers stop reusing old copies after a deploy (the phone tab bar was live but cached phones kept the old files).

### Phone app layout
- On phones every storefront page gets an app-style bottom tab bar (Home, Categories, Search, Bag with count, Help); the header's bag and search icons hide on phones. Pages without the bag drawer send Bag to `index.html#bag`, which opens it. `manifest.webmanifest` (standalone, 512px icon) lets visitors add the site to their home screen and open it like an app. Test: `tests/browser/mobile-app.test.js`.

### About us page
- New `about.html` (who we are, what we grow, four promises drawn from the existing delivery and plant promise terms, concierge link), linked as "About us" first in every footer. No invented history or numbers.

## 2026-12-03

### Help page
- New `help.html`: frequently asked questions (ordering, delivery, payment, replacement, tracking, care, choosing a plant; drawn from the delivery & plant promise terms) and the "Send us a message" form, moved from the home page. The top menu's Help item opens it on every page. The home page section list in the admin no longer lists the contact form; its texts are still edited under the same keys.

### Categories page
- New `categories.html` with the five category cards (same owner-editable titles and photos as the home page); each opens the shop page for that category. The top menu's Categories item is now a plain link to it (no drop-down) on every page.

### Collections menu item is a plain link
- The top menu's Collections item no longer has a drop-down; on every page it opens `collections.html`.

### Hero buttons open the shop and collections pages
- New hero slides default to "Shop Plants" → `shop.html` and "Explore Collections" → `collections.html` (were `#shop` / `#categories`, which only scrolled the home page). The three live slides were updated in `hero_slides` (draft and published).

### Glass effect
- Admin → Theme Settings → Glass effect: Off, or frosted glass at 20%, 30%, 50% or 100% opacity on the sticky header, menus, product tags, favourite buttons and hero badge. Saved in the theme (`cms_globals.theme.glass`), previewed live, goes live on Publish. `shared/theme-mode.js` sets `<html data-glass>`; styles use tokens only. Checks added to `tests/browser/site-globals.test.js`.

### Home bestsellers show only featured plants
- The home page bestsellers grid now lists only plants ticked as featured in the admin (in featured order; first eight if none are ticked). Its filters are hidden there; the full catalogue, search and filters are on `shop.html`. Checks added to `tests/browser/shop-page.test.js`.

### Collections page
- New `collections.html` with the four collections (Low-light corners, Bright windowsills, Easy-water plants, Gifts under ₹500). Each card and the Collections menu open the shop page filtered to that collection, titled with its name; the menu's last item is now "All collections". Checks added to `tests/browser/shop-page.test.js`.

### Plant catalogue and Shop all page
- New `shop.html`: every listed product with search (name or botanical name), the light/water/size/price filters, and category chips (Indoor, Flowering, Succulents & Cacti, Herbs & Medicinal, Outdoor & Garden). "Shop All", the header search icon, the category menu, homepage category cards and footer "Shop" now open it (`shop.html?category=<slug>` preselects a category).
- 29 new plants with photos in `assets/products/` (Wikimedia Commons, credited on the new `credits.html`, linked from every footer). Four new categories; existing Snake Plant, Monstera, ZZ and Money Plant (Golden Pothos) added to Indoor. New products are marked demo: prices and stock are placeholders to set in Admin → Products.
- Test: `tests/browser/shop-page.test.js`.

### Website screens matched more closely to the reference
- Homepage Sections and Banners & Sliders are now tables (type tags, status, order, actions; tabs and search), with the original editor opening for the chosen row. Banner Details panel. Navigation: Main Navigation table with Add Item, Save Changes, Menu Preview, Link details, and a Breadcrumbs panel. Theme: Live Theme preview beside Current Theme and Quick Customization, settings tiles, Theme Library and Additional Settings side by side, all settings below. Header buttons as in the reference; breadcrumb with home icon and full screen titles.

### Website screens in the owner's layout
- `admin/website-screens.js`: page headers with icon, title, subtitle and actions on Website Building Editor, Pages, Homepage Sections, Banners & Sliders, Navigation Menus and Theme & Appearance. Builder hub (hero with live homepage, Website Status, Website Management cards, Quick Actions, Recent Changes from the audit log, 7-day performance from real page views and orders); Pages table with stats, tabs, search, preview and quick actions; Homepage Sections stats and preview; slider preview; navigation menu list; Current Theme, Quick Customization colours, settings tiles, theme export, dark-mode toggle. All numbers are real; unbuilt parts show "Soon". Left menu unchanged.

### Admin menu regrouped
- Sidebar follows the owner's production menu: Dashboard, Website, Products, Sales & Orders, Customers, Marketing, Content & Blog, Customer Support, Analytics & Reports, SEO, Integrations & API, Users & Permissions, Publish Manager, System Settings. Existing screens moved into these groups; items not built yet show "Soon" and open the roadmap (no fake screens). The menu scrolls when groups are open.

## 2026-12-02

### Dark mode
- **Shop:**
  - `styles.css` gains a `:root[data-theme="dark"]` token block. It holds every colour role plus dark versions of the light palette shades. Light text shades used on dark surfaces stay light.
  - Two new roles, `--color-strong` (dark buttons, chat, badges) and `--color-strong-surface` (top strip, footer, toasts). In light mode they equal `--color-text`, so light mode is unchanged: pixel-identical on 5 pages.
- **Owner switch** in Theme Settings → Dark mode (`cms_globals.theme.darkMode`):
  - `off` (the default): always light.
  - `toggle`: visitors get a sun/moon button and the shop starts light.
  - `system`: follows each visitor's device setting.
  - A "Preview light / dark" switch and ready-made dark colours the owner can adjust (`theme.darkTokens`).
- **`shared/theme-mode.js`** loads in `<head>` on all 6 pages, so the page never flashes the wrong colours.
  - It remembers each visitor's choice.
  - It shows the light logo in the header on dark.
  - Pages inside the admin's editors stay light.
- The header tagline hides a little earlier when the switch is shown, so the menu never overlaps it.
- **Admin:** Appearance (Auto / Light / Dark) in the profile menu (`admin/theme-mode.js`), remembered in this browser. The admin's dark styles now work both automatically and when chosen.
- **Tests:**
  - `tests/browser/dark-mode.test.js` (26 checks, including text contrast of 4.5 : 1 or better in dark).
  - The token test now also accepts the dark token block.

## 2026-12-01

### Newsletter and final test pass (unified engine plan, phase 8)
- **Database** (`supabase/upgrade-2026-12-newsletter.sql`, applied to production as migration `newsletter_subscribers`):
  - `newsletter_subscribers` table: email, status, the page it came from, and when consent was given. Admins only.
  - `subscribe_newsletter(email, page)` for visitors: checks the address, records consent, is idempotent, and refuses more than 30 sign-ups a minute.
  - 10 checks in `supabase/tests/newsletter_test.sql`.
  - The plan said the Edge Function would store sign-ups; a database function, like the contact form's, was used instead, so the payment function didn't need redeploying.
- **Newsletter section** in the builder (Marketing; also allowed inside Columns): email field, a consent tick box visitors must tick, and a thank-you message.
- **Admin → Customer Care → Newsletter:** the list of sign-ups, Export CSV, unsubscribe, and remove on request.
- **Fix:** `page.html` now handles functions that return no content.
- **Full test pass:**
  - All SQL suites, all 11 browser suites and the engine unit tests pass.
  - The payment function's Deno tests pass, 9 of 9 (code unchanged).
  - Live smoke test of all pages.
- **Tests:** `tests/browser/newsletter.test.js` (8 checks).

### Site-wide theme and navigation, Pages screen on versioned drafts (unified engine plan, phase 7)
- **Theme Settings** (`admin/site-globals.js`; the menu item is no longer "Soon"):
  - The 16 colour roles, the heading and body fonts, and the button corners (square, rounded or pill).
  - A readability (contrast) check, "Original design", draft autosave, Publish and History.
  - A live preview of the real homepage, at desktop, tablet and phone sizes, that updates as you type.
  - Stored in `cms_globals.theme` and published with `cms_publish_global`.
- **Navigation** (no longer "Soon"):
  - Up to 3 announcement-strip lines.
  - Extra menu links, added after the usual menu.
  - Footer links (the WhatsApp link always stays) and the copyright line.
  - The same preview, draft, publish and history; unsafe links block publishing.
  - Stored in `cms_globals.header` and `cms_globals.footer`.
- **Storefront:** `shared/site-overlay.js` applies the published theme, announcement, menu links and footer on every page, including builder pages and inside both editors. It caches them against flashes, and `?globals-preview=1` shows the admin's draft live.
  - `styles.css` gains `--radius-button` (no visible change).
  - `page.html` loads the reader.
- **Pages → Page text & photos** now saves through the same versioned page drafts as the Visual Editor: a save publishes the page's overlay, writes `site_settings` as before, and shows in History. If the Visual Editor has unpublished changes on that page, it asks first.
- Every "Soon" item in the admin menu and the dashboard quick actions is now a working screen.
- **Tests:** `tests/browser/site-globals.test.js` (19 checks). The admin shell test now has 28 screens and no "Soon" items. The test stand-in publishes and restores globals.

### Media Library (unified engine plan, phase 6)
- **Database** (`supabase/upgrade-2026-12-media.sql`, applied to production as migration `cms_media_library`; approved change 4):
  - `cms_media` table: one row per image, with address, alt text, folder, size and type. Admins only; changes are audited.
  - `cms_media_usage(url)` lists every place an image is used: builder pages, overlays, saved sections, globals, page text, products and extra photos, categories, collections, journal posts and homepage slides.
  - 17 checks in `supabase/tests/media_test.sql`.
- **Admin → Media Library** (`admin/media.js`; the menu item is no longer "Soon"):
  - A grid with folder filter and search.
  - Upload by button or drag and drop.
  - A details dialog with alt text, folder, the copyable address, size, "where it's used", and delete (warns when the image is used).
  - "Find older uploads" lists images uploaded before the library existed.
- **Every admin upload** (products, categories, pages, slides…) is resized to at most 2000 px, converted to WebP in the browser, and listed in the library.
- **Media picker** ("Media library" button on image fields) in both the Website Builder and the Visual Editor.
- **Tests:** `tests/browser/media-library.test.js` (19 checks). The admin shell now has 26 screens, and the test stand-in has a small file store.

### Live Visual Editor on the shared engine, storefront overlays (unified engine plan, phase 5)
- **Database** (`supabase/upgrade-2026-12-overlays.sql`, applied to production as migration `cms_overlays_and_revisions`; approved changes 1, 2 and 5):
  - `cms_pages.kind` (`page` or `overlay`) and `target_path` (one overlay per storefront page).
  - `cms_pages.revision`, which counts up on every draft save.
  - `cms_get_overlay(path)` for visitors; overlays are excluded from `cms_get_page` and `cms_list_published`.
  - Publishing an overlay writes its text, photos and links to `site_settings` (unsafe addresses refused). "Use the original" removes them, and a rollback puts an older version's values back.
  - 30 checks in `supabase/tests/overlays_test.sql`.
- **Visual Editor rebuilt** on `shared/editor-engine.js` and `shared/editor-inspector.js`, the same engine as the Builder:
  - The real storefront page in a frame; click text, photos, buttons or whole sections.
  - A floating toolbar: Edit text, Replace photo, Edit link, Style, Select section, Hide, Original.
  - Inline typing; Content, Style, Layout, Responsive and Advanced tabs; device previews; undo and redo.
  - Draft autosave with a conflict check, so two editors can't overwrite each other silently.
  - Preview of the unpublished draft (`?cms-preview=1`), Publish, and History with Restore or Restore and publish.
  - Exit editor.
  - Builder pages open in direct mode (`page.html?builder=1&direct=1`) with the same toolbar, and edits show up in the Website Builder.
- **Edits are now draft-first:** Visual Editor changes go live on Publish, no longer on save (owner's decision).
- **Storefront:**
  - `shared/site-overlay.js` (read-only, small) applies published overlay styles on the 5 pages, cached against flashes.
  - `script.js` sends a `disom:content-applied` event.
  - `data-cms-section` markers were added to the product, journal, policies and track pages.
  - Visitors never load editor code.
- **Website Builder:** saves now use the same revision check; overlays are hidden from its pages list.
- **Tests:**
  - New `tests/browser/visual-editor.test.js` (40 checks).
  - `run-local.sh` now also loads `site_settings` and the overlay upgrade.
  - The test stand-in models revisions and overlay publishing.

### Website Builder workspace (unified engine plan, phase 4)
- Left panel: **Blocks** (blocks and Columns/Grid), **Sections** (full-width sections), **Templates** (built-in and saved; Add or Replace, with undo; "Save this page as a template"; saved templates also offered when creating a page), **Layers**, **Saved**.
- Right panel: **Content**, **Layout** (arrangement fields plus spacing and size), **Style** (colours and typography), **Responsive** (tablet and phone overrides incl. hide; picking a device previews it), **Advanced** (name, link anchor, hidden, locked).
- Top bar: page selector, undo/redo, device sizes, Page settings (dialog), Preview, Save, Publish.
- Canvas: "+" between sections inserts the next chosen section exactly there.
- Locked sections can be edited but not moved or deleted (engine-level rule).
- Link anchors become the section's `id`, so links like `page.html?p=gifts#delivery` jump to it.
- Tests: `tests/browser/builder-workspace.test.js` (23 checks); existing builder tests updated for the new tabs.

### Section library (unified engine plan, phase 3)
- New sections: **Columns** and **Grid** (containers: 2–6 columns, widths, gaps, vertical alignment, stacking on tablet/phone; blocks inside them: heading, text, image, button, video, spacer, features, FAQ, call to action, contact form), **Product slider** (scrolling row with arrows), **Featured products**, **Collection grid**, **Blog posts** (published journal guides), **Contact form** (sent through the shop's existing contact function), **Promotional banner** (badge, image, colours, optional show-from / show-until dates).
- Extended: **Category showcase** (photo tiles, round photos, simple list; main categories or one category's children), **Testimonials** (typed, or approved customer reviews with stars).
- New style fields, per device: side spacing, outside gaps above/below, heading font and weight, custom text colour, minimum height, border, shadow. All map to fixed choices and design tokens.
- Drag and drop into containers on the canvas and in Layers (indented tree); full-width sections never go inside a container.
- `page.html` loads only the shop data a page's sections use.
- No database change needed: the database already accepts every new section and style (checked by `run-local.sh`: 32 sample pages, 4,512 sections, including nested blocks). Planned change 3 is therefore dropped.
- Tests: `tests/browser/builder-components.test.js` (28 checks).

### Shared visual editing engine (unified engine plan, phase 2)
- Plan approved by the owner: one engine behind both workspaces ("DISOM BAHA — Unified Visual Editing Engine: Audit and Plan" doc).
- New `shared/editor-engine.js`: document, selection, undo/redo (100 steps, typing in one field = one step), autosave, structure operations that also reach nested children (insert, move, duplicate, remove, hide, set prop, set style per device), checks before publishing, device frames.
- New `shared/editor-inspector.js`: the property and style panel, generated from each component's schema; the same panel will serve both workspaces.
- The Website Builder now runs on both (no visible change; all 52 builder checks pass unchanged).
- `tests/node/editor-engine.test.js` (19 checks, plain Node).

## 2026-11-30

### Website Builder and Live Visual Editor (CMS Phases 4 and 5)
- **Website Builder** (`admin/builder.js`, menu item no longer "Soon"): pages list (status, live version, edit, duplicate, view, unpublish, delete only once unpublished) and a create dialog with five starting layouts (blank, landing, about, FAQ, contact).
- Builder workspace: section library with search (14 sections: hero banner, heading, text, image, image + text, button, features, product grid, category grid, testimonials, FAQ, call to action, video, spacer), drag onto the page or click to add; Layers (drag to reorder, ↑ ↓, Alt+↑/↓, duplicate, hide, delete); saved sections for reuse (`cms_sections`); property panel generated from each section's fields (text, links, images with upload, lists); style panel per device (space, background incl. custom colour, text colour, alignment, width, text size, corners, hide on a device); page settings (address, SEO title/description, share title/image, hide from search); undo/redo (100 steps, Ctrl+Z / Ctrl+Shift+Z); autosave of the draft; Ctrl+S; Preview in a new tab (draft, this browser only); checks before publishing (missing images, broken button links, no SEO description); Publish and version history with restore, through the existing database functions.
- Canvas: `page.html?builder=1` in a frame, drawn by the same renderer visitors get (`shared/cms-components.js`); desktop 1280 px, tablet 820 px and phone 390 px are real widths, scaled to fit. Click a section to select it, double-click text to type on the page, click an image to replace it, drag sections to move them.
- **Public pages**: `page.html?p=<address>` shows published pages (`cms_get_page`) with title, description, social tags, canonical link and a friendly not-found message. Nothing unpublished is public.
- **Live Visual Editor** (`admin/visual-editor.js`): the real storefront pages in a frame with editable text, photos and button links outlined. Click to edit in the side panel, double-click text to type on the page; changes show at once; undo/redo; device sizes; "Publish changes" writes the same `site_settings` keys as Pages → Page text & photos (one copy of the content). Slider, product and policy sections link to their own editors. Builder pages open in the builder. Visitors never load editor code.
- Dark section backgrounds switch text and buttons to light colours automatically. All new storefront CSS uses tokens.
- Tests: `tests/browser/website-builder.test.js` (52 checks); `tests/node/cms-sample-docs.js` + `run-local.sh` check that every section and every style option the builder can produce passes the database's validation (13 pages, 1,694 sections); the test database stand-in gained the publish / unpublish / restore functions; admin shell test now expects 25 screens.

### Catalogue admin screens (CMS Phase 2.4, step 2 of 3)
- **Categories** screen (`admin/catalog-admin.js`): nested list with product counts and visibility; add/edit dialog with parent, image upload, description, order, SEO; a category can't be put inside itself; changing a category's address moves its products along; delete warns about products and sub-categories.
- **Collections** screen: cards with banner, how products are chosen and how many are on sale; dialog to pick products by hand and order them (↑ ↓), or choose a rule (category, tag, featured, recently added, price up to); banner upload; SEO.
- **Product editor**: Status (Active / Draft / Archived) replaces the "Show on website" tick box; new SKU, was-price (must be higher than the price), tags, weight, dimensions, shipping note, care, SEO title/description; categories listed by name from the Categories table; "More photos" with upload or address, alt text and ordering.
- Sidebar: Categories and Collections are live (no longer "Soon"); the dashboard's Create Collection quick action works.
- Test stand-in `tests/browser/fake-supabase.js` is now a small in-memory database; new `tests/browser/catalog-admin.test.js` (23 checks).

### Catalogue database (CMS Phase 2.4, step 1 of 3)
- New tables: `categories` (nested, slug, image, description, SEO, order, visibility; seeded with the 8 slugs the storefront already filters by), `collections` + `collection_products` (hand-picked in order, or by rule: category, tag, featured, new, max_price), `product_images` (ordered photos with alt text).
- New product fields: `status` (draft / active / archived, kept in sync with `is_active` both ways, so the existing admin and checkout are unaffected), `sku` (unique), `compare_at_price`, `tags`, `weight_g`, `dimensions`, `shipping_note`, `care`, `seo`.
- Public: visible categories and collections, photos of products on sale, `collection_product_ids(slug)`. Admin-only writes, recorded in the audit log.
- `supabase/upgrade-2026-11-catalog.sql` (appended to `schema.sql`); applied to production as migration `catalog_categories_collections_images`; 30 SQL checks in `supabase/tests/catalog_test.sql`.
- Roadmap page updated (design tokens and admin redesign done).

### Storefront design tokens (CMS Phase 2.3)
- All 208 hard-coded colours in `styles.css` moved onto tokens in its `:root` block: 21 brand roles (`--color-text`, `--color-bg`, `--color-surface`, `--color-primary`, `--color-accent`, `--color-border`, …) that the theme editor will control, and 115 palette tokens (`--palette-<family>-<lightness>`) for one-off shades and overlays. The older names (`--ink`, `--cream`, `--paper`, …) now point at the roles.
- **No visible change**, verified three ways: a textual proof that every replaced colour resolves to the identical value; identical computed styles for every element and pseudo-element on 5 pages at desktop and phone size (2,530 records, 0 differences); and 10/10 pixel-identical full-page screenshots.
- `tests/browser/storefront-tokens.test.js`: fails if a hard-coded colour is added outside `:root`, and proves changing a role token changes the page.

### Admin redesign and design tokens
- Admin rebuilt to the owner's design reference: deep-green sidebar with icons and expandable groups (Pages, Products, Customer Care, Users & Roles, Insights), top bar with welcome, global search (Ctrl+K: admin pages, products, orders), notifications bell, help, profile menu and Publish button (shows unpublished homepage changes).
- Dashboard: tinted KPI cards with 30-day trends (sales, orders, visitors, products), sales & visitors chart (7/30/90 days), inventory alerts, recent orders, content status, website performance (homepage load time, mobile, SEO readiness), live storefront preview, eight quick actions, recent activity. Real data only.
- Design tokens: `--color-*`, `--tint-*`, `--status-*`, `--radius-*`, `--shadow-*`, `--space-*` at the top of the redesign block in `admin/admin.css`; older admin variables now map onto them, so every existing screen picks up the new look. Light and dark mode.
- Icons in `admin/icons.js` (inline SVG, no external library). Display name setting in Security & Profile.
- Browser tests updated: `admin-shell.test.js` (27 checks), `admin-mfa.test.js` (21 checks).

### Admin platform layout (CMS Phase 3 start)
- New admin navigation with six workspaces: 01 CMS Dashboard, 02 Website Builder, 03 Live Visual Editor, 04 Headless CMS & API, 05 Publishing & Versions, 06 Security & System. All 19 existing screens kept and grouped; menu search; breadcrumb top bar; slide-out menu on phones; "View live storefront" button.
- Items not built yet are marked **Soon** and open a Platform Roadmap page instead of a mock-up.
- New dashboard home with real data only: total revenue, orders, customers, products, visitors, new messages; quick actions; 30-day sales chart; needs attention; latest orders; publishing status; recent website activity; live storefront preview.
- New Content API page listing the public endpoints, with a live test call using the public key.
- Browser test `tests/browser/admin-shell.test.js` (19 checks: opens every screen through the menu, breadcrumb, search, phone menu, no script errors).

### CMS — Phase 2, increment 2 (two-step login and Security & Profile)
- `is_admin()` now requires the two-step login code (JWT `aal2`) for an admin who has a verified authenticator factor; admins without one are unaffected (`supabase/upgrade-2026-11-admin-mfa.sql`, appended to `schema.sql`). Applied to production as migration `admin_mfa`.
- Admin sign-in asks for the 6-digit code when two-step login is on, including for sessions that were already open.
- New admin screen **Security & Profile**: account details, set up / turn off two-step login (QR code + manual key), change password (moved here from Team, minimum 12 characters), sign out on all devices.
- Tests: 12 new SQL checks (`supabase/tests/admin_mfa_test.sql`, 62 in total) and a browser test with a stand-in for Supabase (`tests/browser/admin-mfa.test.js`, 21 checks).

## 2026-11-29 (CMS Phase 2 begins)

### Documentation
- Moved the handover documents (`AI_HANDOVER.md`, `PROJECT_STATUS.md`, `DEVELOPMENT_RULES.md`, `CHANGELOG.md`) from the repository root into `docs/ai-handover-system/`, as requested in the CMS brief. `AGENTS.md` points to the new location.

### CMS — Phase 2, increment 1 (database core)
- Added CMS pages, site-wide globals (header, footer, theme, site), reusable sections, redirects, version history and an audit log (`supabase/upgrade-2026-11-cms-core.sql`, also appended to `schema.sql`).
- Draft → publish → restore runs in database functions; publishing is one transaction, so a failed publish leaves the last good version live.
- Visitors read published content only, through `cms_get_page`, `cms_list_published` and `cms_get_globals`. Only admins can write; the live copy changes only through the publish functions.
- Added a repeatable SQL test suite for a local Postgres (`supabase/tests/run-local.sh`): 50 checks covering privacy of drafts, permissions, validation of unsafe links/styles/script, publish, restore, redirects and audit.
- No existing table, function or record was changed.

### Pull requests settled before Phase 2
- #12 (handover docs) merged. #13 (homepage history) merged after its database functions were verified identical to production. #8 closed: since the hero became a carousel, its rule no longer applied.

## 2026-11-29

### AI agent instructions
- Added `AGENTS.md`: project facts, file map, safety rules, testing and deployment for any AI coding agent, plus `CLAUDE.md` and `GEMINI.md` pointing to it.

### Development workflow
- Added shared AI handover documentation for Claude Code and ChatGPT Codex.
- Added an initial project status based on the repository's README, admin setup guide, source tree, Supabase schema/configuration and GitHub Actions workflows.
- Added collaboration rules for task branches, handovers, review and production-sensitive changes.

### Audit notes
- Confirmed the repository default branch is `main`.
- Confirmed GitHub Pages deployment workflow at `.github/workflows/pages.yml`.
- Confirmed scheduled uptime workflow at `.github/workflows/uptime.yml`.
- Confirmed no root `package.json` exists.
- Confirmed repository visibility was Public at the time of the audit.
