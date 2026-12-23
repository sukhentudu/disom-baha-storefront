// Chat box: customers are sent to WhatsApp (Google sign-in is not used). The
// chat button opens a panel whose main action is "Chat on WhatsApp" with the
// shop's number from Admin → Content settings.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/chat-whatsapp.test.js http://localhost:8765
const { chromium } = require("playwright");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}
const settings = [{ key: "chat_enabled", value: "true" }, { key: "whatsapp_number", value: "+91 98765 43210" }];

(async () => {
  const browser = await chromium.launch();
  for (const [label, viewport] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
    const context = await browser.newContext({ viewport });
    await context.route("**/rest/v1/**", (route) => route.fulfill({ contentType: "application/json", body: route.request().url().includes("site_settings") ? JSON.stringify(settings) : "[]" }));
    const authCalls = [];
    await context.route("**/auth/v1/**", (route) => { authCalls.push(route.request().url()); route.fulfill({ status: 400, contentType: "application/json", body: "{}" }); });
    // The sign-in library is not needed to reach WhatsApp.
    await context.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${base}/shop.html`, { waitUntil: "networkidle" });
    await page.waitForSelector(".chat-launcher");
    await page.click(".chat-launcher");
    await page.waitForSelector(".chat-panel:not([hidden]) .chat-whatsapp");

    check(!(await page.$(".chat-panel .chat-google")) && !(await page.textContent(".chat-panel")).includes("Google"), `${label}: no Google sign-in in the chat box`);
    const link = await page.$eval(".chat-whatsapp", (a) => ({ href: a.getAttribute("href"), target: a.target, rel: a.rel, text: a.textContent.trim() }));
    check(link.href === "https://wa.me/919876543210" && link.target === "_blank" && link.rel.includes("noopener") && link.text === "Chat on WhatsApp", `${label}: "Chat on WhatsApp" opens wa.me with the shop's number in a new tab`);
    check((await page.textContent(".chat-intro")).includes("WhatsApp") && !(await page.$(".chat-alt")), `${label}: the intro points to WhatsApp, no second WhatsApp link`);
    check(await page.isVisible(".chat-whatsapp") && await page.evaluate(() => document.activeElement?.classList.contains("chat-whatsapp")), `${label}: the WhatsApp button is visible and focused`);
    check(authCalls.length === 0, `${label}: no sign-in request is made`);
    check(errors.length === 0, `${label}: no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
    await context.close();
  }
  await browser.close();
  console.log(`ALL ${passed} CHAT WHATSAPP CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
