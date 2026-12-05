// SEO tools: Sitemap, Redirects, Structured Data and Search Console screens,
// plus the storefront's structured data, shop search links and the
// page-not-found redirect. Uses fake-supabase.js for the admin.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/seo-tools.test.js http://localhost:8765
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
const seed = `(() => { const T = window.__fakeSupabase.tables;
T.products = [{ id: "tulsi", name: "Tulsi", price: 149, stock: 5, sku: "TUL-1", image: "assets/products/tulsi.webp", description: "Holy basil </script><b>x</b>", is_active: true }, { id: "rose", name: "Rose", price: 399, stock: 0, is_active: true }];
T.categories = [{ slug: "herbs-medicinal", name: "Herbs" }]; T.collections = []; T.posts = [{ slug: "watering", title: "Watering", is_published: true }];
T.cms_pages = [{ slug: "spring", title: "Spring", status: "published", kind: "page" }, { slug: "x", title: "Edit", status: "published", kind: "overlay" }];
T.cms_redirects = [];
})();`;

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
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
  check(!["Meta Titles & Descriptions", "Sitemap", "Redirects", "Structured Data", "Search Console"].some((x) => soon.includes(x)), "the five SEO items are no longer Soon");
  await go("meta-titles");
  check((await page.textContent('[data-section="seo"] h1')) === "Meta Titles & Descriptions", "Meta Titles & Descriptions opens the SEO screen");
  await go("sitemap");
  const stats = await page.$$eval("#sitemap-stats strong", (s) => s.map((x) => x.textContent));
  check(stats[0] === "15" && stats[1] === "2" && stats[2] === "1" && stats[3] === "1", `sitemap lists 10 pages, 2 plants, 1 category, 1 guide, 1 builder page (${stats.join()})`);

  await go("redirects");
  await page.fill("#redirect-form [name=from]", "/Old Page.html");
  await page.fill("#redirect-form [name=to]", "/shop.html");
  await page.evaluate(() => { document.querySelector("#redirect-form [name=from]").removeAttribute("pattern"); });
  await page.click("#redirect-form button[type=submit]");
  await page.waitForFunction(() => /old address should look like/.test(document.querySelector(".toast")?.textContent || ""));
  check(true, "an old address with spaces or .html is refused");
  await page.fill("#redirect-form [name=from]", "/spring-sale/");
  await page.fill("#redirect-form [name=to]", "javascript:alert(1)");
  await page.click("#redirect-form button[type=submit]");
  await page.waitForFunction(() => /should start with/.test(document.querySelector(".toast")?.textContent || ""));
  check(true, "an unsafe new address is refused");
  await page.fill("#redirect-form [name=to]", "/page.html?p=spring");
  await page.click("#redirect-form button[type=submit]");
  await page.waitForFunction(() => window.__fakeSupabase.tables.cms_redirects.length === 1);
  check(await page.$$eval("#redirects-table [data-redirect-del]", (b) => b.length) === 1, "a redirect is saved and listed");
  await page.click("#redirects-table [data-redirect-del]");
  await page.waitForFunction(() => window.__fakeSupabase.tables.cms_redirects.length === 0);
  check(true, "a redirect can be deleted");

  await go("structured-data");
  check((await page.textContent("#sd-table")).includes("2 plant pages"), "structured data lists what is added");
  const preview = JSON.parse(await page.textContent("#sd-preview"));
  check(preview["@type"] === "Product" && preview.offers.priceCurrency === "INR", "the preview shows a plant's Product data");

  await go("search-console");
  await page.fill("#gsc-form [name=code]", '<meta name="google-site-verification" content="abcDEF123_-xyz789" />');
  await page.click("#gsc-form button[type=submit]");
  await page.waitForFunction(() => (window.__fakeSupabase.tables.site_settings || []).some((r) => r.key === "google_site_verification" && r.value === "abcDEF123_-xyz789"));
  check(true, "a pasted Search Console tag saves just its code");
  await page.fill("#gsc-form [name=code]", "bad code!");
  await page.evaluate(() => document.querySelector("#gsc-form [name=code]").removeAttribute("pattern"));
  await page.click("#gsc-form button[type=submit]");
  await page.waitForFunction(() => /Paste only the code/.test(document.querySelector(".toast")?.textContent || ""));
  check(true, "a malformed code is refused");
  check(errors.length === 0, `no script errors in the admin${errors.length ? `: ${errors.join("; ")}` : ""}`);

  // Storefront
  const site = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const evil = rows.map((r) => (r.id === "tulsi" ? { ...r, description: "Holy basil </script><img src=x onerror=alert(1)>", sku: "TUL-1" } : r));
  await site.route("**/rest/v1/**", (route) => {
    const url = route.request().url();
    const body = url.includes("/products?") ? evil : url.includes("/cms_redirects?") ? [{ from_path: "/404.html", to_path: "/shop.html?category=herbs-medicinal" }] : [];
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  const v = await site.newPage();
  v.on("pageerror", (e) => errors.push(e.message));
  v.on("dialog", (d) => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
  await v.goto(`${base}/product.html?product=tulsi`, { waitUntil: "networkidle" });
  await v.waitForTimeout(400);
  const product = await v.$eval("#product-data", (s) => ({ raw: s.textContent, data: JSON.parse(s.textContent) }));
  check(product.data["@type"] === "Product" && product.data.offers.price === "149" && product.data.sku === "TUL-1" && product.data.offers.availability.endsWith("InStock"), "plant pages carry Product data with price, SKU and stock");
  check(!product.raw.includes("</script>") && product.data.description.includes("</script>"), "text in the data cannot close the script tag");
  await v.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  await v.waitForTimeout(300);
  const siteData = await v.$eval("#site-data", (s) => JSON.parse(s.textContent));
  check(siteData[0]["@type"] === "Organization" && siteData[1].potentialAction.target.includes("shop.html?q="), "the home page carries Organization and WebSite search data");
  await v.goto(`${base}/shop.html?q=tulsi#shop`, { waitUntil: "networkidle" });
  await v.waitForTimeout(400);
  check(await v.$$eval("#product-grid > [data-product]", (e) => e.length) === 1, "shop.html?q= searches the shop");
  await v.goto(`${base}/404.html`, { waitUntil: "networkidle" });
  await v.waitForURL(/shop\.html\?category=herbs-medicinal/, { timeout: 5000 });
  check(true, "the page-not-found page follows a redirect");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} SEO TOOLS CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
