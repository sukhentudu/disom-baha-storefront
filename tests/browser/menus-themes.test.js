// Menus & themes: dropdown and mega menus from Admin → Navigation (saved,
// checked, published, shown and opened on the website) and the Theme Library
// presets in Theme & Appearance. Uses fake-supabase.js for the admin and
// answers the storefront's REST calls itself.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/menus-themes.test.js http://localhost:8765
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const seed = `window.__fakeSupabase.tables = {
  site_settings: [], products: [],
  cms_globals: [{ key: "theme", draft: { tokens: {} }, published: null }, { key: "header", draft: {}, published: null }, { key: "footer", draft: {}, published: null }]
};`;
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route(/supabase\.co\/(rest|auth|storage|realtime|functions)\//, (route) => route.fulfill({ contentType: "application/json", body: route.request().url().includes("cms_get_") ? "null" : "[]" }));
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
  const glob = (key) => page.evaluate((k) => window.__fakeSupabase.tables.cms_globals.find((r) => r.key === k), key);

  // Navigation: dropdown and mega menu
  await page.evaluate(() => { location.hash = "#navigation"; });
  await page.waitForSelector("[data-nav-add-dropdown]");
  check(!(await page.$(".ws-navmain-bar [disabled]")), "Add Dropdown and Add Mega Menu are no longer Soon");
  await page.click(".ws-navmain-bar [data-nav-add-dropdown]");
  let rows = await page.$$('.nav-link-row[data-list="header"]');
  check(rows.length === 1 && await rows[0].$eval('[data-k="children"]', (t) => t.value.includes("Indoor plants | shop.html?category=indoor-plants")), "Add Dropdown adds a link with a first item to edit");
  await rows[0].$eval('[data-k="label"]', (i) => { i.value = "Gifts"; i.dispatchEvent(new Event("input", { bubbles: true })); });
  await rows[0].$eval('[data-k="children"]', (t) => { t.value = "Under ₹500 | shop.html?price=under-500\nDesk plants | collections.html\nBad one | javascript:alert(1)"; t.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.click(".ws-navmain-bar [data-nav-add-mega]");
  rows = await page.$$('.nav-link-row[data-list="header"]');
  await rows[1].$eval('[data-k="children"]', (t) => { t.value = "Indoor | shop.html?category=indoor-plants | assets/products/peace-lily.webp\nHerbs | shop.html?category=herbs-medicinal | assets/products/tulsi.webp"; t.dispatchEvent(new Event("input", { bubbles: true })); });
  check(await rows[1].$eval('[data-k="mega"]', (c) => c.checked), "Add Mega Menu ticks the mega option");
  await page.click("#nav-publish");
  await page.waitForFunction(() => /Bad one/.test(document.querySelector(".toast")?.textContent || ""));
  check(!(await glob("header")).published, "an unsafe dropdown address stops publishing");
  await rows[0].$eval('[data-k="children"]', (t) => { t.value = "Under ₹500 | shop.html?price=under-500\nDesk plants | collections.html"; t.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.click("#nav-publish");
  await page.waitForFunction(() => /Published/.test(document.querySelector("#nav-state")?.textContent || ""), null, { timeout: 8000 });
  const header = (await glob("header")).published;
  check(header.links[0].label === "Gifts" && header.links[0].children.length === 2 && !header.links[0].link && header.links[1].mega === true && header.links[1].children[1].image === "assets/products/tulsi.webp", "the menu publishes dropdown items, mega flag and photos");

  // Theme library
  await page.evaluate(() => { location.hash = "#theme"; });
  await page.waitForSelector('[data-theme-preset="monsoon"]');
  check(await page.$$eval("[data-theme-preset]", (b) => b.length) === 5 && !(await page.$(".ws-library .soon-chip")), "the theme library offers five themes and no Soon cards");
  await page.click('[data-theme-preset="monsoon"]');
  await page.waitForFunction(() => /Monsoon Teal/.test(document.querySelector(".toast")?.textContent || ""));
  const tokens = await page.evaluate(() => window.siteGlobals.state.drafts.theme.tokens);
  check(tokens.primary === "#1f4f55" && tokens.accent === "#c27a3c", "applying a theme sets its colours as a draft");
  check(await page.$eval('#theme-colours input[data-role="primary"]', (i) => i.value) === "#1f4f55", "the colour pickers show the applied theme");
  check(!/too faint/.test(await page.textContent("#theme-contrast")), "the applied theme passes the readability check");
  await page.click('[data-theme-preset="original"]');
  check(Object.keys(await page.evaluate(() => window.siteGlobals.state.drafts.theme.tokens)).length === 0, "the original theme clears every colour change");
  check(errors.length === 0, `no script errors in the admin${errors.length ? `: ${errors.join("; ")}` : ""}`);

  // Visitors see the menus
  const visitor = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await visitor.route(/supabase\.co\/rest\/v1\//, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(route.request().url().includes("rpc/cms_get_globals") ? { header: { doc: header, version: 1 } } : route.request().url().includes("cms_get_") ? null : []) }));
  const v = await visitor.newPage();
  v.on("pageerror", (e) => errors.push(e.message));
  await v.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  await v.waitForSelector(".primary-nav .nav-menu[data-cms-nav]");
  const menus = await v.$$eval(".primary-nav .nav-menu[data-cms-nav]", (m) => m.map((x) => ({ label: x.querySelector(".nav-menu-toggle").textContent.trim(), items: [...x.querySelectorAll(".nav-dropdown a")].map((a) => a.getAttribute("href")), mega: x.querySelector(".nav-dropdown").classList.contains("nav-mega"), imgs: x.querySelectorAll("img").length })));
  check(menus.length === 2 && menus[0].label === "Gifts" && menus[0].items.join() === "shop.html?price=under-500,collections.html" && menus[1].mega && menus[1].imgs === 2, "the website shows the dropdown and the mega menu with photos");
  await v.click('.primary-nav .nav-menu[data-cms-nav] >> nth=0 >> .nav-menu-toggle');
  check(await v.$eval(".primary-nav .nav-menu[data-cms-nav]", (m) => m.classList.contains("is-open") && getComputedStyle(m.querySelector(".nav-dropdown")).display !== "none"), "clicking a published dropdown opens it");
  await v.keyboard.press("Escape");
  check(!(await v.$eval(".primary-nav .nav-menu[data-cms-nav]", (m) => m.classList.contains("is-open"))), "Escape closes it");
  await v.click('.primary-nav .nav-menu[data-cms-nav] >> nth=1 >> .nav-menu-toggle');
  check(await v.$eval(".primary-nav .nav-menu-mega .nav-dropdown", (d) => getComputedStyle(d).display === "grid" && getComputedStyle(d).gridTemplateColumns.split(" ").length === 3), "the mega menu opens wide, in three columns");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} MENUS & THEMES CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
