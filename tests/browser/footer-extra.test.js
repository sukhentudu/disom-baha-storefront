// Footer extra row: address, "Talk to us" phone, Google rating badge (from
// Admin → Content settings) and the Help column, added below the existing footer.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/footer-extra.test.js http://localhost:8765
const { chromium } = require("playwright");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}
const settingsWith = [
  { key: "contact_address", value: "Main Road, Bolpur, West Bengal 731204" },
  { key: "contact_phone", value: "+91 98765 43210" },
  { key: "google_rating", value: "4.1" },
  { key: "google_review_count", value: "834" },
  { key: "google_reviews_url", value: "https://g.page/r/example" }
];

async function open(browser, settings, file = "index.html") {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route("**/rest/v1/**", (route) => route.fulfill({ contentType: "application/json", body: route.request().url().includes("site_settings") ? JSON.stringify(settings) : "[]" }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/${file}`, { waitUntil: "networkidle" });
  await page.waitForSelector(".site-footer .footer-extra");
  return { page, errors, context };
}

(async () => {
  const browser = await chromium.launch();
  const { page, errors } = await open(browser, settingsWith);
  const extra = await page.textContent(".footer-extra");
  check(extra.includes("Main Road, Bolpur") && extra.includes("Talk to us") && await page.getAttribute(".footer-extra a[href^='tel:']", "href") === "tel:+919876543210", "address and Talk to us phone are shown");
  check((await page.textContent(".google-badge")).includes("4.1 rating from 834 reviews") && await page.getAttribute(".google-badge", "href") === "https://g.page/r/example", "the Google badge shows the rating and opens the reviews link");
  const width = await page.$eval(".g-stars", (s) => s.style.getPropertyValue("--rating"));
  check(width === "82.0%", "the stars are filled to the rating");
  const help = await page.$$eval(".footer-help a", (l) => l.map((a) => a.getAttribute("href")));
  check(help.join() === "about.html,shop.html,journal.html,contact.html,credits.html,help.html,track.html,shipping.html,policies.html#returns,refunds.html,policies.html,privacy.html,terms.html", "the Help column links to about, policies, tracking, shipping, returns, refunds, privacy, terms, help and contact");
  check(await page.$$eval(".footer-help .footer-col h2", (h) => h.map((x) => x.textContent).join()) === "Company,Help,Shipping & Returns,Legal", "the links sit in four labelled columns");
  check(await page.$eval(".site-footer > .footer-links", (l) => getComputedStyle(l).display) === "none" && await page.$(".footer-brand-col .brand-logo") && await page.$(".footer-brand-col .footer-contact") && await page.$(".site-footer > small"), "one layout: logo and contacts in the first column, the old link row folded in, copyright kept");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  const empty = await open(browser, [], "shop.html");
  check(!(await empty.page.$(".google-badge")) && !(await empty.page.$(".footer-line")) && (await empty.page.$$(".footer-help a")).length === 13, "with nothing set only the Help column shows (no made-up rating)");
  check(await empty.page.getAttribute('.primary-nav a[href="shop.html"]', "aria-current") === "page" && await empty.page.$eval(".favourites-count", (c) => getComputedStyle(c).display) === "none", "header: the current page is marked and an empty favourites badge stays hidden");
  await empty.page.mouse.wheel(0, 400);
  await empty.page.waitForFunction(() => document.querySelector(".site-header").classList.contains("is-scrolled"));
  check(true, "header: a soft shadow appears once the page scrolls");
  const bad = await open(browser, [{ key: "google_rating", value: "4.5" }]);
  check(!(await bad.page.$(".google-badge")), "the badge needs a review count too");
  check(await (await open(browser, [], "policies.html")).page.$("#returns"), "Return Policy has its own anchor");
  const priv = await open(browser, [], "privacy.html");
  check((await priv.page.textContent("h1")).includes("Privacy") && (await priv.page.$$(".policy-card")).length === 10 && priv.errors.length === 0, "the Privacy Policy page loads with its sections");
  const terms = await open(browser, [], "terms.html");
  check((await terms.page.textContent("h1")).includes("Terms") && (await terms.page.$$(".policy-card")).length === 12 && terms.errors.length === 0, "the Terms & Conditions page loads with its sections");
  const refunds = await open(browser, [], "refunds.html");
  check((await refunds.page.textContent("h1")).includes("Refund") && (await refunds.page.$$(".policy-card")).length === 7 && refunds.errors.length === 0, "the Refund & Cancellation page loads with its sections");
  const ship = await open(browser, [], "shipping.html");
  check((await ship.page.textContent("h1")).includes("Shipping") && (await ship.page.$$(".policy-card")).length === 9 && ship.errors.length === 0, "the Shipping Policy page loads with its sections");
  const contact = await open(browser, [...settingsWith, { key: "contact_email", value: "hello@example.com" }], "contact.html");
  const details = await contact.page.textContent("[data-contact-details]");
  check(details.includes("Main Road, Bolpur") && details.includes("+91 98765 43210") && details.includes("hello@example.com") && await contact.page.$("#contact-form") && contact.errors.length === 0, "Contact Us shows WhatsApp, the saved phone, email, address and the message form");
  const bare = await open(browser, [], "contact.html");
  check(await bare.page.$eval("[data-contact-details]", (s) => s.hidden) && await bare.page.$("[data-whatsapp]"), "with no details saved Contact Us shows only WhatsApp and the form");
  await browser.close();
  console.log(`ALL ${passed} FOOTER CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
