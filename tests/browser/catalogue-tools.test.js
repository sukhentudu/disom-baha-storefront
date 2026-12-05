// Catalogue tools: Product Variants, Inventory (levels, adjust), Stock
// Adjustments, Suppliers and Inventory Reports. Uses fake-supabase.js, with a
// stand-in for the adjust_stock() database function.
//
//   python3 -m http.server 8765 &        # from the repository root
//   node tests/browser/catalogue-tools.test.js http://localhost:8765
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
const recent = new Date(Date.now() - 2 * 86400000).toISOString();
const products = [
  { id: "tulsi", name: "Tulsi", sku: "TUL-1", price: 149, stock: 20, size_options: [{ label: "4 inch", extra: 0 }], pot_colors: ["Terracotta"], is_active: true },
  { id: "rose", name: "Rose", sku: "", price: 399, stock: 3, size_options: [], pot_colors: [], is_active: true },
  { id: "fern", name: "Boston Fern", sku: "", price: 299, stock: 0, size_options: [], pot_colors: [], is_active: true },
  { id: "aloe", name: "Aloe Vera", sku: "", price: 249, stock: null, size_options: [], pot_colors: [], is_active: true }
];
const orders = [{ id: "o1", reference: "DBH-20261204-A1", status: "delivered", payment_status: "paid", created_at: recent, subtotal: 745, items: [{ product_id: "tulsi", name: "Tulsi", quantity: 5, line_total: 745 }] }];
// adjust_stock() as the database does it: change stock and record it together.
const seed = `(() => {
const T = window.__fakeSupabase.tables;
T.products = ${JSON.stringify(products)}; T.orders = ${JSON.stringify(orders)}; T.suppliers = []; T.stock_adjustments = [];
window.__fakeSupabase.rpcs = { adjust_stock: (a) => {
  const p = T.products.find((x) => x.id === a.p_product);
  const after = (p.stock ?? 0) + a.p_change;
  if (after < 0) return { data: null, error: { message: "Only " + (p.stock ?? 0) + " in stock" } };
  p.stock = after;
  T.stock_adjustments.unshift({ id: T.stock_adjustments.length + 1, product_id: p.id, change: a.p_change, reason: a.p_reason, note: a.p_note || "", supplier_id: a.p_reason === "received" ? a.p_supplier : null, stock_after: after, created_at: new Date().toISOString(), created_by: "admin@example.com" });
  return { data: after, error: null };
} };
})();`;

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/, (route) => route.fulfill({ contentType: "text/javascript", body: `${fake}\n${seed}` }));
  await page.route(/\/admin\/(index\.html)?(\?.*)?$/, async (route) => { const r = await route.fetch(); route.fulfill({ response: r, body: (await r.text()).replace(/ integrity="[^"]+"/, "") }); });
  await page.goto(`${base}/admin/`);
  await page.fill("#login-form [name=email]", "admin@example.com");
  await page.fill("#login-form [name=password]", "correct horse battery");
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#app-view:not([hidden])");
  const go = async (hash, sel) => { await page.evaluate((h) => { location.hash = `#${h}`; }, hash); await page.waitForSelector(sel); await page.waitForTimeout(300); };

  for (const label of ["Product Variants", "Inventory", "Stock Adjustments", "Suppliers", "Inventory Reports"]) {
    check(await page.$eval(".sidebar-nav", (n, l) => [...n.querySelectorAll("a[data-nav] .nav-label")].some((x) => x.textContent.trim() === l), label), `${label} is a working menu item`);
  }

  // Suppliers
  await go("suppliers", "#suppliers-table");
  await page.click("#suppliers-add");
  await page.fill("#supplier-form [name=name]", "Green Nursery");
  await page.fill("#supplier-form [name=phone]", "+91 90000 00000");
  await page.click("#supplier-form button[type=submit]");
  await page.waitForFunction(() => window.__fakeSupabase.tables.suppliers.length === 1);
  check(true, "a supplier is saved");

  // Inventory
  await go("inventory", "#inventory-table tbody tr");
  const stats = await page.$$eval("#inventory-stats strong", (s) => s.map((x) => x.textContent));
  check(stats[0] === "23" && stats[1] === "₹4,177" && stats[2] === "1" && stats[3] === "1", `stock totals: 23 plants worth ₹4,177, 1 low, 1 out (${stats.join(" | ")})`);
  check(await page.$eval("#badge-lowstock", (b) => !b.hidden && b.textContent === "2"), "menu badge counts low and out-of-stock plants");
  await page.selectOption("#inventory-filter", "untracked");
  check((await page.$$eval("#inventory-table tbody tr", (r) => r.map((x) => x.textContent))).join().includes("Aloe Vera"), "filter finds plants whose stock is not tracked");
  await page.selectOption("#inventory-filter", "");
  await page.click('[data-adjust="rose"]');
  await page.selectOption("#adjust-form [name=reason]", "received");
  await page.fill("#adjust-form [name=amount]", "10");
  await page.selectOption("#adjust-form [name=supplier]", { label: "Green Nursery" });
  await page.click("#adjust-form button[type=submit]");
  await page.waitForFunction(() => window.__fakeSupabase.tables.products.find((p) => p.id === "rose").stock === 13);
  check(true, "receiving 10 roses makes 13");
  await page.click('[data-adjust="tulsi"]');
  await page.selectOption("#adjust-form [name=reason]", "correction");
  check(await page.$eval("#adjust-form [data-adjust-supplier]", (l) => l.hidden), "the supplier only shows for received stock");
  await page.fill("#adjust-form [name=amount]", "18");
  await page.click("#adjust-form button[type=submit]");
  await page.waitForFunction(() => window.__fakeSupabase.tables.products.find((p) => p.id === "tulsi").stock === 18);
  check(true, "a stock count of 18 sets the total (a change of −2)");
  await page.click('[data-adjust="fern"]');
  await page.selectOption("#adjust-form [name=reason]", "damaged");
  await page.fill("#adjust-form [name=amount]", "1");
  await page.click("#adjust-form button[type=submit]");
  await page.waitForFunction(() => /Only 0 in stock/.test(document.querySelector(".toast")?.textContent || ""));
  check(true, "removing more than is in stock is refused");
  await page.fill("#inventory-threshold", "15");
  await page.dispatchEvent("#inventory-threshold", "change");
  await page.waitForFunction(() => (window.__fakeSupabase.tables.site_settings || []).some((r) => r.key === "low_stock_threshold" && r.value === "15"));
  check((await page.$$eval("#inventory-stats strong", (s) => s.map((x) => x.textContent)))[2] === "1", "the low-stock level is saved and used");

  // Stock Adjustments
  await go("adjustments", "#adjustments-table tbody tr");
  const hist = await page.$$eval("#adjustments-table tbody tr", (r) => r.map((x) => [...x.cells].map((c) => c.textContent.trim())));
  check(hist.length === 2 && hist[0][1] === "Tulsi" && hist[0][3] === "-2" && hist[0][4] === "18" && hist[1][2].includes("Green Nursery") && hist[1][3] === "+10", "history lists each change with its reason, supplier and stock after");

  // Product Variants
  await go("variants", "#variants-table tbody tr");
  await page.click('[data-variant-edit="rose"]');
  await page.fill("[data-variant-form] [name=sizes]", "6 inch : 0\n10 inch : 350");
  await page.fill("[data-variant-form] [name=colours]", "Terracotta, Warm white");
  await page.click("[data-variant-form] button[type=submit]");
  await page.waitForFunction(() => window.__fakeSupabase.tables.products.find((p) => p.id === "rose").size_options.length === 2);
  const rose = await page.evaluate(() => window.__fakeSupabase.tables.products.find((p) => p.id === "rose"));
  check(rose.size_options[1].label === "10 inch" && rose.size_options[1].extra === 350 && rose.pot_colors.join() === "Terracotta,Warm white", "variants save sizes with extra prices and pot colours");
  await page.click('[data-variant-edit="rose"]');
  await page.fill("[data-variant-form] [name=sizes]", "Huge : lots");
  await page.click("[data-variant-form] button[type=submit]");
  await page.waitForFunction(() => /needs a number/.test(document.querySelector(".toast")?.textContent || ""));
  check(true, "a size without a number for its price is refused");

  // Inventory Reports
  await go("inventory-reports", "#invrep-stats strong");
  await page.waitForFunction(() => document.querySelector("#invrep-top tbody tr td")?.textContent === "Tulsi");
  const rep = await page.$$eval("#invrep-stats strong", (s) => s.map((x) => x.textContent));
  check(rep[0] === "5" && rep[1] === "₹745", `reports: 5 plants sold for ₹745 (${rep.join(" | ")})`);
  check((await page.textContent("#invrep-slow")).includes("Rose") && !(await page.textContent("#invrep-slow")).includes("Tulsi"), "plants with no sales are listed");
  check((await page.textContent("#invrep-reasons")).includes("Received"), "stock changes are summed by reason");
  check(errors.length === 0, `no script errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  await browser.close();
  console.log(`ALL ${passed} CATALOGUE TOOLS CHECKS PASSED`);
})().catch((e) => { console.error(e.message); process.exit(1); });
