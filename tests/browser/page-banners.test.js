// Category, product and video banners: the admin's Banners & Sliders tabs
// save them to site_settings.page_banners, and the storefront shows each one
// in its place (shop category view, product page, under the home hero).
// Unsafe addresses are never used.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/page-banners.test.js http://localhost:8765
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
const banners = [
  { id: "a", type: "category", target: "herbs-medicinal", title: "Grow your own herbs", text: "Fresh from the balcony.", image: "assets/products/tulsi.webp", button: "Shop herbs", link: "shop.html?category=herbs-medicinal" },
  { id: "b", type: "product", target: "*", title: "Free care card", text: "Every plant comes with one." },
  { id: "c", type: "product", target: "rose", title: "Rose season", image: "javascript:alert(1)", button: "Bad", link: "javascript:alert(1)" },
  { id: "d", type: "video", title: "See the nursery", video: "assets/brand/nursery.mp4", image: "assets/products/monstera.webp" },
  { id: "e", type: "category", target: "succulents-cacti", title: "Hidden one", active: false }
];

(async () => {
  const browser = await chromium.launch();
  const site = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await site.route("**/rest/v1/**", (route) => {
    const url = route.request().url();
    const body = url.includes("/products?") ? rows : url.includes("/site_settings?") ? [{ key: "page_banners", value: JSON.stringify(banners) }] : [];
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  const page = await site.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const bannerText = (kind) => page.$$eval(`[data-page-banner="${kind}"]`, (b) => b.map((x) => x.textContent.trim()));

  await page.goto(`${base}/shop.html?category=herbs-medicinal#shop`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  const cat = await bannerText("category");
  check(cat.length === 1 && cat[0].includes("Grow your own herbs") && await page.$eval('[data-page-banner="category"] a', (a) => a.getAttribute("href")) === "shop.html?category=herbs-medicinal", "category banner shows on its category with its button");
  await page.click('.shop-chip[data-category-filter="succulents-cacti"]');
  await page.waitForTimeout(300);
  check((await bannerText("category")).length === 0, "a hidden banner is not shown, and switching category removes the old one");
  await page.goto(`${base}/shop.html`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
  check((await bannerText("category")).length === 0, "no category banner on Shop all");

  await page.goto(`${base}/product.html?product=tulsi`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  check((await bannerText("product")).join() .includes("Free care card"), "product banner for every product page shows");
  await page.goto(`${base}/product.html?product=rose`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  const rose = await page.$eval('[data-page-banner="product"]', (b) => ({ text: b.textContent, img: !!b.querySelector("img"), link: !!b.querySelector("a") }));
  check(rose.text.includes("Rose season") && !rose.img && !rose.link, "a product's own banner wins, and unsafe image and link addresses are dropped");

  await page.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  const video = await page.$eval('[data-page-banner="video"] video', (v) => ({ src: v.getAttribute("src"), muted: v.muted, after: v.closest("aside").previousElementSibling?.id }));
  check(video.src === "assets/brand/nursery.mp4" && video.muted && video.after === "home", "video banner plays muted right under the home hero");
  check(errors.length === 0, `no script errors on the website${errors.length ? `: ${errors.join("; ")}` : ""}`);

  // Admin: add a category banner from the Category tab.
  const admin = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const a = await admin.newPage();
  a.on("pageerror", (e) => errors.push(e.message));
  a.on("dialog", (d) => d.accept());
  const seed = `window.__fakeSupabase.tables.categories = [{ slug: "indoor-plants", name: "Indoor plants", sort_order: 1 }, { slug: "herbs-medicinal", name: "Herbs & medicinal", sort_order: 2 }];`;
  await a.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await a.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await a.route(/\/index\.html$/, (route) => (route.request().frame() === a.mainFrame() ? route.continue() : route.fulfill({ contentType: "text/html", body: "<p>preview</p>" })));
  await a.goto(`${base}/admin/`);
  await a.fill("#login-form [name=email]", "admin@example.com");
  await a.fill("#login-form [name=password]", "correct horse battery");
  await a.click("#login-form button[type=submit]");
  await a.waitForSelector("#app-view:not([hidden])");
  await a.evaluate(() => { location.hash = "#slider"; });
  await a.waitForSelector('[data-sl-tab="category"]');
  check(!(await a.$('#sl-tabs [disabled]')), "Category, Product and Video tabs are no longer Soon");
  await a.click('[data-sl-tab="category"]');
  await a.click('[data-pb-add="category"]');
  await a.selectOption("#pb-editor [name=target]", "herbs-medicinal");
  await a.fill("#pb-editor [name=title]", "Herb week");
  await a.fill("#pb-editor [name=button]", "Shop herbs");
  await a.fill("#pb-editor [name=link]", "javascript:alert(1)");
  await a.click("#pb-editor button[type=submit]");
  await a.waitForFunction(() => /button link/.test(document.querySelector(".toast")?.textContent || ""));
  check(true, "an unsafe button link is refused");
  await a.fill("#pb-editor [name=link]", "shop.html?category=herbs-medicinal");
  await a.click("#pb-editor button[type=submit]");
  await a.waitForFunction(() => (window.__fakeSupabase.tables.site_settings || []).some((r) => r.key === "page_banners"));
  const saved = JSON.parse(await a.evaluate(() => window.__fakeSupabase.tables.site_settings.find((r) => r.key === "page_banners").value));
  check(saved.length === 1 && saved[0].type === "category" && saved[0].target === "herbs-medicinal" && saved[0].title === "Herb week", "saving stores the banner for the website");
  if (process.env.SHOT) { await a.click('[data-pb-edit="0"]'); await a.waitForTimeout(300); await a.locator('[data-section="slider"] .ws-table-card').screenshot({ path: process.env.SHOT }); await a.click("[data-pb-cancel]"); }
  check(await a.$$eval("#sl-table tbody tr", (r) => r.length) === 1 && (await a.textContent("#sl-tabs")).includes("Category (1)"), "the Category tab lists it with a count");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} PAGE BANNER CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
