// Staff roles in the admin: a packer and a support person see only their
// screens; owners add and remove staff on the Team screen. Uses fake-supabase.js
// (the database rules themselves are tested in supabase/tests/staff_roles_test.sql).
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/staff-roles.test.js http://localhost:8765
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

async function signIn(browser, role, errors) {
  const seed = `(() => { const F = window.__fakeSupabase; F.tables.staff_users = []; F.rpcs = F.rpcs || {};
    F.rpcs.my_admin_role = () => ({ data: ${JSON.stringify(role)}, error: null });
    F.rpcs.add_staff_by_email = (a) => { F.tables.staff_users.push({ user_id: "u-" + F.tables.staff_users.length, email: a.p_email, role: a.p_role, created_at: new Date().toISOString() }); return { data: null, error: null }; };
    F.tables.orders = [{ id: "o1", reference: "DBH-1", customer_name: "Asha", phone: "+91 98765 11111", phone_digits: "919876511111", email: "", address: "1 Rd", city: "Bolpur", state: "WB", pincode: "731204", items: [], subtotal: 199, status: "paid", payment_status: "paid", payment_preference: "", created_at: "2026-12-01T00:00:00Z", tracking: "", admin_note: "" }];
  })();`;
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${role}: ${e.message}`));
  page.on("dialog", (d) => d.accept());
  await page.addInitScript(() => { try { localStorage.setItem("disom-admin-mode", "all"); } catch {} });
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  return page;
}
const visibleFamilies = (page) => page.$$eval("a.fam-link", (as) => as.filter((a) => !a.hidden).map((a) => [a.dataset.family, a.getAttribute("href")]));
const visibleTabs = (page) => page.$$eval("#screen-tabs a", (t) => t.filter((x) => !x.hidden).map((x) => x.dataset.tab).join());
const visibleNav = (page) => page.$$eval(".sidebar-nav:not(.simple-nav) [data-nav]", (l) => l.filter((a) => !a.hidden && a.offsetParent !== null || (!a.hidden && a.closest("details") && !a.closest("details").hidden)).map((a) => a.dataset.nav));

(async () => {
  const browser = await chromium.launch();
  const errors = [];

  const packer = await signIn(browser, "packer", errors);
  await packer.waitForSelector("#app-view:not([hidden])");
  await packer.waitForFunction(() => location.hash === "#orders");
  check(await packer.evaluate(() => document.body.classList.contains("role-packer")), "a packer lands on Orders");
  const pNav = await visibleNav(packer);
  check(pNav.includes("orders") && pNav.includes("inventory") && !pNav.includes("products") && !pNav.includes("team") && !pNav.includes("messages"), "a packer's menu shows only orders and stock");
  check(JSON.stringify(await visibleFamilies(packer)) === JSON.stringify([["stock", "#inventory"], ["users", "#security"]]), "packer: Stock → Inventory and Users & Security → Security only");
  await packer.evaluate(() => { location.hash = "#security"; });
  await packer.waitForSelector('[data-section="security"]:not([hidden])');
  check(await visibleTabs(packer) === "security", "packer: only the Security tab");
  await packer.evaluate(() => { location.hash = "#inventory"; });
  await packer.waitForSelector('[data-section="inventory"]:not([hidden])');
  check(await visibleTabs(packer) === "inventory", "packer: only the Inventory tab under Stock");
  await packer.evaluate(() => { location.hash = "#team"; });
  await packer.waitForFunction(() => location.hash === "#orders");
  check(true, "a packer cannot open owner screens");
  await packer.click('#orders-table [data-order="o1"] td:nth-child(2)');
  await packer.waitForSelector("#order-dialog[open]");
  check(!(await packer.isVisible("#order-delete")) && await packer.isVisible('[data-wa-update="shipped"]'), "packers can send updates but not delete orders");

  const support = await signIn(browser, "support", errors);
  await support.waitForFunction(() => location.hash === "#messages");
  const sNav = await visibleNav(support);
  check(sNav.includes("messages") && sNav.includes("chat") && sNav.includes("reviews") && !sNav.includes("inventory") && !sNav.includes("products"), "support sees messages, chat, reviews and orders only");

  check(JSON.stringify(await visibleFamilies(support)) === JSON.stringify([["inbox", "#messages"], ["users", "#security"]]), "support: Inbox → Messages and Users & Security → Security only");
  check(await visibleTabs(support) === "messages,chat", "support: Inbox tabs are Messages and Live Chat (no Customer Inquiries)");

  const nobody = await signIn(browser, null, errors);
  await nobody.waitForSelector("#denied-view:not([hidden])");
  check(true, "an account with no role is turned away");

  const owner = await signIn(browser, "owner", errors);
  await owner.waitForSelector("#app-view:not([hidden])");
  const oFam = await visibleFamilies(owner);
  check(oFam.length === 14 && JSON.stringify(oFam.find((f) => f[0] === "inbox")) === JSON.stringify(["inbox", "#inquiries"]), "owner: all 14 family links, Inbox opens Customer Inquiries");
  await owner.evaluate(() => { location.hash = "#team"; });
  await owner.waitForSelector("#staff-add");
  await owner.fill("#staff-add [name=email]", "packer@example.com");
  await owner.selectOption("#staff-add [name=role]", "packer");
  await owner.click("#staff-add button");
  await owner.waitForFunction(() => /packer@example.com/.test(document.querySelector("#staff-list").textContent));
  check((await owner.textContent("#staff-list")).includes("Packer"), "owners add staff with a role");
  await owner.click("[data-remove-staff]");
  await owner.waitForFunction(() => /No staff yet/.test(document.querySelector("#staff-list").textContent));
  check(true, "owners remove staff");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} STAFF ROLES CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
