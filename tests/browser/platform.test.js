// Platform roadmap screens: Customers (groups, activity, inquiries), Content
// (blog categories, FAQs, aliases), Reports, Publishing (status, drafts,
// scheduled publishing, rollback), System settings (store information,
// notifications, backup, activity logs, login history), and the storefront's
// Help page and journal categories. Uses fake-supabase.js with stand-ins for
// the database functions.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/platform.test.js http://localhost:8765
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
const ago = (d) => new Date(Date.now() - d * 86400000).toISOString();
const order = (ref, status, pay, total, d, extra = {}) => ({ id: `o-${ref}`, reference: `DBH-20261204-${ref}`, status, payment_status: pay, payment_preference: pay === "unpaid" ? "UPI" : "online", subtotal: total, items: [{ product_id: "tulsi", name: "Tulsi", quantity: 1, line_total: total }], created_at: ago(d), customer_name: `Customer ${ref}`, phone_digits: `9198765432${ref.length}`, city: "Pune", state: "Maharashtra", ...extra });
const seed = `(() => {
const T = window.__fakeSupabase.tables;
T.orders = ${JSON.stringify([order("A1", "delivered", "paid", 1000, 2), order("B2", "confirmed", "unpaid", 500, 3), order("C3", "new", "pending", 300, 1), order("D4", "cancelled", "unpaid", 200, 4)])};
T.customer_summary = [
  { phone_digits: "1", name: "Asha", phone: "+91 98765 00001", city: "Pune", state: "MH", order_count: 3, total_spent: 2500, first_order_at: "${ago(200)}", last_order_at: "${ago(120)}", email: "asha@example.com" },
  { phone_digits: "2", name: "Ravi", phone: "+91 98765 00002", city: "Ranchi", state: "JH", order_count: 1, total_spent: 400, first_order_at: "${ago(5)}", last_order_at: "${ago(5)}", email: "" }];
T.newsletter_subscribers = [{ email: "leaf@example.com", status: "subscribed", created_at: "${ago(1)}" }];
T.contact_messages = [{ id: 1, name: "Meera", contact: "meera@example.com", message: "Do you ship to Goa?", status: "new", created_at: "${ago(1)}" }, { id: 2, name: "Old", contact: "x", message: "Thanks", status: "archived", created_at: "${ago(20)}" }];
T.chat_threads = []; T.order_returns = []; T.order_events = []; T.reviews = [];
T.products = [{ id: "tulsi", name: "Tulsi", price: 149, stock: 9, is_active: true }, { id: "rose", name: "Rose", price: 399, stock: 2, is_active: true }];
T.page_views_daily = [{ day: "${ago(1).slice(0, 10)}", path: "product/tulsi", views: 50 }, { day: "${ago(1).slice(0, 10)}", path: "index", views: 150 }];
T.banner_stats_daily = [{ day: "${ago(1).slice(0, 10)}", banner: "banner:x", kind: "view", count: 100 }, { day: "${ago(1).slice(0, 10)}", banner: "banner:x", kind: "click", count: 5 }];
T.posts = [{ id: "p1", slug: "watering", title: "Watering basics", category: "", is_published: true, sort_order: 1, updated_at: "${ago(1)}" }, { id: "p2", slug: "draft-guide", title: "Draft guide", category: "", is_published: false, sort_order: 2, updated_at: "${ago(1)}" }];
T.cms_pages = [{ id: "pg1", slug: "spring", title: "Spring sale", kind: "page", status: "draft", draft: { v: 1, sections: [] }, published: null, published_version: null, publish_at: null, updated_at: "${ago(1)}" },
  { id: "pg2", slug: "gifts", title: "Gift guide", kind: "page", status: "published", draft: { v: 1, sections: [1] }, published: { v: 1, sections: [] }, published_version: 2, publish_at: null, updated_at: "${ago(2)}" }];
T.cms_globals = [{ key: "theme", draft: {}, published: null }, { key: "header", draft: { links: [] }, published: { links: [] }, published_version: 1 }];
T.hero_slides = [];
T.cms_versions = [{ entity: "page", entity_id: "pg2", version: 2, created_at: "${ago(2)}", created_by: "admin@example.com", note: "" }, { entity: "page", entity_id: "pg2", version: 1, created_at: "${ago(9)}", created_by: "admin@example.com", note: "" }];
T.cms_audit_log = [{ id: 1, at: "${ago(2)}", actor_email: "admin@example.com", action: "publish", entity: "cms_pages", entity_id: "pg2" }];
T.admin_logins = [];
window.__calls = [];
window.__fakeSupabase.rpcs = {
  record_admin_login: (a) => { T.admin_logins.unshift({ id: 1, at: new Date().toISOString(), email: "admin@example.com", user_agent: a.p_user_agent }); return { data: null, error: null }; },
  cms_schedule_page: (a) => { window.__calls.push(["schedule", a]); T.cms_pages.find((p) => p.id === a.p_id).publish_at = a.p_at; return { data: null, error: null }; },
  cms_restore_page_version: (a) => { window.__calls.push(["restore", a]); const p = T.cms_pages.find((x) => x.id === a.p_id); p.published_version = a.p_version; return { data: { version: 3 }, error: null }; }
};
})();`;

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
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
  const T = (fn) => page.evaluate(fn);

  const soon = await page.$$eval(".sidebar-nav a.nav-soon .nav-label", (l) => l.map((x) => x.textContent.trim()));
  for (const built of ["Customer Groups", "Blog Categories", "FAQs", "Sales Analytics", "Publishing Status", "Scheduled Publishing", "Rollback", "Store Information", "Backup & Restore", "Activity Logs", "Login History"]) check(!soon.includes(built), `${built} is no longer Soon`);
  check(await page.$$eval(".sidebar-nav a[data-nav]", (l) => l.length) > 50 && soon.length === 0, "the menu is there and unbuilt items are listed on the Platform Roadmap, not in it");

  // Customers
  await go("customer-groups");
  const counts = await page.$$eval(".group-card strong", (s) => s.map((x) => x.textContent));
  check(counts.join() === "1,1,1,1,1", `groups: new, repeat, top, lapsed, newsletter (${counts.join()})`);
  await page.click('[data-group="top"]');
  check((await page.textContent("#groups-detail")).includes("Asha"), "opening a group lists its customers");
  await go("customer-activity");
  const feed = await page.textContent("#activity-feed");
  check(feed.includes("placed order DBH-20261204-A1") && feed.includes("Do you ship to Goa") && feed.includes("leaf@example.com") && !feed.includes("C3"), "activity shows orders, messages and sign-ups, not unfinished checkouts");
  await go("inquiries");
  check(await page.$$eval("#inquiries-table tbody tr", (r) => r.length) === 1, "inquiries shows what needs a reply");
  await go("support-tickets");
  check((await page.textContent('[data-section="inquiries"] h1')) === "Support Tickets" && await page.isVisible('[data-section="inquiries"]') && await page.$eval('[data-nav="inquiries"]', (a) => a.classList.contains("is-active")), "the old Support Tickets address still opens the inbox under its own name, with Customer Inquiries highlighted");
  await go("contact-submissions");
  check((await page.textContent('[data-section="messages"] h1')) === "Contact Form Submissions", "the old Contact Form Submissions address still opens Messages under its own name");
  await go("inquiries");
  check((await page.textContent('[data-section="inquiries"] h1')) === "Customer Inquiries" && (await page.textContent('[data-section="messages"] h1')) !== "Contact Form Submissions", "headings go back afterwards");

  // Content
  await go("blog-categories");
  await page.fill("#blogcat-form [name=name]", "Seasonal care");
  await page.click("#blogcat-form button[type=submit]");
  await page.waitForFunction(() => (window.__fakeSupabase.tables.site_settings || []).some((r) => r.key === "blog_categories"));
  await page.selectOption('[data-post-cat="p1"]', "seasonal-care");
  await page.waitForFunction(() => window.__fakeSupabase.tables.posts.find((p) => p.id === "p1").category === "seasonal-care");
  check(true, "a blog category is added and a guide assigned to it");
  await go("faqs");
  check(await page.$$eval("#faq-editor [data-faq]", (f) => f.length) === 8, "FAQs start from the Help page's eight questions");
  await page.click("#faq-add");
  await page.fill("#faq-editor [data-faq='8'] [data-k=q]", "Do you sell pots?");
  await page.click("#faq-save");
  await page.waitForFunction(() => /needs both/.test(document.querySelector(".toast")?.textContent || ""));
  await page.fill("#faq-editor [data-faq='8'] [data-k=a]", "Yes, nursery pots and terracotta.");
  await page.click("#faq-save");
  await page.waitForFunction(() => (window.__fakeSupabase.tables.site_settings || []).some((r) => r.key === "faq_items"));
  check(JSON.parse(await T(() => window.__fakeSupabase.tables.site_settings.find((r) => r.key === "faq_items").value)).length === 9, "FAQs save (an empty answer is refused first)");
  await go("plant-care-guides");
  check((await page.textContent('[data-section="content"] h1')) === "Plant Care Guides", "Plant Care Guides opens the journal guides");

  // Reports
  for (const [hash, label, want] of [["sales-analytics", "Orders", "3"], ["revenue-reports", "Revenue", "₹1,500"], ["product-performance", "Product page visits", "50"], ["customer-analytics", "New customers", "1"], ["conversion-reports", "Visits", "200"]]) {
    await go(hash);
    await page.waitForSelector(`[data-section="${hash}"] [data-report-stats] .kpi`);
    const v = await page.$eval(`[data-section="${hash}"] [data-report-stats]`, (n, l) => [...n.querySelectorAll(".kpi")].find((k) => k.querySelector("span").textContent === l)?.querySelector("strong").textContent, label);
    check(v === want, `${hash}: ${label} ${want} (got ${v})`);
  }
  check((await page.textContent('[data-section="conversion-reports"]')).includes("5.0%"), "conversion report shows the banner click rate");

  // Publishing
  await go("publishing-status");
  const pubStats = await page.$$eval("#pubstat-stats strong", (s) => s.map((x) => x.textContent));
  check(pubStats[1] === "1" && pubStats[2] === "2", `status: 1 page with unpublished changes, 2 drafts (${pubStats.join()})`);
  await go("drafts");
  const drafts = await page.textContent("#drafts-table");
  check(drafts.includes("Spring sale") && drafts.includes("Gift guide") && drafts.includes("Draft guide"), "drafts lists unpublished work");
  await go("scheduled-publishing");
  await page.selectOption("#schedule-form [name=page]", "pg1");
  await page.click("#schedule-form button[type=submit]");
  await page.waitForFunction(() => window.__calls.some((c) => c[0] === "schedule"));
  await page.waitForFunction(() => document.querySelector("#schedule-table [data-unschedule]"));
  check(true, "a page is scheduled and listed");
  await page.click("[data-unschedule]");
  await page.waitForFunction(() => window.__fakeSupabase.tables.cms_pages.find((p) => p.id === "pg1").publish_at === null);
  check(true, "a schedule can be cancelled");
  await go("rollback");
  check((await page.textContent("#rollback-table")).includes("Live now"), "rollback marks the live version");
  await page.click('[data-rollback="page|pg2|1"]');
  await page.waitForFunction(() => window.__calls.some((c) => c[0] === "restore" && c[1].p_version === 1 && c[1].p_publish === true));
  check(true, "rolling back restores and publishes the chosen version");

  // System settings
  await go("store-info");
  await page.fill("#store-form [name=store_name]", "Disom Baha");
  await page.fill("#store-form [name=store_address]", "Ranchi, Jharkhand");
  await page.fill("#store-form [name=store_hours]", "Mon–Sat, 9 am – 7 pm");
  await page.click("#store-form button[type=submit]");
  await page.waitForFunction(() => (window.__fakeSupabase.tables.site_settings || []).some((r) => r.key === "store_address" && r.value === "Ranchi, Jharkhand"));
  check(true, "store information is saved");
  await go("notifications");
  await page.check("#notify-form [name=orders]");
  await page.click("#notify-form button[type=submit]");
  check(await T(() => JSON.parse(localStorage.getItem("disom-admin-notify")).orders === true), "notification choices are saved in this browser");
  await go("backup");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#sitebackup-download")]);
  const backup = JSON.parse(fs.readFileSync(await download.path(), "utf8"));
  check(backup.app === "disom-baha" && Array.isArray(backup.tables.products) && !backup.tables.orders, "backup downloads content without personal data unless asked");
  await go("activity-logs");
  check((await page.textContent("#logs-table")).includes("publish"), "activity logs list actions");
  await go("login-history");
  check((await page.textContent("#logins-table")).includes("admin@example.com"), "the sign-in was recorded in login history");
  check(errors.length === 0, `no script errors in the admin${errors.length ? `: ${errors.join("; ")}` : ""}`);

  // Storefront: Help page FAQs and store details, journal categories.
  const settings = await T(() => window.__fakeSupabase.tables.site_settings);
  const site = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await site.route("**/rest/v1/**", (route) => {
    const url = route.request().url();
    const body = url.includes("/site_settings?") ? settings : url.includes("/posts?") ? [{ slug: "watering", title: "Watering basics", category: "seasonal-care", meta_line: "", image: "", excerpt: "", body: "x" }, { slug: "light", title: "Light guide", category: "", meta_line: "", image: "", excerpt: "", body: "x" }] : [];
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  const v = await site.newPage();
  v.on("pageerror", (e) => errors.push(e.message));
  await v.goto(`${base}/help.html`, { waitUntil: "networkidle" });
  await v.waitForTimeout(500);
  check(await v.$$eval(".faq-item", (f) => f.length) === 9 && (await v.textContent(".faq-list")).includes("Do you sell pots?"), "the Help page shows the saved FAQs");
  check((await v.textContent(".store-details")).includes("Ranchi, Jharkhand"), "the Help page shows the store details");
  await v.goto(`${base}/journal.html`, { waitUntil: "networkidle" });
  await v.waitForTimeout(500);
  check((await v.$$eval(".journal-categories .shop-chip", (c) => c.map((x) => x.textContent))).join() === "All guides,Seasonal care", "the journal shows category chips");
  await v.goto(`${base}/journal.html?category=seasonal-care`, { waitUntil: "networkidle" });
  await v.waitForTimeout(500);
  const titles = await v.$$eval("#journal-list h3", (h) => h.map((x) => x.textContent));
  check(titles.join() === "Watering basics", "a category shows only its guides");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} PLATFORM CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
