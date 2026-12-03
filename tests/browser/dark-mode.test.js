// Browser test for dark mode: the owner's on/off switch (Theme Settings → Dark
// mode), the visitors' sun/moon button, following the device setting, the
// light logo on dark, editors staying light, the Theme Settings preview and
// dark colours, and the admin's own Auto / Light / Dark appearance.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/dark-mode.test.js http://localhost:8765 [screenshot-folder]
const { chromium, devices } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const shots = process.argv[3] || "";
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const seed = `window.__fakeSupabase.tables = { cms_globals: [{ key: "theme", draft: { tokens: {} }, published: null }, { key: "header", draft: {}, published: null }, { key: "footer", draft: {}, published: null }], site_settings: [], products: [] };`;
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}
const errors = [];
const watch = (p) => { p.on("pageerror", (e) => errors.push(`${p.url()}: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(`${p.url()}: ${m.text()}`); }); };

async function visitor(browser, theme, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
  await context.route(/supabase\.co/, (r) => r.fulfill({ contentType: "application/json", body: r.request().url().includes("cms_get_globals") ? JSON.stringify(theme ? { theme: { doc: theme, version: 1 } } : {}) : "[]" }));
  const page = await context.newPage();
  watch(page);
  return { context, page };
}
const mode = (p) => p.evaluate(() => document.documentElement.dataset.theme);
// WCAG contrast of two computed colours.
const contrastOf = (p, sel) => p.$eval(sel, (el) => {
  const rgb = (c) => c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const lum = (c) => { const [r, g, b] = rgb(c); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  let bg = "rgba(0, 0, 0, 0)"; for (let n = el; n && /rgba\(0, 0, 0, 0\)|transparent/.test(bg); n = n.parentElement) bg = getComputedStyle(n).backgroundColor;
  const [a, b] = [lum(getComputedStyle(el).color), lum(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
});

(async () => {
  const browser = await chromium.launch();

  // ── Off (the default): always light, no button, even with an old visitor choice ──
  let v = await visitor(browser, null);
  await v.page.goto(`${base}/index.html`);
  await v.page.evaluate(() => localStorage.setItem("disom-color-mode", "dark"));
  await v.page.reload({ waitUntil: "networkidle" });
  check((await mode(v.page)) === "light" && !(await v.page.$(".theme-toggle")), "with dark mode off the shop stays light and shows no switch");
  await v.context.close();

  // ── On, starting light: the visitor's button ──
  v = await visitor(browser, { darkMode: "toggle" });
  await v.page.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  await v.page.waitForSelector(".theme-toggle");
  check((await mode(v.page)) === "light", "with dark mode on the shop starts light");
  check((await v.page.getAttribute(".theme-toggle", "aria-label")) === "Switch to dark mode", "the switch is labelled for screen readers");
  await v.page.click(".theme-toggle");
  check((await mode(v.page)) === "dark" && (await v.page.getAttribute(".theme-toggle", "aria-pressed")) === "true", "the switch turns dark mode on");
  check(/logo-light/.test(await v.page.getAttribute(".site-header .brand-logo", "src")), "the header uses the light logo on dark");
  await v.page.waitForTimeout(400); // links fade their colour over .2s
  const bg = await v.page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check(bg === "rgb(17, 25, 21)", `the page background is dark (${bg})`);
  for (const sel of [".hero-copy h1, h1", ".primary-nav > a", ".site-footer .footer-links a", ".announcement span"]) {
    const c = await contrastOf(v.page, sel);
    check(c >= 4.5, `readable in dark: ${sel} (${c.toFixed(1)} : 1)`);
  }
  if (shots) await v.page.screenshot({ path: `${shots}/dark-home.png` });
  await v.page.goto(`${base}/product.html?product=snake`, { waitUntil: "networkidle" });
  check((await mode(v.page)) === "dark", "the choice is remembered on the next page");
  await v.page.click(".theme-toggle");
  check((await mode(v.page)) === "light" && !/logo-light/.test(await v.page.getAttribute(".site-header .brand-logo", "src")), "switching back restores light and the normal logo");
  // Editors' frames stay light.
  await v.page.evaluate(() => localStorage.setItem("disom-color-mode", "dark"));
  const frameMode = await v.page.evaluate(() => new Promise((resolve) => { const f = document.createElement("iframe"); f.src = "page.html?builder=1"; f.onload = () => resolve(f.contentDocument.documentElement.dataset.theme); document.body.append(f); }));
  check(frameMode === "light", "pages inside the admin's editors stay light");
  await v.context.close();

  // ── On, following the device ──
  v = await visitor(browser, { darkMode: "system" }, { colorScheme: "dark" });
  await v.page.goto(`${base}/journal.html`, { waitUntil: "networkidle" });
  await v.page.waitForSelector(".theme-toggle");
  check((await mode(v.page)) === "dark", "“follows the device” starts dark on a dark-mode phone or computer");
  await v.context.close();
  v = await visitor(browser, { darkMode: "toggle", darkTokens: { bg: "#000000" } }, { ...devices["iPhone 13"] });
  await v.page.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  await v.page.click(".theme-toggle");
  check(await v.page.evaluate(() => getComputedStyle(document.body).backgroundColor) === "rgb(0, 0, 0)", "the owner's own dark colours apply");
  check(!(await v.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "the switch fits the phone header without sideways scrolling");
  await v.context.close();

  // ── Admin: Theme Settings and appearance ──
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route(/supabase\.co/, (r) => r.fulfill({ contentType: "application/json", body: "[]" }));
  const page = await context.newPage();
  watch(page);
  page.on("dialog", (d) => d.accept());
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  await page.evaluate((n) => { const l = document.querySelector(`.sidebar-nav a[data-nav="${n}"]`); l.closest("details")?.setAttribute("open", ""); l.click(); }, "theme");
  await page.waitForSelector("#theme-form [name=darkMode]");
  check((await page.inputValue("#theme-form [name=darkMode]")) === "off", "Theme Settings shows dark mode as off by default");
  await page.selectOption("#theme-form [name=darkMode]", "toggle");
  await page.waitForSelector('#theme-dark-colours:not([hidden]) input[data-dark-role="bg"]');
  check((await page.inputValue('#theme-dark-colours input[data-dark-role="bg"]')) === "#111915", "the dark colours start from the ready-made dark palette");
  await page.click('[data-preview-mode="dark"]');
  const pframe = () => page.frame({ url: /globals-preview=1/ });
  await page.waitForFunction(() => document.querySelector("#theme-preview").contentDocument?.documentElement.dataset.theme === "dark");
  check(true, "“Preview dark” shows the real homepage in dark");
  await page.$eval('#theme-dark-colours input[data-dark-role="accent"]', (el) => { el.value = "#e0a080"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await pframe().waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--color-accent").trim() === "#e0a080");
  check(true, "changing a dark colour shows in the dark preview");
  if (shots) await page.screenshot({ path: `${shots}/dark-settings.png` });
  await page.click("#theme-publish");
  await page.waitForFunction(() => /Published/.test(document.querySelector("#theme-state").textContent));
  const t = (await page.evaluate(() => window.__fakeSupabase.tables.cms_globals.find((r) => r.key === "theme").published));
  check(t.darkMode === "toggle" && t.darkTokens.accent === "#e0a080" && !("_previewMode" in t), "Publish switches dark mode on for visitors (the preview choice is not saved)");

  await page.click("#user-chip");
  await page.click('[data-appearance="dark"]');
  check((await mode(page)) === "dark" && (await page.evaluate(() => getComputedStyle(document.body).backgroundColor)) !== "rgb(251, 248, 242)", "the admin can be switched to dark");
  await page.reload();
  await page.waitForSelector("#app-view:not([hidden]), #login-view:not([hidden])");
  check((await mode(page)) === "dark", "the admin remembers its appearance");
  await page.click("#user-chip").catch(() => {});
  await page.evaluate(() => document.querySelector('[data-appearance="light"]').click());
  check((await mode(page)) === "light", "and can be forced light");
  await page.evaluate(() => document.querySelector('[data-appearance="auto"]').click());
  check((await mode(page)) === undefined, "Auto follows the computer again");

  check(errors.length === 0, `no script errors${errors.length ? `: ${[...new Set(errors)].join(" | ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} DARK MODE CHECKS PASSED`);
})().catch((error) => { console.error(error.message); process.exit(1); });
