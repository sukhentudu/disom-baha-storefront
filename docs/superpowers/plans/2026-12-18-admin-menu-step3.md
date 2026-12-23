# Admin menu cleanup step 3 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The full admin menu shows 36 links instead of 73; related screens are reached through a tab strip at the top of the screen.

**Architecture:** A new `admin/menu-families.js` (loaded after `staff-roles.js`, before `simple-mode.js`) reads a fixed family table. For each family it inserts one link (`a.fam-link[data-family]`) before the first member's link, and hides every member link with the class `fam-member` (CSS `display:none`; the links stay in the page because `updateShell()`, admin search, badges and staff roles read them). It wraps the global `updateShell(name)` so that after each route it highlights the family link and renders the tab strip `#screen-tabs` for the current address.

**Tech Stack:** Plain browser JavaScript, admin CSS tokens, Playwright browser tests with `tests/browser/fake-supabase.js`. No build step, no npm packages.

**Spec:** `docs/superpowers/specs/2026-12-18-admin-menu-step3-design.md`

## Global Constraints

- Plain JavaScript only; no new libraries, no build step (AGENTS.md).
- No database change; no screen rebuilt, merged or removed; every existing `data-section`, loader and address keeps working.
- Simple mode (`.is-simple`) looks and behaves exactly as before: no tab strip, same nine menu items.
- Admin colours, radii and spacing come from the admin design tokens (`--color-*`, `--radius-*`, `--space-*`); no new hard-coded colours.
- Full menu: 36 visible links (counting `a[data-nav]:not(.fam-member)`, `a.fam-link` and top-level Dashboard; the "Add New Product" quick link (`data-quick`, no `data-nav`) stays and is not counted).
- Update `docs/ai-handover-system/CHANGELOG.md`, `PROJECT_STATUS.md`, and the AGENTS.md file map with the change.

## Review Focus

- An address with no family (`#dashboard`, `#orders`, `#orders-pending`, `#builder`) or an unknown one (`#nope`): tab strip hidden, no family link highlighted, the screen's own link highlighted as today.
- `#general-settings` and `#content` open the same screen but belong to different families: each shows its own family's tabs and highlights its own family link.
- Badges that change after the first render (the periodic `refreshBadges()`): family link and tab badges follow, and the group badge does not count a family twice.
- Phone width (390 px): the tab strip scrolls sideways inside the content area; the page itself does not scroll sideways.
- Switching Simple ↔ All tools on a family screen: the strip appears only in All tools.

---

### Task 1: Families in the menu and the tab strip

**Files:**
- Create: `admin/menu-families.js`
- Modify: `admin/index.html` (script tag `<script src="menu-families.js" defer></script>` between `stock-alerts.js` and `simple-mode.js`)
- Modify: `admin/admin.css` (append a "Menu families" block)
- Create: `tests/browser/menu-families.test.js`
- Modify: `tests/browser/admin-mfa.test.js` (lines 65–66 click a hidden link; go through the family instead)

**Interfaces:**
- Produces: `window.menuFamilies = { FAMILIES, familyOf(name) -> family | null, sync(name) -> void, applyRole(list | null) -> void }` where a family is `{ key, label, members: string[] }` (`members[0]` is where the link points). `applyRole` is a no-op stub in this task; Task 3 fills it in.
- Produces DOM: `a.fam-link[data-family="<key>"][href="#<first member>"]` with `<span class="nav-label">label</span><span class="fam-badge" hidden></span>`; `nav#screen-tabs.screen-tabs[aria-label="Related screens"]` inserted right after `#content > header.topbar`, containing `a[data-tab="<member>"][href="#<member>"]` with `<span>label</span><span class="fam-badge" hidden></span>`, the current one with `aria-current="page"`.

- [ ] **Step 1: Write the failing test `tests/browser/menu-families.test.js`**

Same harness as `tests/browser/simple-mode.test.js` (fake Supabase, login, `localStorage["disom-admin-mode"] = "all"`), viewport 1360×900. Checks:

