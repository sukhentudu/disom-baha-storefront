// Admin → SEO: Sitemap, Redirects, Structured Data, Search Console (and Meta
// Titles & Descriptions, which opens the SEO screen). Loaded after admin.js
// and platform-admin.js; uses their helpers. The sitemap and the Search
// Console tag are written at deploy time by scripts/build-seo.js.
(() => {
  const SITE = "https://disombaha.com/";
  const STATIC_PAGES = ["", "shop.html", "categories.html", "collections.html", "journal.html", "help.html", "about.html", "policies.html", "track.html", "credits.html"];
  const safe = (p) => run(p).catch(() => []);

  async function loadSitemap() {
    const [products, categories, collections, posts, pages] = await Promise.all([
      safe(db.from("products").select("id,name,is_active").eq("is_active", true)),
      safe(db.from("categories").select("slug,name")),
      safe(db.from("collections").select("slug,name,is_visible").eq("is_visible", true)),
      safe(db.from("posts").select("slug,title,is_published").eq("is_published", true)),
      safe(db.from("cms_pages").select("slug,title,status,kind").eq("status", "published"))
    ]);
    const rows = [
      ...STATIC_PAGES.map((p) => ["Page", p || "Home", SITE + p]),
      ...(products || []).map((p) => ["Plant", p.name, `${SITE}product.html?product=${p.id}`]),
      ...(categories || []).map((c) => ["Category", c.name, `${SITE}shop.html?category=${c.slug}`]),
      ...(collections || []).map((c) => ["Collection", c.name, `${SITE}shop.html?collection=${c.slug}`]),
      ...(posts || []).map((p) => ["Guide", p.title, `${SITE}journal.html?post=${p.slug}`]),
      ...(pages || []).filter((p) => p.kind !== "overlay").map((p) => ["Builder page", p.title, `${SITE}page.html?p=${p.slug}`])
    ];
    const count = (t) => rows.filter((r) => r[0] === t).length;
    $("#sitemap-stats").innerHTML = [["Addresses", rows.length], ["Plants", count("Plant")], ["Guides", count("Guide")], ["Builder pages", count("Builder page")]].map(([l, v]) => `<div class="kpi"><div><strong>${v}</strong><span>${l}</span></div></div>`).join("");
    $("#sitemap-table").innerHTML = `<thead><tr><th>Type</th><th>Name</th><th>Address</th></tr></thead><tbody>${rows.map(([t, n, u]) => `<tr><td>${esc(t)}</td><td>${esc(n)}</td><td><a href="${esc(u)}" target="_blank" rel="noopener">${esc(u.replace(SITE, "/"))}</a></td></tr>`).join("")}</tbody>`;
  }

  const FROM = /^\/[a-z0-9/_-]*$/;
  const TO = /^(\/(?!\/)[^\s"'<>]*|https:\/\/[^\s"'<>]+)$/;
  async function loadRedirects() {
    const rows = await run(db.from("cms_redirects").select("*").order("created_at", { ascending: false })) || [];
    $("#redirects-table").innerHTML = `<thead><tr><th>Old address</th><th>Goes to</th><th>Type</th><th class="hide-sm">Note</th><th></th></tr></thead><tbody>${rows.length ? rows.map((r) => `<tr><td><code>${esc(r.from_path)}</code></td><td><code>${esc(r.to_path)}</code></td><td>${r.code === 302 ? "Temporary" : "Permanent"}</td><td class="hide-sm">${esc(r.note || "")}</td><td class="row-actions"><a class="btn btn-small" href="..${esc(r.from_path)}" target="_blank" rel="noopener">Try</a><button class="icon-btn sm" type="button" data-redirect-del="${esc(r.from_path)}" aria-label="Delete redirect from ${esc(r.from_path)}">✕</button></td></tr>`).join("") : emptyRow(5, "No redirects yet.")}</tbody>`;
  }
  function setupRedirects() {
    $("#redirect-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      let from = f.from.value.trim().toLowerCase();
      if (from && !from.startsWith("/")) from = `/${from}`;
      const to = f.to.value.trim();
      if (!FROM.test(from) || from === "/") { toast("The old address should look like /old-guide/ (lower case letters, numbers, - and /).", true); return; }
      if (!TO.test(to)) { toast("The new address should start with / or https://", true); return; }
      if (to === from) { toast("The new address must be different.", true); return; }
      withBusy($("button[type=submit]", f), async () => {
        await run(db.from("cms_redirects").upsert([{ from_path: from, to_path: to, code: Number(f.code.value), note: f.note.value.trim() }]));
        f.reset();
        toast(`Redirect saved: ${from} → ${to}`);
        await loadRedirects();
      });
    });
    $("#redirects-table").addEventListener("click", (e) => {
      const b = e.target.closest("[data-redirect-del]");
      if (b && window.confirm(`Delete the redirect from ${b.dataset.redirectDel}?`)) withBusy(b, async () => { await run(db.from("cms_redirects").delete().eq("from_path", b.dataset.redirectDel)); toast("Redirect deleted"); await loadRedirects(); });
    });
  }

  const sd = { products: [], store: {} };
  async function loadStructured() {
    const [products, settings] = await Promise.all([
      safe(db.from("products").select("id,name,price,stock,sku,image,description,botanical,is_active").eq("is_active", true).order("name")),
      safe(db.from("site_settings").select("key,value").in("key", ["store_name", "store_email", "store_phone"]))
    ]);
    sd.products = products || [];
    sd.store = Object.fromEntries((settings || []).map((r) => [r.key, r.value]));
    const withSku = sd.products.filter((p) => p.sku).length;
    $("#sd-table").innerHTML = `<thead><tr><th>Type</th><th>Where</th><th>What it tells Google</th><th>Status</th></tr></thead><tbody>
      <tr><td>Organization</td><td>Home page</td><td>Shop name, logo${sd.store.store_email || sd.store.store_phone ? ", contact details" : ""}</td><td><span class="badge badge-ok">On</span></td></tr>
      <tr><td>WebSite + search</td><td>Home page</td><td>Lets Google show a search box that searches your shop</td><td><span class="badge badge-ok">On</span></td></tr>
      <tr><td>Product</td><td>${sd.products.length} plant pages</td><td>Name, photo, description, price in ₹, in stock or not${withSku ? `, SKU (${withSku} plants)` : ""}</td><td><span class="badge badge-ok">On</span></td></tr>
      <tr><td>BreadcrumbList</td><td>Inner pages</td><td>The Home › Shop › … trail</td><td><span class="badge badge-ok">On</span></td></tr></tbody>`;
    $("#sd-product").innerHTML = sd.products.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
    previewStructured();
  }
  function previewStructured() {
    const p = sd.products.find((x) => x.id === $("#sd-product").value);
    if (!p) { $("#sd-preview").textContent = "No plants yet."; return; }
    const image = p.image ? new URL(p.image, SITE).href : undefined;
    $("#sd-preview").textContent = JSON.stringify({ "@context": "https://schema.org", "@type": "Product", name: p.name, ...(image ? { image } : {}), description: String(p.description || p.botanical || "").slice(0, 500), ...(p.sku ? { sku: p.sku } : {}), brand: { "@type": "Brand", name: "Disom Baha" }, offers: { "@type": "Offer", url: `${SITE}product.html?product=${p.id}`, priceCurrency: "INR", price: String(p.price), availability: p.stock === 0 ? "https://schema.org/OutOfStock" : "https://schema.org/InStock" } }, null, 2);
  }

  async function loadSearchConsole() {
    const rows = await safe(db.from("site_settings").select("value").eq("key", "google_site_verification"));
    const code = rows?.[0]?.value || "";
    $("#gsc-form").code.value = code;
    $("#gsc-status").textContent = code ? "A code is saved. It is on the home page after the next refresh; then press Verify in Search Console." : "No code saved yet.";
  }
  function setupSearchConsole() {
    $("#gsc-form").addEventListener("submit", (e) => {
      e.preventDefault();
      let code = e.currentTarget.code.value.trim();
      const m = /content="([^"]+)"/.exec(code); if (m) code = m[1]; // a whole pasted tag is fine too
      if (code && !/^[A-Za-z0-9_-]{10,100}$/.test(code)) { toast("Paste only the code inside content=\"…\" (letters, numbers, - and _).", true); return; }
      withBusy($("button[type=submit]", e.currentTarget), async () => {
        await run(db.from("site_settings").upsert([{ key: "google_site_verification", value: code }]));
        toast(code ? "Code saved. It goes on the home page at the next refresh (about 2 am India time)." : "Code removed.");
        await loadSearchConsole();
      });
    });
  }

  Object.assign(sections, { sitemap: loadSitemap, redirects: loadRedirects, "structured-data": loadStructured, "search-console": loadSearchConsole });
  Object.assign(VIEW_ALIASES, { "meta-titles": { section: "seo", title: "Meta Titles & Descriptions" } });
  setupRedirects();
  setupSearchConsole();
  $("#sd-product").addEventListener("change", previewStructured);
})();
