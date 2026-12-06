// Browser test for the section library (unified engine plan, phase 3): Columns
// and Grid containers with blocks inside, Product slider, Featured products,
// Collection grid, Blog posts, Testimonials from reviews, Promotional banner
// dates, Contact form, Category showcase layouts and the new style fields.
// Uses fake-supabase.js for the admin and answers page.html's REST calls itself.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/builder-components.test.js http://localhost:8765 [screenshot-folder]
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const shots = process.argv[3] || "";
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const img = (n) => `https://example.com/${n}.jpg`;
const products = ["snake", "monstera", "zz", "pothos", "fern"].map((id, i) => ({ id, name: id[0].toUpperCase() + id.slice(1), price: 300 + i * 100, compare_at_price: i === 1 ? 999 : null, image: img(id), categories: ["indoor"], tags: i % 2 ? ["gift"] : [], is_featured: i < 2, is_active: true, sort_order: i }));
const rest = {
  products,
  categories: [{ id: "c1", slug: "indoor", name: "Indoor plants", image: img("c1"), parent_id: null, sort_order: 1 }, { id: "c2", slug: "succulents", name: "Succulents", image: img("c2"), parent_id: "c1", sort_order: 2 }],
  collections: [{ slug: "best-sellers", name: "Best sellers", description: "Loved by our customers", banner: img("col"), sort_order: 1 }],
  posts: [{ slug: "watering", title: "How to water", meta_line: "PLANT CARE", image: img("post"), excerpt: "Less is more." }],
  reviews: [{ author_name: "Asha", city: "Ranchi", rating: 5, body: "Arrived healthy and green." }],
};
// Clicks a library item whichever left tab it is on.
const addBlock = (p, type) => p.evaluate((t) => document.querySelector(`.bw-left [data-component="${t}"]`).click(), type);
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