```js
await page.evaluate(() => document.querySelectorAll(".sidebar-nav:not(.simple-nav) details.nav-grp").forEach((d) => { d.open = true; }));
const visible = await page.$$eval(".sidebar-nav:not(.simple-nav) a", (as) => as.filter((a) => a.offsetParent && (a.dataset.nav || a.dataset.family)).map((a) => a.querySelector(".nav-label").textContent.trim()));
check(visible.length === 36, "full menu shows 36 links");
check(["Categories & Collections", "Stock", "Inbox", "Email & Campaigns", "Homepage", "Publishing", "SEO", "Sales Reports", "Users & Security", "Integrations"].every((l) => visible.includes(l)), "new family links are in the menu");
check(!visible.includes("Drafts") && !visible.includes("Sitemap") && !visible.includes("Live Chat"), "member links are hidden");
// Old address opens its screen with family highlighted and tab selected
await page.evaluate(() => { location.hash = "#drafts"; });
check(await page.isVisible('[data-section="drafts"]') && await page.$eval('a.fam-link[data-family="publishing"]', (a) => a.classList.contains("is-active")), "#drafts: Drafts screen, Publishing highlighted");
check(await page.$$eval("#screen-tabs a", (t) => t.map((x) => x.textContent.trim()).join()) === "Publishing Status,Drafts,Scheduled Publishing,Rollback,Version History", "Publishing tabs in order");
check(await page.getAttribute('#screen-tabs a[data-tab="drafts"]', "aria-current") === "page", "Drafts tab is current");
check(await page.textContent("#crumb-page") === "Drafts" && (await page.title()).startsWith("Drafts"), "breadcrumb and title still name the screen");
// Clicking a tab changes the address
await page.click('#screen-tabs a[data-tab="rollback"]');
check(await page.evaluate(() => location.hash) === "#rollback" && await page.isVisible('[data-section="rollback"]'), "tab click opens Rollback");
// Same screen, two families
await page.evaluate(() => { location.hash = "#general-settings"; });
check(await page.$eval('a.fam-link[data-family="settings"]', (a) => a.classList.contains("is-active")) && await page.$$eval("#screen-tabs a", (t) => t.length) === 3, "#general-settings: Settings family, 3 tabs");
await page.evaluate(() => { location.hash = "#content"; });
check(await page.$eval('a.fam-link[data-family="blog"]', (a) => a.classList.contains("is-active")) && await page.$$eval("#screen-tabs a", (t) => t.map((x) => x.dataset.tab).join()) === "content,blog-categories,plant-care-guides", "#content: Blog family tabs");
// No family / unknown / old order shortcut
for (const h of ["#dashboard", "#orders", "#orders-pending", "#builder", "#nope"]) {
  await page.evaluate((x) => { location.hash = x; }, h);
  check(await page.isHidden("#screen-tabs") && !(await page.$("a.fam-link.is-active")), `${h}: no tabs, no family highlighted`);
}
// Simple mode: no strip
await page.evaluate(() => { location.hash = "#inventory"; });
await page.click('.mode-switch[data-mode="simple"]');
check(await page.isHidden("#screen-tabs"), "Simple mode shows no tab strip");
await page.click('.mode-switch[data-mode="all"]');
check(await page.isVisible("#screen-tabs"), "back in All tools the strip is there");
// Phone width
await page.setViewportSize({ width: 390, height: 844 });
await page.evaluate(() => { location.hash = "#sitemap"; });
check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && await page.$eval("#screen-tabs", (n) => getComputedStyle(n).overflowX === "auto"), "phone: tabs scroll sideways, page does not");
check(errors.length === 0, "no page errors");
```

The family table the test relies on is the one in Step 3.

- [ ] **Step 2: Run it and see it fail**

Run: `python3 -m http.server 8765 >/dev/null 2>&1 & node tests/browser/menu-families.test.js http://localhost:8765`
Expected: `FAILED: full menu shows 36 links` (currently 73).

- [ ] **Step 3: Implement `admin/menu-families.js`**

The family table is fixed by the spec; copy it exactly:

```js
const FAMILIES = [
  { key: "catalogue", label: "Categories & Collections", members: ["categories", "collections"] },
  { key: "stock", label: "Stock", members: ["inventory", "adjustments", "variants"] },
  { key: "customers", label: "All Customers", members: ["customers", "customer-groups", "customer-activity"] },
  { key: "inbox", label: "Inbox", members: ["inquiries", "messages", "chat"] },
  { key: "discounts", label: "Discounts & Coupons", members: ["coupons", "gift-cards", "referrals"] },
  { key: "email", label: "Email & Campaigns", members: ["campaigns", "email-marketing", "newsletter"] },
  { key: "homepage", label: "Homepage", members: ["home-sections", "slider", "featured"] },
  { key: "publishing", label: "Publishing", members: ["publishing-status", "drafts", "scheduled-publishing", "rollback", "home-history"] },
  { key: "blog", label: "Blog Posts", members: ["content", "blog-categories", "plant-care-guides"] },
  { key: "seo", label: "SEO", members: ["seo", "meta-titles", "sitemap", "redirects", "structured-data", "search-console"] },
  { key: "reports", label: "Sales Reports", members: ["sales-analytics", "revenue-reports", "product-performance", "customer-analytics", "conversion-reports", "inventory-reports"] },
  { key: "settings", label: "General Settings", members: ["general-settings", "store-info", "notifications"] },
  { key: "users", label: "Users & Security", members: ["team", "security", "login-history"] },
  { key: "integrations", label: "Integrations", members: ["payment-gateways", "webhooks", "third-party-apps", "api"] }
];
```

