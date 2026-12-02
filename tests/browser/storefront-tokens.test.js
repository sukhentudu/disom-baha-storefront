// Storefront design tokens.
// 1. styles.css has no hard-coded colours outside its :root token block.
// 2. Changing a brand token really changes the page (the tokens are wired in).
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/storefront-tokens.test.js http://localhost:8765
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

const css = fs.readFileSync(path.join(__dirname, "..", "..", "styles.css"), "utf8");
const rootEnd = css.indexOf("}", css.indexOf(":root")) + 1;
// The dark-mode token block (:root[data-theme="dark"]) is a token block too.
const darkStart = css.indexOf(':root[data-theme="dark"]');
const body = darkStart > 0 ? css.slice(rootEnd, darkStart) + css.slice(css.indexOf("}", darkStart) + 1) : css.slice(rootEnd);
check(darkStart > 0 && (css.slice(darkStart, css.indexOf("}", darkStart)).match(/--color-[a-z-]+:/g) || []).length >= 20, "styles.css has a dark-mode token block with every role");
const literals = body.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g) || [];
check(literals.length === 0, `no hard-coded colours outside :root in styles.css${literals.length ? ` (found ${literals.slice(0, 5).join(", ")})` : ""}`);
const roles = ["--color-primary", "--color-on-primary", "--color-text", "--color-bg", "--color-surface", "--color-surface-alt", "--color-accent", "--color-border", "--color-text-muted"];
check(roles.every((r) => new RegExp(`${r}:`).test(css.slice(0, rootEnd))), "brand role tokens are defined");

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/index.html`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const snapshot = () => page.evaluate(() => [...document.querySelectorAll("*")].map((el) => {
    const cs = getComputedStyle(el);
    return `${cs.color}|${cs.backgroundColor}|${cs.borderTopColor}`;
  }));
  const before = await snapshot();
  const swap = async (token, value) => {
    await page.evaluate(([t, v]) => document.documentElement.style.setProperty(t, v), [token, value]);
    const after = await snapshot();
    await page.evaluate((t) => document.documentElement.style.removeProperty(t), token);
    return after.filter((v, i) => v !== before[i]).length;
  };
  for (const [token, label] of [["--color-primary", "primary green"], ["--color-text", "text colour"], ["--color-bg", "page background"], ["--color-accent", "accent"]]) {
    const changed = await swap(token, "rgb(200, 0, 120)");
    check(changed > 0, `changing ${token} (${label}) changes ${changed} elements on the homepage`);
  }
  check((await snapshot()).every((v, i) => v === before[i]), "removing the override restores the original look exactly");
  check(errors.length === 0, "no script errors");
  await browser.close();
  console.log(`ALL ${passed} STOREFRONT TOKEN CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
