// The WordPress block editor (admin/gutenberg.html): loads a page's WordPress
// blocks, adds a block, saves each top-level block as a "wp-block" section,
// publishes, and the live page shows the blocks with unsafe HTML removed.
// Loads the editor from the CDN (needs internet). Uses fake-supabase.js.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/gutenberg.test.js http://localhost:8765
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}
const P = "<!-- wp:paragraph -->\\n<p>Hello <strong>plants</strong></p>\\n<!-- /wp:paragraph -->";

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  const seed = `(() => { const F = window.__fakeSupabase; F.rpcs = F.rpcs || {};
    F.rpcs.my_admin_role = () => ({ data: "owner", error: null });
    F.rpcs.cms_publish_page = (a) => { F.published = a; return { data: { version: 1 }, error: null }; };
    F.session = { user: { id: "11111111-1111-1111-1111-111111111111", email: "admin@example.com" }, aal: "aal1" };
    F.tables.cms_pages = [{ id: "p1", slug: "our-story", title: "Our story", status: "draft", revision: 0, kind: "page",
      draft: { v: 1, sections: [{ type: "hero", id: "h1", v: 1, props: {} }, { type: "wp-block", id: "w1", v: 1, props: { html: "${P}" } }] } }];
  })();`;
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (r) => r.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/gutenberg\.html/, async (r) => { const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()).replace(/(supabase\.js") integrity="[^"]+"/, "$1") }); });
  await page.goto(`${base}/admin/gutenberg.html?id=p1`);
  await page.waitForSelector(".block-editor-block-list__layout p", { timeout: 60000 });
  check((await page.textContent(".block-editor-block-list__layout")).includes("Hello plants"), "the WordPress editor opens with the page's blocks");
  check((await page.textContent("#gb-note")).includes("1 section made in the normal builder"), "sections from the normal builder are kept and explained");

  // Add a heading with the slash command.
  await page.click(".block-editor-block-list__layout p");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/heading");
  await page.waitForSelector(".components-autocomplete__result", { timeout: 15000 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("Grown with care");
  await page.waitForFunction(() => /wp:heading/.test(document.querySelector("#gb-content").value), null, { timeout: 15000 });
  check(true, "a heading block can be added with the slash command");

  await page.keyboard.press("Enter");
  await page.keyboard.type("/image");
  await page.waitForSelector(".components-autocomplete__result");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".block-editor-media-placeholder");
  const buttons = await page.$$eval(".block-editor-media-placeholder button", (b) => b.filter((x) => !x.hidden).map((x) => x.textContent.trim()));
  check(buttons.includes("Upload") && !buttons.includes("Media Library"), "the image block offers Upload (the WordPress-only Media Library is hidden)");
  await page.click("#gb-save");
  await page.waitForFunction(() => /Draft saved/.test(document.querySelector("#gb-status").textContent));
  const doc = await page.evaluate(() => window.__fakeSupabase.tables.cms_pages[0].draft);
  check(doc.sections.length === 4 && doc.sections[0].type === "hero" && doc.sections.slice(1).every((s) => s.type === "wp-block") && doc.sections[2].props.html.includes("Grown with care") && doc.sections[3].props.html.includes("wp:image"), "each block is saved as its own section, after the builder's sections");

  await page.click("#gb-publish");
  await page.waitForFunction(() => /Published/.test(document.querySelector("#gb-status").textContent));
  check(await page.evaluate(() => window.__fakeSupabase.published?.p_id) === "p1" && await page.isVisible("#gb-view"), "Publish uses the normal publish and links to the page");
  check(await page.evaluate(() => window.gutenbergPage.splitBlocks('<!-- wp:columns --><div><!-- wp:column --><p>a</p><!-- /wp:column --></div><!-- /wp:columns --><!-- wp:separator /--><p>loose</p>').length) === 3, "nested blocks stay together; single and loose content split correctly");
  check(errors.length === 0, `no script errors in the editor${errors.length ? `: ${errors.join("; ")}` : ""}`);

  // The live page: WordPress styles load and unsafe HTML is removed.
  const site = await browser.newContext();
  const evil = '<!-- wp:paragraph --><p onclick="alert(1)">Safe <a href="javascript:alert(1)">link</a><img src="x" onerror="alert(1)"></p><!-- /wp:paragraph --><script>alert(1)</script><iframe src="https://evil.example"></iframe>';
  await site.route("**/rest/v1/**", (r) => r.fulfill({ contentType: "application/json", body: r.request().url().includes("cms_get_page") || r.request().url().includes("cms_pages")
    ? JSON.stringify({ id: "p1", slug: "our-story", title: "Our story", doc: { v: 1, sections: [{ type: "wp-block", id: "w1", v: 1, props: { html: evil } }] } }) : "[]" }));
  const v = await site.newPage();
  v.on("pageerror", (e) => errors.push(e.message));
  let alerted = false; v.on("dialog", (d) => { alerted = true; d.dismiss(); });
  await v.goto(`${base}/page.html?p=our-story`, { waitUntil: "networkidle" });
  await v.waitForSelector(".cms-wp", { timeout: 15000 });
  const html = await v.$eval(".cms-wp", (e) => e.innerHTML);
  check(html.includes("Safe") && !/onclick|onerror|javascript:|<script|<iframe/i.test(html) && !alerted, "the live page shows the blocks with scripts, frames and event handlers removed");
  check(await v.$("#wp-block-styles") !== null, "WordPress block styles load on pages that use WordPress blocks");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} WORDPRESS EDITOR CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
