// Browser test for the admin layout (six workspaces, breadcrumb, menu search,
// phone menu, dashboard, Content API, roadmap). Opens every admin screen
// through the menu and fails on any script error. Uses fake-supabase.js, so it
// never touches the live project.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/admin-shell.test.js http://localhost:8765 [screenshot-folder]
const { chromium, devices } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const shots = process.argv[3] || "";
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

async function openSignedIn(context) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("dialog", (d) => d.accept());
  // The shop server function (payments, email, AI status) is answered here.
  await page.route(/functions\/v1\/shop\//, (route) => route.fulfill({ contentType: "application/json", body: "{}" }));
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: fake }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    route.fulfill({ response, body: (await response.text()).replace(/ integrity="[^"]+"/, "") });
  });
  // The storefront preview on the dashboard is not under test here.
  await page.route(/\/index\.html$/, (route) => (route.request().frame() === page.mainFrame() ? route.continue() : route.fulfill({ contentType: "text/html", body: "<p>preview</p>" })));
  await page.goto(`${base}/admin/`);
  await page.waitForSelector("#login-view:not([hidden])");
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  return { page, errors };
}

(async () => {
  const browser = await chromium.launch();
  const desktop = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const { page, errors } = await openSignedIn(desktop);

  // Sidebar: flat list with icons and expandable groups, like the design reference.
  const top = await page.$$eval(".sidebar-nav:not(.simple-nav) > a .nav-label, .sidebar-nav:not(.simple-nav) > details > summary .nav-label", (els) => els.map((e) => e.textContent.trim()));
  check(["Dashboard", "Website", "Products", "Sales & Orders", "Customers", "Marketing", "Content & Blog", "Customer Support", "Analytics & Reports", "SEO", "Integrations & API", "Users & Permissions", "Publish Manager", "System Settings"].join() === top.join(), `sidebar has the grouped menu (${top.join(", ")})`);
  check(await page.$$eval(".sidebar-nav svg.icon", (els) => els.length) >= 17, "menu items have icons");
  check(await page.isVisible("a.btn-live"), "View live storefront link is in the sidebar");

  // Dashboard.
  await page.waitForFunction(() => document.querySelectorAll("#dashboard-kpis .kpi").length === 4);
  const kpis = await page.$$eval("#dashboard-kpis .kpi-label", (els) => els.map((e) => e.textContent));
  check(["Total Sales", "Orders", "Visitors", "Products"].every((k) => kpis.includes(k)), "four KPI cards with real data");
  check((await page.textContent("#dash-greeting")).startsWith("Welcome back, "), "welcome message with the admin's name");
  check(await page.$$eval("#dash-chart svg path", (els) => els.length) >= 3, "sales and visitors chart is drawn");
  await page.selectOption("#chart-range", "7");
  check((await page.textContent("#dash-chart .chart-sum")).includes("7 days"), "chart period can be changed");
  check(await page.$$eval("[data-section=\"dashboard\"] .quick-actions .qa", (els) => els.length) === 8, "eight quick actions");
  check((await page.textContent("#dash-content")).includes("Banners & Sliders"), "content status card");
  check((await page.textContent("#dash-inventory")).length > 0 && (await page.textContent("#dash-activity")).length > 0, "inventory alerts and activity show honest empty states");
  check(await page.isVisible("#top-welcome") && !(await page.isVisible("#top-crumbs")), "dashboard shows the welcome header");
  if (shots) await page.screenshot({ path: `${shots}/dashboard.png`, fullPage: true });

  // Every screen opens through the menu, with the right page name and no errors.
  const targets = await page.$$eval(".sidebar-nav:not(.simple-nav) a[data-nav]", (els) => els.map((e) => ({ nav: e.dataset.nav, label: e.querySelector(".nav-label").textContent.trim() })));
  check(targets.length === 78, "78 working screens in the menu (19 existing + API + Roadmap + Categories + Collections + Website Builder + Visual Editor + Media Library + Navigation + Theme Settings + Newsletter + Pending, Processing, Shipped, Delivered Orders + Returns & Refunds + Payments + Product Variants, Inventory, Stock Adjustments, Suppliers, Inventory Reports + 23 platform screens + 5 SEO screens + 5 checkout screens + 5 email & integration screens)");
  for (const t of targets) {
    await page.evaluate((nav) => { const link = document.querySelector(`.sidebar-nav a[data-nav="${nav}"]`); const g = link.closest("details"); if (g) g.open = true; link.click(); }, t.nav);
    // Some menu items open another screen under their own name (the order lists, Plant Care Guides, …).
    const opens = { "plant-care-guides": "content", "general-settings": "content", "contact-submissions": "messages", "support-tickets": "inquiries", "meta-titles": "seo" }[t.nav] || (t.nav.startsWith("orders-") ? "orders" : t.nav);
    await page.waitForSelector(`[data-section="${opens}"]:not([hidden])`);
    await page.waitForTimeout(120);
    if (t.nav !== "dashboard") {
      const crumb = await page.textContent("#crumb-page");
      // The Website screens show their full titles (e.g. "Website Building Editor").
      const TITLES = { builder: "Website Building Editor", slider: "Banners & Sliders", navigation: "Navigation Menus", theme: "Theme & Appearance" };
      if (crumb !== t.label && crumb !== TITLES[t.nav]) throw new Error(`FAILED: page name for ${t.nav} is "${crumb}", expected "${t.label}"`);
    }
  }
  check(true, "every screen opens from the menu with the matching page name");

  // Items not built yet say "Soon" and open the roadmap, never a fake screen.
  check(!(await page.$(".quick-actions .is-soon")), "every dashboard quick action works");
  await page.evaluate(() => { const s = document.querySelector(".sidebar-nav [data-soon]"); s.closest("details").open = true; s.click(); });
  await page.waitForSelector('[data-section="roadmap"]:not([hidden])');
  check((await page.$$eval("#roadmap-list .roadmap-row", (els) => els.length)) >= 10, "the roadmap lists what was built and what is next");

  // Global search, notifications, profile menu.
  await page.fill("#global-search", "chat");
  await page.waitForSelector("#global-results:not([hidden])");
  check(/live chat/i.test(await page.textContent("#global-results")), "global search finds admin pages");
  await page.click('#global-results a[href="#chat"]');
  await page.waitForSelector('[data-section="chat"]:not([hidden])');
  check(await page.$eval("#global-results", (e) => e.hidden), "choosing a search result opens it and closes the results");
  await page.click("#bell");
  check(await page.isVisible("#bell-pop"), "notification bell opens");
  await page.click("#user-chip");
  check(await page.isVisible("#user-pop") && !(await page.isVisible("#bell-pop")), "profile menu opens (and closes the bell)");
  await page.keyboard.press("Escape");
  check(!(await page.isVisible("#user-pop")), "Escape closes menus");
  await page.keyboard.press("Control+k");
  check(await page.evaluate(() => document.activeElement.id === "global-search"), "Ctrl+K focuses search");

  // Display name.
  await page.evaluate(() => { const l = document.querySelector('a[data-nav="security"]'); l.closest("details").open = true; l.click(); });
  await page.waitForSelector('[data-section="security"]:not([hidden])');
  await page.fill("#name-form [name=full_name]", "Sukhen Tudu");
  await page.click("#name-form button");
  await page.waitForFunction(() => document.querySelector("#user-name").textContent === "Sukhen Tudu");
  check((await page.textContent("#user-avatar")) === "ST", "display name updates the profile chip");

  check(errors.length === 0, `no script errors on desktop${errors.length ? `: ${[...new Set(errors)].join(" | ")}` : ""}`);

  // Phone: menu is a drawer behind a button, no sideways scrolling.
  const phone = await browser.newContext({ ...devices["iPhone 13"] });
  const { page: m, errors: mErrors } = await openSignedIn(phone);
  await m.waitForFunction(() => document.querySelectorAll("#dashboard-kpis .kpi").length === 4);
  check(!(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "dashboard fits a phone without sideways scrolling");
  const drawerHidden = await m.evaluate(() => document.querySelector("#sidebar").getBoundingClientRect().right <= 0);
  check(drawerHidden, "on a phone the menu starts closed");
  if (shots) await m.screenshot({ path: `${shots}/phone-dashboard.png`, fullPage: true });
  await m.click("#nav-toggle");
  await m.waitForTimeout(300);
  check(await m.evaluate(() => document.querySelector("#sidebar").getBoundingClientRect().left >= 0), "the menu button opens the menu");
  if (shots) await m.screenshot({ path: `${shots}/phone-menu.png` });
  await m.evaluate(() => { const a = document.querySelector('.sidebar-nav a[data-nav="orders"]'); a.closest("details").open = true; a.click(); });
  await m.waitForSelector('[data-section="orders"]:not([hidden])');
  await m.waitForTimeout(300);
  check(await m.evaluate(() => document.querySelector("#sidebar").getBoundingClientRect().right <= 0), "choosing a screen closes the phone menu");
  check(mErrors.length === 0, `no script errors on the phone${mErrors.length ? `: ${[...new Set(mErrors)].join(" | ")}` : ""}`);

  await browser.close();
  console.log(`ALL ${passed} ADMIN SHELL BROWSER CHECKS PASSED`);
})().catch((error) => { console.error(error.message); process.exit(1); });
