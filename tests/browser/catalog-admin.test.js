// Browser test for Admin → Categories, Collections and the product editor's
// new fields and photos (CMS Phase 2.4). Uses fake-supabase.js (an in-memory
// stand-in), so it never touches the live project; the database rules
// themselves are tested in supabase/tests/catalog_test.sql.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/catalog-admin.test.js http://localhost:8765 [screenshot-folder]
const { chromium, devices } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const shots = process.argv[3] || "";
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const seed = `window.__fakeSupabase.tables = {
  products: [
    { id: "snake", name: "Snake Plant", price: 399, image: "https://example.com/snake.jpg", categories: ["indoor", "low-light"], tags: [], is_active: true, status: "active", sort_order: 1, size_options: [], pot_colors: [], created_at: "2026-11-01T00:00:00Z" },
    { id: "monstera", name: "Monstera", price: 899, image: "https://example.com/monstera.jpg", categories: ["indoor"], tags: ["gift"], is_active: true, status: "active", sort_order: 2, size_options: [], pot_colors: [], created_at: "2026-11-02T00:00:00Z" },
    { id: "zz", name: "ZZ Plant", price: 749, image: "", categories: ["indoor"], tags: [], is_active: false, status: "draft", sort_order: 3, size_options: [], pot_colors: [], created_at: "2026-11-03T00:00:00Z" }
  ],
  categories: [
    { id: "c-indoor", slug: "indoor", name: "Indoor plants", parent_id: null, sort_order: 10, is_visible: true, description: "", image: "", seo: {} },
    { id: "c-low", slug: "low-light", name: "Low light", parent_id: null, sort_order: 60, is_visible: true, description: "", image: "", seo: {} }
  ]
};`;
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("dialog", (d) => d.accept());
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    route.fulfill({ response, body: (await response.text()).replace(/ integrity="[^"]+"/, "") });
  });
  await page.route(/\/index\.html$/, (route) => (route.request().frame() === page.mainFrame() ? route.continue() : route.fulfill({ contentType: "text/html", body: "<p>preview</p>" })));
  await page.route(/example\.com/, (route) => route.fulfill({ contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='4' height='4'/>" }));
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  const db = () => page.evaluate(() => window.__fakeSupabase.tables);

  // ── Categories ──
  await page.evaluate((n) => { const l = document.querySelector(`.sidebar-nav a[data-nav="${n}"]`); l.closest("details")?.setAttribute("open", ""); l.click(); }, "categories");
  await page.waitForSelector("#category-list table");
  check((await page.$$eval("#category-list tbody tr", (r) => r.length)) === 2, "Categories screen lists the categories");
  check((await page.textContent("#category-list")).includes("Indoor plants"), "category names are shown with their product counts");
  await page.click("#category-add");
  await page.fill("#category-form [name=name]", "Succulents & Cacti");
  check((await page.inputValue("#category-form [name=slug]")) === "succulents-cacti", "web address is filled in from the name");
  await page.selectOption("#category-form [name=parent_id]", "c-indoor");
  await page.fill("#category-form [name=seo_title]", "Succulents online");
  await page.click("#category-form button[type=submit]");
  await page.waitForFunction(() => document.querySelectorAll("#category-list tbody tr").length === 3);
  const succ = (await db()).categories.find((c) => c.slug === "succulents-cacti");
  check(succ && succ.parent_id === "c-indoor" && succ.seo.title === "Succulents online", "new sub-category saved with its parent and SEO");
  check((await page.textContent("#category-list tbody tr:nth-child(2)")).includes("↳"), "sub-category is shown under its parent");
  if (shots) await page.screenshot({ path: `${shots}/categories.png`, fullPage: true });

  // Renaming an address moves the products with it.
  await page.click('[data-edit-category="c-low"]');
  const parentOptions = await page.$$eval("#category-form [name=parent_id] option", (o) => o.map((x) => x.value));
  check(!parentOptions.includes("c-low"), "a category cannot be put inside itself");
  await page.fill("#category-form [name=slug]", "shade-lovers");
  await page.click("#category-form button[type=submit]");
  await page.waitForFunction(() => window.__fakeSupabase.tables.categories.some((c) => c.slug === "shade-lovers"));
  check((await db()).products.find((p) => p.id === "snake").categories.includes("shade-lovers"), "changing a category's address updates the products in it");

  // ── Collections ──
  await page.evaluate((n) => { const l = document.querySelector(`.sidebar-nav a[data-nav="${n}"]`); l.closest("details")?.setAttribute("open", ""); l.click(); }, "collections");
  await page.waitForSelector('[data-section="collections"]:not([hidden])');
  check((await page.textContent("#collection-list")).includes("No collections yet"), "empty Collections screen explains what to do");
  await page.click("#collection-add");
  await page.fill("#collection-form [name=name]", "Best sellers");
  await page.check('#collection-products [data-pick="snake"] [data-pick-toggle]');
  await page.check('#collection-products [data-pick="monstera"] [data-pick-toggle]');
  await page.click('#collection-products [data-pick="monstera"] [data-pick-move="-1"]');
  const order = await page.$$eval("#collection-products .pick-row .pick-pos", (els) => els.map((e) => e.closest(".pick-row").dataset.pick));
  check(order.join(",") === "monstera,snake", "hand-picked products can be reordered");
  await page.click("#collection-form button[type=submit]");
  await page.waitForSelector("#collection-list .collection-card");
  const links = (await db()).collection_products || [];
  check(links.length === 2 && links.find((l) => l.position === 1).product_id === "monstera", "collection saved with products in the chosen order");
  check((await page.textContent("#collection-list")).includes("Picked by hand · 2 products on sale"), "collection card shows how products are chosen and how many");

  await page.click("#collection-add");
  await page.fill("#collection-form [name=name]", "Gifts");
  await page.check('#collection-form [name=mode][value="rule"]');
  await page.selectOption("#collection-form [name=rule_type]", "tag");
  await page.fill("#collection-form [name=rule_value]", "Gift");
  await page.click("#collection-form button[type=submit]");
  await page.waitForFunction(() => document.querySelectorAll("#collection-list .collection-card").length === 2);
  const gifts = (await db()).collections.find((c) => c.slug === "gifts");
  check(gifts.rule.type === "tag" && gifts.rule.value === "gift", "rule-based collection saved (tag normalised)");
  check((await page.textContent("#collection-list")).includes("Tagged “gift” · 1 product on sale"), "rule collection counts matching products on sale");
  await page.click("#collection-add");
  await page.fill("#collection-form [name=name]", "Cheap");
  await page.check('#collection-form [name=mode][value="rule"]');
  await page.selectOption("#collection-form [name=rule_type]", "max_price");
  await page.fill("#collection-form [name=rule_value]", "cheap");
  await page.click("#collection-form button[type=submit]");
  check((await page.textContent("#collection-form .form-status")).includes("whole number"), "invalid rule value is explained before saving");
  await page.click('#collection-dialog [data-close]');
  if (shots) await page.screenshot({ path: `${shots}/collections.png`, fullPage: true });

  // ── Product editor: new fields and photos ──
  await page.click('details.nav-grp:has(a[data-nav="products"]) > summary');
  await page.evaluate((n) => { const l = document.querySelector(`.sidebar-nav a[data-nav="${n}"]`); l.closest("details")?.setAttribute("open", ""); l.click(); }, "products");
  await page.waitForSelector('[data-section="products"]:not([hidden])');
  await page.evaluate(() => openProduct("snake"));
  await page.waitForSelector("#product-dialog[open]");
  const catLabels = await page.$$eval("#product-categories label", (l) => l.map((x) => x.textContent.trim()));
  check(catLabels.includes("Indoor plants") && catLabels.some((l) => l.includes("Succulents & Cacti")), "product editor lists categories by name, including new ones");
  await page.fill("#product-form [name=sku]", "SNK-01");
  await page.fill("#product-form [name=compare_at_price]", "350");
  await page.fill("#product-form [name=tags]", "Gift, Beginner Friendly");
  await page.selectOption("#product-form [name=status]", "archived");
  await page.click("#product-form button[type=submit]");
  check((await page.textContent("#product-form .form-status")).includes("higher than the price"), "a “was” price lower than the price is refused");
  await page.fill("#product-form [name=compare_at_price]", "499");
  await page.fill("#photo-url", "https://example.com/snake-2.jpg");
  await page.click("#photo-add-url");
  await page.fill("#photo-url", "https://example.com/snake-3.jpg");
  await page.click("#photo-add-url");
  await page.fill('#product-photos [data-photo="1"] [data-photo-alt]', "Snake plant leaves up close");
  await page.click('#product-photos [data-photo="1"] [data-photo-move="-1"]');
  await page.fill("#photo-url", "http://insecure.example.com/x.jpg");
  await page.click("#photo-add-url");
  check((await page.$$eval("#product-photos .photo-row", (r) => r.length)) === 2, "non-https photo addresses are refused");
  if (shots) await page.screenshot({ path: `${shots}/product-editor.png`, fullPage: true });
  await page.click("#product-form button[type=submit]");
  await page.waitForFunction(() => !document.querySelector("#product-dialog").open);
  const snake = (await db()).products.find((p) => p.id === "snake");
  check(snake.sku === "SNK-01" && snake.compare_at_price === 499 && snake.tags.join(",") === "gift,beginner-friendly", "SKU, was price and tags are saved");
  check(snake.status === "archived" && snake.is_active === false, "status Archived takes the product off sale");
  const photos = ((await db()).product_images || []).filter((p) => p.product_id === "snake").sort((a, b) => a.position - b.position);
  check(photos.length === 2 && photos[0].url.endsWith("snake-3.jpg") && photos[0].alt === "Snake plant leaves up close", "extra photos saved in order with alt text");

  await page.evaluate(() => openProduct("snake"));
  await page.waitForFunction(() => document.querySelectorAll("#product-photos .photo-row").length === 2);
  check((await page.inputValue("#product-form [name=status]")) === "archived" && (await page.inputValue("#product-form [name=sku]")) === "SNK-01", "reopening the product shows the saved values and photos");
  await page.click('#product-dialog [data-close]');

  check(errors.length === 0, `no script errors${errors.length ? `: ${[...new Set(errors)].join(" | ")}` : ""}`);

  // Phone: the new screens fit.
  const phone = await browser.newContext({ ...devices["iPhone 13"] });
  const m = await phone.newPage();
  await m.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await m.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await m.route(/example\.com|\/index\.html$/, (route) => (route.request().frame() === m.mainFrame() && /index\.html$/.test(route.request().url()) ? route.continue() : route.fulfill({ contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='4' height='4'/>" })));
  await m.goto(`${base}/admin/#categories`);
  await m.fill("#login-form [name=email]", "admin@example.com");
  await m.fill("#login-form [name=password]", "correct horse battery");
  await m.click("#login-form button[type=submit]");
  await m.waitForSelector("#category-list table");
  check(!(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "Categories screen fits a phone without sideways scrolling");

  await browser.close();
  console.log(`ALL ${passed} CATALOGUE ADMIN BROWSER CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
