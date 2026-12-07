// Courier tracking links (track page + WhatsApp message), new-order alerts in
// the admin, and the daily summary email setting. Uses fake-supabase.js.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/courier-alerts.test.js http://localhost:8765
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

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  // Track page
  const site = await browser.newContext();
  await site.route("**/rest/v1/**", (route) => route.fulfill({ contentType: "application/json", body: route.request().url().includes("track_order")
    ? JSON.stringify({ reference: "DBH-20261207-C1", status: "shipped", created_at: new Date().toISOString(), subtotal: 199, payment_status: "paid", tracking: "Delhivery: 1234567890", events: [], items: [], can_review: false, reviewed: [] }) : "[]" }));
  const v = await site.newPage();
  v.on("pageerror", (e) => errors.push(e.message));
  await v.goto(`${base}/track.html`, { waitUntil: "networkidle" });
  await v.fill("#track-form [name=reference]", "DBH-20261207-C1");
  await v.fill("#track-form [name=phone]", "9876522222");
  await v.click("#track-form button[type=submit]");
  await v.waitForSelector(".track-courier a");
  check(await v.getAttribute(".track-courier a", "href") === "https://www.delhivery.com/track/package/1234567890", "the tracking page links straight to the courier");
  check(await v.evaluate(() => window.courierLink("DTDC Z12345678").url) === "https://t.17track.net/en#nums=Z12345678" && await v.evaluate(() => window.courierLink("sent today")) === null, "other couriers open 17TRACK; text without a number has no link");

  // Admin
  const seed = `(() => { const T = window.__fakeSupabase.tables;
    T.orders = [{ id: "o1", reference: "DBH-1", customer_name: "Asha", phone: "+91 98765 11111", phone_digits: "919876511111", email: "", address: "1 Rd", city: "Bolpur", state: "WB", pincode: "731204", items: [{ name: "Tulsi", size: "", color: "", quantity: 1, line_total: 199 }], subtotal: 199, status: "paid", payment_status: "paid", payment_preference: "", created_at: "2026-12-01T00:00:00Z", tracking: "", admin_note: "" }];
    T.site_settings = [];
  })();`;
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  await page.evaluate(() => { window.__opened = []; window.open = (u) => window.__opened.push(u); location.hash = "#orders"; });
  await page.waitForSelector('#orders-table [data-order="o1"]');
  await page.click('#orders-table [data-order="o1"] td:nth-child(2)');
  await page.fill("#order-form [name=tracking]", "Shiprocket: SR998877665");
  await page.click('[data-wa-update="shipped"]');
  check(decodeURIComponent(await page.evaluate(() => window.__opened[0])).includes("Track the parcel: https://shiprocket.co/tracking/SR998877665"), "the Dispatched WhatsApp message carries the courier tracking link");
  await page.click("#order-dialog [data-close] >> nth=0");

  // Order alerts
  await page.click("#order-alerts-toggle");
  check((await page.textContent("#order-alerts-toggle")).includes("on") && await page.evaluate(() => localStorage.getItem("disom-order-alerts")) === "on", "order alerts can be switched on");
  await page.evaluate(() => { window.orderAlerts.setSince("2026-12-02T00:00:00Z"); window.__fakeSupabase.tables.orders.push(
    { id: "o2", reference: "DBH-2", customer_name: "Ravi", phone: "+91 98765 22222", phone_digits: "919876522222", email: "", address: "", city: "", state: "", pincode: "", items: [], subtotal: 349, status: "new", payment_status: "unpaid", created_at: new Date().toISOString(), tracking: "", admin_note: "" },
    { id: "o3", reference: "DBH-3", customer_name: "Unfinished", phone: "", phone_digits: "", email: "", address: "", city: "", state: "", pincode: "", items: [], subtotal: 99, status: "new", payment_status: "pending", created_at: new Date().toISOString(), tracking: "", admin_note: "" }); });
  await page.evaluate(() => window.orderAlerts.check());
  check((await page.title()).startsWith("(1) New order") && /New order: DBH-2 · Ravi/.test(await page.textContent(".toast")), "a new order shows in the tab title and a message (unfinished checkouts are ignored)");
  await page.evaluate(() => window.orderAlerts.check());
  check((await page.title()).startsWith("(1)"), "the same order does not alert twice");

  // Daily summary setting
  await page.evaluate(() => { location.hash = "#content"; });
  await page.waitForSelector("#settings-form [name=daily_summary]");
  check(await page.$eval("#settings-form [name=daily_summary]", (s) => s.value) === "on", "the daily summary is on by default");
  await page.selectOption("#settings-form [name=daily_summary]", "off");
  await page.click("#settings-form button[type=submit]");
  await page.waitForFunction(() => window.__fakeSupabase.tables.site_settings.some((r) => r.key === "daily_summary" && r.value === "off"));
  check(true, "the daily summary can be switched off");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} COURIER & ALERTS CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
