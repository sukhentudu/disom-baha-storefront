// Orders: WhatsApp update messages, ticking orders, packing slips and address
// labels; and the policy / about pages no longer say "demo" or "free delivery
// across India". Uses fake-supabase.js.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/order-tools.test.js http://localhost:8765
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
const order = (id, ref, status, payment, extra = {}) => ({ id, reference: ref, customer_name: `Customer ${id}`, phone: "+91 98765 1111" + id.slice(-1), phone_digits: "9198765111" + id.slice(-1), email: "", address: `${id} Lake Road`, city: "Bolpur", state: "West Bengal", pincode: "731204", items: [{ name: "Tulsi", size: "Small", color: "", quantity: 2, line_total: 298 }], subtotal: 298, status, payment_status: payment, payment_preference: "UPI", created_at: new Date().toISOString(), tracking: "", admin_note: "", ...extra });
const seed = `(() => { const T = window.__fakeSupabase.tables;
T.orders = ${JSON.stringify([order("o1", "DBH-1", "paid", "paid"), order("o2", "DBH-2", "confirmed", "unpaid"), order("o3", "DBH-3", "new", "unpaid"), order("o4", "DBH-4", "delivered", "paid")])};
T.site_settings = [{ key: "contact_address", value: "Main Road, Bolpur 731204" }, { key: "whatsapp_number", value: "918348938263" }];
})();`;

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  await page.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); }; window.__prints = 0; window.print = () => { window.__prints += 1; }; location.hash = "#orders"; });
  await page.waitForSelector("#orders-table [data-pick]");

  // WhatsApp updates
  await page.click('#orders-table [data-order="o1"] td:nth-child(2)');
  await page.waitForSelector("#order-dialog[open] [data-wa-update]");
  await page.fill("#order-form [name=tracking]", "DTDC Z123");
  await page.click('[data-wa-update="shipped"]');
  const sent = decodeURIComponent(await page.evaluate(() => window.__opened.at(-1)));
  check(sent.startsWith("https://wa.me/9198765111") && sent.includes("DBH-1") && sent.includes("dispatched") && sent.includes("DTDC Z123") && sent.includes("track.html?ref=DBH-1"), "Dispatched opens WhatsApp with the order, tracking number and tracking link");
  await page.click('[data-wa-update="confirmed"]');
  await page.click('[data-wa-update="delivered"]');
  const msgs = await page.evaluate(() => window.__opened.map(decodeURIComponent));
  check(msgs[1].includes("is confirmed") && msgs[2].includes("has been delivered") && msgs[2].includes("within 7 days"), "Confirmed and Delivered messages are ready to send");
  await page.click("#order-dialog [data-close] >> nth=0");

  // Ticking a box does not open the order
  await page.click('#orders-table [data-pick="o3"]');
  check(!(await page.$("#order-dialog[open]")), "ticking an order does not open it");

  // Packing slips for the ticked order
  await page.click("#orders-print-slips");
  await page.waitForFunction(() => window.__prints === 1);
  const slips = await page.$$eval("#print-area .print-slip", (s) => s.map((x) => x.textContent));
  check(slips.length === 1 && slips[0].includes("DBH-3") && slips[0].includes("o3 Lake Road") && slips[0].includes("Tulsi") && slips[0].includes("Main Road, Bolpur") && slips[0].includes("+918348938263"), "a packing slip prints the ticked order with items, address and the shop's details");
  await page.emulateMedia({ media: "print" });
  check(await page.$eval("#app-view", (a) => getComputedStyle(a).display) === "none" && await page.$eval("#print-area", (a) => getComputedStyle(a).display) === "block", "only the slips show on paper");
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.emulateMedia({ media: "screen" });

  // Labels with nothing ticked: orders ready to pack (paid / confirmed)
  await page.click('#orders-table [data-pick="o3"]');
  await page.click("#orders-print-labels");
  await page.waitForFunction(() => window.__prints === 2);
  const labels = await page.$$eval("#print-area .print-label", (s) => s.map((x) => x.textContent));
  check(labels.length === 2 && labels.some((l) => l.includes("DBH-1")) && labels.some((l) => l.includes("DBH-2")) && !labels.some((l) => l.includes("DBH-4")), "with nothing ticked, labels print for orders ready to pack");
  await page.click("#orders-pick-all");
  check(await page.evaluate(() => window.orderPrint.chosenOrders().length) === 4, "Tick all picks every order shown");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);

  // Policy and About pages
  const site = await browser.newContext();
  await site.route("**/rest/v1/**", (route) => route.fulfill({ contentType: "application/json", body: "[]" }));
  const v = await site.newPage();
  await v.goto(`${base}/policies.html`, { waitUntil: "networkidle" });
  const pol = await v.textContent("main");
  check(!/demo/i.test(pol) && pol.includes("7-day plant replacement") && await v.$("#returns") && pol.includes("Razorpay"), "Delivery & plant promise no longer says demo and matches the policies");
  await v.goto(`${base}/about.html`, { waitUntil: "networkidle" });
  check(!(await v.textContent("main")).includes("free across India"), "About no longer promises free delivery");
  await browser.close();
  console.log(`ALL ${passed} ORDER TOOLS CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
