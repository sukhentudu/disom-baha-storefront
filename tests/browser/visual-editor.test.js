// Browser test for Admin → Live Visual Editor on the shared engine (unified
// engine plan, phase 5): the real storefront page in the editor, click to
// select, floating toolbar, inline text, styles per device, undo/redo, draft
// saving with the revision check, preview, publish (values to site_settings,
// styles to visitors), history and rollback, "use the original", and builder
// pages in direct mode. Uses fake-supabase.js for the admin and answers the
// storefront's REST calls itself; the database side is supabase/tests/overlays_test.sql.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/visual-editor.test.js http://localhost:8765 [screenshot-folder]
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const shots = process.argv[3] || "";
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const products = [{ id: "snake", name: "Snake Plant", price: 399, image: "https://example.com/snake.jpg", categories: ["indoor"], tags: [], is_featured: true, is_active: true, sort_order: 1, size_options: [], pot_colors: [] }];
const builderPage = { id: "page-1", slug: "care", title: "Plant care", kind: "page", status: "draft", revision: 0, draft: { v: 1, sections: [
  { type: "heading", id: "h1", props: { text: "Care *basics*", level: "1" } },
  { type: "text", id: "t1", props: { text: "Water when the soil is dry." } },
] } };
const seed = `window.__fakeSupabase.tables = { products: ${JSON.stringify(products)}, site_settings: [{ id: "s1", key: "hero_note", value: "Picked with care." }], cms_pages: [${JSON.stringify(builderPage)}] };`;
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