Approach:
- Only touch `.sidebar-nav:not(.simple-nav)`. For each family, find each member's `a[data-nav="<m>"]`, add class `fam-member`, and insert the `a.fam-link` before the first member's link. Tab labels come from each member link's `.nav-label` text.
- `familyOf(name)`: the family whose `members` include `name`, else `null`. Addresses are unique across families (General Settings vs Blog Posts are distinguished by address, not screen).
- `sync(name)`: toggle `is-active` on `.fam-link` (only the family of `name`); render `#screen-tabs` for that family, or hide it when there is none. Hook it in by wrapping the global: `const orig = window.updateShell; window.updateShell = (name) => { orig(name); sync(name); };` (`route()` calls `updateShell` with the address name for aliases and the section otherwise; both equal the address for family members).
- Re-run `sync(location.hash.slice(1) || "dashboard")` when the mode switch is clicked, so the strip follows Simple ↔ All tools.

- [ ] **Step 4: CSS in `admin/admin.css` ("Menu families" block at the end)**

`.sidebar-nav a.fam-member { display: none; }` · `.is-simple .screen-tabs { display: none; }` · `.screen-tabs`: flex row, `gap: var(--space-1)`, `overflow-x: auto`, no wrap, margin under the topbar matching the panels' side padding; tab links styled like the existing `.seg` buttons (current tab = `.seg button.is-active` look via `[aria-current="page"]`). Add `.fam-badge` to the two existing `.nav-badge` rules (lines 90 and 499) so it looks the same, without the class `nav-badge` (the group badge sums `.nav-badge`).

- [ ] **Step 5: Fix `tests/browser/admin-mfa.test.js` lines 65–66**

Replace the two clicks with: open the Settings group, click `a.fam-link[data-family="users"]`, then `#screen-tabs a[data-tab="security"]`.

- [ ] **Step 6: Run the new test and admin-mfa**

Run: `node tests/browser/menu-families.test.js http://localhost:8765 && node tests/browser/admin-mfa.test.js http://localhost:8765`
Expected: all `ok`, exit 0.

- [ ] **Step 7: Commit**

```bash
git add admin/menu-families.js admin/index.html admin/admin.css tests/browser/menu-families.test.js tests/browser/admin-mfa.test.js
git commit -m "Admin menu step 3: one link per family of screens, tabs for the rest"
```

### Task 2: Badges on family links and tabs

**Files:**
- Modify: `admin/menu-families.js`
- Modify: `tests/browser/menu-families.test.js`

**Interfaces:**
- Consumes: Task 1's `.fam-link .fam-badge`, `#screen-tabs a .fam-badge`, member links' existing `.nav-badge` (`#badge-messages`, `#badge-chat`, `#badge-slider`, `#badge-lowstock`).

- [ ] **Step 1: Add the failing checks**

Seed `contact_messages` with 2 rows of `status: "new"` and `chat_threads` with 1 row `admin_unread: true`; then:

```js
await page.waitForFunction(() => document.querySelector("#badge-messages")?.textContent === "2");
check(await page.textContent('a.fam-link[data-family="inbox"] .fam-badge') === "3" && await page.isVisible('a.fam-link[data-family="inbox"] .fam-badge'), "Inbox link shows 2 messages + 1 chat = 3");
await page.evaluate(() => { location.hash = "#messages"; });
check(await page.textContent('#screen-tabs a[data-tab="messages"] .fam-badge') === "2" && await page.textContent('#screen-tabs a[data-tab="chat"] .fam-badge') === "1", "tabs show their own counts");
check(await page.textContent('details[data-grp="customers"] .grp-badge') === "3", "group badge does not count the family twice");
await page.evaluate(() => { const b = document.querySelector("#badge-chat"); b.textContent = ""; b.hidden = true; });
check(await page.textContent('a.fam-link[data-family="inbox"] .fam-badge') === "2", "family badge follows a later change");
```

- [ ] **Step 2: Run and see it fail**

Run: `node tests/browser/menu-families.test.js http://localhost:8765`
Expected: `FAILED: Inbox link shows 2 messages + 1 chat = 3`.

- [ ] **Step 3: Implement**

A `MutationObserver` on every member link's `.nav-badge` (`childList`, `characterData`, `subtree`, `attributes: ["hidden"]`) recomputes each family badge (sum of `Number(textContent)` of non-hidden member badges; hidden when 0) and the current tabs' badges.

