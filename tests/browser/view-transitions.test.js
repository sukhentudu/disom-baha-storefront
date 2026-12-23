// Browser test for cross-document view transitions (styles.css:
// `@view-transition { navigation: auto }`). When a page is navigated away and a
// second navigation replaces the first before it finishes (the Website
// Builder's canvas switching pages quickly, a visitor clicking twice), Chrome
// skips the outgoing page's transition and rejects its `ready` promise with
// "Transition was skipped. Navigation aborted". shared/theme-mode.js must
// handle that rejection so it is not an uncaught page error.
// The test starts the second navigation from inside the outgoing page's
// `pageswap` event, which skips the transition every time.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/view-transitions.test.js http://localhost:8765
const { chromium } = require("playwright");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "no-preference" });
  await context.route(/supabase\.co/, (r) => r.fulfill({ contentType: "application/json", body: "[]" }));
  // A same-origin host page with one frame, like the admin's builder canvas.
  await context.route(/\/__vt-host\.html$/, (r) => r.fulfill({ contentType: "text/html", body: '<!doctype html><title>host</title><iframe id="f" width="900" height="600"></iframe>' }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
  await page.goto(`${base}/__vt-host.html`);

  for (const [label, url] of [["builder canvas (page.html)", "page.html?builder=1&page=a"], ["storefront page (policies.html)", "policies.html"]]) {
    const before = errors.length;
    const sep = url.includes("?") ? "&" : "?";
    await page.evaluate((src) => new Promise((resolve) => { const f = document.getElementById("f"); f.addEventListener("load", resolve, { once: true }); f.src = src; }), `${base}/${url}`);
    const skipped = [];
    for (let i = 1; i <= 3; i++) {
      skipped.push(await page.evaluate(([src, again]) => new Promise((resolve) => {
        const f = document.getElementById("f");
        let hadTransition = false;
        // Second navigation as soon as the outgoing page's transition starts.
        f.contentWindow.addEventListener("pageswap", (e) => { hadTransition = Boolean(e.viewTransition); f.src = again; });
        f.addEventListener("load", function done() {
          if (f.contentWindow.location.href !== again) return;
          f.removeEventListener("load", done);
          resolve(hadTransition);
        });
        f.src = src;
      }), [`${base}/${url}${sep}vt=${i}`, `${base}/${url}${sep}vt=${i}b`]));
    }
    await page.waitForTimeout(400);
    check(skipped.every(Boolean), `${label}: navigating away starts a view transition (so the test exercises one)`);
    const mine = errors.slice(before);
    check(mine.length === 0, `${label}: a transition skipped by a second navigation is not an uncaught error${mine.length ? `: ${[...new Set(mine)].join(" | ")}` : ""}`);
  }

  await browser.close();
  console.log(`ALL ${passed} VIEW TRANSITION CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
