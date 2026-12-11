// Phone app layout: a bottom tab bar on every storefront page (phones only),
// active tab, bag opens from any page, and the web app manifest.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/mobile-app.test.js http://localhost:8765
const { chromium, devices } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const root = path.join(__dirname, "..", "..");
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.webmanifest"), "utf8"));
check(manifest.display === "standalone" && manifest.icons.some((i) => i.sizes === "512x512" && fs.existsSync(path.join(root, i.src))), "manifest opens as a standalone app with a 512px icon");
const pages = fs.readdirSync(root).filter((f) => f.endsWith(".html"));
check(pages.every((f) => fs.readFileSync(path.join(root, f), "utf8").includes('rel="manifest"')), "every page links the app manifest");

(async () => {
  const browser = await chromium.launch();
  // A visitor arriving from outside lands on Shop All (shared/phone-landing.js).
  const visitor = await browser.newContext({ ...devices["iPhone 13"] });
  await visitor.route("**/rest/v1/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  const v = await visitor.newPage();
  await v.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  check(/shop\.html$/.test(v.url()), "on a phone, opening the site from outside lands on Shop All");
  await v.click('.app-tab[href="index.html"]');
  await v.waitForURL(/index\.html$/);
  await v.waitForTimeout(300);
  check(/index\.html$/.test(v.url()), "the Home tab still opens the home page");
  await visitor.close();
  const phone = await browser.newContext({ ...devices["iPhone 13"] });
  await phone.addInitScript(() => { try { sessionStorage.setItem("disom-landed", "1"); } catch {} });
  await phone.route("**/rest/v1/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  const page = await phone.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const [file, active] of [["index.html", "Home"], ["categories.html", "Shop All"], ["shop.html", "Shop All"], ["help.html", "Help"], ["about.html", "Help"], ["favourites.html", null], ["journal.html", null]]) {
    await page.goto(`${base}/${file}`, { waitUntil: "networkidle" });
    const bar = await page.$eval(".app-tabbar", (b) => { const r = b.getBoundingClientRect(); return { shown: getComputedStyle(b).display !== "none", bottom: r.bottom <= innerHeight && innerHeight - r.bottom <= 40, tabs: b.querySelectorAll(".app-tab").length }; });
    const on = await page.$$eval(".app-tab.is-active span", (s) => s.map((x) => x.textContent));
    check(bar.shown && bar.bottom && bar.tabs === 5 && (active ? on.join() === active : on.length === 0), `${file}: 5-tab bar floating at the bottom${active ? `, ${active} active` : ""}`);
  }
  await page.goto(`${base}/about.html`, { waitUntil: "networkidle" });
  await page.click(".app-tabbar .cart-trigger");
  await page.waitForFunction(() => document.querySelector(".cart-drawer")?.classList.contains("is-open"));
  check(page.url().endsWith("/about.html"), "Bag tab opens the bag in place on every page");
  await page.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  await page.click(".app-tabbar .cart-trigger");
  await page.waitForFunction(() => document.querySelector(".cart-drawer").classList.contains("is-open"));
  check(true, "Bag tab opens the bag drawer on the home page");
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no sideways scrolling on a phone");
  // Android's install prompt becomes a small banner; Install calls the prompt.
  await page.goto(`${base}/shop.html`, { waitUntil: "networkidle" });
  await page.evaluate(() => { const e = new Event("beforeinstallprompt"); e.prompt = () => { window.__installed = true; return Promise.resolve(); }; window.dispatchEvent(e); });
  await page.waitForSelector(".install-banner");
  await page.click(".install-banner [data-install]");
  check(await page.evaluate(() => window.__installed === true) && !(await page.$(".install-banner")), "the install banner offers the app and opens the install prompt");
  check(fs.existsSync(path.join(root, "sw.js")) && fs.existsSync(path.join(root, "offline.html")), "the offline service worker and offline page exist");
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await desktop.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  check(await desktop.$eval(".app-tabbar", (b) => getComputedStyle(b).display === "none"), "no tab bar on desktop");
  await page.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  const heart = await page.$eval(".site-header .favourites-link", (a) => { const r = a.getBoundingClientRect(), logo = document.querySelector(".site-header .brand").getBoundingClientRect(); return getComputedStyle(a).display !== "none" && r.width > 0 && r.left > logo.right - 2 && r.right <= innerWidth; });
  check(heart, "phone header shows the favourites heart on the right of the logo");
  check(await page.$eval(".app-tab:last-child span", (s) => s.textContent) === "Help", "Help is the last tab (bottom right)");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} MOBILE APP CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
