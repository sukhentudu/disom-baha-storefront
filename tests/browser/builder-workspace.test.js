// Browser test for the Website Builder workspace (unified engine plan, phase 4):
// the five left tabs (Blocks, Sections, Templates, Layers, Saved), the five
// inspector tabs (Content, Layout, Style, Responsive, Advanced), templates,
// "+" insertion points on the canvas, the page switcher, page settings,
// locking and link anchors.
// Uses fake-supabase.js for the admin and answers page.html's REST calls itself.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/builder-workspace.test.js http://localhost:8765 [screenshot-folder]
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
  let promptAnswer = "Seasonal landing";
  page.on("dialog", (d) => (d.type() === "prompt" ? d.accept(promptAnswer) : d.accept()));
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: fake }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  const frame = page.frameLocator("#builder-frame");
  const doc = () => page.evaluate(() => JSON.parse(JSON.stringify(window.cmsBuilder.state.doc)));
  const types = async () => (await doc()).sections.map((n) => n.type);
  const create = async (title, template) => {
    await page.evaluate(() => { location.hash = "#builder"; });
    await page.waitForSelector("#builder-list:not([hidden]) #page-new");
    await page.click("#page-new");
    await page.fill("#page-new-form [name=title]", title);
    await page.selectOption("#page-new-form [name=template]", template);
    await page.click("#page-new-form button[type=submit]");
    await page.waitForSelector("#builder-workspace:not([hidden])");
  };
  await create("Gift guide", "landing");
  await frame.locator(".cms-node").nth(4).waitFor();

  // ── Layout of the workspace ──
  const tabs = async (side) => page.$$eval(`#builder-workspace .bw-${side} > .bw-tabs [data-bw-tab]`, (l) => l.map((x) => x.textContent.trim()));
  check((await tabs("left")).join() === "Blocks,Patterns,Page layouts,Layers,My patterns", "inserter: Blocks, Patterns, Page layouts, My patterns (Layers is List view)");
  check((await tabs("right")).join() === "Block,Style,Layout,Responsive,Advanced", "settings panel: Block, Style, Layout, Responsive, Advanced");
  check(await page.isVisible("#bw-page-switch") && await page.isVisible("#bw-page-settings"), "top bar has the page selector and page settings");
  await page.evaluate(() => { const ws = document.querySelector("#builder-workspace"); if (ws.classList.contains("wp-left-closed") || ws.dataset.leftMode !== "insert") document.querySelector("#wp-inserter").click(); }); await page.click("#bw-ai-open");
  await page.waitForSelector("#ai-dialog[open]");
  check(/set up yet|saved in the Media Library/.test(await page.textContent("#ai-note")), "AI Image opens its dialog and says whether it is set up");
  await page.click("#ai-dialog [data-ai-close] >> nth=0");
  await frame.locator(".cms-node").first().click();
  await frame.locator(".ve-toolbar.is-builder").waitFor();
  const sectionCount = (await types()).length;
  await frame.locator('.ve-toolbar.is-builder [data-ve-act="duplicate"]').click();
  await page.waitForFunction((n) => window.cmsBuilder.state.doc.sections.length === n + 1, sectionCount);
  check(true, "canvas toolbar: Duplicate adds a copy of the section");
  await frame.locator('.ve-toolbar.is-builder [data-ve-act="lock"]').click();
  await page.waitForFunction(() => window.cmsBuilder.state.doc.sections.some((n) => n.locked));
  check(true, "canvas toolbar: Lock locks the section");
  await frame.locator('.ve-toolbar.is-builder [data-ve-act="lock"]').click();
  await page.waitForFunction(() => !window.cmsBuilder.state.doc.sections.some((n) => n.locked));
  await page.click("#bw-undo"); await page.click("#bw-undo"); await page.click("#bw-undo");
  await page.waitForFunction((n) => window.cmsBuilder.state.doc.sections.length === n, sectionCount);
  const blocks = await page.$$eval("#bw-library-blocks [data-component]", (l) => l.map((x) => x.dataset.component));
  const sections = await page.$$eval("#bw-library [data-component]", (l) => l.map((x) => x.dataset.component));
  check(blocks.includes("heading") && blocks.includes("columns") && !blocks.includes("hero"), "Blocks holds blocks and layout containers");
  check(sections.includes("hero") && sections.includes("product-slider") && !sections.includes("heading"), "Sections holds full-width sections");

  // ── Inspector tabs ──
  await frame.locator("section.cms-hero").click({ position: { x: 4, y: 4 } });
  await page.click('[data-bw-tab="layout"]');
  check(await page.isVisible('#bw-layout [data-field="props.layout"]') && await page.isVisible('#bw-layout [data-style="padTop"]'), "Layout: the section's arrangement plus spacing and size");
  await page.click('[data-bw-tab="style"]');
  check(await page.isVisible('#bw-style [data-style="bg"]') && await page.isVisible('#bw-style [data-style="font"]'), "Style: colours and typography");
  await page.click('[data-bw-tab="responsive"]');
  await page.click('#bw-responsive [data-style-device="mobile"]');
  check((await page.$eval("#builder-canvas", (c) => c.dataset.device)) === "mobile", "choosing Phone under Responsive previews the phone size");
  await page.selectOption('#bw-responsive [data-style="padTop"][data-device="mobile"]', "sm");
  const hero = (await doc()).sections.find((n) => n.type === "hero");
  check(hero.style.mobile.padTop === "sm" && hero.style.desktop.padTop === "md", "a phone override leaves the desktop value alone");
  await page.click('[data-device="desktop"]');

  // ── Advanced: anchor, lock ──
  await page.click('[data-bw-tab="advanced"]');
  await page.fill("#bw-advanced [data-anchor]", "gifts");
  await frame.locator("section#gifts").waitFor();
  check(true, "a link anchor becomes the section's id on the page");
  await page.check('#bw-advanced [data-node-flag="locked"]');
  await page.evaluate(() => { const ws = document.querySelector("#builder-workspace"); if (ws.classList.contains("wp-left-closed") || ws.dataset.leftMode !== "list") document.querySelector("#wp-listview").click(); });
  const before = (await types()).length;
  await page.click('#bw-layers .layer:nth-child(1) [data-layer-act="delete"]');
  check((await types()).length === before, "a locked section can't be deleted");
  await frame.locator(".cms-node-tag", { hasText: "Locked" }).first().waitFor();
  check(true, "the canvas marks locked sections");
  await page.click('[data-bw-tab="advanced"]');
  await page.uncheck('#bw-advanced [data-node-flag="locked"]');
  await page.click('[data-bw-tab="content"]');

  // ── "+" between sections ──
  await frame.locator("section.cms-features").hover();
  await frame.locator("section.cms-features > .cms-add-here").click();
  await page.waitForSelector("#bw-insert-note:not([hidden])");
  const featuresAt = (await types()).indexOf("features");
  await addBlock(page, "video");
  check((await types())[featuresAt + 1] === "video", "“+” on the canvas adds the next chosen section right there");
  check(await page.isHidden("#bw-insert-note"), "the insertion note clears afterwards");

  // ── Templates ──
  await page.evaluate(() => { const ws = document.querySelector("#builder-workspace"); if (ws.classList.contains("wp-left-closed") || ws.dataset.leftMode !== "insert") document.querySelector("#wp-inserter").click(); }); await page.click('.bw-left [data-bw-tab="templates"]');
  check(await page.$$eval("#bw-templates .tpl-row", (l) => l.length) >= 4, "built-in templates are listed");
  const count = (await types()).length;
  await page.click('#bw-templates [data-template="faq"][data-mode="add"]');
  check((await types()).length === count + 3, "Add appends a template's sections");
  await page.click('#bw-templates [data-template="about"][data-mode="replace"]');
  check((await types()).join() === "hero,image-text,features,cta", "Replace swaps the page's sections for the template");
  await page.click("#bw-undo");
  check((await types()).length === count + 3, "and Undo brings the old sections back");
  await page.click("#bw-save-template");
  await page.waitForSelector('#bw-templates [data-template^="saved:"]');
  const tpl = (await page.evaluate(() => window.__fakeSupabase.tables.cms_sections)).find((r) => r.kind === "template");
  check(tpl?.name === "Seasonal landing" && tpl.doc.sections.length === count + 3, "the page can be saved as a template");

  // ── Page settings dialog ──
  await page.click("#bw-page-settings");
  await page.fill('#bw-page [data-seo="title"]', "Plant gifts");
  await page.keyboard.press("Escape");
  check((await doc()).seo.title === "Plant gifts", "page settings edit the page's SEO");
  await page.click("#bw-save");
  await page.waitForFunction(() => /Draft saved/.test(document.querySelector("#bw-save-state").textContent));

  // ── A second page from the saved template, then switch between pages ──
  await page.click("#bw-back");
  await create("Winter sale", "saved:" + tpl.id);
  await frame.locator(".cms-node").first().waitFor();
  const winter = await doc();
  check(winter.sections.length === count + 3 && !winter.sections.some((n) => tpl.doc.sections.some((t) => t.id === n.id)), "a page made from a saved template gets fresh section ids");
  const gift = (await page.evaluate(() => window.__fakeSupabase.tables.cms_pages)).find((p) => p.slug === "gift-guide");
  await page.selectOption("#bw-page-switch", gift.id);
  await page.waitForFunction(() => document.querySelector("#bw-title").value === "Gift guide");
  check((await doc()).seo?.title === "Plant gifts", "the page selector opens another page");
  if (shots) await page.screenshot({ path: `${shots}/workspace.png` });

  // ── WordPress-style editing ──
  check(await page.isHidden(".sidebar") && await page.isHidden(".topbar") && await page.isVisible("#wp-inserter"), "the builder opens full screen with its own top bar");
  await page.click("#wp-listview");
  check(await page.isVisible("#bw-layers") && await page.isHidden(".bw-left > .bw-tabs"), "List view shows the page's blocks");
  await page.click("#wp-listview");
  check(await page.isHidden(".bw-left"), "List view closes again");
  await page.click("#wp-inserter");
  check(await page.isVisible("#bw-library-blocks") && await page.isHidden('.bw-left [data-bw-tab="layers"]'), "+ opens the block inserter");
  await page.click("#wp-inserter");
  await frame.locator(".cms-node").first().click();
  await page.waitForFunction(() => document.querySelector("#builder-workspace").classList.contains("wp-has-block"));
  await page.click("#wp-settings");
  check(await page.isHidden(".bw-right"), "the settings panel can be closed");
  await page.click("#wp-settings");
  const blocksBefore = (await types()).length;
  await page.locator("#wp-settings").focus();
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await page.waitForFunction((n) => window.cmsBuilder.state.doc.sections.length === n + 1, blocksBefore);
  check(true, "Ctrl+C / Ctrl+V copies and pastes a block");
  await page.keyboard.press("Control+Shift+D");
  await page.waitForFunction((n) => window.cmsBuilder.state.doc.sections.length === n + 2, blocksBefore);
  check(true, "Ctrl+Shift+D duplicates a block");
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => /Draft saved|Saved/.test(document.querySelector("#bw-save-state").textContent));
  check(true, "Ctrl+S saves the draft");
  await page.click("#bw-back");
  await page.waitForSelector("#builder-list:not([hidden])");
  check(await page.isVisible(".sidebar"), "leaving the editor brings back the admin menu");

  check(errors.length === 0, `no script errors${errors.length ? `: ${[...new Set(errors)].join(" | ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} BUILDER WORKSPACE CHECKS PASSED`);
})().catch((error) => { console.error(error.message); process.exit(1); });
