// Browser test for two-step login in the admin panel (CMS Phase 2.2).
// Uses tests/browser/fake-supabase.js instead of the real Supabase library, so
// it never touches the live project.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/admin-mfa.test.js http://localhost:8765
//
// Needs Playwright (require('playwright')).
const { chromium, devices } = require("playwright");
const fs = require("fs");
const path = require("path");

const base = (process.argv[2] || "http://localhost:8765").replace(/\/$/, "");
const fake = fs.readFileSync(path.join(__dirname, "fake-supabase.js"), "utf8");
const shots = process.argv[3] || "";
let passed = 0;
function check(cond, what) {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed += 1;
  console.log(`  ok - ${what}`);
}

async function preparePage(context) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("dialog", (d) => d.accept());
  // Serve the fake library in place of the CDN copy; drop the integrity hash
  // from the admin page so the browser accepts the substitute.
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: fake }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const html = (await response.text()).replace(/ integrity="[^"]+"/, "");
    route.fulfill({ response, body: html });
  });
  return { page, errors };
}

const visible = (page, selector) => page.locator(selector).isVisible();

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const { page, errors } = await preparePage(context);

  await page.goto(`${base}/admin/`);
  await page.waitForSelector("#login-view:not([hidden])");
  check(true, "login screen shows when signed out");

  // Wrong password.
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "wrong password");
  await page.click("#login-form button[type=submit]");
  await page.waitForFunction(() => document.querySelector("#login-form .form-status").textContent.length > 0);
  check(await page.textContent("#login-form .form-status") === "That email and password don't match.", "wrong password is refused");

  // Password only (two-step login not set up yet): straight into the app, as before.
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  check(!(await visible(page, "#mfa-view")), "without two-step login the admin goes straight in");

  // Security & Profile screen.
  // Settings → Users & Security → Security tab (menu families, step 3).
  await page.click('details.nav-grp:has(a[data-family="users"]) > summary');
  await page.click('a.fam-link[data-family="users"]');
  await page.click('#screen-tabs a[data-tab="security"]');
  await page.waitForSelector('[data-section="security"]:not([hidden])');
  await page.waitForFunction(() => document.querySelector("#mfa-badge").textContent.trim() === "Off");
  check(await visible(page, "#mfa-start"), "security screen shows two-step login as off with a set-up button");
  check((await page.textContent("#security-account")).includes("admin@example.com"), "security screen shows the signed-in email");
  check((await page.textContent("#security-account")).includes("Password only"), "security screen shows this session is password only");
  if (shots) await page.screenshot({ path: `${shots}/security-off.png`, fullPage: true });

  // Set up: QR + key appear, a wrong code is refused, the right one turns it on.
  await page.click("#mfa-start");
  await page.waitForSelector("#mfa-enroll:not([hidden])");
  check((await page.getAttribute("#mfa-qr", "src")).startsWith("data:image/svg+xml"), "setup shows the QR code");
  check(await page.textContent("#mfa-secret") === "JBSWY3DPEHPK3PXP", "setup shows the manual key");
  if (shots) await page.screenshot({ path: `${shots}/security-setup.png`, fullPage: true });
  await page.fill("#mfa-enroll [name=code]", "000000");
  await page.click("#mfa-enroll button[type=submit]");
  await page.waitForSelector(".toast, [role=status]", { state: "attached" }).catch(() => {});
  await page.waitForTimeout(300);
  check(await page.evaluate(() => window.__fakeSupabase.factors.every((f) => f.status !== "verified")), "a wrong code does not turn two-step login on");
  await page.fill("#mfa-enroll [name=code]", "123456");
  await page.click("#mfa-enroll button[type=submit]");
  await page.waitForFunction(() => document.querySelector("#mfa-badge").textContent.trim() === "On");
  check(await visible(page, "#mfa-remove") && !(await visible(page, "#mfa-enroll")), "the right code turns two-step login on");
  check((await page.textContent("#security-account")).includes("Password + code"), "the session is upgraded to password + code");
  if (shots) await page.screenshot({ path: `${shots}/security-on.png`, fullPage: true });

  // Sign out, sign in again: the code screen must appear before the app.
  await page.click('[data-section="security"] [data-action="sign-out"]');
  await page.waitForSelector("#login-view:not([hidden])");
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#mfa-view:not([hidden])");
  check(!(await visible(page, "#app-view")), "with two-step login the password alone does not open the admin");
  if (shots) await page.screenshot({ path: `${shots}/mfa-code.png` });
  await page.fill("#mfa-form [name=code]", "111111");
  await page.click("#mfa-form button[type=submit]");
  await page.waitForFunction(() => document.querySelector("#mfa-form .form-status").textContent.length > 0);
  check((await page.textContent("#mfa-form .form-status")).includes("didn't work"), "a wrong code at sign-in is refused with a clear message");
  check(!(await visible(page, "#app-view")), "the admin stays closed after a wrong code");
  await page.fill("#mfa-form [name=code]", "123456");
  await page.click("#mfa-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  check(true, "the right code opens the admin");

  // A page reload in a password-only session must ask for the code again.
  await page.evaluate(() => { window.__fakeSupabase.session.aal = "aal1"; });
  await page.goto(`${base}/admin/#security`);
  // The fake keeps no state across reloads, so re-create a password-only session with a verified factor.
  await page.evaluate(() => {
    const f = window.__fakeSupabase;
    f.factors = [{ id: "factor-9", factor_type: "totp", status: "verified" }];
    f.session = { user: { id: "11111111-1111-1111-1111-111111111111", email: "admin@example.com" }, aal: "aal1" };
    f.listeners.forEach((cb) => cb("SIGNED_IN", f.session));
  });
  await page.waitForSelector("#mfa-view:not([hidden])");
  check(true, "an existing password-only session is sent to the code screen");
  await page.fill("#mfa-form [name=code]", "123456");
  await page.click("#mfa-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");

  // Turn it off again.
  await page.goto(`${base}/admin/#security`);
  await page.evaluate(() => {
    const f = window.__fakeSupabase;
    f.factors = [{ id: "factor-9", factor_type: "totp", status: "verified" }];
    f.session = { user: { id: "11111111-1111-1111-1111-111111111111", email: "admin@example.com" }, aal: "aal2" };
    f.listeners.forEach((cb) => cb("SIGNED_IN", f.session));
  });
  await page.waitForSelector('[data-section="security"]:not([hidden])');
  await page.waitForFunction(() => document.querySelector("#mfa-badge").textContent.trim() === "On");
  await page.click("#mfa-remove");
  await page.waitForFunction(() => document.querySelector("#mfa-badge").textContent.trim() === "Off");
  check(await page.evaluate(() => window.__fakeSupabase.factors.length === 0), "two-step login can be turned off (after confirming)");

  // Sign out everywhere uses the global scope.
  await page.click("#sign-out-everywhere");
  await page.waitForSelector("#login-view:not([hidden])");
  check(await page.evaluate(() => window.__fakeSupabase.calls.includes("signOut:global")), "sign out on all devices signs out every session");

  check(errors.length === 0, `no script errors on the admin page${errors.length ? `: ${errors.join(" | ")}` : ""}`);

  // Phone layout of the code screen and security screen.
  const phone = await browser.newContext({ ...devices["iPhone 13"] });
  const { page: mobile, errors: mobileErrors } = await preparePage(phone);
  await mobile.goto(`${base}/admin/`);
  await mobile.waitForSelector("#login-view:not([hidden])");
  await mobile.evaluate(() => {
    const f = window.__fakeSupabase;
    f.factors = [{ id: "factor-1", factor_type: "totp", status: "verified" }];
    f.session = { user: { id: "11111111-1111-1111-1111-111111111111", email: "admin@example.com" }, aal: "aal1" };
    f.listeners.forEach((cb) => cb("SIGNED_IN", f.session));
  });
  await mobile.waitForSelector("#mfa-view:not([hidden])");
  const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check(!overflow, "code screen fits a phone screen without sideways scrolling");
  if (shots) await mobile.screenshot({ path: `${shots}/mfa-code-phone.png` });
  check(mobileErrors.length === 0, "no script errors on the phone");

  await browser.close();
  console.log(`ALL ${passed} ADMIN MFA BROWSER CHECKS PASSED`);
})().catch((error) => { console.error(error.message); process.exit(1); });
