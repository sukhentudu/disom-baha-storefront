// Universal search: the header search icon (and the phone app's Search tab,
// "/" and Ctrl+K) opens one search box for plants, categories, guides and pages.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/site-search.test.js http://localhost:8765
const { chromium } = require("playwright");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}
const route = (ctx) => ctx.route("**/rest/v1/**", (r) => {
  const u = r.request().url();
  const body = u.includes("/posts?") ? [{ slug: "watering-101", title: "How much water does my plant need?", excerpt: "Watering made simple", category: "Watering" }]
    : u.includes("/categories?") ? [{ slug: "succulents", name: "Succulents & cacti" }] : [];
  r.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
});

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await route(ctx);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  await page.click(".site-header [data-search-link]");
  await page.waitForSelector("dialog.site-search[open]");
  check(page.url().endsWith("/index.html") && await page.evaluate(() => document.activeElement?.closest(".site-search") !== null), "the search icon opens a search box on the same page (no jump to the shop)");
  await page.fill(".site-search input", "snake");
  check((await page.textContent(".site-search-results")).includes("Snake Plant") && await page.$(".ss-all"), "plants are found, with a link to all matching plants");
  await page.fill(".site-search input", "water");
  await page.waitForFunction(() => /How much water/.test(document.querySelector(".site-search-results").textContent));
  check(true, "plant care guides are found");
  await page.fill(".site-search input", "succulents");
  check((await page.textContent(".site-search-results")).includes("Succulents & cacti"), "categories are found");
  await page.fill(".site-search input", "refund");
  check((await page.getAttribute(".site-search-results a.ss-item", "href")) === "refunds.html", "site pages like refunds are found");
  await page.fill(".site-search input", "zzzqqq");
  check((await page.textContent(".site-search-results")).includes("Nothing found"), "no results explains what to do");
  await page.fill(".site-search input", "track order");
  await Promise.all([page.waitForURL(/track\.html/), page.press(".site-search input", "Enter")]);
  check(true, "Enter opens the first result");
  await page.keyboard.press("Control+k");
  await page.waitForSelector("dialog.site-search[open]");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("dialog.site-search").open);
  check(true, "Ctrl+K opens and Escape closes the search");

  const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
  await route(phone);
  await phone.addInitScript(() => { try { sessionStorage.setItem("disom-landed", "1"); } catch {} });
  const m = await phone.newPage();
  m.on("pageerror", (e) => errors.push(e.message));
  await m.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  await m.click('.app-tabbar a[href="#search"]');
  await m.waitForSelector("dialog.site-search[open]");
  check(m.url().endsWith("/index.html"), "the phone app's Search tab opens the same search");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} SITE SEARCH CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
