// Product page photo gallery: the main photo plus the extra photos from
// product_images, with arrows, thumbnails and the photo count.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/product-gallery.test.js http://localhost:8765
const { chromium } = require("playwright");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route("https://img.example.com/**", (r) => r.fulfill({ contentType: "image/png", body: PNG }));
  await ctx.route("**/rest/v1/**", (r) => r.fulfill({ contentType: "application/json", body: r.request().url().includes("product_images") && r.request().url().includes("product_id=eq.snake")
    ? JSON.stringify([{ url: "https://img.example.com/a.png", alt: "Side view" }, { url: "https://img.example.com/b.png", alt: "" }]) : "[]" }));
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/product.html?product=snake`, { waitUntil: "networkidle" });
  await page.waitForSelector("#gallery-thumbs:not([hidden])");
  check(await page.$$eval(".gallery-thumb", (t) => t.length) === 3 && await page.textContent("#gallery-count") === "01 / 03", "the main photo and the extra photos show as thumbnails, 01 / 03");
  await page.click(".gallery-next");
  check(await page.getAttribute("#product-main-image", "src") === "https://img.example.com/a.png" && await page.textContent("#gallery-count") === "02 / 03", "the next arrow shows the second photo");
  await page.click('.gallery-thumb[data-photo="2"]');
  check(await page.getAttribute("#product-main-image", "src") === "https://img.example.com/b.png", "clicking a thumbnail shows that photo");
  await page.click(".gallery-next");
  check(await page.textContent("#gallery-count") === "01 / 03", "the arrows wrap around");
  await page.hover("#product-main-image");
  check(await page.$eval(".detail-image-wrap", (w) => w.classList.contains("is-zooming")), "hovering the photo zooms in");
  await page.click("#product-main-image");
  check(await page.isVisible(".zoom-viewer"), "clicking the photo opens the full-screen zoom");
  await page.click(".zoom-next");
  check(await page.getAttribute(".zoom-viewer img", "src") === "https://img.example.com/a.png" && await page.textContent(".zoom-count") === "02 / 03", "the zoom view's next arrow shows the next photo");
  check(await page.$$eval(".zoom-thumbs .gallery-thumb", (t) => t.length) === 3, "the zoom view shows a thumbnail strip");
  await page.click('.zoom-thumbs [data-photo="2"]');
  check(await page.getAttribute(".zoom-viewer img", "src") === "https://img.example.com/b.png" && await page.getAttribute('.zoom-thumbs [data-photo="2"]', "aria-current") === "true", "clicking a zoom thumbnail shows that photo");
  await page.mouse.click(640, 450);
  check(await page.$eval(".zoom-viewer", (v) => v.classList.contains("is-zoomed")), "clicking in the zoom view zooms in");
  await page.keyboard.press("Escape");
  check(await page.isHidden(".zoom-viewer"), "Esc closes the zoom view");
  await page.goto(`${base}/product.html?product=monstera`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  check(await page.isHidden("#gallery-thumbs") && await page.isHidden(".gallery-next"), "a plant with one photo shows no arrows or thumbnails");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} PRODUCT GALLERY CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
