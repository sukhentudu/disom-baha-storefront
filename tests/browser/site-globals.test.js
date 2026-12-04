// Browser test for Admin → Theme Settings, Navigation and the Pages screen on
// versioned drafts (unified engine plan, phase 7), and for the storefront
// applying the published site-wide settings on every page. Uses
// fake-supabase.js for the admin and answers the storefront's REST calls itself.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/site-globals.test.js http://localhost:8765 [screenshot-folder]
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const shots = process.argv[3] || "";
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const seed = `window.__fakeSupabase.tables = {
  site_settings: [{ id: "s1", key: "footer_tagline", value: "Bring nature home, one leaf at a time." }],
  cms_globals: [{ key: "theme", draft: { tokens: {} }, published: null }, { key: "header", draft: { items: [] }, published: null }, { key: "footer", draft: { columns: [] }, published: null }],
  products: [],
};`;
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

const live = { globals: {}, settings: [] };
async function fakeRest(context) {
  await context.route(/supabase\.co\/rest\/v1\//, (route) => {
    const url = route.request().url();
    let body = [];
    if (url.includes("rpc/cms_get_globals")) body = live.globals;
    else if (url.includes("rpc/cms_get_overlay") || url.includes("rpc/cms_get_page")) body = null;
    else if (url.includes("/site_settings?")) body = live.settings;
    route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  });
  await context.route(/supabase\.co\/(auth|storage|realtime|functions)\//, (route) => route.fulfill({ contentType: "application/json", body: "{}" }));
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
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  const tables = () => page.evaluate(() => window.__fakeSupabase.tables);
  const glob = async (key) => (await tables()).cms_globals.find((r) => r.key === key);

  // ── Theme Settings ──
  await page.evaluate((n) => { const l = document.querySelector(`.sidebar-nav a[data-nav="${n}"]`); l.closest("details")?.setAttribute("open", ""); l.click(); }, "theme");
  await page.waitForSelector('#theme-colours input[data-role="primary"]');
  check((await page.inputValue('#theme-colours input[data-role="primary"]')) === "#1d3b29", "colour pickers start from the site's current colours");
  const preview = page.frameLocator("#theme-preview");
  const pframe = () => page.frame({ url: /globals-preview=1/ });
  await preview.locator(".site-header").waitFor();
  await page.$eval('#theme-colours input[data-role="primary"]', (el) => { el.value = "#5a2d82"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await pframe().waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--color-primary").trim() === "#5a2d82");
  check(true, "a colour change shows in the live preview straight away");
  await page.$eval('#theme-colours input[data-role="on-primary"]', (el) => { el.value = "#4b2a70"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  check(/too faint/.test(await page.textContent("#theme-contrast")), "the readability check warns about faint text on buttons");
  await page.$eval('#theme-colours input[data-role="on-primary"]', (el) => { el.value = "#fffdf5"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.selectOption("#theme-form [name=headingFont]", "sans");
  await page.selectOption("#theme-form [name=buttonCorners]", "pill");
  await page.evaluate(() => document.querySelector("#theme-form [name=glass]").closest("details")?.setAttribute("open", ""));
  await page.selectOption("#theme-form [name=glass]", "30");
  await pframe().waitForFunction(() => document.documentElement.dataset.glass === "30");
  check(await pframe().evaluate(() => /blur/.test(getComputedStyle(document.querySelector(".site-header")).backdropFilter)), "turning on the glass effect (30%) shows frosted glass in the preview");
  await pframe().waitForFunction(() => /DM Sans/.test(getComputedStyle(document.documentElement).getPropertyValue("--serif")));
  check(await pframe().evaluate(() => getComputedStyle(document.querySelector(".button")).borderRadius) === "999px", "fonts and button corners change in the preview");
  await page.click("#theme-save");
  await page.waitForFunction(() => /Draft saved/.test(document.querySelector("#theme-state").textContent));
  const td = (await glob("theme")).draft;
  check(td.tokens.primary === "#5a2d82" && !("on-primary" in td.tokens) && td.headingFont === "sans" && td.buttonCorners === "pill" && td.glass === "30", "the draft stores only what differs from the original design");
  check(!(await glob("theme")).published, "a draft is not live");
  if (shots) await page.screenshot({ path: `${shots}/theme.png` });
  await page.click("#theme-publish");
  await page.waitForFunction(() => /Published/.test(document.querySelector("#theme-state").textContent));
  check((await glob("theme")).published_version === 1, "Publish makes the theme live as version 1");

  // ── Navigation ──
  await page.evaluate((n) => { const l = document.querySelector(`.sidebar-nav a[data-nav="${n}"]`); l.closest("details")?.setAttribute("open", ""); l.click(); }, "navigation");
  await page.waitForSelector("#nav-form");
  await page.fill('#nav-form [data-ann="0"]', "Free delivery this week");
  await page.click('[data-add-link="header"]');
  await page.fill('.nav-link-row[data-list="header"] [data-k="label"]', "Gift guide");
  await page.fill('.nav-link-row[data-list="header"] [data-k="link"]', "page.html?p=gifts");
  await page.click('[data-add-link="footer"]');
  await page.fill('.nav-link-row[data-list="footer"] [data-k="label"]', "About us");
  await page.fill('.nav-link-row[data-list="footer"] [data-k="link"]', "javascript:alert(1)");
  const nav = page.frameLocator("#nav-preview");
  await nav.locator(".primary-nav a[data-cms-nav]", { hasText: "Gift guide" }).waitFor();
  check((await nav.locator(".announcement").textContent()).includes("Free delivery this week"), "the preview shows the new announcement and menu link");
  await page.click("#nav-publish");
  await page.waitForFunction(() => /needs an address/.test(document.querySelector(".toast")?.textContent || ""));
  check(!(await glob("footer")).published, "an unsafe link stops publishing");
  await page.fill('.nav-link-row[data-list="footer"] [data-k="link"]', "page.html?p=about");
  await page.fill("#nav-form [name=copyright]", "© 2026 Disom Baha.");
  await page.click('[data-bc-style="pill"]');
  await page.uncheck("#ws-bc-enabled");
  check((await page.$eval("#ws-bc-preview", (n) => n.dataset.style + (n.classList.contains("is-off") ? ":off" : ""))) === "pill:off", "breadcrumb style and on/off show in the admin preview");
  await page.check("#ws-bc-enabled");
  await page.click("#nav-publish");
  await page.waitForFunction(() => /Published/.test(document.querySelector("#nav-state").textContent), null, { timeout: 8000 }).catch(async () => { throw new Error(`publish: ${await page.textContent("#nav-state")} / ${await page.evaluate(() => [...document.querySelectorAll(".toast")].map((t) => t.textContent).join(" | "))}`); });
  check((await glob("header")).published.links[0].label === "Gift guide" && (await glob("footer")).published.links[0].link === "page.html?p=about", "Publish makes the menu and footer live");
  check(JSON.stringify((await glob("header")).published.breadcrumbs) === '{"style":"pill"}', "Publish makes the breadcrumb style live");

  // ── Visitors ──
  const all = await tables();
  const doc = (k) => ({ doc: all.cms_globals.find((r) => r.key === k).published, version: 1 });
  live.globals = { theme: doc("theme"), header: doc("header"), footer: doc("footer") };
  const visitor = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await fakeRest(visitor);
  const v = await visitor.newPage();
  watch(v);
  for (const p of ["index.html", "journal.html", "page.html?p=x"]) {
    await v.goto(`${base}/${p}`);
    await v.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--color-primary").trim() === "#5a2d82");
  }
  check(true, "visitors get the published theme on every page, including builder pages");
  check(await v.evaluate(() => document.documentElement.dataset.glass === "30" && /blur/.test(getComputedStyle(document.querySelector(".site-header")).backdropFilter)), "visitors get the published glass effect");
  await v.goto(`${base}/index.html`);
  await v.waitForSelector(".primary-nav a[data-cms-nav]");
  check((await v.textContent(".announcement")).includes("Free delivery this week"), "visitors see the announcement");
  const footer = await v.$$eval(".footer-links a", (l) => l.map((a) => a.textContent));
  check(footer[0] === "About us" && footer.some((t) => /WhatsApp/.test(t)), "custom footer links replace the old ones and the WhatsApp link stays");
  check((await v.textContent(".site-footer > small")) === "© 2026 Disom Baha.", "the copyright line changes");
  await v.goto(`${base}/journal.html`);
  await v.waitForFunction(() => document.documentElement.dataset.crumbs === "pill" && !document.querySelector("[data-breadcrumbs]").hidden);
  check(await v.$eval('[data-breadcrumbs] [aria-current="page"]', (e) => getComputedStyle(e).borderRadius === "999px"), "visitors see the Filled / Pill breadcrumbs");
  await visitor.close();

  // ── History ──
  await page.evaluate((n) => { const l = document.querySelector(`.sidebar-nav a[data-nav="${n}"]`); l.closest("details")?.setAttribute("open", ""); l.click(); }, "theme");
  await page.click("#theme-history");
  await page.waitForSelector("#globals-versions-dialog[open] [data-g-restore]");
  await page.click("#globals-versions-list [data-g-restore]");
  await page.waitForFunction(() => window.__fakeSupabase.writes.some((w) => w.op === "rpc:restore" && w.key === "theme"));
  check(true, "an earlier theme can be made live again");

  // ── Pages screen saves through the versioned drafts ──
  await page.evaluate(() => { const l = document.querySelector('.sidebar-nav a[data-nav="pages"]'); l.closest("details").open = true; l.click(); });
  await page.waitForSelector('#pages-groups [name="footer_tagline"]');
  await page.fill('#pages-groups [name="footer_tagline"]', "Grown with *love*.");
  await page.click("#pages-form button[type=submit]");
  await page.waitForFunction(() => /Saved/.test(document.querySelector("#pages-status").textContent));
  const t2 = await tables();
  const overlay = t2.cms_pages.find((p) => p.kind === "overlay" && p.target_path === "index.html");
  check(overlay?.published?.sections.some((n) => n.props.target === "c:footer_tagline" && n.props.value === "Grown with *love*."), "a Pages screen save becomes a published page version");
  check(t2.site_settings.find((r) => r.key === "footer_tagline").value === "Grown with *love*.", "and the website text changes as before");
  check(t2.cms_versions.some((x) => x.entity === "page" && x.entity_id === overlay.id), "so it appears in the Visual Editor's History");

  check(errors.length === 0, `no script errors${errors.length ? `: ${[...new Set(errors)].join(" | ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} SITE-WIDE SETTINGS CHECKS PASSED`);
})().catch((error) => { console.error(error.message); process.exit(1); });