async function fakeRest(context, published = {}, sent = []) {
  await context.route(/supabase\.co\/rest\/v1\//, (route) => {
    const url = route.request().url();
    let body = [];
    if (url.includes("rpc/cms_get_page")) body = published[JSON.parse(route.request().postData() || "{}").p_slug] || null;
    else for (const [table, rows] of Object.entries(rest)) if (url.includes(`/rest/v1/${table}?`)) body = rows;
    route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await context.route(/supabase\.co\/functions\//, (route) => { sent.push(route.request().postData()); route.fulfill({ contentType: "application/json", body: '{"ok":true}' }); });
  await context.route(/supabase\.co\/(auth|storage|realtime)\//, (route) => route.fulfill({ contentType: "application/json", body: "{}" }));
  await context.route(/example\.com/, (route) => route.fulfill({ contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' width='4' height='4'/>" }));
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await fakeRest(context);
  const page = await context.newPage();
  const errors = [];
  const watch = (p) => { p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(`${p.url()}: ${m.text()}`); }); };
  watch(page);
  page.on("dialog", (d) => d.accept());
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: fake }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  await page.evaluate((n) => { const l = document.querySelector(`.sidebar-nav a[data-nav="${n}"]`); l.closest("details")?.setAttribute("open", ""); l.click(); }, "builder");
  await page.click("#page-new");
  await page.fill("#page-new-form [name=title]", "Shop the look");
  await page.selectOption("#page-new-form [name=template]", "blank");
  await page.click("#page-new-form button[type=submit]");
  await page.waitForSelector("#builder-workspace:not([hidden])");
  const frame = page.frameLocator("#builder-frame");
  const canvas = () => page.frame({ url: /builder=1/ });
  const doc = () => page.evaluate(() => JSON.parse(JSON.stringify(window.cmsBuilder.state.doc)));
  await frame.locator(".cms-status").waitFor();

  // ── Library ──
  const lib = await page.$$eval(".bw-left [data-component]", (l) => l.map((x) => x.dataset.component));
  check(["columns", "grid", "product-slider", "featured-products", "collection-grid", "blog-grid", "contact-form", "promo-banner"].every((t) => lib.includes(t)), `the library has the new sections (${lib.length} in all)`);

  // ── Columns with blocks inside ──
  await addBlock(page, "columns");
  await frame.locator(".cms-columns .cms-child").nth(1).waitFor();
  let d = await doc();
  check(d.sections[0].type === "columns" && d.sections[0].children.length === 2, "Columns arrives with two blocks inside");
  check(!d.sections[0].children[0].style, "blocks inside a container carry no section spacing");
  // The columns block is selected: clicking a block type adds it inside.
  await addBlock(page, "button");
  d = await doc();
  check(d.sections[0].children.length === 3 && d.sections[0].children[2].type === "button", "with Columns selected, a clicked block goes inside it");
  // Dropping onto the columns from the library puts the block inside, at the pointer.
  await page.evaluate(() => document.querySelector("#builder-frame").contentWindow.postMessage({ source: "disom-cms-builder", type: "dragging", component: "image" }, location.origin));
  await canvas().evaluate(() => {
    const data = new DataTransfer();
    data.setData("application/x-disom-component", "image");
    const first = document.querySelector(".cms-columns .cms-child");
    const r = first.getBoundingClientRect();
    const at = { clientX: r.left + 5, clientY: r.top + 5, dataTransfer: data, bubbles: true, cancelable: true };
    first.dispatchEvent(new DragEvent("dragover", at));
    first.dispatchEvent(new DragEvent("drop", at));
  });
  await page.waitForFunction(() => window.cmsBuilder.state.doc.sections[0].children.length === 4);
  d = await doc();
  check(d.sections[0].children[0].type === "image", "a block dropped on a column lands inside, before the block under the pointer");
  // A full-width section dropped on the columns stays outside them.
  await canvas().evaluate(() => {
    const data = new DataTransfer();
    data.setData("application/x-disom-component", "hero");
    const first = document.querySelector(".cms-columns .cms-child");
    const r = first.getBoundingClientRect();
    const at = { clientX: r.left + 5, clientY: r.bottom - 2, dataTransfer: data, bubbles: true, cancelable: true };
    document.dispatchEvent(new DragEvent("drop", at));
  });
  await page.waitForFunction(() => window.cmsBuilder.state.doc.sections.length === 2);
  check((await doc()).sections.some((n) => n.type === "hero"), "a full-width section never goes inside Columns");

  // Selecting and editing a nested block.
  await frame.locator(".cms-columns .cms-heading").first().click();
  await page.waitForFunction(() => window.cmsBuilder.state.selected && window.cmsBuilder.engine.find(window.cmsBuilder.state.selected)?.parent);
  check(true, "clicking a block inside Columns selects that block");
  await page.fill('#bw-content [data-field="props.text"]', "Inside a *column*");
  await frame.locator(".cms-columns h2 em", { hasText: "column" }).waitFor();
  check(true, "a nested block edits like any other");
  await page.evaluate(() => { const ws = document.querySelector("#builder-workspace"); if (ws.classList.contains("wp-left-closed") || ws.dataset.leftMode !== "list") document.querySelector("#wp-listview").click(); });
  check(await page.$$eval("#bw-layers .layer.depth-1", (l) => l.length) === 4, "Layers shows the blocks indented under Columns");
  await page.evaluate(() => { const ws = document.querySelector("#builder-workspace"); if (ws.classList.contains("wp-left-closed") || ws.dataset.leftMode !== "insert") document.querySelector("#wp-inserter").click(); }); await page.click('[data-bw-tab="components"]');

  // ── Grid ──
  await addBlock(page, "grid");
  await frame.locator(".cms-grid .cms-layout.cms-c3").waitFor();
  check(true, "Grid draws three columns");

  // ── Shop and content sections ──
  for (const t of ["product-slider", "featured-products", "collection-grid", "blog-grid", "testimonials", "promo-banner", "contact-form", "category-grid"]) await addBlock(page, t);
  await frame.locator(".cms-slider .cms-product").nth(4).waitFor();
  check(await frame.locator(".cms-slider .cms-product").count() === 5, "Product slider shows the products in a scrolling row");
  check(await frame.locator(".cms-products-featured .cms-product").count() === 2, "Featured products shows only featured plants");
  check((await frame.locator(".cms-collection-name").first().textContent()) === "Best sellers", "Collection grid lists collections");
  check((await frame.locator(".cms-post-title").first().textContent()) === "How to water", "Blog posts lists published guides");
  check(await frame.locator(".cms-contact-form input[name=name]").count() === 1, "Contact form has its fields");

  // Testimonials from approved reviews.
  await frame.locator("section.cms-testimonials").click({ position: { x: 4, y: 4 } });
  await page.selectOption('#bw-content [data-field="props.from"]', "reviews");
  await frame.locator(".cms-testimonials .cms-stars").waitFor();
  check((await frame.locator(".cms-testimonials blockquote").first().textContent()).includes("Arrived healthy"), "Testimonials can show approved customer reviews with stars");

  // Category showcase layouts.
  await frame.locator("section.cms-category-grid").click({ position: { x: 4, y: 4 } });
  await page.click('[data-bw-tab="layout"]');
  await page.selectOption('#bw-layout [data-field="props.layout"]', "circles");
  await page.click('[data-bw-tab="content"]');
  await frame.locator(".cms-cat-circles").waitFor();
  check((await frame.locator(".cms-cat-circles .cms-category").count()) === 1, "Category showcase: round photos of the main categories");

  // Promotional banner with dates in the past: visible in the builder with a note.
  await frame.locator("section.cms-promo-banner").click({ position: { x: 4, y: 4 } });
  await page.fill('#bw-content [data-field="props.endDate"]', "2020-01-31");
  await frame.locator(".cms-promo-note").waitFor();
  check(true, "a banner outside its dates is marked in the builder");

  // ── New style fields ──
  await page.click('[data-bw-tab="style"]');
  const styleKeys = await page.$$eval("#bw-style [data-style], #bw-layout [data-style]", (l) => l.map((x) => x.dataset.style));
  check(["padX", "marginTop", "font", "weight", "minHeight", "border", "shadow"].every((k) => styleKeys.includes(k)), "Style has spacing, typography, size, border and shadow controls");
  await page.selectOption('#bw-style [data-style="ink"]', "custom");
  await page.waitForSelector('#bw-style [data-style="inkColor"]');
  check(true, "a custom text colour shows a colour picker");
  await page.click('[data-bw-tab="layout"]');
  await page.selectOption('#bw-layout [data-style="minHeight"]', "md");
  await canvas().waitForFunction(() => /min-height:400px/.test(document.getElementById("cms-styles").textContent));
  const css = await canvas().evaluate(() => document.getElementById("cms-styles").textContent);
  check(/min-height:400px/.test(css) && /--cms-ink:#/.test(css), `style choices become page CSS (${css.slice(-300)})`);
  await page.click('[data-bw-tab="content"]');
  if (shots) await page.screenshot({ path: `${shots}/components.png` });

  // ── Publish and view as a visitor ──
  await page.click("#bw-page-settings");
  await page.fill('#bw-page [data-seo="description"]', "Shop the look.");
  await page.keyboard.press("Escape");
  await page.click("#bw-publish");
  await page.waitForFunction(() => /Published/.test(document.querySelector("#bw-save-state").textContent));
  const published = await page.evaluate(() => window.__fakeSupabase.tables.cms_pages[0].published);
  const visitor = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const sent = [];
  await fakeRest(visitor, { "shop-the-look": { slug: "shop-the-look", title: "Shop the look", doc: published } }, sent);
  const pub = await visitor.newPage();
  watch(pub);
  await pub.goto(`${base}/page.html?p=shop-the-look`);
  await pub.waitForSelector(".cms-slider .cms-product");
  check(!(await pub.$(".cms-promo")), "visitors don't see a banner outside its dates");
  check(await pub.$$eval(".cms-columns .cms-child", (l) => l.length) === 4, "visitors see the blocks inside Columns");
  const before = await pub.$eval(".cms-slider", (s) => s.scrollLeft);
  await pub.click('.cms-product-slider [data-slide="1"]');
  await pub.waitForFunction((b) => document.querySelector(".cms-slider").scrollLeft > b, before);
  check(true, "the slider arrows scroll the row");
  await pub.fill(".cms-contact-form [name=name]", "Ravi");
  await pub.fill(".cms-contact-form [name=contact]", "ravi@example.com");
  await pub.fill(".cms-contact-form [name=message]", "Do you deliver to Ranchi?");
  await pub.click(".cms-contact-form button[type=submit]");
  await pub.waitForFunction(() => /Thank you/.test(document.querySelector(".cms-form-status").textContent));
  check(sent.some((b) => /Ranchi/.test(b || "")), "the contact form sends through the shop's contact function");
  await pub.setViewportSize({ width: 390, height: 800 });
  check(await pub.$eval(".cms-columns .cms-layout", (l) => getComputedStyle(l).gridTemplateColumns.split(" ").length) === 1, "Columns stack into one column on a phone");
  check(!(await pub.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "the page fits a phone without sideways scrolling");
  await visitor.close();

  check(errors.length === 0, `no script errors${errors.length ? `: ${[...new Set(errors)].join(" | ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} BUILDER COMPONENT CHECKS PASSED`);
})().catch((error) => { console.error(error.message); process.exit(1); });
