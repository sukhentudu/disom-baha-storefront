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

  // Workspaces.
  const workspaces = await page.$$eval(".sidebar-nav details.ws > summary", (els) => els.map((e) => e.textContent.trim()));
  check(workspaces.length === 6, `six workspaces in the menu (${workspaces.join(" | ")})`);
  check(await page.isVisible('a.btn-live[href="../index.html"]'), "View live storefront link is in the sidebar");

  // Dashboard.
  await page.waitForFunction(() => document.querySelectorAll("#dashboard-kpis .kpi").length === 6);
  const kpis = await page.$$eval("#dashboard-kpis .kpi span", (els) => els.map((e) => e.textContent));
  check(["Total revenue", "Total orders", "Customers", "Products", "Website visitors", "New messages"].every((k) => kpis.includes(k)), "dashboard shows the six real-data KPI cards");
  check((await page.textContent("#dash-greeting")).startsWith("Good "), "dashboard greets the admin");
  check((await page.textContent("#dash-sales-chart")).includes("No sales"), "sales chart shows an honest empty state with no orders");
  check(await page.$$eval(".quick-actions .qa", (els) => els.length) === 5, "five quick actions");
  check((await page.textContent("#crumb-page")) === "Dashboard" && (await page.textContent("#crumb-ws")) === "CMS Dashboard", "breadcrumb shows workspace and page");
  if (shots) await page.screenshot({ path: `${shots}/dashboard.png`, fullPage: true });

  // Every screen opens through the menu, with the right breadcrumb and no errors.
  const targets = await page.$$eval(".sidebar-nav a[data-nav]", (els) => els.map((e) => ({ nav: e.dataset.nav, label: e.childNodes[0].textContent.trim(), ws: e.closest("details").dataset.ws })));
  check(targets.length === 21, `21 working screens in the menu (19 existing + Content API + Roadmap)`);
  for (const t of targets) {
    await page.evaluate((nav) => { const link = document.querySelector(`.sidebar-nav a[data-nav="${nav}"]`); link.closest("details").open = true; link.click(); }, t.nav);
    await page.waitForSelector(`[data-section="${t.nav}"]:not([hidden])`);
    await page.waitForTimeout(150);
    const crumb = await page.textContent("#crumb-page");
    if (crumb !== t.label) throw new Error(`FAILED: breadcrumb for ${t.nav} is "${crumb}", expected "${t.label}"`);
  }
  check(true, "every screen opens from the menu with the matching breadcrumb");

  // "Soon" items lead to the roadmap, never to a fake screen.
  await page.evaluate(() => { const s = document.querySelector(".sidebar-nav a[data-soon]"); s.closest("details").open = true; s.click(); });
  await page.waitForSelector('[data-section="roadmap"]:not([hidden])');
  check((await page.$$eval("#roadmap-list .roadmap-row", (els) => els.length)) >= 10, "Soon items open the roadmap, which lists the planned work");
  if (shots) await page.screenshot({ path: `${shots}/roadmap.png`, fullPage: true });

  // Content API page.
  await page.goto(`${base}/admin/#api`);
  await page.waitForSelector('[data-section="api"]:not([hidden])').catch(async () => {});
  await page.fill("#login-form [name=email]", "admin@example.com").catch(() => {});
  if (await page.isVisible("#login-view")) {
    await page.fill("#login-form [name=password]", "correct horse battery");
    await page.click("#login-form button[type=submit]");
    await page.waitForSelector('[data-section="api"]:not([hidden])');
  }
  check((await page.$$eval("#api-endpoints tbody tr", (els) => els.length)) === 10, "Content API page lists the 10 public endpoints");

  // Menu search.
  await page.fill("#nav-search", "chat");
  const shown = await page.$$eval(".sidebar-nav a", (els) => els.filter((e) => !e.hidden && e.offsetParent !== null).map((e) => e.textContent.trim()));
  check(shown.length === 1 && shown[0].startsWith("Live Chat"), "menu search narrows the menu to matching items");
  await page.fill("#nav-search", "");
  check((await page.$$eval(".sidebar-nav details.ws:not([hidden])", (els) => els.length)) === 6, "clearing the search shows all workspaces again");

  check(errors.length === 0, `no script errors on desktop${errors.length ? `: ${[...new Set(errors)].join(" | ")}` : ""}`);

  // Phone: menu is a drawer behind a button, no sideways scrolling.
  const phone = await browser.newContext({ ...devices["iPhone 13"] });
  const { page: m, errors: mErrors } = await openSignedIn(phone);
  await m.waitForFunction(() => document.querySelectorAll("#dashboard-kpis .kpi").length === 6);
  check(!(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "dashboard fits a phone without sideways scrolling");
  const drawerHidden = await m.evaluate(() => document.querySelector("#sidebar").getBoundingClientRect().right <= 0);
  check(drawerHidden, "on a phone the menu starts closed");
  if (shots) await m.screenshot({ path: `${shots}/phone-dashboard.png`, fullPage: true });
  await m.click("#nav-toggle");
  await m.waitForTimeout(300);
  check(await m.evaluate(() => document.querySelector("#sidebar").getBoundingClientRect().left >= 0), "the menu button opens the menu");
  if (shots) await m.screenshot({ path: `${shots}/phone-menu.png` });
  await m.evaluate(() => { const a = document.querySelector('.sidebar-nav a[data-nav="orders"]'); a.click(); });
  await m.waitForSelector('[data-section="orders"]:not([hidden])');
  await m.waitForTimeout(300);
  check(await m.evaluate(() => document.querySelector("#sidebar").getBoundingClientRect().right <= 0), "choosing a screen closes the phone menu");
  check(mErrors.length === 0, `no script errors on the phone${mErrors.length ? `: ${[...new Set(mErrors)].join(" | ")}` : ""}`);

  await browser.close();
  console.log(`ALL ${passed} ADMIN SHELL BROWSER CHECKS PASSED`);
})().catch((error) => { console.error(error.message); process.exit(1); });
