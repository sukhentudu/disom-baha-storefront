// Orders and Customers load 50 rows at a time; search, filters and CSV export
// run in the database. Uses fake-supabase.js.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/admin-paging.test.js http://localhost:8765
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
const pad = (n) => String(n).padStart(3, "0");
// 120 orders, newest first by number; every 10th is an unfinished checkout; #077 lives in Goa.
const orders = Array.from({ length: 120 }, (_, i) => ({
  id: `o-${pad(i)}`, reference: `DBH-20261204-${pad(i)}`, status: i % 3 ? "new" : "shipped", payment_status: i % 10 === 9 ? "pending" : "unpaid",
  customer_name: `Customer ${pad(i)}`, phone: `+91 90000 00${pad(i)}`, phone_digits: `9190000000${pad(i)}`, email: "", address: "1 Leaf Lane",
  city: i === 77 ? "Panaji" : "Kolkata", state: i === 77 ? "Goa" : "West Bengal", pincode: "700001", items: [{ name: "Snake Plant", size: "Small", quantity: 1, price: 300 }],
  subtotal: 300, payment_preference: "cod", tracking: "", admin_note: "", created_at: new Date(now - i * 3600000).toISOString()
}));
const customers = Array.from({ length: 60 }, (_, i) => ({ phone_digits: `9180000000${pad(i)}`, name: `Shopper ${pad(i)}`, phone: `+91 80000 00${pad(i)}`, city: i === 42 ? "Shillong" : "Kolkata", state: "WB", order_count: 1, total_spent: 300, first_order_at: new Date(now - i * 3600000).toISOString(), last_order_at: new Date(now - i * 3600000).toISOString(), email: "" }));
const seed = `window.__fakeSupabase.tables.orders = ${JSON.stringify(orders)}; window.__fakeSupabase.tables.customer_summary = ${JSON.stringify(customers)};`;

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");

  const rows = (table) => page.$$eval(`#${table}-table tbody tr[data-order], #${table}-table tbody tr:not(.empty)`, (r) => r.length);
  const pager = (table) => page.textContent(`#${table}-pager`);
  await page.evaluate(() => { location.hash = "#orders"; });
  await page.waitForFunction(() => document.querySelectorAll("#orders-table tbody tr[data-order]").length > 0);
  check(await rows("orders") === 50 && (await pager("orders")).includes("1–50 of 108"), "Orders shows the first 50 of 108 finished orders (unfinished checkouts hidden)");
  check(await page.$eval('#orders-pager [data-to="-1"]', (b) => b.disabled), "Previous is off on the first page");
  await page.click('#orders-pager [data-to="1"]');
  await page.waitForFunction(() => document.querySelector("#orders-pager")?.textContent.includes("51–100"));
  check((await page.textContent("#orders-table tbody tr[data-order] strong")).endsWith("-055"), "Next shows the second page, newest first");
  await page.click('#orders-pager [data-to="2"]');
  await page.waitForFunction(() => document.querySelector("#orders-pager")?.textContent.includes("101–108"));
  check(await rows("orders") === 8 && await page.$eval('#orders-pager [data-to="3"]', (b) => b.disabled), "the last page has the last 8 and Next is off");

  // After the last order on a page is deleted, reloading moves back to the last page with rows.
  await page.evaluate(() => { state.orderList.page = 5; return loadOrders({ keepPage: true }); });
  check((await pager("orders")).includes("101–108") && await rows("orders") === 8, "a page past the end moves back to the last page");
  await page.fill("#orders-search", "goa");
  await page.waitForFunction(() => document.querySelectorAll("#orders-table tbody tr[data-order]").length === 1);
  check((await page.textContent("#orders-table tbody")).includes("Customer 077") && (await pager("orders")).trim() === "", "search runs in the database and starts again from page 1");
  await page.fill("#orders-search", "");
  await page.selectOption("#orders-payment", "unfinished");
  await page.waitForFunction(() => document.querySelector("#orders-table tbody tr[data-order]")?.textContent.includes("-009"));
  const pending = await page.$$eval("#orders-table tbody tr[data-order] strong", (s) => s.map((x) => x.textContent.slice(-3)));
  check(pending.length === 12 && pending.every((n) => Number(n) % 10 === 9), `the Unfinished checkouts filter shows the 12 pending ones (${pending.join()})`);
  await page.selectOption("#orders-payment", "");
  await page.selectOption("#orders-status", "shipped");
  await page.waitForFunction(() => document.querySelectorAll("#orders-table tbody tr[data-order]").length === 36);
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#orders-export")]);
  const csv = fs.readFileSync(await download.path(), "utf8").trim().split("\n");
  check(csv.length - 1 === orders.filter((o, i) => i % 3 === 0 && o.payment_status !== "pending").length, `CSV export has every matching order, not only the page (${csv.length - 1})`);
  await page.click('#orders-table tbody tr[data-order]');
  await page.waitForSelector("#order-dialog[open]");
  check((await page.textContent("#order-detail h2")).includes("DBH-20261204-"), "an order on the page opens");
  await page.keyboard.press("Escape");

  await page.evaluate(() => { location.hash = "#customers"; });
  await page.waitForFunction(() => document.querySelector("#customers-pager")?.textContent.includes("1–50 of 60"));
  check(await page.$$eval("#customers-table tbody tr", (r) => r.length) === 50, "Customers shows the first 50 of 60");
  await page.fill("#customers-search", "shillong");
  await page.waitForFunction(() => document.querySelectorAll("#customers-table tbody tr").length === 1);
  check((await page.textContent("#customers-table tbody")).includes("Shopper 042"), "customer search runs in the database");

  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} PAGING CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
