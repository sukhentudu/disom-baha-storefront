# Admin menu cleanup, step 3: one link per job, tabs for the rest

Date: 2026-12-18 · Approved by the owner in chat ("Go ahead with step 3").

## Why

The full admin menu ("Show all tools") still has 73 links in 8 groups after
steps 1 and 2 (17 Dec). Many links are slices of one job (five publishing
screens, six SEO screens, three inboxes, seven reports), so the owner has to
scan a long list to find a screen. Goal: about 36 links, each one a job, with
the related screens one click away.

## Goals

- Full menu drops from 73 to 36 links, still in the same 8 groups.
- Screens that belong together show a row of tabs at the top; each tab is an
  existing screen.
- Every existing address (`#drafts`, `#sitemap`, `#orders-pending`, …) still
  opens the same screen, with its family's menu link highlighted and its tab
  selected.

## Non-goals

- No screen is rebuilt, merged into another or removed. No database change.
- Simple mode (the default short menu and the to-do home) does not change.
- No new features on any screen.

## Anti-goals (a failure even if it "works")

- A screen that can no longer be reached by clicking.
- Staff (Packer, Support) seeing a link or tab to a screen their role cannot open,
  or losing a screen they could open before.
- Unread badges (orders, messages, chat) disappearing from the menu.

## Approaches considered

1. **Tabs over existing screens (picked).** A family is one menu link plus a
   tab strip shown above whichever member screen is open. Members keep their
   own `data-section`, loader and address. Small, low risk, old links keep
   working by construction.
2. **Really merge screens** into single long pages. Much more code to move,
   long pages, every test of those screens to rewrite. Not worth it for a
   menu tidy-up.
3. **Only hide links** and rely on search. Screens become hard to find, which
   defeats the purpose.

The owner handed over the how; approach 1 is the agent's call.

## The families (agent's call, owner can adjust)

`*` = the menu link (opens the first tab). Labels in quotes are new link labels.

| Group | Menu link → tabs |
| --- | --- |
| (top) | Dashboard |
| Orders | All Orders · Returns & Refunds · Payments · Shipping & Delivery (unchanged) |
| Products | All Products · "Categories & Collections" → Categories, Collections · "Stock" → Inventory, Stock Adjustments, Product Variants · Suppliers · Product Reviews |
| Customers & Support | All Customers → All Customers, Customer Groups, Customer Activity · "Inbox" → Customer Inquiries, Messages, Live Chat |
| Marketing | Discounts & Coupons → Discounts & Coupons, Gift Cards, Referral Programme · "Email & Campaigns" → Campaigns, Email Marketing, Newsletter · Promotional Banners · Abandoned Carts |
| Website | Website Builder · Visual Editor · Pages · "Homepage" → Homepage Sections, Banners & Sliders, Featured Plants · Navigation Menus · Theme & Appearance · "Publishing" → Publishing Status, Drafts, Scheduled Publishing, Rollback, Version History |
| Content & SEO | Blog Posts → Blog Posts, Blog Categories, Plant Care Guides · FAQs · Media Library · "SEO" → SEO Overview, Meta Titles & Descriptions, Sitemap, Redirects, Structured Data, Search Console |
| Reports | Website Traffic · "Sales Reports" → Sales Analytics, Revenue Reports, Product Performance, Customer Analytics, Conversion Reports, Inventory Reports |
| Settings | General Settings → General Settings, Store Information, Notifications · "Users & Security" → Users, Security, Login History · "Integrations" → Payment Gateways, Webhooks, Third-party Apps, Content API · Backup & Restore · Activity Logs · System Health · Platform Roadmap |

Count: 1 + 4 + 5 + 2 + 4 + 7 + 4 + 2 + 7 = 36.

## Rules

- The tab strip depends on the address, not the screen: General Settings and
  Blog Posts share one screen (`content`) but belong to different families.
- Clicking a tab changes the address, so back/forward and bookmarks work.
- The tab strip uses the admin design tokens and works at phone width (scrolls
  sideways rather than wrapping into many rows).
- Staff roles: a family link shows if any of its tabs is allowed for the role
  and opens the first allowed tab; tabs the role cannot open are hidden.
  Packers keep Orders, Inventory (now under "Stock") and Security (now under
  "Users & Security"); Support keeps Inbox (Messages, Live Chat), Product
  Reviews, Orders and Security.
- A family link shows the total of its members' badges (e.g. Inbox = unread
  messages + chats); each tab shows its own.
- Anything else that lists menu links (admin search, Simple mode's "Settings"
  item, breadcrumbs) keeps finding every screen.

## Left to the builder

- Where the family table lives (a new small `admin/menu-families.js` loaded
  before `simple-mode.js` is the expected shape).
- Updating browser tests that click removed menu links to go through the
  family link and tab (or the address), and adding a test for the families,
  old addresses, staff roles and badges.
- CHANGELOG and PROJECT_STATUS entries.
