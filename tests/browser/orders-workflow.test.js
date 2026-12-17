// Orders workflow: Pending / Processing / Shipped / Delivered lists, Returns &
// Refunds cases and the Payments overview. Uses fake-supabase.js.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/orders-workflow.test.js http://localhost:8765
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}
const now = Date.now();
const day = (n) => new Date(now - n * 86400000).toISOString();
const order = (ref, status, payment, subtotal, ago, extra = {}) => ({ id: `o-${ref}`, reference: `DBH-20261204-${ref}`, status, payment_status: payment, customer_name: `Customer ${ref}`, phone: "+91 98765 43210", phone_digits: "919876543210", email: "", address: "1 Leaf Lane", city: "Pune", state: "Maharashtra", pincode: "411001", payment_preference: payment === "paid" ? "online" : "UPI", items: [{ product_id: "tulsi", name: "Tulsi", size: "4 inch", quantity: 1, line_total: subtotal }], subtotal, admin_note: "", tracking: "", stock_deducted: false, created_at: day(ago), paid_at: payment === "paid" ? day(ago) : null, razorpay_payment_id: payment === "paid" ? `pay_${ref}` : null, ...extra });
const orders = [
  order("A1", "new", "unpaid", 300, 1), order("B2", "confirmed", "unpaid", 500, 2), order("C3", "paid", "paid", 700, 3),
  order("D4", "shipped", "paid", 900, 4), order("E5", "delivered", "unpaid", 1100, 5), order("F6", "new", "failed", 200, 6),
  order("G7", "cancelled", "refunded", 400, 7), order("H8", "delivered", "paid", 1300, 60)
];
const seed = `window.__fakeSupabase.tables.orders = ${JSON.stringify(orders)}; window.__fakeSupabase.tables.order_returns = [];`;

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  const refs = () => page.$$eval("#orders-table tbody tr[data-order] strong", (s) => s.map((x) => x.textContent.replace("DBH-20261204-", "")).sort().join());

  check(!(await page.$('.sidebar-nav a.nav-soon[href="#roadmap"] >> text=Pending Orders')), "Pending, Processing, Shipped, Delivered, Returns and Payments are no longer Soon");
  for (const [hash, want, title] of [["orders-pending", "A1", "Pending orders"], ["orders-processing", "B2,C3", "Processing orders"], ["orders-shipped", "D4", "Shipped orders"], ["orders-delivered", "E5,H8", "Delivered orders"]]) {
    await page.evaluate((h) => { location.hash = `#${h}`; }, hash);
    await page.waitForFunction((t) => document.querySelector("#orders-title")?.textContent === t, title);
    await page.waitForTimeout(200);
    check(await refs() === want && await page.$eval('.sidebar-nav [data-nav="orders"]', (a) => a.classList.contains("is-active")), `${title}: ${want.replace(",", " and ")} (old address still filters the Orders screen, All Orders highlighted)`);
  }
  await page.evaluate(() => { location.hash = "#orders"; });
  await page.waitForFunction(() => document.querySelector("#orders-title")?.textContent === "Orders");
  await page.waitForTimeout(200);
  check((await refs()).split(",").length === 7, "All Orders goes back to every order except unfinished checkouts");

  // Payments
  await page.evaluate(() => { location.hash = "#payments"; });
  await page.waitForSelector("#payments-stats .kpi");
  const stats = await page.$$eval("#payments-stats .kpi strong", (s) => s.map((x) => x.textContent));
  check(stats[0] === "₹1,600" && stats[1] === "₹1,600" && stats[2] === "₹300" && stats[3] === "1" && stats[4] === "₹400", `Payments totals for 30 days: online ₹1,600, pay later ₹1,600, awaiting ₹300, 1 failed, ₹400 refunded (${stats.join(" | ")})`);
  await page.selectOption("#payments-period", "0");
  check((await page.$eval("#payments-stats .kpi strong", (s) => s.textContent)) === "₹2,900", "All time includes older online payments");
  await page.selectOption("#payments-filter", "failed");
  check(await page.$$eval("#payments-table tbody tr[data-order]", (r) => r.length) === 1, "filter shows the failed attempt");

  // Returns & Refunds
  await page.evaluate(() => { location.hash = "#returns"; });
  await page.waitForSelector("#returns-table");
  await page.click("#returns-add");
  await page.fill("#returns-form [name=reference]", "DBH-20261204-E5");
  await page.selectOption("#returns-form [name=kind]", "refund");
  await page.fill("#returns-form [name=refund_amount]", "5000");
  await page.fill("#returns-form [name=reason]", "Arrived with broken stems");
  await page.click("#returns-form button[type=submit]");
  await page.waitForFunction(() => /between ₹0 and the order total/.test(document.querySelector(".toast")?.textContent || ""));
  check(true, "a refund larger than the order is refused");
  await page.fill("#returns-form [name=refund_amount]", "1100");
  await page.click("#returns-form button[type=submit]");
  await page.waitForFunction(() => window.__fakeSupabase.tables.order_returns.length === 1);
  const saved = await page.evaluate(() => window.__fakeSupabase.tables.order_returns[0]);
  check(saved.order_id === "o-E5" && saved.kind === "refund" && saved.status === "requested" && saved.refund_amount === 1100, "a new case is saved against the order");
  await page.waitForFunction(() => document.querySelectorAll("#returns-table [data-return-edit]").length === 1);
  check(await page.$eval("#badge-returns", (b) => !b.hidden && b.textContent === "1"), "the menu shows 1 open case");
  await page.click("[data-return-edit]");
  await page.selectOption("#returns-form [name=status]", "completed");
  await page.click("#returns-form button[type=submit]");
  await page.waitForFunction(() => window.__fakeSupabase.tables.order_returns[0].status === "completed");
  await page.waitForFunction(() => document.querySelector("#returns-badge, #badge-returns")?.hidden);
  check((await page.$$eval("#returns-stats strong", (s) => s.map((x) => x.textContent)))[3] === "₹1,100", "completed refunds add up, and the case is no longer open");
  await page.click("[data-return-order]");
  await page.waitForSelector("#order-dialog[open]");
  check((await page.textContent("#order-detail h2")).includes("DBH-20261204-E5"), "a case opens its order");
  await page.keyboard.press("Escape");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} ORDERS WORKFLOW CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
