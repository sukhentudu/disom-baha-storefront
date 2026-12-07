// Review photos, back-in-stock alerts and "Goes well with" suggestions, on the
// website (Supabase answered by the test) and in the admin (fake-supabase.js).
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/shop-extras.test.js http://localhost:8765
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
const RID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const product = (id, name, extra = {}) => ({ id, name, botanical: "", price: 199, image: "assets/brand/apple-touch-icon.png", tag: "", is_demo: false, light: "", light_filter: "", water: "", water_filter: "", humidity: "", size_options: [{ label: "Small", extra: 0 }], pot_colors: ["Terracotta"], height: "", pot_diameter: "", includes: "", stock: 5, categories: ["indoor"], description: "", review: "", review_by: "", is_active: true, sort_order: 0, pairs_with: [], ...extra });
const products = [product("tulsi", "Tulsi", { pairs_with: ["clay-pot", "soil"] }), product("clay-pot", "Clay pot", { categories: ["pots"] }), product("soil", "Potting soil", { categories: ["soil"] }), product("fern", "Fern", { stock: 0 }), product("money", "Money plant")];
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

(async () => {
  const browser = await chromium.launch();
  const site = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const calls = [];
  const uploads = [];
  await site.route("**/storage/v1/object/review-photos/**", (route) => { uploads.push(route.request().url().split("review-photos/")[1]); route.fulfill({ contentType: "application/json", body: "{}" }); });
  await site.route("**/storage/v1/object/public/**", (route) => route.fulfill({ contentType: "image/png", body: PNG }));
  await site.route("**/rest/v1/**", (route) => {
    const url = route.request().url();
    const body = JSON.parse(route.request().postData() || "{}");
    calls.push([url.split("/rest/v1/")[1].split("?")[0], body]);
    let out = [];
    if (url.includes("/products?")) out = products;
    else if (url.includes("rpc/request_stock_alert")) out = body.p_contact.includes("@") ? { ok: true, kind: "email" } : { ok: true, kind: "whatsapp" };
    else if (url.includes("rpc/track_order")) out = { reference: "DBH-20261207-RV1", status: "delivered", created_at: new Date().toISOString(), subtotal: 199, payment_status: "paid", tracking: "", events: [], items: [{ product_id: "tulsi", name: "Tulsi", quantity: 1, size: "Small", color: "Terracotta", line_total: 199 }], can_review: true, reviewed: [] };
    else if (url.includes("rpc/submit_review")) out = { ok: true, review_id: RID };
    else if (url.includes("rpc/attach_review_photos")) out = body.p_paths.length;
    else if (url.includes("/reviews?") && url.includes("product_id=eq.tulsi")) out = [{ author_name: "Meera", city: "Bolpur", rating: 5, body: "Arrived healthy.", photos: [`${RID}/abc-1.jpg`], created_at: new Date().toISOString() }];
    else if (url.includes("/product_ratings?")) out = url.includes("tulsi") ? [{ average_rating: 5, review_count: 1 }] : [];
    route.fulfill({ contentType: "application/json", body: JSON.stringify(out) });
  });
  const page = await site.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  // Goes well with + review photos on the product page
  await page.goto(`${base}/product.html?product=tulsi`, { waitUntil: "networkidle" });
  await page.waitForSelector("#pairs:not([hidden]) .pair-card");
  const pairs = await page.$$eval("#pairs .pair-card", (c) => c.map((x) => x.textContent));
  check(pairs.length === 2 && pairs[0].includes("Clay pot") && pairs[1].includes("Potting soil"), "Goes well with shows the plants the admin paired");
  await page.waitForSelector(".review-photos img");
  check((await page.getAttribute(".review-photos img", "src")).endsWith(`/storage/v1/object/public/review-photos/${RID}/abc-1.jpg`), "approved review photos show on the product page");
  await page.click("#product-add");
  await page.waitForSelector('.cart-suggest [data-quick-add="clay-pot"]');
  await page.click('.cart-suggest [data-quick-add="clay-pot"]');
  const bag = await page.evaluate(() => JSON.parse(localStorage.getItem("disom-baha-cart-v1") || "[]"));
  check(JSON.stringify(bag).includes("clay-pot"), "+ Add puts the paired item in the bag");
  check((await page.$$eval(".cart-suggest .pair-card", (c) => c.map((x) => x.textContent))).some((t) => t.includes("Potting soil")) && !(await page.$$eval(".cart-suggest .pair-card", (c) => c.map((x) => x.textContent))).some((t) => t.includes("Clay pot")), "the bag suggests what goes well with its plants, not what is already in it");
  check(!(await page.$("#stock-alert")), "no back-in-stock box on an in-stock plant");

  // Fallback pairs and the back-in-stock form
  await page.goto(`${base}/product.html?product=fern`, { waitUntil: "networkidle" });
  await page.waitForSelector("#stock-alert");
  const fallback = await page.$$eval("#pairs .pair-card", (c) => c.map((x) => x.textContent));
  check(fallback.length === 2 && fallback.some((t) => t.includes("Tulsi")) && fallback.some((t) => t.includes("Money plant")), "without pairs, in-stock plants from the same category are suggested");
  await page.fill("#stock-alert-contact", "98765 33333");
  await page.click("#stock-alert button");
  await page.waitForFunction(() => /WhatsApp when it's back/.test(document.querySelector(".stock-alert-status").textContent));
  check(calls.some(([r, b]) => r === "rpc/request_stock_alert" && b.p_product_id === "fern" && b.p_contact === "98765 33333"), "a sold-out plant takes a back-in-stock request");

  // Review with photos on the tracking page
  await page.goto(`${base}/track.html`, { waitUntil: "networkidle" });
  await page.fill("#track-form [name=reference]", "DBH-20261207-RV1");
  await page.fill("#track-form [name=phone]", "9876522222");
  await page.click("#track-form button[type=submit]");
  await page.waitForSelector(".review-form [name=photos]");
  await page.click('.review-form label[for="rate-tulsi-5"]');
  await page.fill(".review-form [name=body]", "Lovely healthy plant, thank you!");
  await page.setInputFiles(".review-form [name=photos]", [{ name: "a.png", mimeType: "image/png", buffer: PNG }, { name: "b.png", mimeType: "image/png", buffer: PNG }]);
  await page.click(".review-form button[type=submit]");
  await page.waitForSelector(".review-form.is-done");
  const attach = calls.find(([r]) => r === "rpc/attach_review_photos");
  check(uploads.length === 2 && uploads.every((u) => u.startsWith(`${RID}/`) && u.endsWith(".jpg")) && attach && attach[1].p_paths.length === 2 && attach[1].p_reference === "DBH-20261207-RV1", "review photos are shrunk to JPEG, uploaded under the review and attached");
  check(!(await page.textContent(".review-form.is-done")).includes("could not"), "the customer is thanked");
  check(errors.length === 0, `no script errors on the website${errors.length ? `: ${errors.join("; ")}` : ""}`);

  // Admin
  const seed = `(() => { const T = window.__fakeSupabase.tables;
    T.products = ${JSON.stringify(products)};
    T.stock_alerts = [{ id: "al1", product_id: "tulsi", contact: "919876533333", kind: "whatsapp", created_at: new Date().toISOString(), notified_at: null }, { id: "al2", product_id: "fern", contact: "a@example.com", kind: "email", created_at: new Date().toISOString(), notified_at: null }];
    T.reviews = [{ id: "r1", product_id: "tulsi", author_name: "Meera", city: "Bolpur", rating: 5, body: "Arrived healthy.", photos: ["${RID}/abc-1.jpg"], status: "pending", created_at: new Date().toISOString(), order_id: "o1" }];
  })();`;
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const admin = await ctx.newPage();
  admin.on("pageerror", (e) => errors.push(e.message));
  admin.on("dialog", (d) => d.accept());
  await admin.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await admin.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await admin.goto(`${base}/admin/`);
  await admin.fill("#login-form [name=email]", "admin@example.com");
  await admin.fill("#login-form [name=password]", "correct horse battery");
  await admin.click("#login-form button[type=submit]");
  await admin.waitForSelector("#app-view:not([hidden])");
  await admin.evaluate(() => { location.hash = "#inventory"; });
  await admin.waitForFunction(() => document.querySelectorAll("#stock-alerts-table tbody tr").length === 2);
  const alerts = await admin.textContent("#stock-alerts-table");
  check(alerts.includes("+919876533333") && alerts.includes("sent automatically") && await admin.$("#stock-alerts-table a[href^='https://wa.me/919876533333']") && !(await admin.$("#stock-alerts-table tr:has-text('Fern') a")), "waiting customers are listed, with WhatsApp only for plants back in stock");
  await admin.click('[data-alert-done="al1"]');
  await admin.waitForFunction(() => window.__fakeSupabase.tables.stock_alerts.find((a) => a.id === "al1").notified_at);
  check(true, "Done marks a request as handled");

  await admin.evaluate(() => { location.hash = "#products"; });
  await admin.waitForTimeout(600);
  await admin.evaluate(() => openProduct("money"));
  await admin.waitForSelector('#product-pairs input[value="soil"]');
  check(!(await admin.$('#product-pairs input[value="money"]')), "a plant cannot be paired with itself");
  await admin.check('#product-pairs input[value="soil"]');
  await admin.click("#product-form button[type=submit]");
  await admin.waitForFunction(() => (window.__fakeSupabase.tables.products.find((p) => p.id === "money").pairs_with || []).join() === "soil");
  check(true, "Goes well with is saved from the product editor");

  await admin.evaluate(() => { location.hash = "#reviews"; });
  await admin.waitForSelector(".review-thumbs img");
  check((await admin.getAttribute(".review-thumbs img", "src")).includes(`review-photos/${RID}/abc-1.jpg`), "admins see the review photos before approving");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} SHOP EXTRAS CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