// What the storefront and page.html read from Supabase's REST API.
const live = { settings: [{ key: "hero_note", value: "Picked with care." }], overlay: null };
async function fakeRest(context) {
  await context.route(/supabase\.co\/rest\/v1\//, (route) => {
    const url = route.request().url();
    let body = [];
    if (url.includes("rpc/cms_get_overlay")) body = live.overlay;
    else if (url.includes("/site_settings?")) body = live.settings;
    else if (url.includes("/products?")) body = products;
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
  const dialogs = [];
  page.on("dialog", (d) => { dialogs.push(d.message()); d.accept(); });
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  const tables = () => page.evaluate(() => window.__fakeSupabase.tables);
  const overlayRow = async () => (await tables()).cms_pages.find((p) => p.kind === "overlay");
  const doc = () => page.evaluate(() => JSON.parse(JSON.stringify(window.visualEditor.engine.state.doc)));
  const ws = "#ve-workspace";
  const tab = (name) => page.click(`${ws} [data-bw-tab="${name}"]`);

  // ── Opening the real homepage ──
  await page.evaluate((n) => { const l = document.querySelector(`.sidebar-nav a[data-nav="${n}"]`); l.closest("details")?.setAttribute("open", ""); l.click(); }, "visual-editor");
  const ve = page.frameLocator("#ve-frame");
  const vframe = () => page.frame({ url: /visual-edit=1/ });
  await ve.locator("html.ve-editing").waitFor();
  check((await overlayRow())?.target_path === "index.html", "opening a storefront page creates its overlay draft");
  check(await ve.locator("[data-ve]").count() > 20, "the real homepage opens with its text, photos, links and sections outlined");
  check(await page.isVisible("#ve-exit") && await page.isVisible("#ve-preview") && await page.isVisible("#ve-publish"), "top bar: Exit editor, devices, undo/redo, Preview, Save, Publish");
  await vframe().evaluate(() => { document.querySelectorAll(".hero-fallback, [hidden]").forEach((el) => { if (el.querySelector('[data-c="hero_note"]') || el.matches('[data-c="hero_note"]')) el.hidden = false; }); });

  // ── Click to select, edit in the panel ──
  await ve.locator('[data-c="hero_note"]').click();
  await page.waitForSelector("#ve-content [data-field='props.value']");
  check((await page.inputValue("#ve-content [data-field='props.value']")) === "Picked with care.", "clicking text shows its live value in the Content tab");
  await ve.locator(".ve-toolbar").waitFor();
  check((await ve.locator(".ve-toolbar button").allTextContents()).includes("Edit text"), "a floating toolbar appears on the selected text");
  check(!(await doc()).sections.length || !(await page.evaluate(() => window.visualEditor.engine.state.dirty)), "selecting alone changes nothing");
  await page.fill("#ve-content [data-field='props.value']", "Chosen with *love*.");
  await ve.locator('[data-c="hero_note"] em', { hasText: "love" }).waitFor();
  check(true, "an edit shows on the page at once, with the accent style");
  check(/Unsaved/.test(await page.textContent("#ve-state")), "the draft is marked unsaved");

  // ── Style via the toolbar ──
  await ve.locator('.ve-toolbar button[data-ve-act="style"]').click();
  check(await page.isVisible(`${ws} [data-bw-pane="style"]:not([hidden])`), "the toolbar's Style opens the Style tab");
  await page.selectOption('#ve-style [data-style="ink"]', "accent");
  await vframe().waitForFunction(() => /\[data-c="hero_note"\]\{color:var\(--color-accent\) !important/.test(document.getElementById("cms-overlay-styles")?.textContent || ""));
  check(await vframe().evaluate(() => getComputedStyle(document.querySelector('[data-c="hero_note"]')).color) !== "", "a colour choice applies to the real element");
  await page.click("#ve-undo");
  check(!(await vframe().evaluate(() => document.getElementById("cms-overlay-styles").textContent)).includes("color-accent"), "Undo removes the style");
  await page.click("#ve-redo");
  check((await vframe().evaluate(() => document.getElementById("cms-overlay-styles").textContent)).includes("color-accent"), "Redo puts it back");

  // ── Inline text ──
  await vframe().evaluate(() => { const el = document.querySelector('[data-c="hero_note_strong"]'); el.closest("[hidden]")?.removeAttribute("hidden"); });
  await ve.locator('[data-c="hero_note_strong"]').dblclick();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("Delivered across India.");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.visualEditor.engine.find("c-hero_note_strong")?.node.props.value === "Delivered across India.");
  check(true, "double-clicking text edits it on the page");

  // ── A whole section ──
  await ve.locator('[data-home-section="promises"]').click({ position: { x: 3, y: 3 } });
  await page.waitForFunction(() => window.visualEditor.engine.state.selected === "section-promises");
  check((await ve.locator(".ve-toolbar-name").textContent()) === "Section", "clicking between elements selects the section");
  await tab("layout");
  await page.selectOption('#ve-layout [data-style="padTop"]', "lg");
  await tab("style");
  await page.selectOption('#ve-style [data-style="bg"]', "surface-warm");
  const css = await vframe().evaluate(() => document.getElementById("cms-overlay-styles").textContent);
  check(/\[data-home-section="promises"\][^{]*\{[^}]*padding-top:80px !important[^}]*background:var\(--color-surface-warm\)/.test(css), "section spacing and background apply to the real section");

  // ── Devices and responsive ──
  await page.click('[data-ve-device="mobile"]');
  await page.waitForTimeout(250);
  check(Math.round(await page.$eval("#ve-frame", (f) => f.getBoundingClientRect().width)) === 390, "the phone preview is 390px wide");
  await tab("responsive");
  await page.check('#ve-responsive [data-style="hide"][data-device="mobile"]');
  check(/@media \(max-width: 720px\)\{\[data-home-section="promises"\][^}]*display:none !important/.test(await vframe().evaluate(() => document.getElementById("cms-overlay-styles").textContent)), "a section can be hidden on phones only");
  await page.uncheck('#ve-responsive [data-style="hide"][data-device="mobile"]');
  await page.click('[data-ve-device="desktop"]');

  // ── Photo: unsafe address refused before publishing ──
  await ve.locator("[data-c-src]").first().click();
  await tab("content");
  await page.waitForSelector("#ve-content [data-image-field]");
  await page.fill("#ve-content [data-field='props.value']", "javascript:alert(1)");
  await page.click("#ve-publish");
  await page.waitForFunction(() => document.querySelector(".toast")?.textContent.includes("not a safe"));
  check(!(await tables()).cms_versions?.length, "an unsafe photo address stops publishing");
  await page.fill("#ve-content [data-field='props.value']", "https://example.com/logo.png");

  // ── Save draft (only real changes are stored) ──
  await page.click("#ve-save");
  await page.waitForFunction(() => /Draft saved/.test(document.querySelector("#ve-state").textContent));
  const saved = (await overlayRow()).draft.sections;
  check(saved.every((n) => n.type.startsWith("bind-")) && saved.some((n) => n.props.target === "c:hero_note" && n.props.value === "Chosen with *love*."), "Save draft stores the edits as overlay nodes");
  check(!saved.some((n) => !n.props.value && !n.style && !n.props.reset), "elements only clicked are not stored");
  check((await tables()).site_settings.find((r) => r.key === "hero_note").value === "Picked with care.", "a draft doesn't change the live website");

  // ── Preview ──
  const [preview] = await Promise.all([context.waitForEvent("page"), page.click("#ve-preview")]);
  watch(preview);
  await preview.waitForSelector(".cms-preview-bar");
  check((await preview.textContent(".cms-preview-bar")).includes("unpublished"), "Preview opens the real page with a clear banner");
  await preview.waitForFunction(() => /Chosen with/.test(document.querySelector('[data-c="hero_note"]').textContent));
  check((await preview.evaluate(() => document.getElementById("cms-overlay-styles").textContent)).includes("promises"), "Preview shows the draft's text and styles");
  await preview.close();

  // ── Publish ──
  dialogs.length = 0;
  await page.click("#ve-publish");
  await page.waitForFunction(() => /Published/.test(document.querySelector("#ve-state").textContent));
  let settings = Object.fromEntries((await tables()).site_settings.map((r) => [r.key, r.value]));
  check(settings.hero_note === "Chosen with *love*." && settings.hero_note_strong === "Delivered across India." && settings.logo_image === "https://example.com/logo.png", "Publish writes text and photos to the live site settings");
  check((await tables()).cms_versions.length === 1, "and keeps version 1");

  // Visitors get the styles.
  live.overlay = { path: "index.html", version: 1, doc: (await overlayRow()).published };
  live.settings = (await tables()).site_settings.map(({ key, value }) => ({ key, value }));
  const visitor = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await fakeRest(visitor);
  const v = await visitor.newPage();
  watch(v);
  await v.goto(`${base}/index.html`);
  await v.waitForFunction(() => /promises/.test(document.getElementById("cms-overlay-styles")?.textContent || ""));
  check(await v.evaluate(() => getComputedStyle(document.querySelector('[data-home-section="promises"]')).paddingTop) === "80px", "visitors see the published section styles");
  check(!(await v.$(".ve-toolbar, .ve-editing")), "visitors get no editor parts");

  // ── Use the original, then roll back ──
  await ve.locator('[data-c="hero_note_strong"]').click();
  await ve.locator('.ve-toolbar button[data-ve-act="reset"]').click();
  await page.click("#ve-publish");
  await page.waitForFunction(() => /version 2/.test(document.querySelector("#ve-state").textContent));
  settings = Object.fromEntries((await tables()).site_settings.map((r) => [r.key, r.value]));
  check(!("hero_note_strong" in settings), "“Original” and publish remove the saved text");
  await page.click("#ve-history");
  await page.waitForSelector("#ve-versions-dialog[open] [data-ve-restore]");
  check((await page.$$eval("#ve-versions-list .mini-row", (r) => r.length)) === 2, "History lists both published versions");
  await page.click('#ve-versions-list [data-ve-restore="1"][data-publish="1"]');
  await page.waitForFunction(() => window.__fakeSupabase.writes.some((w) => w.op === "rpc:restore" && w.version === 1));
  check(true, "a version can be restored and published in one step");

  // ── Revision check: someone else saved meanwhile ──
  await page.waitForFunction(() => !document.querySelector("#ve-versions-dialog").open && window.visualEditor.state.frameReady);
  await ve.locator("html.ve-editing").waitFor();
  await page.waitForTimeout(300);
  await page.evaluate(() => { const row = window.__fakeSupabase.tables.cms_pages.find((p) => p.kind === "overlay"); row.revision += 5; });
  await vframe().evaluate(() => { const el = document.querySelector('[data-c="hero_note"]'); while (el && el.closest("[hidden]")) el.closest("[hidden]").hidden = false; });
  await ve.locator('[data-c="hero_note"]').click();
  await tab("content");
  dialogs.length = 0;
  await page.fill("#ve-content [data-field='props.value']", "Mine wins");
  await page.click("#ve-save");
  await page.waitForFunction(() => /Draft saved/.test(document.querySelector("#ve-state").textContent));
  check(dialogs.some((m) => /changed somewhere else/.test(m)), "a save over someone else's newer draft asks first");
  check((await overlayRow()).draft.sections.some((n) => n.props.value === "Mine wins"), "choosing to keep yours saves it");
  if (shots) await page.screenshot({ path: `${shots}/visual-editor.png` });

  // ── Another storefront page ──
  await page.selectOption("#ve-page", "track.html");
  await page.frameLocator("#ve-frame").locator('html.ve-editing [data-cms-section="track"]').waitFor();
  check((await tables()).cms_pages.filter((p) => p.kind === "overlay").length === 2, "each storefront page gets its own overlay");

  // ── A Website Builder page in direct mode ──
  await page.selectOption("#ve-page", "cms:page-1");
  const cms = page.frameLocator("#ve-frame");
  await cms.locator("section.cms-heading").waitFor();
  await cms.locator("section.cms-text").click({ position: { x: 4, y: 4 } });
  await cms.locator(".ve-toolbar").waitFor();
  check((await cms.locator(".ve-toolbar button").allTextContents()).join(",").includes("Duplicate"), "builder pages show the same floating toolbar");
  check(!(await cms.locator(".cms-add-here").count()), "direct mode has no builder insertion points");
  await cms.locator('.ve-toolbar [data-ve-act="duplicate"]').click();
  await page.waitForFunction(() => window.visualEditor.engine.state.doc.sections.length === 3);
  check(true, "toolbar Duplicate works on a builder page");
  await cms.locator('.ve-toolbar [data-ve-act="edit"]').click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("Water sparingly.");
  await cms.locator("section.cms-heading h1").click(); // leaving the text box saves it
  await page.waitForFunction(() => window.visualEditor.engine.state.doc.sections.some((n) => n.props?.text === "Water sparingly."));
  check(true, "toolbar Edit text types on a builder page");
  await page.click("#ve-save");
  await page.waitForFunction(() => /Draft saved/.test(document.querySelector("#ve-state").textContent));
  const bp = (await tables()).cms_pages.find((p) => p.id === "page-1");
  check(bp.draft.sections.length === 3, "the builder page's draft is saved by the same engine");
  // The same page in the Website Builder shows the change.
  await page.evaluate(() => window.cmsBuilder.openPage("page-1"));
  await page.evaluate(() => { location.hash = "#builder"; });
  await page.waitForFunction(() => window.cmsBuilder.state.doc?.sections?.length === 3);
  check((await page.evaluate(() => window.cmsBuilder.state.doc.sections.some((n) => n.props?.text === "Water sparingly."))), "the Website Builder opens the same page with the Visual Editor's edits");

  check(errors.length === 0, `no script errors${errors.length ? `: ${[...new Set(errors)].join(" | ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} VISUAL EDITOR CHECKS PASSED`);
})().catch((error) => { console.error(error.message); process.exit(1); });
