// Chat box: customers type a message and Send opens WhatsApp with it filled in
// (wa.me/<shop number>?text=…). Google sign-in is not used. The number comes
// from Admin → Content settings.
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
    await page.waitForSelector(".chat-panel:not([hidden]) .chat-wa-form");

    check(!(await page.$(".chat-panel .chat-google")) && !(await page.textContent(".chat-panel")).includes("Google"), `${label}: no Google sign-in in the chat box`);
    check(await page.evaluate(() => document.activeElement?.id === "chat-wa-input"), `${label}: the message box is focused when the chat opens`);
    const opened = [];
    await page.exposeFunction("__recordOpen", (url) => opened.push(url));
    await page.evaluate(() => { window.open = (url) => { window.__recordOpen(url); return null; }; });
    await page.click(".chat-wa-form .chat-send");
    check(opened.length === 0, `${label}: an empty message does not open WhatsApp`);
    await page.fill("#chat-wa-input", "Hi! Is the Snake Plant in stock? & price?");
    await page.click(".chat-wa-form .chat-send");
    await page.waitForTimeout(100);
    check(opened[0] === "https://wa.me/919876543210?text=" + encodeURIComponent("Hi! Is the Snake Plant in stock? & price?"), `${label}: Send opens WhatsApp to the shop's number with the typed message`);
    check(await page.inputValue("#chat-wa-input") === "", `${label}: the message box is cleared after sending`);
    await page.fill("#chat-wa-input", "Second line");
    await page.press("#chat-wa-input", "Enter");
    await page.waitForTimeout(100);
    check(opened[1]?.endsWith("?text=Second%20line"), `${label}: Enter sends too`);
    check((await page.textContent(".chat-intro")).includes("WhatsApp"), `${label}: the box says the message is sent on WhatsApp`);
    check(authCalls.length === 0, `${label}: no sign-in request is made`);
    check(errors.length === 0, `${label}: no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
    await context.close();
  }
  await browser.close();
  console.log(`ALL ${passed} CHAT WHATSAPP CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
