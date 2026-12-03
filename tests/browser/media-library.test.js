// Browser test for Admin → Media Library (unified engine plan, phase 6):
// upload with resize and WebP conversion in the browser, folders, search, alt
// text, "where it's used" before delete, listing older uploads, and the image
// picker in the Website Builder. Uses fake-supabase.js (in-memory database and
// file store); the database rules are in supabase/tests/media_test.sql.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/media-library.test.js http://localhost:8765 [screenshot-folder]
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const shots = process.argv[3] || "";
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const seed = `window.__fakeSupabase.tables = { site_settings: [], products: [] }; window.__fakeSupabase.files = { "products/old-snake.jpg": { size: 120000, type: "image/jpeg" } };`;
// A 2×2 PNG.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mNk+M9QzwAEjDAGNzEcAAAh5gL/Y4mHNwAAAABJRU5ErkJggg==", "base64");
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await context.route(/supabase\.co\/rest\/v1\//, (route) => route.fulfill({ contentType: "application/json", body: "[]" }));
  await context.route(/example\.supabase\.co\/storage/, (route) => route.fulfill({ contentType: "image/png", body: png }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const dialogs = [];
  page.on("dialog", (d) => { dialogs.push(d.message()); d.accept(); });
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  const media = () => page.evaluate(() => window.__fakeSupabase.tables.cms_media || []);
  const writes = () => page.evaluate(() => window.__fakeSupabase.writes);

  check(await page.$('.sidebar-nav a[data-nav="media"]'), "Media Library is a working menu item");
  await page.evaluate((n) => { const l = document.querySelector(`.sidebar-nav a[data-nav="${n}"]`); l.closest("details")?.setAttribute("open", ""); l.click(); }, "media");
  await page.waitForSelector("#media-grid .empty");
  check(true, "an empty library explains what to do");

  // ── Resize and WebP before upload ──
  await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 3000; c.height = 1500;
    const g = c.getContext("2d"); g.fillStyle = "#2f6b3c"; g.fillRect(0, 0, 3000, 1500); g.fillStyle = "#e9eadf"; g.fillRect(400, 300, 900, 600);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    await window.DisomMedia.upload(new File([blob], "big-monstera-photo.png", { type: "image/png" }), "pages");
  });
  let rows = await media();
  check(rows.length === 1 && rows[0].width === 2000 && rows[0].height === 1000, "a 3000 px image is made 2000 px wide before upload");
  check(rows[0].mime === "image/webp" && /\.webp$/.test(rows[0].path) && (await writes()).some((w) => w.op === "upload" && w.type === "image/webp"), "and converted to WebP");
  check(rows[0].alt === "big monstera photo" && rows[0].folder === "pages", "the file name becomes a first description; the folder is kept");

  // ── Upload through the screen ──
  await page.setInputFiles("#media-upload", { name: "fern.png", mimeType: "image/png", buffer: png });
  await page.waitForFunction(() => document.querySelectorAll("#media-grid .media-card").length === 2);
  check(true, "uploading from the screen adds the image to the grid");
  // Every admin upload goes to the library (e.g. a product photo).
  await page.evaluate(async (b64) => { const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); await uploadImage(new File([bytes], "pot.png", { type: "image/png" }), "products"); }, png.toString("base64"));
  check((await media()).some((r) => r.folder === "products"), "uploads from other screens are listed too");
  await page.evaluate(() => window.DisomMedia.reload());

  // ── Folder filter and search ──
  await page.selectOption("#media-folder", "pages");
  check((await page.$$eval("#media-grid .media-card", (c) => c.length)) === 1, "the folder filter narrows the grid");
  await page.selectOption("#media-folder", "");
  await page.fill("#media-search", "fern");
  check((await page.$$eval("#media-grid .media-card", (c) => c.length)) === 1, "search finds images by description");
  await page.fill("#media-search", "");

  // ── Details: alt text, usage, delete ──
  rows = await media();
  const big = rows.find((r) => r.width === 2000);
  await page.evaluate((url) => { window.__fakeSupabase.tables.site_settings.push({ id: "s1", key: "hero_image", value: url }); }, big.url);
  await page.click(`#media-grid [data-media="${big.id}"]`);
  await page.waitForSelector("#media-dialog[open]");
  await page.waitForFunction(() => /Used in 1 place/.test(document.querySelector("#media-where").textContent));
  check((await page.textContent("#media-where")).includes("hero_image"), "details show where the image is used");
  check((await page.inputValue("#media-url")) === big.url, "and its address to copy");
  await page.fill("#media-form [name=alt]", "Monstera leaves on a green wall");
  await page.click("#media-form button[type=submit]");
  await page.waitForFunction(() => !document.querySelector("#media-dialog").open);
  check((await media()).find((r) => r.id === big.id).alt === "Monstera leaves on a green wall", "alt text is saved");
  if (shots) await page.screenshot({ path: `${shots}/media.png` });
  await page.click(`#media-grid [data-media="${big.id}"]`);
  await page.waitForFunction(() => !document.querySelector("#media-delete").disabled);
  dialogs.length = 0;
  await page.click("#media-delete");
  await page.waitForFunction((id) => !window.__fakeSupabase.tables.cms_media.some((r) => r.id === id), big.id);
  check(dialogs.some((m) => /used in 1 place/.test(m)), "deleting a used image warns first");
  check((await writes()).some((w) => w.op === "remove" && w.paths[0] === big.path), "delete removes the file from storage");

  // ── Older uploads ──
  await page.click("#media-import");
  await page.waitForFunction(() => window.__fakeSupabase.tables.cms_media.some((r) => r.path === "products/old-snake.jpg"));
  check(true, "“Find older uploads” lists images uploaded before the library");
  await page.click("#media-import");
  await page.waitForTimeout(300);
  check((await media()).filter((r) => r.path === "products/old-snake.jpg").length === 1, "running it again adds nothing twice");

  // ── Picker in the Website Builder ──
  await page.evaluate((n) => { const l = document.querySelector(`.sidebar-nav a[data-nav="${n}"]`); l.closest("details")?.setAttribute("open", ""); l.click(); }, "builder");
  await page.click("#page-new");
  await page.fill("#page-new-form [name=title]", "Gallery");
  await page.selectOption("#page-new-form [name=template]", "about");
  await page.click("#page-new-form button[type=submit]");
  await page.waitForSelector("#builder-workspace:not([hidden])");
  await page.waitForSelector('#bw-content [data-media-field="props.image"]');
  await page.click('#bw-content [data-media-field="props.image"]');
  await page.waitForSelector("#media-picker[open] .media-card");
  const pickUrl = await page.$eval("#media-pick-grid .media-card img", (i) => i.getAttribute("src"));
  await page.click("#media-pick-grid .media-card");
  await page.waitForFunction((u) => window.cmsBuilder.state.doc.sections[0].props.image === u, pickUrl);
  check(!(await page.isVisible("#media-picker")), "choosing an image in the picker puts it in the section and closes the picker");

  // Phone.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => { location.hash = "#media"; });
  await page.waitForSelector('[data-section="media"]:not([hidden]) .media-card');
  check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "the library fits a phone without sideways scrolling");

  check(errors.length === 0, `no script errors${errors.length ? `: ${[...new Set(errors)].join(" | ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} MEDIA LIBRARY CHECKS PASSED`);
})().catch((error) => { console.error(error.message); process.exit(1); });
