// Browser test for Admin → Website Builder, the Live Visual Editor and the
// public page.html renderer. Uses fake-supabase.js (an in-memory stand-in) for
// the admin and answers the storefront's REST calls itself, so it never
// touches the live project. The database rules are tested in
// supabase/tests/ (run-local.sh also checks every builder component there).
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/website-builder.test.js http://localhost:8765 [screenshot-folder]
const { chromium, devices } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const shots = process.argv[3] || "";
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const products = [
  { id: "snake", name: "Snake Plant", price: 399, image: "https://example.com/snake.jpg", categories: ["indoor"], tags: [], is_featured: true, is_active: true, sort_order: 1 },
  { id: "monstera", name: "Monstera", price: 899, image: "https://example.com/monstera.jpg", categories: ["indoor"], tags: ["gift"], is_featured: false, is_active: true, sort_order: 2 },
];
const seed = `window.__fakeSupabase.tables = { products: ${JSON.stringify(products)}, site_settings: [{ id: "s1", key: "hero_note", value: "Picked with care." }] };`;
// Clicks a library item whichever left tab it is on.
const addBlock = (p, type) => p.evaluate((t) => document.querySelector(`.bw-left [data-component="${t}"]`).click(), type);
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

// The storefront and page.html talk to Supabase's REST API directly.
async function fakeRest(context, published = {}) {
  await context.route(/supabase\.co\/rest\/v1\//, async (route) => {
    const url = route.request().url();
    let body = [];
    if (url.includes("rpc/cms_get_page")) {
      const slug = JSON.parse(route.request().postData() || "{}").p_slug;
      body = published[slug] || null;
    } else if (url.includes("/products?")) body = products;
    else if (url.includes("rpc/collection_product_ids")) body = [];
    route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await context.route(/supabase\.co\/(auth|storage|realtime|functions)\//, (route) => route.fulfill({ contentType: "application/json", body: "{}" }));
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
  page.on("dialog", (d) => (d.type() === "prompt" ? d.accept("Green banner") : d.accept()));
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    route.fulfill({ response, body: (await response.text()).replace(/ integrity="[^"]+"/, "") });
  });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  const tables = () => page.evaluate(() => window.__fakeSupabase.tables);
  const writes = () => page.evaluate(() => window.__fakeSupabase.writes);
  const draft = async () => (await tables()).cms_pages[0].draft;

  // ── Pages list and creating a page ──
  check(await page.isVisible('.sidebar-nav a[data-nav="builder"]') && !(await page.$('.sidebar-nav a[data-soon] .nav-label >> text=Website Builder')), "Website Builder is a working menu item (no longer Soon)");
  await page.click('.sidebar-nav a[data-nav="builder"]');
  await page.waitForSelector("#builder-pages .empty");
  check(true, "an empty pages list explains what to do");
  await page.click("#page-new");
  await page.fill("#page-new-form [name=title]", "About Us");
  check((await page.inputValue("#page-new-form [name=slug]")) === "about-us", "the address is made from the page name");
  await page.selectOption("#page-new-form [name=template]", "landing");
  await page.click("#page-new-form button[type=submit]");
  await page.waitForSelector("#builder-workspace:not([hidden])");
  const frame = page.frameLocator("#builder-frame");
  await frame.locator(".cms-node").nth(4).waitFor();
  check((await frame.locator(".cms-node").count()) === 5, "the landing template starts with five sections drawn by the real renderer");
  check((await page.$$eval("#bw-layers .layer", (l) => l.length)) === 5, "Layers lists the five sections");
  check((await tables()).cms_pages[0].slug === "about-us", "the page is saved as a draft");
  await frame.locator(".cms-product").first().waitFor();
  check(true, "product sections show the shop's products");

  // ── Library: click to add, drag to drop ──
  await addBlock(page, "heading");
  await page.waitForFunction(() => window.cmsBuilder.state.doc.sections.length === 6);
  check((await page.evaluate(() => window.cmsBuilder.state.doc.sections[1].type)) === "heading", "clicking a library item adds it after the selected section");
  // A drop on the canvas arrives as the canvas's "drop" message (the same message a real drag sends).
  await page.frame({ url: /builder=1/ }).evaluate(() => {
    const data = new DataTransfer();
    data.setData("application/x-disom-component", "spacer");
    const first = document.querySelector(".cms-node");
    const r = first.getBoundingClientRect();
    document.dispatchEvent(new DragEvent("dragover", { dataTransfer: data, clientY: r.top + 2, bubbles: true, cancelable: true }));
    document.dispatchEvent(new DragEvent("drop", { dataTransfer: data, clientY: r.top + 2, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() => window.cmsBuilder.state.doc.sections.length === 7);
  check((await page.evaluate(() => window.cmsBuilder.state.doc.sections[0].type)) === "spacer", "dragging a section onto the top of the page puts it first");
  await page.fill("#bw-search", "faq");
  check((await page.$$eval(".bw-left [data-component]", (l) => l.map((x) => x.dataset.component))).join() === "faq", "the library search filters sections");
  await page.fill("#bw-search", "");

  // ── Select on the canvas, edit in the property panel ──
  await frame.locator("section.cms-hero").click({ position: { x: 5, y: 5 } });
  await page.waitForFunction(() => window.cmsBuilder.state.doc.sections.find((n) => n.id === window.cmsBuilder.state.selected)?.type === "hero");
  check(true, "clicking a section on the canvas selects it");
  const heading = page.locator('#bw-content [data-field="props.heading"]');
  await heading.fill("Grown with *care* in Jharkhand");
  await frame.locator("section.cms-hero h1 em", { hasText: "care" }).waitFor();
  check(true, "a property change shows on the canvas at once, with the *accent* style");
  await page.click('[data-bw-tab="layout"]');
  await page.selectOption('#bw-layout [data-field="props.layout"]', "center");
  await page.click('[data-bw-tab="content"]');
  await frame.locator(".cms-hero.cms-layout-center, .cms-hero .cms-hero-center, .cms-hero [class*=center]").first().waitFor().catch(() => {});
  check((await page.evaluate(() => window.cmsBuilder.state.doc.sections.find((n) => n.type === "hero").props.layout)) === "center", "select fields change the layout");

  // ── Inline editing on the canvas ──
  const sub = frame.locator("section.cms-hero [data-edit]").nth(1);
  const subPath = await sub.getAttribute("data-edit");
  await sub.dblclick();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("Typed straight onto the page");
  await page.keyboard.press("Enter");
  await page.waitForFunction((p) => window.cmsBuilder.state.doc.sections.find((n) => n.type === "hero").props[p] === "Typed straight onto the page", subPath);
  check(true, "double-clicking text edits it on the page");

  // ── Undo / redo ──
  await page.click("#bw-undo");
  check((await page.evaluate((p) => window.cmsBuilder.state.doc.sections.find((n) => n.type === "hero").props[p], subPath)) !== "Typed straight onto the page", "Undo reverts the inline edit");
  await page.click("#bw-redo");
  check((await page.evaluate((p) => window.cmsBuilder.state.doc.sections.find((n) => n.type === "hero").props[p], subPath)) === "Typed straight onto the page", "Redo brings it back");

  // ── Layers: move, duplicate, hide, delete ──
  const ids = () => page.evaluate(() => window.cmsBuilder.state.doc.sections.map((n) => n.type));
  const before = await ids();
  await page.click('[data-bw-tab="layers"]');
  await page.click('#bw-layers .layer:nth-child(2) [data-layer-act="up"]');
  const moved = await ids();
  check(moved[0] === before[1] && moved[1] === before[0], "Layers ↑ moves a section up");
  await page.click('#bw-layers .layer:nth-child(1) [data-layer-act="duplicate"]');
  check((await ids()).length === 8, "Duplicate copies a section");
  await page.click('#bw-layers .layer:nth-child(2) [data-layer-act="delete"]');
  check((await ids()).length === 7, "Delete removes it (after confirming)");
  await page.click('#bw-layers .layer:nth-child(1) [data-layer-act="hide"]');
  await frame.locator(".cms-node.is-hidden-node").waitFor();
  check(await frame.locator(".cms-node.is-hidden-node").count() === 1, "Hide greys a section out in the builder");
  await page.click('#bw-layers .layer:nth-child(1) [data-layer-act="hide"]');

  // ── Style per device ──
  await frame.locator("section.cms-hero").click({ position: { x: 5, y: 5 } });
  await page.click('[data-bw-tab="style"]');
  await page.selectOption('#bw-style [data-style="bg"]', "primary");
  const heroId = await page.evaluate(() => window.cmsBuilder.state.selected);
  check((await page.frame({ url: /builder=1/ }).evaluate(() => document.getElementById("cms-styles").textContent)).includes(heroId), "a style choice becomes page CSS for that section");
  await page.click('[data-device="mobile"]');
  await page.waitForTimeout(350);
  const phoneWidth = Math.round(await page.$eval("#builder-frame", (f) => f.getBoundingClientRect().width));
  check(phoneWidth === 390, `the phone preview is 390px wide (${phoneWidth})`);
  await page.click('[data-bw-tab="responsive"]');
  check((await page.$eval("#bw-responsive .seg .is-active", (b) => b.dataset.styleDevice)) === "mobile", "the Responsive tab follows the preview size");
  await page.check('#bw-responsive [data-style="hide"]');
  check((await page.evaluate(() => window.cmsBuilder.state.doc.sections.find((n) => n.type === "hero").style.mobile.hide)) === true, "a section can be hidden on phones only");
  await page.click('[data-device="desktop"]');
  await page.click('[data-bw-tab="content"]');

  // ── Page settings, saving, publishing ──
  await page.click("#bw-page-settings");
  await page.fill('#bw-page [data-seo="description"]', "Who we are and how we grow our plants.");
  await page.keyboard.press("Escape");
  await page.click("#bw-save");
  await page.waitForFunction(() => /Draft saved/.test(document.querySelector("#bw-save-state").textContent));
  const saved = await draft();
  check(saved.sections.length === 7 && saved.seo.description.startsWith("Who we are"), "Save draft stores the sections and SEO settings");
  check(saved.sections.find((n) => n.type === "hero").props[subPath] === "Typed straight onto the page", "the saved draft holds the edited text");

  // Saved sections.
  await frame.locator("section.cms-hero").click({ position: { x: 5, y: 5 } });
  await page.click("#bw-save-section");
  await page.click('.bw-left [data-bw-tab="saved"]');
  await page.waitForSelector('#bw-saved [data-saved]');
  check((await tables()).cms_sections[0].name === "Green banner", "a section can be saved for reuse");
  await page.click("#bw-saved [data-saved]");
  check((await ids()).length === 8, "a saved section can be added again");

  // Preview in a new tab (the unpublished draft, from this browser only).
  const [preview] = await Promise.all([context.waitForEvent("page"), page.click("#bw-preview")]);
  watch(preview);
  await preview.waitForSelector("section.cms-hero");
  check((await preview.textContent(".announcement")).includes("unpublished draft"), "Preview opens the draft with a clear banner");
  check((await preview.$$eval(".cms-node", (n) => n.length)) === 8, "Preview shows every section");
  check(!(await preview.$(".cms-node-tag")), "Preview has no builder outlines or labels");
  await preview.close();

  await page.click("#bw-publish");
  await page.waitForFunction(() => /Published/.test(document.querySelector("#bw-save-state").textContent));
  const after = await tables();
  check(after.cms_pages[0].status === "published" && after.cms_versions.length === 1, "Publish makes the page live and keeps version 1");

  // Versions.
  await page.click("#bw-page-settings");
  await page.click("#bw-versions");
  await page.waitForSelector("#versions-dialog[open] [data-restore]");
  check((await page.textContent("#versions-list")).includes("Version 1"), "Version history lists the published versions");
  await page.click("#versions-list [data-restore]");
  await page.waitForFunction(() => window.__fakeSupabase.writes.some((w) => w.op === "rpc:restore"));
  check(true, "a version can be restored into the draft");
  if (shots) await page.screenshot({ path: `${shots}/builder.png` });

  // Back to the list.
  await page.click("#bw-back");
  await page.waitForSelector("#builder-list:not([hidden]) [data-page]");
  check((await page.textContent("#builder-pages")).includes("Published"), "the pages list shows the status");
  check(await page.isVisible('#builder-pages [data-page-act="unpublish"]') && !(await page.isVisible('#builder-pages [data-page-act="delete"]')), "a live page must be unpublished before it can be deleted");
  await page.click('#builder-pages [data-page-act="duplicate"]');
  await page.waitForFunction(() => document.querySelectorAll("#builder-pages [data-page]").length === 2);
  check((await tables()).cms_pages.some((p) => p.slug === "about-us-copy" && p.status !== "published"), "Duplicate makes a draft copy at a new address");

  // ── Public page.html renders a published page ──
  const visitor = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const publishedDoc = (await tables()).cms_pages.find((p) => p.slug === "about-us").published;
  await fakeRest(visitor, { "about-us": { slug: "about-us", title: "About Us", doc: publishedDoc } });
  const pub = await visitor.newPage();
  watch(pub);
  await pub.goto(`${base}/page.html?p=about-us`);
  await pub.waitForSelector("section.cms-hero");
  check((await pub.title()).startsWith("About Us"), "page.html sets the title from the page");
  check((await pub.getAttribute('meta[name="description"]', "content")) === "Who we are and how we grow our plants.", "page.html sets the SEO description");
  check(!(await pub.$("[data-edit], .cms-node-tag")), "visitors get no editing hooks");
  await pub.goto(`${base}/page.html?p=no-such-page`);
  await pub.waitForSelector(".cms-status h1");
  check((await pub.textContent(".cms-status h1")).includes("isn't available"), "an unknown address shows a friendly not-found message");
  await visitor.close();

  // ── Live Visual Editor ──
  await page.click('.sidebar-nav a[data-nav="visual-editor"]');
  const ve = page.frameLocator("#ve-frame");
  await ve.locator("html.ve-editing").waitFor();
  check(await ve.locator("[data-ve]").count() > 10, "the real homepage opens with its editable parts outlined");
  const target = ve.locator('[data-c="hero_note"]');
  await page.frame({ url: /visual-edit=1/ }).evaluate(() => { const el = document.querySelector('[data-c="hero_note"]'); el.closest("[hidden]")?.removeAttribute("hidden"); });
  await target.click();
  await page.waitForSelector("#ve-text");
  check((await page.inputValue("#ve-text")) === "Picked with care.", "clicking text opens it in the panel with the live value");
  await page.fill("#ve-text", "Chosen with *love*.");
  await ve.locator('[data-c="hero_note"] em', { hasText: "love" }).waitFor();
  check(true, "the change shows on the page straight away");
  check((await page.textContent("#ve-state")).includes("1 unpublished change"), "unpublished changes are counted");
  await page.click("#ve-undo");
  check((await ve.locator('[data-c="hero_note"]').textContent()) === "Picked with care.", "Undo puts the text back");
  await page.click("#ve-redo");
  const strong = ve.locator('[data-c="hero_note_strong"]');
  await strong.dblclick();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("Delivered across India.");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.visualEditor.state.pending.hero_note_strong === "Delivered across India.");
  check(true, "double-clicking text edits it on the page");
  const logo = ve.locator("[data-c-src]").first();
  await logo.click();
  await page.waitForSelector("#ve-image");
  await page.fill("#ve-image", "javascript:alert(1)");
  check(!(await page.evaluate(() => "logo_image" in window.visualEditor.state.pending)), "an unsafe photo address is refused");
  await page.click("#ve-save");
  await page.waitForFunction(() => /No changes/.test(document.querySelector("#ve-state").textContent));
  const settings = Object.fromEntries((await tables()).site_settings.map((r) => [r.key, r.value]));
  check(settings.hero_note === "Chosen with *love*." && settings.hero_note_strong === "Delivered across India.", "Publish changes saves the same site settings the storefront reads");
  if (shots) await page.screenshot({ path: `${shots}/visual-editor.png` });

  // Phone: both screens fit without sideways scrolling.
  const phone = await browser.newContext({ ...devices["iPhone 13"] });
  await fakeRest(phone);
  const m = await phone.newPage();
  watch(m);
  m.on("dialog", (d) => d.accept());
  await m.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await m.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await m.goto(`${base}/admin/`);
  await m.fill("#login-form [name=email]", "admin@example.com");
  await m.fill("#login-form [name=password]", "correct horse battery");
  await m.click("#login-form button[type=submit]");
  await m.waitForSelector("#app-view:not([hidden])");
  await m.evaluate(() => { location.hash = "#builder"; });
  await m.click("#page-new");
  await m.fill("#page-new-form [name=title]", "Care guide");
  await m.click("#page-new-form button[type=submit]");
  await m.frameLocator("#builder-frame").locator(".cms-node").first().waitFor();
  check(!(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "the builder fits a phone without sideways scrolling");
  if (shots) await m.screenshot({ path: `${shots}/builder-phone.png` });
  await m.evaluate(() => { location.hash = "#visual-editor"; });
  await m.frameLocator("#ve-frame").locator("html.ve-editing").waitFor();
  check(!(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "the visual editor fits a phone without sideways scrolling");
  await phone.close();

  check(errors.length === 0, `no script errors${errors.length ? `: ${[...new Set(errors)].join(" | ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} WEBSITE BUILDER BROWSER CHECKS PASSED`);
})().catch((error) => { console.error(error.message); process.exit(1); });