- [ ] **Step 4: Run and see it pass**

Run: `node tests/browser/menu-families.test.js http://localhost:8765`
Expected: all `ok`.

- [ ] **Step 5: Commit**

```bash
git add admin/menu-families.js tests/browser/menu-families.test.js
git commit -m "Admin menu families: badges on family links and tabs"
```

### Task 3: Staff roles see only their own links and tabs

**Files:**
- Modify: `admin/menu-families.js` (`applyRole`)
- Modify: `admin/staff-roles.js` (call `window.menuFamilies?.applyRole(list)` at the end of `apply(role)`, with `list` = `null` for owners)
- Modify: `tests/browser/staff-roles.test.js`

**Interfaces:**
- Consumes: `window.menuFamilies.applyRole(list: string[] | null)`; staff `SCREENS` in `staff-roles.js` (`packer: ["orders", "inventory", "security"]`, `support: ["messages", "chat", "reviews", "orders", "security"]`).

- [ ] **Step 1: Add the failing checks to `tests/browser/staff-roles.test.js`**

For the packer (after sign-in):

```js
const fam = await page.$$eval("a.fam-link", (as) => as.filter((a) => !a.hidden).map((a) => [a.dataset.family, a.getAttribute("href")]));
check(JSON.stringify(fam) === JSON.stringify([["stock", "#inventory"], ["users", "#security"]]), "packer: Stock → Inventory and Users & Security → Security only");
await page.evaluate(() => { location.hash = "#security"; });
check(await page.$$eval("#screen-tabs a", (t) => t.filter((x) => !x.hidden).map((x) => x.dataset.tab).join()) === "security", "packer: only the Security tab");
```

For support: visible families `inbox` → `#messages` (tabs `messages,chat`, no `inquiries`) and `users` → `#security`. For the owner (existing owner sign-in in that file, or `admin-shell`): `inbox` link `href` is `#inquiries` and all 14 family links are visible.

- [ ] **Step 2: Run and see it fail**

Run: `node tests/browser/staff-roles.test.js http://localhost:8765`
Expected: `FAILED: packer: Stock → Inventory and Users & Security → Security only`.

- [ ] **Step 3: Implement `applyRole(list)`**

With `list === null`: every family link shown, `href` = first member, all tabs allowed. Otherwise a family link is hidden unless some member is in `list` (or its `VIEW_ALIASES[m]?.section` is, matching `staff-roles.js`'s own `ok()`), and its `href` is the first allowed member; `sync` hides tabs for members not allowed. Remember the list so later `sync` calls use it.

- [ ] **Step 4: Run and see it pass**

Run: `node tests/browser/staff-roles.test.js http://localhost:8765 && node tests/browser/menu-families.test.js http://localhost:8765`
Expected: all `ok`.

- [ ] **Step 5: Commit**

```bash
git add admin/menu-families.js admin/staff-roles.js tests/browser/staff-roles.test.js
git commit -m "Admin menu families: staff see only the links and tabs their role allows"
```

### Task 4: Whole suite, screenshots and docs

**Files:**
- Modify: any browser test that breaks only because it clicks a now-hidden link with Playwright `page.click` (go through the family link and tab instead); no other test changes.
- Modify: `docs/ai-handover-system/CHANGELOG.md` (new 2026-12-18 entry "Admin menu: 36 links, tabs for related screens (step 3 of the menu cleanup)"), `docs/ai-handover-system/PROJECT_STATUS.md`, `AGENTS.md` (file map row for `admin/menu-families.js`; add `menu-families.test.js` to the browser test list)

- [ ] **Step 1: Run every browser test and the node tests**

Run: `for t in tests/browser/*.test.js; do node "$t" http://localhost:8765 >/tmp/out.txt 2>&1 && echo "PASS $t" || { echo "FAIL $t"; tail -5 /tmp/out.txt; }; done; node tests/node/editor-engine.test.js`
Expected: every line `PASS` (compare with a run on `origin/main` first, so a failure that predates this change is reported as such, not fixed silently).

- [ ] **Step 2: Fix only failures caused by this change, rerun until all pass**

- [ ] **Step 3: Screenshots for the owner**

Desktop 1360 px and phone 390 px of the full menu (Website group open) and of `#seo` with its tabs, at deviceScaleFactor 2, saved in the scratchpad and shown to the owner.

- [ ] **Step 4: Docs, then commit**

```bash
git add docs/ai-handover-system/CHANGELOG.md docs/ai-handover-system/PROJECT_STATUS.md AGENTS.md tests/browser
git commit -m "Docs: admin menu step 3"
```
