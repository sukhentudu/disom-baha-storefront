// Admin menu families (step 3 of the menu cleanup): the full menu shows one
// link per family of related screens, and a tab strip at the top of the
// screen reaches the others. Every old address still works. Uses
// fake-supabase.js.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/menu-families.test.js http://localhost:8765
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const now = new Date().toISOString();
const seed = `window.__fakeSupabase.tables.contact_messages = [{ id: 1, name: "Meera", status: "new", message: "Hi", created_at: "${now}" }, { id: 2, name: "Ravi", status: "new", message: "Hello", created_at: "${now}" }];
window.__fakeSupabase.tables.chat_threads = [{ id: "t1", user_id: "u1", admin_unread: true, last_message_at: "${now}", created_at: "${now}" }];`;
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
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  const hash = async (h) => { await page.evaluate((x) => { location.hash = x; }, h); await page.waitForTimeout(150); };

  // ─── The menu ────────────────────────────────────────────────────────────
  await page.evaluate(() => document.querySelectorAll(".sidebar-nav:not(.simple-nav) details.nav-grp").forEach((d) => { d.open = true; }));
  const visible = await page.$$eval(".sidebar-nav:not(.simple-nav) a", (as) => as.filter((a) => a.offsetParent && (a.dataset.nav || a.dataset.family)).map((a) => a.querySelector(".nav-label").textContent.trim()));
  check(visible.length === 36, `full menu shows 36 links (got ${visible.length})`);
  check(["Categories & Collections", "Stock", "Inbox", "Email & Campaigns", "Homepage", "Publishing", "SEO", "Sales Reports", "Users & Security", "Integrations"].every((l) => visible.includes(l)), "new family links are in the menu");
  check(!visible.includes("Drafts") && !visible.includes("Sitemap") && !visible.includes("Live Chat"), "member links are hidden");

  // ─── Badges ──────────────────────────────────────────────────────────────
  await page.waitForFunction(() => document.querySelector("#badge-messages")?.textContent === "2");
  check(await page.textContent('a.fam-link[data-family="inbox"] .fam-badge') === "3" && await page.isVisible('a.fam-link[data-family="inbox"] .fam-badge'), "Inbox link shows 2 messages + 1 chat = 3");
  await hash("#messages");
  check(await page.textContent('#screen-tabs a[data-tab="messages"] .fam-badge') === "2" && await page.textContent('#screen-tabs a[data-tab="chat"] .fam-badge') === "1" && await page.isHidden('#screen-tabs a[data-tab="inquiries"] .fam-badge'), "tabs show their own counts");
  await page.evaluate(() => { document.querySelector('details[data-grp="customers"]').open = false; document.querySelector('details[data-grp="customers"]').dispatchEvent(new Event("toggle")); });
  await page.evaluate(() => refreshBadges());
  check(await page.textContent('details[data-grp="customers"] .grp-badge') === "3", "group badge does not count the family twice");
  await page.evaluate(() => { const b = document.querySelector("#badge-chat"); b.textContent = ""; b.hidden = true; });
  await page.waitForTimeout(50);
  check(await page.textContent('a.fam-link[data-family="inbox"] .fam-badge') === "2" && await page.isHidden('#screen-tabs a[data-tab="chat"] .fam-badge'), "family and tab badges follow a later change");
  await page.evaluate(() => document.querySelectorAll(".sidebar-nav:not(.simple-nav) details.nav-grp").forEach((d) => { d.open = true; }));

  // ─── Old addresses, tabs, breadcrumbs ────────────────────────────────────
  await hash("#drafts");
  check(await page.isVisible('[data-section="drafts"]') && await page.$eval('a.fam-link[data-family="publishing"]', (a) => a.classList.contains("is-active")), "#drafts: Drafts screen, Publishing highlighted");
  check(await page.$$eval("#screen-tabs a", (t) => t.map((x) => x.textContent.trim()).join()) === "Publishing Status,Drafts,Scheduled Publishing,Rollback,Version History", "Publishing tabs in order");
  check(await page.getAttribute('#screen-tabs a[data-tab="drafts"]', "aria-current") === "page", "Drafts tab is current");
  check(await page.textContent("#crumb-page") === "Drafts" && (await page.title()).startsWith("Drafts"), "breadcrumb and title still name the screen");
  await page.click('#screen-tabs a[data-tab="rollback"]');
  await page.waitForTimeout(150);
  check(await page.evaluate(() => location.hash) === "#rollback" && await page.isVisible('[data-section="rollback"]'), "tab click opens Rollback");
  await page.click('a.fam-link[data-family="seo"]');
  await page.waitForTimeout(150);
  check(await page.evaluate(() => location.hash) === "#seo" && await page.$$eval("#screen-tabs a", (t) => t.length) === 6, "the SEO link opens SEO Overview with 6 tabs");

  // Old alias addresses with no menu link of their own
  for (const [h, tab] of [["#support-tickets", "inquiries"], ["#contact-submissions", "messages"]]) {
    await hash(h);
    check(await page.$eval('a.fam-link[data-family="inbox"]', (a) => a.classList.contains("is-active")) && await page.getAttribute(`#screen-tabs a[data-tab="${tab}"]`, "aria-current") === "page", `${h}: Inbox highlighted, ${tab} tab current`);
  }

  // Admin search finds the family labels shown in the menu
  await page.fill("#global-search", "Inbox");
  await page.waitForTimeout(400);
  check(await page.$$eval("#global-results a", (as) => as.some((a) => a.textContent.includes("Inbox") && a.getAttribute("href") === "#inquiries")), "admin search finds Inbox");
  await page.fill("#global-search", "");

  // Same screen, two families
  await hash("#general-settings");
  check(await page.$eval('a.fam-link[data-family="settings"]', (a) => a.classList.contains("is-active")) && await page.$$eval("#screen-tabs a", (t) => t.length) === 3, "#general-settings: Settings family, 3 tabs");
  await hash("#content");
  check(await page.$eval('a.fam-link[data-family="blog"]', (a) => a.classList.contains("is-active")) && !(await page.$eval('a.fam-link[data-family="settings"]', (a) => a.classList.contains("is-active"))) && await page.$$eval("#screen-tabs a", (t) => t.map((x) => x.dataset.tab).join()) === "content,blog-categories,plant-care-guides", "#content: Blog family tabs");

  // No family / unknown / old order shortcut
  for (const h of ["#dashboard", "#orders", "#orders-pending", "#builder", "#nope"]) {
    await hash(h);
    check(await page.isHidden("#screen-tabs") && !(await page.$("a.fam-link.is-active")), `${h}: no tabs, no family highlighted`);
  }

  // Simple mode: no strip
  await hash("#inventory");
  check(await page.isVisible("#screen-tabs"), "Stock tabs show on Inventory");
  await page.click('.sidebar-nav .mode-switch[data-mode="simple"]');
  check(await page.isHidden("#screen-tabs"), "Simple mode shows no tab strip");
  await page.click('.simple-nav .mode-switch[data-mode="all"]');
  check(await page.isVisible("#screen-tabs"), "back in All tools the strip is there");

  // Dark appearance: the current tab stays readable (contrast at least 4.5:1)
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await page.waitForTimeout(500);
  const ratio = await page.$eval('#screen-tabs a[aria-current="page"]', (a) => {
    const rgb = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number);
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const s = getComputedStyle(a); const [l1, l2] = [lum(rgb(s.color)), lum(rgb(s.backgroundColor))].sort((x, y) => y - x);
    return (l1 + 0.05) / (l2 + 0.05);
  });
  check(ratio >= 4.5, `dark mode: current tab text is readable (contrast ${ratio.toFixed(1)}:1)`);
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });

  // Phone width
  await page.setViewportSize({ width: 390, height: 844 });
  await hash("#sitemap");
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth) && await page.$eval("#screen-tabs", (n) => getComputedStyle(n).overflowX === "auto"), "phone: tabs scroll sideways, page does not");

  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} MENU FAMILY CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
