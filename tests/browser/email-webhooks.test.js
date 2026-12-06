// Email marketing, campaigns, payment gateways, webhooks, third-party apps,
// abandoned-cart reminder emails and the unsubscribe page. The shop server
// function is answered by the test (its own tests are in
// supabase/functions/shop/handler_test.ts); uses fake-supabase.js.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/email-webhooks.test.js http://localhost:8765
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
const old = new Date(Date.now() - 3 * 3600000).toISOString();
const seed = `(() => { const T = window.__fakeSupabase.tables;
T.newsletter_subscribers = [1, 2, 3].map((i) => ({ id: "s" + i, email: "p" + i + "@example.com", status: "subscribed" }));
T.email_campaigns = []; T.email_sends = []; T.webhooks = []; T.webhook_deliveries = [];
T.site_settings = [{ key: "checkout_mode", value: "razorpay" }, { key: "chat_enabled", value: "false" }];
T.orders = [{ id: "a1", reference: "DBH-20261205-X1", customer_name: "Meera", phone: "+91 98765 11111", email: "m@example.com", items: [{ name: "Tulsi", quantity: 1 }], subtotal: 149, status: "new", payment_status: "pending", created_at: "${old}", admin_note: "" }];
})();`;

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const shopCalls = [];
  let campaignRound = 0;
  await context.route(/functions\/v1\/shop\//, (route) => {
    const r = route.request().url().split("/").pop();
    const body = JSON.parse(route.request().postData() || "{}");
    const auth = route.request().headers().authorization || "";
    shopCalls.push([r, body, auth]);
    let out = {};
    if (r === "admin-health") out = { razorpay: true, razorpay_mode: "test", razorpay_webhook: false, email: true, email_from: "shop@example.com", ai_images: true };
    if (r === "send-campaign") out = body.test ? { test: true, to: "shop@example.com" } : (campaignRound += 1) === 1 ? { sent: 2, remaining: 1, daily_left: 448 } : { sent: 1, remaining: 0, daily_left: 447 };
    if (r === "abandoned-email") out = { ok: true };
    if (r === "ai-image") out = { image: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", mime: "image/png", left_today: 29 };
    route.fulfill({ contentType: "application/json", body: JSON.stringify(out) });
  });
  const page = await context.newPage();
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
  const go = async (hash) => { await page.evaluate((h) => { location.hash = `#${h}`; }, hash); await page.waitForTimeout(500); };

  const soon = await page.$$eval(".sidebar-nav a.nav-soon .nav-label", (l) => l.map((x) => x.textContent.trim()));
  check(!["Campaigns", "Email Marketing", "Payment Gateways", "Webhooks", "Third-party Apps"].some((x) => soon.includes(x)), "the five email and integration items are no longer Soon");

  // Email marketing
  await go("email-marketing");
  await page.waitForFunction(() => /shop@example\.com/.test(document.querySelector("#em-stats").textContent));
  check((await page.$eval("#em-stats strong", (s) => s.textContent)) === "3", "the screen shows the subscriber count and the sending address");
  await page.fill("#campaign-form [name=subject]", "Monsoon care");
  await page.fill("#campaign-form [name=body]", "Hi plant friend,\n\nWater less in the rain.");
  await page.click("#campaign-test");
  await page.waitForFunction(() => /Test sent to shop@example.com/.test(document.querySelector(".toast")?.textContent || ""));
  const test = shopCalls.find((c) => c[0] === "send-campaign" && c[1].test);
  check(test && /^Bearer \S+/.test(test[2]) && await page.evaluate(() => window.__fakeSupabase.tables.email_campaigns.length) === 1, "a test send saves the draft and calls the server as the signed-in admin");
  await page.click("#campaign-send");
  await page.waitForFunction(() => /Campaign sent to 3 subscribers/.test(document.querySelector(".toast")?.textContent || ""));
  check(shopCalls.filter((c) => c[0] === "send-campaign" && !c[1].test).length === 2, "sending continues in batches until everyone has it");
  await go("campaigns");
  check((await page.textContent("#campaigns-table")).includes("Monsoon care"), "the campaign is listed");

  // Payment gateways, third-party apps
  await go("payment-gateways");
  const pg = await page.textContent("#pg-cards");
  check(pg.includes("Connected (test mode)") && pg.includes("Not set up") && pg.includes("Test mode: no real money moves"), "payment gateways show Razorpay keys, test mode and the missing webhook");
  await go("third-party-apps");
  const apps = await page.textContent("#apps-cards");
  check(apps.includes("Sending as shop@example.com") && apps.includes("Chat is off") && apps.includes("AI images"), "third-party apps list each service and its state");

  // Webhooks
  await go("webhooks");
  await page.click("#webhook-add");
  await page.fill("#webhook-form [name=url]", "http://insecure.example.com");
  await page.evaluate(() => document.querySelector("#webhook-form [name=url]").setAttribute("type", "text"));
  await page.click("#webhook-form button[type=submit]");
  await page.waitForFunction(() => /must start with https/.test(document.querySelector(".toast")?.textContent || ""));
  await page.fill("#webhook-form [name=url]", "https://hooks.example.com/disom");
  await page.uncheck("#webhook-form [name=status]");
  await page.click("#webhook-form button[type=submit]");
  await page.waitForFunction(() => window.__fakeSupabase.tables.webhooks.length === 1);
  const hook = await page.evaluate(() => window.__fakeSupabase.tables.webhooks[0]);
  check(hook.url === "https://hooks.example.com/disom" && hook.events.join() === "order.created", "a webhook saves with https and the chosen events (http refused)");
  await page.click("[data-hook-toggle]");
  await page.waitForFunction(() => window.__fakeSupabase.tables.webhooks[0].is_active === false);
  check(true, "a webhook can be switched off");

  // Abandoned carts: email reminder
  await go("abandoned-carts");
  await page.click("[data-abandoned-email]");
  await page.waitForFunction(() => /Reminder emailed/.test(document.querySelector(".toast")?.textContent || ""));
  check(shopCalls.some((c) => c[0] === "abandoned-email" && c[1].order_id === "a1"), "abandoned carts send an email reminder through the server");
  check(errors.length === 0, `no script errors in the admin${errors.length ? `: ${errors.join("; ")}` : ""}`);

  // AI image from the Website Builder card: saved through the Media Library.
  await page.evaluate(() => document.querySelector("#bw-ai-open").click());
  await page.waitForSelector("#ai-dialog[open]");
  await page.fill("#ai-form [name=prompt]", "a snake plant in a woven basket");
  await page.click("#ai-generate");
  await page.waitForFunction(() => /Saved to the Media Library \(29 left today\)/.test(document.querySelector(".toast")?.textContent || ""));
  const media = await page.evaluate(() => (window.__fakeSupabase.tables.cms_media || []).at(-1));
  check(shopCalls.some((c) => c[0] === "ai-image" && c[1].prompt === "a snake plant in a woven basket") && media?.folder === "ai-images" && !(await page.$eval("#ai-result", (i) => i.hidden)), "AI Image creates the picture and saves it to the Media Library");
  await page.click("#ai-dialog [data-ai-close] >> nth=0");

  // Unsubscribe page
  const site = await browser.newContext();
  let unsubBody = null;
  await site.route("**/rest/v1/**", (route) => {
    if (route.request().url().includes("rpc/newsletter_unsubscribe")) { unsubBody = JSON.parse(route.request().postData()); return route.fulfill({ contentType: "application/json", body: "true" }); }
    route.fulfill({ contentType: "application/json", body: "[]" });
  });
  const v = await site.newPage();
  v.on("pageerror", (e) => errors.push(e.message));
  await v.goto(`${base}/unsubscribe.html?t=11111111-2222-4333-8444-555555555555`, { waitUntil: "networkidle" });
  await v.waitForFunction(() => /You're unsubscribed/.test(document.querySelector("#unsubscribe-text").textContent));
  check(unsubBody?.p_token === "11111111-2222-4333-8444-555555555555", "the unsubscribe link unsubscribes with its token");
  await v.goto(`${base}/unsubscribe.html?t=nope`, { waitUntil: "networkidle" });
  check((await v.textContent("#unsubscribe-text")).includes("not complete"), "a broken link explains what to do");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} EMAIL & WEBHOOKS CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
