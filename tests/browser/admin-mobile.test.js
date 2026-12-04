// Admin on a phone: every screen reached from the menu fits the phone width
// (no sideways scrolling, no controls cut off), and the main actions (Save,
// Publish) can be reached and tapped. Uses fake-supabase.js.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/admin-mobile.test.js http://localhost:8765
const { chromium, devices } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const report = process.argv.includes("--report");
// The site-wide settings rows the Navigation screen edits.
const seed = `window.__fakeSupabase.tables.cms_globals = [{ key: "theme", draft: { tokens: {} }, published: null }, { key: "header", draft: {}, published: null }, { key: "footer", draft: {}, published: null }];`;
let passed = 0;
const failures = [];
function check(cond, what) {
  if (!cond) { if (report) { failures.push(what); return; } throw new Error(`FAILED: ${what}`); }
  passed += 1;
  console.log(`  ok - ${what}`);
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ ...devices["iPhone 13"] });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    route.fulfill({ response, body: (await response.text()).replace(/ integrity="[^"]+"/, "") });
  });
  await page.goto(`${base}/admin/`);
  await page.waitForSelector("#login-view:not([hidden])");
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  const screens = await page.$$eval(".sidebar-nav a[data-nav]", (links) => [...new Set(links.filter((l) => !l.classList.contains("is-soon")).map((l) => l.dataset.nav))]);
  for (const name of screens) {
    await page.evaluate((n) => { location.hash = `#${n}`; }, name);
    await page.waitForTimeout(700);
    const result = await page.evaluate(() => {
      const width = innerWidth;
      const view = document.querySelector("#app-view");
      const wide = [];
      view.querySelectorAll("*").forEach((el) => {
        if (!el.offsetParent || el.closest("[hidden], .table-scroll, .table-wrap, pre, iframe, .bw-canvas, [data-scroll-x]")) return;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.right > width + 2) && getComputedStyle(el).position !== "fixed") {
          let p = el.parentElement, clipped = false;
          while (p && p !== view) { const o = getComputedStyle(p).overflowX; if (o === "auto" || o === "scroll" || o === "hidden") { clipped = true; break; } p = p.parentElement; }
          if (!clipped) wide.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : ""}`);
        }
      });
      return { page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth, view.scrollWidth) <= width + 1, wide: wide.slice(0, 4) };
    });
    if (process.env.SHOTS && process.env.SHOTS.split(",").includes(name)) await page.screenshot({ path: `${process.env.SHOTDIR}/m-${name}.png`, fullPage: true });
    check(result.page && !result.wide.length, `${name}: fits a phone${result.wide.length ? ` (too wide: ${result.wide.join(", ")})` : ""}`);
  }
  // Edit and publish from the phone: breadcrumb style on Navigation Menus.
  await page.evaluate(() => { location.hash = "#navigation"; });
  await page.waitForSelector('[data-bc-style="modern"]');
  await page.tap('[data-bc-style="modern"]');
  await page.locator("#nav-publish").scrollIntoViewIfNeeded();
  await page.tap("#nav-publish");
  await page.waitForFunction(() => /Published/.test(document.querySelector("#nav-state")?.textContent || ""));
  const header = await page.evaluate(() => window.__fakeSupabase.tables.cms_globals.find((r) => r.key === "header"));
  check(header?.published?.breadcrumbs?.style === "modern", `a change made on the phone can be published${header?.published?.breadcrumbs?.style === "modern" ? "" : ` (got ${JSON.stringify(header)})`}`);
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.slice(0, 3).join("; ")}` : ""}`);
  await browser.close();
  if (report && failures.length) { console.log(`\n${failures.length} problems:\n- ${failures.join("\n- ")}`); process.exit(1); }
  console.log(`ALL ${passed} ADMIN PHONE CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
