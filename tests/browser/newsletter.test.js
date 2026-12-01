// Browser test for the Newsletter section and Admin → Customer Care →
// Newsletter (unified engine plan, phase 8). Uses fake-supabase.js for the
// admin and answers page.html's REST calls itself; the database rules are in
// supabase/tests/newsletter_test.sql.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/newsletter.test.js http://localhost:8765
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const seed = `window.__fakeSupabase.tables = { newsletter_subscribers: [
  { id: "n1", email: "asha@example.com", status: "subscribed", source_page: "page.html?p=gifts", consented_at: "2026-12-01T05:00:00Z", created_at: "2026-12-01T05:00:00Z" },
  { id: "n2", email: "ravi@example.com", status: "subscribed", source_page: "index.html", consented_at: "2026-11-30T05:00:00Z", created_at: "2026-11-30T05:00:00Z" }] };`;
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const watch = (p) => { p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); };

  // ── A visitor signs up on a builder page ──
  const signups = [];
  const doc = { v: 1, sections: [{ type: "newsletter", id: "nl1", props: { heading: "Plant tips", success: "You're in!" } }] };
  const visitor = await browser.newContext();
  await visitor.route(/supabase\.co\/rest\/v1\//, (route) => {
    const url = route.request().url();
    if (url.includes("rpc/subscribe_newsletter")) { signups.push(JSON.parse(route.request().postData())); return route.fulfill({ status: 204, body: "" }); }
    const body = url.includes("rpc/cms_get_page") ? { slug: "tips", title: "Tips", doc } : url.includes("rpc/") ? null : [];
    route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  const v = await visitor.newPage();
  watch(v);
  await v.goto(`${base}/page.html?p=tips`);
  await v.waitForSelector("form[data-cms-newsletter]");
  await v.fill("form[data-cms-newsletter] [name=email]", "meera@example.com");
  await v.click("form[data-cms-newsletter] button[type=submit]");
  check(/tick the box/.test(await v.textContent(".cms-form-status")) && !signups.length, "visitors must agree before signing up");
  await v.check("form[data-cms-newsletter] [name=consent]");
  await v.fill("form[data-cms-newsletter] [name=email]", "not an email");
  await v.click("form[data-cms-newsletter] button[type=submit]");
  check(/email address/.test(await v.textContent(".cms-form-status")) && !signups.length, "a wrong address is caught before sending");
  await v.fill("form[data-cms-newsletter] [name=email]", "meera@example.com");
  await v.click("form[data-cms-newsletter] button[type=submit]");
  await v.waitForFunction(() => /You're in!/.test(document.querySelector(".cms-form-status").textContent));
  check(signups[0]?.p_email === "meera@example.com" && signups[0].p_source === "page.html?p=tips", "the sign-up is sent with the page it came from");
  await visitor.close();

  // ── Admin list ──
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
  await context.route(/supabase\.co\/rest\/v1\//, (route) => route.fulfill({ contentType: "application/json", body: "[]" }));
  const page = await context.newPage();
  watch(page);
  page.on("dialog", (d) => d.accept());
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.route(/\/index\.html$/, (route) => (route.request().frame() === page.mainFrame() ? route.continue() : route.fulfill({ contentType: "text/html", body: "<p>preview</p>" })));
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  await page.evaluate(() => { const l = document.querySelector('.sidebar-nav a[data-nav="newsletter"]'); l.closest("details").open = true; l.click(); });
  await page.waitForSelector("#newsletter-list [data-sub]");
  check((await page.textContent("#newsletter-count")) === "2 subscribed", "the list shows the sign-ups");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#newsletter-export")]);
  const csv = fs.readFileSync(await download.path(), "utf8");
  check(csv.startsWith("email,signed_up_on,agreed_at") && csv.includes('"asha@example.com"'), "Export CSV gives a file for any email service");
  await page.click('[data-sub="n2"] [data-sub-act="unsubscribe"]');
  await page.waitForFunction(() => /1 subscribed/.test(document.querySelector("#newsletter-count").textContent));
  check(true, "a subscriber can be unsubscribed");
  await page.click('[data-sub="n2"] [data-sub-act="delete"]');
  await page.waitForFunction(() => !document.querySelector('[data-sub="n2"]'));
  check(true, "and removed on request");

  check(errors.length === 0, `no script errors${errors.length ? `: ${[...new Set(errors)].join(" | ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} NEWSLETTER CHECKS PASSED`);
})().catch((error) => { console.error(error.message); process.exit(1); });
