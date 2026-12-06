// Simple mode (the default): short menu, plain home page with today's to-dos
// and big task buttons, fewer editor tabs; "Show all tools" brings everything
// back and is remembered. Uses fake-supabase.js.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/simple-mode.test.js http://localhost:8765
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const seed = `window.__fakeSupabase.tables.orders = [{ id: "o1", reference: "DBH-20261206-A1", status: "new", payment_status: "unpaid", subtotal: 300, items: [], created_at: new Date().toISOString() }, { id: "o2", reference: "DBH-20261206-A2", status: "delivered", payment_status: "paid", subtotal: 300, items: [], created_at: new Date().toISOString() }];
window.__fakeSupabase.tables.contact_messages = [{ id: 1, name: "Meera", status: "new", message: "Hi", created_at: new Date().toISOString() }];`;
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await context.route(/functions\/v1\/shop\//, (route) => route.fulfill({ contentType: "application/json", body: "{}" }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => { if (!sessionStorage.getItem("mode-set")) { localStorage.setItem("disom-admin-mode", "simple"); sessionStorage.setItem("mode-set", "1"); } });
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  await page.waitForFunction(() => document.querySelector("#simple-todo .todo"));

  const menu = await page.$$eval(".simple-nav a .nav-label", (l) => l.map((x) => x.textContent));
  check(menu.join() === "Home,Orders,Plants,Stock,Edit website,Banners,Messages,Discounts,Settings" && await page.isHidden(".sidebar-nav:not(.simple-nav)"), "simple mode is the default: nine everyday menu items, the full menu hidden");
  const todo = await page.$$eval("#simple-todo .todo strong", (s) => s.map((x) => x.textContent));
  check(todo[0] === "1" && todo[1] === "1" && await page.isHidden('[data-section="dashboard"] .dash'), "the home page shows 1 order and 1 message waiting instead of charts");
  check(await page.$$eval(".task-grid .task", (t) => t.length) === 8, "eight big task buttons");
  await page.click('.task[data-quick="add-product"]');
  await page.waitForSelector("#product-dialog[open], dialog[open]");
  check(true, "Add a plant opens the product form");
  await page.keyboard.press("Escape");

  await page.click(".simple-nav [data-nav='visual-editor']");
  await page.waitForSelector('[data-section="visual-editor"]:not([hidden])');
  check(await page.isHidden('#ve-workspace [data-bw-tab="advanced"]') && await page.isVisible('#ve-workspace [data-bw-tab="content"]'), "Edit website opens the click-to-edit editor with only the simple tabs");

  await page.click(".simple-nav [data-mode='all']");
  check(await page.isVisible(".sidebar-nav:not(.simple-nav)") && await page.isHidden(".simple-nav") && await page.isVisible('#ve-workspace [data-bw-tab="advanced"]'), "Show all tools brings back the full menu and every tab");
  check(await page.evaluate(() => localStorage.getItem("disom-admin-mode")) === "all", "the choice is remembered in this browser");
  await page.click(".sidebar-nav [data-mode='simple']");
  check(await page.isVisible(".simple-nav"), "Simple menu switches back");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} SIMPLE MODE CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
