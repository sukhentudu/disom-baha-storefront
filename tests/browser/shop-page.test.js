// Shop all page: every product is listed, search works, category chips and
// the ?category= link filter the grid, and every product photo exists.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/shop-page.test.js http://localhost:8765
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const root = path.join(__dirname, "..", "..");
const rows = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "plant-catalogue.json"), "utf8"));
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

check(rows.every((r) => fs.existsSync(path.join(root, r.image))), `all ${rows.length} catalogue photos exist in assets/products`);
const html = (f) => fs.readFileSync(path.join(root, f), "utf8");
check(["index.html", "product.html", "journal.html", "policies.html", "track.html", "page.html", "shop.html", "credits.html", "collections.html", "categories.html", "help.html", "about.html", "favourites.html"].every((f) => html(f).includes('href="shop.html"') && html(f).includes('href="credits.html"')), "every page links Shop all to shop.html and the footer to photo credits");
check(rows.every((r) => html("credits.html").includes(r.name.replace(/&/g, "&amp;"))), "credits page lists every catalogue photo");

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/rest/v1/**", (route) => {
    const url = route.request().url();
    const body = url.includes("/products?") ? rows
      : url.includes("/collections?") ? [{ slug: "gift-picks", name: "Gift picks", description: "Easy plants to give.", image: "assets/products/jade-plant.webp" }]
      : url.includes("rpc/collection_product_ids") ? [{ product_id: "tulsi", pos: 1 }, { product_id: "jade-plant", pos: 2 }, { product_id: "not-a-plant", pos: 3 }]
      : [];
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  const cards = () => page.$$eval("#product-grid > *", (els) => els.filter((e) => e.offsetParent !== null).length);

  await page.goto(`${base}/shop.html`, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  check(await cards() === rows.length, `shop page lists all ${rows.length} products`);
  check(await page.$eval('.shop-chip[data-category-filter=""]', (e) => e.classList.contains("is-active")), "All plants chip starts active");

  await page.fill("#filter-search", "tulsi");
  await page.waitForTimeout(400);
  check(await cards() === 1 && (await page.textContent("#product-grid")).includes("Tulsi"), "search for tulsi finds only Tulsi");
  await page.fill("#filter-search", "aloe barbadensis");
  await page.waitForTimeout(400);
  check(await cards() >= 1 && (await page.textContent("#product-grid")).includes("Aloe"), "search by botanical name works");
  await page.fill("#filter-search", "");
  await page.waitForTimeout(400);

  await page.click('.shop-chip[data-category-filter="succulents-cacti"]');
  await page.waitForTimeout(400);
  const succ = rows.filter((r) => r.categories.includes("succulents-cacti")).length;
  check(await cards() === succ, `Succulents chip shows the ${succ} succulents`);
  check(await page.$eval('.shop-chip[data-category-filter="succulents-cacti"]', (e) => e.classList.contains("is-active")), "clicked chip is marked active");

  await page.goto(`${base}/shop.html?category=herbs-medicinal#shop`, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const herbs = rows.filter((r) => r.categories.includes("herbs-medicinal")).length;
  check(await cards() === herbs, `?category=herbs-medicinal opens with the ${herbs} herbs`);

  await page.goto(`${base}/collections.html`, { waitUntil: "networkidle" });
  const collectionLinks = await page.$$eval(".collection-card:not([data-collection-slug])", (a) => a.map((x) => x.getAttribute("href")));
  check(collectionLinks.length === 4 && collectionLinks.every((h) => h.startsWith("shop.html?")), "collections page has the 4 built-in collection cards linking to the shop page");
  check(!(await page.$("#nav-collections")) && await page.$eval('.primary-nav a[href="collections.html"]', (a) => a.textContent.trim()) === "Collections", "Collections in the top menu is a plain link to the collections page (no drop-down)");
  const own = await page.$eval('.collection-card[data-collection-slug="gift-picks"]', (a) => ({ href: a.getAttribute("href"), text: a.textContent, total: document.querySelectorAll(".collection-card").length, num: a.querySelector(".category-number").textContent }));
  check(own.href === "shop.html?collection=gift-picks#shop" && own.text.includes("Gift picks") && own.total === 5 && own.num === "05 / 05", "collections made in the admin appear on the Collections page after the built-in ones");
  await page.goto(`${base}/shop.html?collection=gift-picks#shop`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  const giftIds = await page.$$eval("#product-grid > [data-product]", (e) => e.map((x) => x.dataset.product));
  check(giftIds.join() === "tulsi,jade-plant" && (await page.textContent("#shop-title")) === "Gift picks" && (await page.textContent(".collection-intro")).includes("Easy plants"), "a collection page shows its plants in the chosen order, with its name and text");
  check((await page.$eval("[data-breadcrumbs]", (n) => [...n.querySelectorAll("li")].map((l) => l.textContent).join(" / "))) === "Home / Collections / Gift picks", "collection breadcrumb");
  await page.click('.shop-chip[data-category-filter=""]');
  await page.waitForTimeout(300);
  check(await cards() === rows.length && !(await page.$(".collection-intro")) && !page.url().includes("collection="), "choosing All plants leaves the collection");
  await page.goto(`${base}/collections.html`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
  await page.click('.collection-card[href^="shop.html?water=infrequent"]');
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(800);
  const easy = rows.filter((r) => r.water_filter === "infrequent").length;
  check((await page.textContent("#shop-title")) === "Easy-water plants" && await cards() === easy, `Easy-water collection opens its own titled view with the ${easy} matching plants`);

  const featuredRows = rows.slice(0, 3).map((r, i) => ({ ...r, is_featured: true, featured_order: 3 - i }));
  const homeRows = [...featuredRows, ...rows.slice(3)];
  await page.unroute("**/rest/v1/**");
  await page.route("**/rest/v1/**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(route.request().url().includes("/products?") ? homeRows : []) }));
  await page.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const homeIds = await page.$$eval("#product-grid > [data-product]", (els) => els.map((e) => e.dataset.product));
  check(homeIds.slice(0, 3).join() === featuredRows.map((r) => r.id).reverse().join() && homeIds.length === 5, "home bestsellers: pinned plants first, in order, topped up to five");
  // Sales-ranked plants follow the pinned ones; more than five scroll sideways in a loop.
  const ranked = rows.slice(3, 9).map((r, i) => ({ product_id: r.id, trending: i === 1 }));
  await page.unroute("**/rest/v1/**");
  await page.route("**/rest/v1/**", (route) => { const url = route.request().url(); route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.includes("/products?") ? homeRows : url.includes("rpc/bestseller_ids") ? ranked : []) }); });
  await page.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const live = await page.$$eval("#product-grid > [data-product]:not([aria-hidden])", (els) => els.map((e) => e.dataset.product));
  check(live.length === 9 && live.slice(3).join() === ranked.map((r) => r.product_id).join(), "home bestsellers add the sales-ranked plants after the pinned ones (max 10)");
  check(await page.$eval("#product-grid", (g) => g.classList.contains("is-scroller") && g.scrollWidth > g.clientWidth), "more than five bestsellers become a sideways scrolling row");
  check((await page.textContent(`[data-product="${ranked[0].product_id}"] .bestseller-badge`)) === "#1 Bestseller" && (await page.textContent(`[data-product="${ranked[1].product_id}"] .bestseller-badge`)) === "Trending", "top seller and trending badges show");
  const before = await page.$eval("#product-grid", (g) => g.scrollLeft);
  await page.waitForTimeout(700);
  check(await page.$eval("#product-grid", (g) => g.scrollLeft) > before, "the bestsellers row scrolls on its own");
  check(await page.$eval("#catalog-filters", (f) => getComputedStyle(f).display === "none"), "home page hides the full-catalogue filters");
  // Shop page: Filters button opens the panel, the badge counts chosen filters, Sort orders the plants.
  await page.goto(`${base}/shop.html`, { waitUntil: "networkidle" });
  await page.click(".filter-open");
  await page.waitForFunction(() => document.querySelector("#catalog-filters").classList.contains("sheet-open"));
  await page.selectOption("#filter-light", "bright");
  check(await page.textContent(".filter-count") === "1" && /^Show \d+ plants?$/.test(await page.textContent(".filter-apply")), "Filters opens a panel; the badge counts chosen filters and the button shows how many plants match");
  await page.click(".filter-apply");
  await page.click(".clear-filters").catch(async () => { await page.click(".filter-open"); await page.click(".clear-filters"); });
  await page.selectOption("#filter-sort", "price-asc");
  const prices = await page.$$eval("#product-grid .product-price", (p) => p.map((x) => Number(x.textContent.replace(/[^0-9]/g, "").slice(0, 5))));
  check(prices.length > 1 && prices.every((v, i) => i === 0 || prices[i - 1] <= v), "Sort: price low to high orders the plants");

  await page.goto(`${base}/categories.html`, { waitUntil: "networkidle" });
  const catLinks = await page.$$eval(".category-card", (a) => a.map((x) => x.getAttribute("href")));
  check(catLinks.length === 5 && catLinks.every((h) => /^shop\.html\?category=[a-z-]+#shop$/.test(h)), "categories page has 5 category cards linking to the shop page");
  check(!(await page.$("#nav-categories")) && await page.$eval('.primary-nav a[href="categories.html"]', (a) => a.textContent.trim()) === "Categories", "Categories in the top menu is a plain link to the categories page");

  check(!(await page.$("#contact-form")), "home page no longer has the message form");
  await page.goto(`${base}/help.html`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  check(await page.$$eval(".faq-item", (d) => d.length) >= 6, "help page lists frequently asked questions");
  await page.click(".faq-item summary >> nth=0");
  check(await page.$eval(".faq-item", (d) => d.open), "a question opens to show its answer");
  check(await page.$eval("#contact-form", (f) => f.closest("section").hidden === false), "help page shows the Send us a message form");
  check(await page.$eval('.primary-nav a[href="help.html"]', (a) => a.textContent.trim()) === "Help", "Help in the top menu opens the help page");

  await page.goto(`${base}/about.html`, { waitUntil: "networkidle" });
  check((await page.textContent("h1")).includes("closer to") && await page.$$eval(".about-page .policy-card", (c) => c.length) === 4, "about page shows the story and four promises");
  check(await page.$eval('.footer-links a[href="about.html"]', (a) => a.textContent.trim()) === "About us", "footer links to About us");

  const crumbs = async (url) => { await page.goto(`${base}/${url}`, { waitUntil: "networkidle" }); await page.waitForTimeout(500); return page.$eval("[data-breadcrumbs]", (n) => n.hidden ? "" : [...n.querySelectorAll("li")].map((l) => l.textContent).join(" / ")); };
  check(await crumbs("shop.html") === "Home / Shop all", "Shop all breadcrumb");
  check(await crumbs("shop.html?category=herbs-medicinal#shop") === "Home / Shop all / Herbs & medicinal", "category view breadcrumb");
  check(await crumbs("shop.html?light=low#shop") === "Home / Collections / Low-light corners", "collection view breadcrumb");
  check(await crumbs("categories.html") === "Home / Categories" && await crumbs("collections.html") === "Home / Collections" && await crumbs("help.html") === "Home / Help" && await crumbs("journal.html") === "Home / Plant care journal", "Categories, Collections, Help and Plant care breadcrumbs");
  check(await page.$$eval("[data-breadcrumbs]", (n) => n.length) === 1, "one breadcrumb per page");

  await page.goto(`${base}/favourites.html`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  check(await page.$eval("#empty-results", (e) => !e.hidden) && await cards() === 0, "favourites page starts empty with a hint");
  await page.goto(`${base}/shop.html`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.click('[data-product="tulsi"] .favorite-button');
  await page.click('[data-product="rose"] .favorite-button');
  check(await page.$eval(".site-header .favourites-count", (b) => !b.hidden && b.textContent === "2"), "hearting two plants shows 2 on the header heart");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  check(await page.$eval('[data-product="tulsi"] .favorite-button', (b) => b.getAttribute("aria-pressed") === "true"), "hearts are remembered after a reload");
  await page.click(".site-header .favourites-link");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
  const favIds = await page.$$eval("#product-grid > [data-product]", (e) => e.map((x) => x.dataset.product).sort());
  check(favIds.join() === "rose,tulsi", "header heart opens the favourites page with the saved plants");
  await page.click('[data-product="rose"] .favorite-button');
  await page.waitForTimeout(300);
  check(await cards() === 1 && await page.$eval(".site-header .favourites-count", (b) => b.textContent === "1"), "un-hearting removes it from favourites");
  check(await page.$eval("[data-breadcrumbs]", (n) => n.textContent.includes("Your favourites")), "favourites breadcrumb");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/collections.html`, { waitUntil: "networkidle" });
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "collections page fits a phone without sideways scrolling");
  await page.goto(`${base}/shop.html`, { waitUntil: "networkidle" });
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "shop page fits a phone without sideways scrolling");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} SHOP PAGE CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
