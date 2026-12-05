// Checkout extras: the bag's review shows the delivery charge and the coupon
// or gift card discount from quote_order, the WhatsApp message and the saved
// order carry them, and the admin screens manage zones, coupons, gift cards,
// referral codes and abandoned carts. The database's own rules are tested in
// supabase/tests/checkout_extras_test.sql.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/checkout-extras.test.js http://localhost:8765
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const rows = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "plant-catalogue.json"), "utf8"));
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];

  // ── Website checkout ──
  const site = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const calls = [];
  await site.route("**/rest/v1/**", (route) => {
    const url = route.request().url();
    const body = route.request().postData() ? JSON.parse(route.request().postData()) : null;
    if (url.includes("rpc/quote_order")) {
      calls.push(["quote", body]);
      const ok = body.p_coupon === "WELCOME10";
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ items_total: 298, shipping: 90, discount: ok ? 29 : 0, coupon: ok ? "WELCOME10" : "", message: body.p_coupon ? (ok ? "Code applied: ₹29 off." : "That code is not valid.") : "", days: "3–5 days", zone: "Rest of India", total: ok ? 359 : 388 }) });
    }
    if (url.includes("rpc/place_order")) { calls.push(["place", body]); return route.fulfill({ contentType: "application/json", body: JSON.stringify(body.p_reference) }); }
    route.fulfill({ contentType: "application/json", body: JSON.stringify(url.includes("/products?") ? rows : []) });
  });
  const page = await site.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem("disom-baha-cart-v1", JSON.stringify([["tulsi|4 inch nursery plant|Nursery pot", { id: "tulsi", size: "4 inch nursery plant", color: "Nursery pot", quantity: 2, unitPrice: 149 }]]));
    window.open = () => null; // WhatsApp opens in this tab instead; stopped below.
  });
  await page.route(/wa\.me/, (route) => { calls.push(["whatsapp", decodeURIComponent(route.request().url())]); route.fulfill({ contentType: "text/html", body: "<p>WhatsApp</p>" }); });
  await page.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  await page.click(".site-header .cart-trigger");
  await page.click(".checkout-button");
  const form = ".checkout-form";
  await page.fill(`${form} [name=name]`, "Asha");
  await page.fill(`${form} [name=phone]`, "+91 98765 43210");
  await page.fill(`${form} [name=address]`, "1 Leaf Lane");
  await page.fill(`${form} [name=city]`, "Kochi");
  await page.fill(`${form} [name=state]`, "Kerala");
  await page.fill(`${form} [name=pincode]`, "682001");
  await page.fill(`${form} [name=coupon]`, "nope");
  await page.click(`${form} button[type=submit]`);
  await page.waitForFunction(() => document.querySelector("#review-coupon-note")?.textContent === "That code is not valid.");
  check((await page.textContent("#review-delivery")) === "₹90 · 3–5 days" && (await page.textContent("#review-total")) === "₹388" && await page.$eval("#review-discount-row", (r) => r.hidden), "the review shows the delivery charge and an invalid code's message");
  await page.click(".back-to-address");
  await page.fill(`${form} [name=coupon]`, "welcome10");
  await page.click(`${form} button[type=submit]`);
  await page.waitForFunction(() => document.querySelector("#review-total")?.textContent === "₹359");
  check((await page.textContent("#review-discount-label")) === "Discount (WELCOME10)" && (await page.textContent("#review-discount")) === "−₹29", "a valid code shows its discount and the new total");
  check(calls.filter((c) => c[0] === "quote").at(-1)[1].p_coupon === "WELCOME10" && calls.at(-1)[1].p_pincode === "682001", "the quote asks the database with the code, state and PIN");
  await page.click("#send-order-whatsapp");
  await page.waitForFunction(() => document.body.textContent.includes("WhatsApp") || location.href.includes("wa.me"));
  await page.waitForTimeout(500);
  const placed = calls.find((c) => c[0] === "place");
  check(placed && placed[1].p_customer.coupon === "WELCOME10", "the saved order sends the code for the database to apply");
  const message = calls.find((c) => c[0] === "whatsapp")?.[1] || "";
  check(message.includes("Delivery: ₹90 (3–5 days)") && message.includes("Discount (WELCOME10): −₹29") && message.includes("Estimated total: ₹359"), "the WhatsApp message lists delivery, discount and total");

  // ── Admin screens ──
  const seed = `(() => { const T = window.__fakeSupabase.tables;
T.shipping_zones = []; T.coupons = [{ code: "OLDONE", kind: "fixed", value: 50, min_order: 0, uses: 2, is_active: true, note: "", owner_name: "", owner_phone: "", created_at: "2026-12-01T00:00:00Z" }];
T.coupon_redemptions = [{ code: "OLDONE", amount: 50, created_at: "2026-12-02T00:00:00Z" }, { code: "OLDONE", amount: 50, created_at: "2026-12-03T00:00:00Z" }];
T.customer_summary = [{ name: "Ravi", phone: "+91 90000 00000", total_spent: 900 }];
T.products = [{ id: "tulsi", price: 149, size_options: [], is_active: true }];
const old = new Date(Date.now() - 3 * 3600000).toISOString(), expired = new Date(Date.now() - 3600000).toISOString();
T.orders = [{ id: "a", reference: "DBH-20261205-X1", customer_name: "Meera", phone: "+91 98765 11111", email: "m@example.com", items: [{ name: "Tulsi", quantity: 1 }], subtotal: 149, status: "new", payment_status: "pending", created_at: old },
  { id: "b", reference: "DBH-20261205-X2", customer_name: "Kabir", phone: "+91 98765 22222", email: "", items: [{ name: "Rose", quantity: 2 }], subtotal: 798, status: "new", payment_status: "unpaid", created_at: old, reserved_until: expired },
  { id: "c", reference: "DBH-20261205-X3", customer_name: "Done", phone: "+91 98765 33333", items: [], subtotal: 500, status: "paid", payment_status: "paid", created_at: old }];
window.__fakeSupabase.rpcs = { quote_order: (a) => ({ data: { items_total: 149, shipping: a.p_state === "Jharkhand" ? 60 : 0, discount: 0, coupon: "", message: "", days: a.p_state === "Jharkhand" ? "2–3 days" : "", zone: a.p_state === "Jharkhand" ? "Jharkhand" : "", total: 209 }, error: null }) };
})();`;
  const admin = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const a = await admin.newPage();
  a.on("pageerror", (e) => errors.push(e.message));
  a.on("dialog", (d) => d.accept());
  await a.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await a.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await a.goto(`${base}/admin/`);
  await a.fill("#login-form [name=email]", "admin@example.com");
  await a.fill("#login-form [name=password]", "correct horse battery");
  await a.click("#login-form button[type=submit]");
  await a.waitForSelector("#app-view:not([hidden])");
  const go = async (hash) => { await a.evaluate((h) => { location.hash = `#${h}`; }, hash); await a.waitForTimeout(400); };
  const T = (fn) => a.evaluate(fn);

  const soon = await a.$$eval(".sidebar-nav a.nav-soon .nav-label", (l) => l.map((x) => x.textContent.trim()));
  check(!["Shipping & Delivery", "Discounts & Coupons", "Abandoned Carts", "Gift Cards", "Referral Programme"].some((x) => soon.includes(x)), "the five checkout items are no longer Soon");

  await go("shipping");
  await a.click("#zone-add");
  await a.fill("#zone-form [name=name]", "Jharkhand");
  await a.fill("#zone-form [name=fee]", "60");
  await a.fill("#zone-form [name=states]", "Jharkhand, Bihar");
  await a.fill("#zone-form [name=pins]", "834, abc");
  await a.click("#zone-form button[type=submit]");
  await a.waitForFunction(() => /PIN prefixes are 1 to 6 digits/.test(document.querySelector(".toast")?.textContent || ""));
  await a.fill("#zone-form [name=pins]", "834");
  await a.click("#zone-form button[type=submit]");
  await a.waitForFunction(() => window.__fakeSupabase.tables.shipping_zones.length === 1);
  const zone = await T(() => window.__fakeSupabase.tables.shipping_zones[0]);
  check(zone.fee === 60 && zone.states.join() === "Jharkhand,Bihar" && zone.pin_prefixes.join() === "834", "a zone saves its charge, states and PIN prefixes (bad PINs refused first)");
  await a.fill("#zone-test-state", "Jharkhand");
  await a.click("#zone-test");
  await a.waitForFunction(() => /Delivery: ₹60, 2–3 days/.test(document.querySelector("#zone-test-result").textContent));
  check(true, "Check an address shows the delivery charge for a place");

  await go("coupons");
  check((await a.textContent("#coupons-table")).includes("OLDONE") && (await a.textContent("#coupons-table")).includes("₹100"), "coupons list uses and the total discount given");
  await a.click('[data-coupon-add="coupon"]');
  await a.fill("#coupon-form [name=code]", "monsoon20");
  await a.fill("#coupon-form [name=value]", "95");
  await a.click("#coupon-form button[type=submit]");
  await a.waitForFunction(() => /between 1 and 90/.test(document.querySelector(".toast")?.textContent || ""));
  await a.fill("#coupon-form [name=value]", "20");
  await a.fill("#coupon-form [name=min_order]", "999");
  await a.click("#coupon-form button[type=submit]");
  await a.waitForFunction(() => window.__fakeSupabase.tables.coupons.some((c) => c.code === "MONSOON20"));
  const mon = await T(() => window.__fakeSupabase.tables.coupons.find((c) => c.code === "MONSOON20"));
  check(mon.kind === "percent" && mon.value === 20 && mon.min_order === 999, "a coupon saves in capitals with its rules (over 90% refused)");

  await go("gift-cards");
  await a.click('[data-coupon-add="gift_card"]');
  const giftCode = await a.inputValue("#gift-form [name=code]");
  check(/^GIFT-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(giftCode), `a new gift card gets a hard-to-guess code (${giftCode})`);
  await a.fill("#gift-form [name=value]", "1000");
  await a.fill("#gift-form [name=note]", "For Priya, from Asha");
  await a.click("#gift-form button[type=submit]");
  await a.waitForFunction((code) => window.__fakeSupabase.tables.coupons.some((c) => c.code === code), giftCode);
  check((await a.textContent("#gifts-table")).includes("₹1,000") && !(await a.textContent("#coupons-table")).includes(giftCode), "the gift card lists its balance on its own screen");

  await go("referrals");
  await a.click('[data-coupon-add="referral"]');
  await a.waitForSelector("#referral-form [name=owner_name]");
  await a.fill("#referral-form [name=owner_name]", "Ravi");
  await a.dispatchEvent("#referral-form [name=owner_name]", "change");
  check(await a.inputValue("#referral-form [name=owner_phone]") === "+91 90000 00000" && await a.inputValue("#referral-form [name=code]") === "RAVI-FRIEND", "choosing a customer fills their phone and suggests a code");
  await a.fill("#referral-form [name=value]", "5");
  await a.click("#referral-form button[type=submit]");
  await a.waitForFunction(() => window.__fakeSupabase.tables.coupons.some((c) => c.code === "RAVI-FRIEND" && c.owner_phone));
  check((await a.textContent("#referrals-table")).includes("Ravi"), "the referral code lists under its customer");

  await go("abandoned-carts");
  const ab = await a.textContent("#abandoned-table");
  check(ab.includes("Meera") && ab.includes("Kabir") && !ab.includes("Done") && await a.$$eval("#abandoned-table a[href*='wa.me']", (l) => l.length) === 2, "abandoned carts list unpaid checkouts and unconfirmed requests with WhatsApp follow-up");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} CHECKOUT EXTRAS CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
