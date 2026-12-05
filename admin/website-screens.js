// Admin → Website: the six Website screens in the owner's layout (page header
// with icon and actions, stat cards, hub cards, preview panels, quick actions).
// It adds to the existing screens and fills everything with real data; parts of
// the reference that aren't built yet are shown with "Soon", never with
// invented numbers. Loaded after the screens' own scripts.
(() => {
  const soon = (label) => `<span class="ws-soon" title="Planned: see the Platform Roadmap">${esc(label)} <span class="soon-chip">Soon</span></span>`;
  const go = (hash) => { location.hash = hash; };
  const open = (sel) => { const l = $(`.sidebar-nav a[data-nav="${sel}"]`); l?.closest("details")?.setAttribute("open", ""); go(`#${sel}`); };
  const click = (sel) => setTimeout(() => $(sel)?.click(), 250);
  const frameSrc = "../index.html";

  // ─── Page headers (icon, title, subtitle, actions) ─────────────────────────
  const HEADS = {
    builder: ["monitor", "Website Building Editor", "Design, edit and manage your DISOM BAHA website with a visual, drag-and-drop editor.", '<a class="btn" href="../index.html" target="_blank" rel="noopener">' + icon("eye") + 'Preview</a><button class="btn btn-primary" type="button" data-ws="open-editor">' + icon("external") + "Open Editor</button>"],
    pages: ["file", "Pages", "Create, manage and organize all the pages of your website.", '<button class="btn" type="button" data-ws="templates">' + icon("layers") + 'Page Templates</button><button class="btn" type="button" data-ws="scheduled">' + icon("clock") + 'Scheduled Pages</button><button class="btn btn-primary" type="button" data-ws="new-page">' + icon("plus") + "Add New Page</button>"],
    "home-sections": ["layers", "Homepage Sections", "Manage the content blocks and layout of your website homepage.", '<button class="btn" type="button" data-ws="reorder">' + icon("arrowDown") + "Reorder Sections</button>"],
    slider: ["image", "Banners & Sliders", "Create, manage and schedule banners, sliders and promotional visuals for your website.", ""],
    navigation: ["menu", "Navigation Menus", "Create, manage and organize your website navigation, menus and footer links.", ""],
    theme: ["palette", "Theme & Appearance", "Manage your website theme, brand identity and overall visual style.", '<button class="btn" type="button" disabled title="Planned">' + icon("layers") + 'Theme Library <span class="soon-chip">Soon</span></button><button class="btn" type="button" data-ws="theme-backup">' + icon("history") + "Backup &amp; Restore</button>"],
  };
  Object.entries(HEADS).forEach(([section, [ic, title, sub, actions]]) => {
    const panel = $(`[data-section="${section}"]`);
    const head = panel && ($(":scope > header.panel-head", panel) || $(":scope > div > header.panel-head", panel));
    if (!head) return;
    const old = [...head.children].filter((c) => c.tagName !== "H1");
    head.classList.add("ws-head");
    head.innerHTML = `<div class="ws-title"><span class="ws-icon">${icon(ic)}</span><div><h1>${esc(title)}</h1><p>${esc(sub)}</p></div></div><div class="head-actions ws-actions">${actions}</div>`;
    old.forEach((c) => $(".ws-actions", head).append(...(c.classList.contains("head-actions") ? [...c.children] : [c])));
    head.nextElementSibling?.classList.contains("hint") && head.nextElementSibling.classList.add("ws-hint");
  });
  // Primary buttons named as in the layout.
  const rename = (sel, html) => { const el = $(sel); if (el) el.innerHTML = html; };
  rename("#slider-add", `${icon("plus")}Add Banner`);
  rename("#home-sections-preview", `${icon("eye")}Preview Homepage`);
  rename("#theme-save", `${icon("check")}Save Changes`);
  rename("#nav-publish", `${icon("send")}Publish`);

  // ─── Website Building Editor: hub ──────────────────────────────────────────
  const list = $("#builder-list");
  list?.querySelector(".hint")?.insertAdjacentHTML("beforebegin", `
    <div class="ws-hub">
      <div class="ws-hero"><div class="ws-hero-copy"><h2>Build &amp; Customize Your Website</h2><p>Create beautiful, responsive pages for DISOM BAHA with a powerful visual editor.</p><button class="btn ws-hero-btn" type="button" data-ws="open-editor">Open Website Editor ${icon("arrowRight")}</button></div>
        <div class="ws-hero-shot"><iframe title="Your homepage" tabindex="-1" loading="lazy" data-ws-frame></iframe></div></div>
      <div class="card ws-status"><div class="card-head"><h2>Website Status</h2><span class="pill pill-ok">● Live</span></div><div id="ws-status-rows" class="mini-list"></div></div>
    </div>
    <h2 class="ws-h2">Website Management</h2>
    <div class="ws-cards">${[["builder", "Website Building Editor", "Design pages visually with drag-and-drop tools, components and layouts.", "builder-pages"], ["file", "Pages", "Create and manage all website pages and site text.", "pages"], ["layers", "Homepage Sections", "Manage homepage content blocks like hero, categories, featured plants and more.", "home-sections"], ["image", "Banners & Sliders", "Create and schedule promotional banners and slider images.", "slider"], ["menu", "Navigation Menus", "Configure the announcement strip, menu links and footer links.", "navigation"], ["palette", "Theme & Appearance", "Customize colours, fonts, buttons and dark mode.", "theme"]].map(([ic, t, d, to]) => `<button type="button" class="ws-card" data-ws-go="${to}"><span class="ws-icon">${icon(ic)}</span><span><strong>${esc(t)}</strong><small>${esc(d)}</small></span>${icon("chevron")}</button>`).join("")}</div>
    <div class="ws-row3">
      <div class="card"><div class="card-head"><h2>${icon("activity")}Quick Actions</h2></div><div class="quick-actions ws-qa">
        <button class="qa" type="button" data-ws="new-page">${icon("plus")}<span>Add New Page</span></button><button class="qa" type="button" data-ws="add-banner">${icon("image")}<span>Add Banner</span></button>
        <button class="qa" type="button" data-ws-go="home-sections">${icon("layers")}<span>Add Section</span></button><button class="qa" type="button" data-ws-go="theme">${icon("palette")}<span>Customize Theme</span></button></div></div>
      <div class="card"><div class="card-head"><h2>${icon("clock")}Recent Changes</h2><a class="view-all" href="#home-history">View History ${icon("arrowRight")}</a></div><div id="ws-changes" class="mini-list"></div></div>
      <div class="card"><div class="card-head"><h2>${icon("chart")}Website Performance <small class="muted">(Last 7 days)</small></h2></div><div id="ws-perf" class="ws-perf"></div></div>
    </div>
    <h2 class="ws-h2" id="builder-pages-title">Your builder pages</h2>`);

  const ago = (t) => { const m = Math.round((Date.now() - new Date(t)) / 60000); return m < 60 ? `${Math.max(1, m)} min ago` : m < 1440 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`; };
  const ENTITY = { cms_pages: "page", cms_globals: "site settings", cms_sections: "saved section", cms_media: "image", categories: "category", collections: "collection" };
  async function loadHub() {
    const since = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
    const [globals, pages, log, views, orders] = await Promise.all([
      db.from("cms_globals").select("key,published_version,published_at").then((r) => r.data || []),
      db.from("cms_pages").select("published_at,published_version,updated_at").then((r) => r.data || []),
      db.from("cms_audit_log").select("action,entity,at,detail").order("at", { ascending: false }).limit(4).then((r) => r.data || []),
      db.from("page_views_daily").select("views,day").gte("day", since).then((r) => r.data || []),
      db.from("orders").select("id", { count: "exact", head: true }).gte("created_at", since).then((r) => r.count || 0),
    ]);
    const theme = globals.find((g) => g.key === "theme");
    const last = [...globals, ...pages].map((r) => r.published_at).filter(Boolean).sort().pop();
    const versions = [...globals, ...pages].reduce((s, r) => s + (r.published_version || 0), 0);
    $("#ws-status-rows").innerHTML = [["palette", "Current Theme", theme?.published_version ? `Disom Baha – v${theme.published_version}` : "Original design", "#theme"], ["clock", "Last Published", last ? dateTime(last) : "Not yet"], ["history", "Revisions", `${versions} published version${versions === 1 ? "" : "s"}`, "#home-history"]]
      .map(([ic, k, v, href]) => `<${href ? `a href="${href}"` : "div"} class="mini-row ws-srow"><span>${icon(ic)}${esc(k)}</span><strong>${esc(v)}</strong></${href ? "a" : "div"}>`).join("");
    $("#ws-changes").innerHTML = log.length ? log.map((l) => `<div class="mini-row"><span class="grow">${esc(l.action[0].toUpperCase() + l.action.slice(1))} ${esc(ENTITY[l.entity] || l.entity.replace(/_/g, " "))}</span><small class="muted">${esc(ago(l.at))}</small></div>`).join("") : '<p class="muted small">No changes recorded yet.</p>';
    const total = views.reduce((s, r) => s + (r.views || 0), 0);
    const days = new Set(views.map((r) => r.day)).size;
    $("#ws-perf").innerHTML = [["eye", total.toLocaleString("en-IN"), "Page Views"], ["clock", days ? Math.round(total / days).toLocaleString("en-IN") : "0", "Views per day"], ["cart", total ? `${((orders / total) * 100).toFixed(1)}%` : "—", `Orders (${orders}) per view`]]
      .map(([ic, v, l]) => `<div class="ws-perf-tile">${icon(ic)}<strong>${esc(v)}</strong><small>${esc(l)}</small></div>`).join("");
    const f = $("[data-ws-frame]");
    if (f && !f.src) f.src = frameSrc;
  }

  // ─── Pages: builder pages table with stats, tabs, preview ──────────────────
  const pagesPanel = $('[data-section="pages"]');
  const pagesHint = $(".ws-hint", pagesPanel);
  pagesHint?.insertAdjacentHTML("beforebegin", `
    <div class="stat-grid ws-stats" id="pg-stats"></div>
    <div class="ws-split"><div class="card ws-table-card">
      <div class="ws-tabs-bar"><div class="ws-tabs" id="pg-tabs"></div><input type="search" id="pg-search" placeholder="Search pages…" aria-label="Search pages"></div>
      <div id="pg-table"></div></div>
      <aside class="ws-side"><div class="card"><div class="card-head"><h2>Page Preview</h2><a class="icon-btn sm" id="pg-preview-open" href="../index.html" target="_blank" rel="noopener" aria-label="Open in a new tab">${icon("external")}</a></div><div class="ws-preview"><iframe id="pg-preview" title="Page preview" tabindex="-1" loading="lazy"></iframe></div></div>
        <div class="card"><div class="card-head"><h2>${icon("activity")}Quick Actions</h2></div><div class="mini-list ws-links">
          <button type="button" class="mini-row" data-ws="new-page"><span>${icon("plus")}Add New Page</span>${icon("chevron")}</button>
          <button type="button" class="mini-row" data-ws-go="visual-editor"><span>${icon("pen")}Edit Homepage</span>${icon("chevron")}</button>
          <button type="button" class="mini-row" data-ws="templates"><span>${icon("layers")}Manage Templates</span>${icon("chevron")}</button>
          <button type="button" class="mini-row" data-ws-go="seo"><span>${icon("search")}Page SEO</span>${icon("chevron")}</button>
          <button type="button" class="mini-row" data-ws-go="team"><span>${icon("shield")}Page Permissions</span>${icon("chevron")}</button></div></div></aside></div>
    <h2 class="ws-h2">Site text &amp; photos</h2>`);
  const pg = { rows: [], tab: "all", term: "" };
  const STATUS = { published: ["Published", "ok"], draft: ["Draft", "warn"], archived: ["Archived", ""] };
  async function loadPagesTable() {
    pg.rows = (await db.from("cms_pages").select("id,slug,title,status,publish_at,updated_at,kind").neq("kind", "overlay").order("updated_at", { ascending: false })).data || [];
    const count = (fn) => pg.rows.filter(fn).length;
    const stats = [["file", "Total Pages", pg.rows.length + 1, "green"], ["checkCircle", "Published", count((r) => r.status === "published") + 1, "green"], ["pen", "Drafts", count((r) => r.status === "draft"), "sand"], ["clock", "Scheduled", count((r) => r.publish_at), "lilac"], ["box", "Archived", count((r) => r.status === "archived"), "sky"]];
    $("#pg-stats").innerHTML = stats.map(([ic, l, v, t]) => `<div class="kpi ws-kpi tint-${t}"><span class="kpi-icon">${icon(ic)}</span><div><strong>${v}</strong><span>${esc(l)}</span></div></div>`).join("");
    const tabs = [["all", "All Pages", pg.rows.length + 1], ["published", "Published", count((r) => r.status === "published") + 1], ["draft", "Drafts", count((r) => r.status === "draft")], ["scheduled", "Scheduled", count((r) => r.publish_at)], ["archived", "Archived", count((r) => r.status === "archived")]];
    $("#pg-tabs").innerHTML = tabs.map(([k, l, n]) => `<button type="button" class="${k === pg.tab ? "is-active" : ""}" data-pg-tab="${k}">${esc(l)} (${n})</button>`).join("");
    renderPagesTable();
  }
  function renderPagesTable() {
    const home = { id: "home", title: "Home", slug: "/", status: "published", updated_at: null, home: true };
    const rows = [home, ...pg.rows].filter((r) => (pg.tab === "all" || (pg.tab === "scheduled" ? r.publish_at : r.status === pg.tab)) && (!pg.term || `${r.title} ${r.slug}`.toLowerCase().includes(pg.term)));
    $("#pg-table").innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>Page Title</th><th>URL / Slug</th><th>Status</th><th class="hide-sm">Last Updated</th><th>Actions</th></tr></thead><tbody>${rows.map((r) => {
      const [label, tone] = STATUS[r.status] || [r.status, ""];
      const url = r.home ? "../index.html" : `../page.html?p=${encodeURIComponent(r.slug)}`;
      return `<tr data-pg="${esc(r.id)}" data-url="${esc(url)}"><td><span class="ws-ptitle"><span class="ws-thumb">${icon(r.home ? "home" : "file")}</span><strong>${esc(r.title || "Untitled")}</strong></span></td><td><code>${esc(r.home ? "/" : `/${r.slug}`)}</code></td><td><span class="pill pill-${tone}">● ${esc(label)}</span></td><td class="hide-sm">${r.updated_at ? esc(dateTime(r.updated_at)) : "—"}</td>
        <td class="row-actions"><button class="icon-btn sm" type="button" data-pg-act="edit" aria-label="Edit ${esc(r.title)}">${icon("pen")}</button><button class="icon-btn sm" type="button" data-pg-act="preview" aria-label="Preview ${esc(r.title)}">${icon("eye")}</button></td></tr>`;
    }).join("") || '<tr><td colspan="5" class="empty">No pages here.</td></tr>'}</tbody></table></div><p class="muted small">Showing ${rows.length} page${rows.length === 1 ? "" : "s"}. The shop's own pages (product, journal, policies, track) are edited in the Visual Editor.</p>`;
    if (!$("#pg-preview").src) $("#pg-preview").src = frameSrc;
  }

  // ─── Homepage Sections: stats and preview ──────────────────────────────────
  const hsList = $("#home-section-list");
  hsList?.insertAdjacentHTML("beforebegin", '<div class="stat-grid ws-stats" id="hs-stats"></div>');
  hsList?.insertAdjacentHTML("beforebegin", '<div class="ws-split" id="hs-split"></div>');
  if (hsList) {
    const split = $("#hs-split");
    const col = document.createElement("div");
    col.className = "ws-main-col";
    split.append(col);
    col.append(hsList, $("#home-sections-status"));
    split.insertAdjacentHTML("beforeend", `<aside class="ws-side"><div class="card"><div class="card-head"><h2>Homepage Preview</h2><div class="seg"><button type="button" class="is-active" data-ws-dev="desktop">${icon("monitor")}</button><button type="button" data-ws-dev="mobile">${icon("phone")}</button></div></div><div class="ws-preview" data-dev="desktop"><iframe id="hs-preview" title="Homepage preview" tabindex="-1" loading="lazy"></iframe></div></div></aside>`);
  }
  function hsStats() {
    const rows = $$("#home-section-list .section-row");
    const toggles = rows.map((r) => $('input[type="checkbox"]', r)).filter(Boolean);
    const active = toggles.filter((t) => t.checked).length;
    $("#hs-stats").innerHTML = [["layers", "Total Sections", rows.length, "green"], ["checkCircle", "Active", active, "green"], ["eye", "Hidden", rows.length - active, "peach"], ["clock", "Scheduled", 0, "lilac"]].map(([ic, l, v, t]) => `<div class="kpi ws-kpi tint-${t}"><span class="kpi-icon">${icon(ic)}</span><div><strong>${v}</strong><span>${esc(l)}</span></div></div>`).join("");
    if (!$("#hs-preview").src) $("#hs-preview").src = frameSrc;
  }

  // ─── Banners & Sliders: preview panel next to the list ────────────────────
  const slides = $("#slide-list");
  if (slides) {
    slides.insertAdjacentHTML("beforebegin", '<div class="ws-split" id="sl-split"><div class="ws-main-col"></div></div>');
    $("#sl-split .ws-main-col").append(slides);
    $("#sl-split").insertAdjacentHTML("beforeend", `<aside class="ws-side"><div class="card"><div class="card-head"><h2>Slider Preview (Hero Section)</h2><a class="icon-btn sm" href="../index.html" target="_blank" rel="noopener" aria-label="Open the homepage">${icon("external")}</a></div><div class="ws-preview ws-preview-short"><iframe id="sl-preview" title="Slider preview" tabindex="-1" loading="lazy"></iframe></div></div>
      <div class="card"><div class="card-head"><h2>Banner types</h2></div><div class="mini-list ws-links"><button type="button" class="mini-row" data-ws-go="slider"><span>${icon("image")}Hero sliders</span><strong>here</strong></button><button type="button" class="mini-row" data-ws-go="promos"><span>${icon("tag")}Promotional banners</span>${icon("chevron")}</button><button type="button" class="mini-row" data-ws-go="slider"><span>${icon("play")}Category, product & video banners</span><strong>Banners & Sliders</strong></button><button type="button" class="mini-row" data-ws-go="slider"><span>${icon("chart")}Banner analytics</span><strong>Banners & Sliders</strong></button></div></div></aside>`);
  }

  // ─── Navigation Menus: the menu of menus on the left ───────────────────────
  const navLayout = $('[data-section="navigation"] .globals-layout');
  navLayout?.insertAdjacentHTML("afterbegin", `<aside class="card ws-navlist"><h2>Navigation</h2><p class="muted small">Manage all navigation elements of your website.</p>
    ${[["menu", "Main Navigation", "Primary header menu", "#nav-header-links"], ["builder", "Footer Navigation", "Links in website footer", "#nav-footer-links"], ["send", "Announcement Strip", "Top line on every page", '[data-ann="0"]'], ["link", "Custom Links", "Extra menu & footer links", "#nav-header-links"], ["arrowDown", "Menu Ordering", "Use ↑ ↓ on each link", "#nav-header-links"]].map(([ic, t, d, target], i) => `<button type="button" class="ws-navitem${i === 0 ? " is-active" : ""}" data-ws-scroll="${esc(target)}">${icon(ic)}<span><strong>${esc(t)}</strong><small>${esc(d)}</small></span></button>`).join("")}
    ${[["Mobile Navigation", "phone", "data-nav-phone"], ["Dropdown Menus", "chevron", "data-nav-add-dropdown"], ["Mega Menus", "layers", "data-nav-add-mega"], ["Breadcrumbs", "layers", 'data-ws-scroll="#ws-breadcrumbs"']].map(([t, ic, attr]) => `<button type="button" class="ws-navitem" ${attr}>${icon(ic)}<span>${t}</span></button>`).join("")}</aside>`);
  navLayout?.classList.add("ws-nav-layout");

  // ─── Theme & Appearance: current theme, quick colours, tiles, settings ────
  const themeLayout = $('[data-section="theme"] .globals-layout');
  themeLayout?.insertAdjacentHTML("beforebegin", `<div class="ws-theme-top">
    <div class="card ws-current"><h2>Current Theme</h2><div class="ws-current-row"><div class="ws-current-shot"><iframe id="th-shot" title="Current theme" tabindex="-1" loading="lazy"></iframe></div><div><strong id="th-name">Disom Baha</strong> <span class="pill pill-ok">● Active</span><p class="muted small">Modern plant store theme for DISOM BAHA.</p><p class="muted small" id="th-updated"></p></div></div>
      <div class="ws-current-actions"><button class="btn btn-primary" type="button" data-ws-scroll="#theme-colours">${icon("pen")}Customize</button><a class="btn" href="../index.html" target="_blank" rel="noopener">${icon("eye")}Preview</a><button class="btn" type="button" disabled title="Planned">${icon("layers")}Duplicate</button><button class="btn" type="button" data-ws="theme-export">${icon("upload")}Export</button></div></div>
    <div class="card"><h2>Quick Customization</h2><div class="ws-quick-colours">${[["primary", "Brand Colour (Primary)"], ["sage", "Secondary Colour"], ["accent", "Accent Colour"], ["bg", "Background"]].map(([r, l]) => `<label>${esc(l)}<span class="ws-swatch"><input type="color" data-quick-role="${r}"><code></code></span></label>`).join("")}</div></div></div>
    <div class="ws-tiles">${[["leaf", "Brand Identity", "Logo and brand assets", "go:pages"], ["palette", "Colours & Palette", "Primary, secondary, accent", "#theme-colours"], ["pen", "Typography", "Heading and body fonts", '[name="headingFont"]'], ["sliders", "Buttons & Forms", "Button corners", '[name="buttonCorners"]'], ["menu", "Header Design", "Logo, navigation, announcements", "go:navigation"], ["builder", "Footer Design", "Links and copyright", "go:navigation"], ["box", "Product Display", "", "soon"], ["layers", "Global Layout", "", "soon"]].map(([ic, t, d, to]) => to === "soon" ? `<div class="ws-tile is-soon">${icon(ic)}${soon(t)}</div>` : `<button type="button" class="ws-tile" ${to.startsWith("go:") ? `data-ws-go="${to.slice(3)}"` : `data-ws-scroll="${esc(to)}"`}>${icon(ic)}<span><strong>${esc(t)}</strong><small>${esc(d)}</small></span>${icon("chevron")}</button>`).join("")}</div>
    <div class="card ws-addl"><h2>${icon("sliders")}Additional Settings</h2>
      <label class="ws-toggle"><span>Enable dark mode (optional)</span><input type="checkbox" id="th-dark"></label>
      ${["Use sticky header", "Show back to top button", "Enable animations"].map((t) => `<div class="ws-toggle">${soon(t)}</div>`).join("")}</div>`);
  function themeTop() {
    const st = window.siteGlobals?.state;
    if (!st) return;
    const row = st.rows.theme;
    $("#th-name").textContent = row?.published_version ? `Disom Baha – v${row.published_version}` : "Disom Baha (original design)";
    $("#th-updated").textContent = row?.published_at ? `Last updated: ${dateTime(row.published_at)}` : "Not customised yet";
    $$("[data-quick-role]").forEach((input) => { const r = input.dataset.quickRole; const v = st.drafts.theme.tokens?.[r] || st.defaults[r] || "#000000"; input.value = v; input.nextElementSibling.textContent = v; });
    $("#th-dark").checked = Boolean(st.drafts.theme.darkMode && st.drafts.theme.darkMode !== "off");
    if (!$("#th-shot").src) $("#th-shot").src = frameSrc;
  }

  // ─── Wiring ────────────────────────────────────────────────────────────────
  const wrap = (name, after) => { const orig = sections[name]; if (orig) sections[name] = async () => { await orig(); await after(); }; };
  wrap("builder", () => loadHub().catch((e) => console.warn("Website hub:", e.message)));
  wrap("pages", () => loadPagesTable().catch(() => {}));
  wrap("home-sections", async () => hsStats());
  wrap("theme", async () => themeTop());

  document.addEventListener("click", (event) => {
    const t = event.target.closest("[data-ws], [data-ws-go], [data-ws-scroll], [data-pg-tab], [data-pg-act], [data-ws-dev]");
    if (!t) return;
    const act = t.dataset.ws;
    if (t.dataset.wsGo === "builder-pages") { $("#builder-pages-title")?.scrollIntoView({ behavior: "smooth" }); return; }
    if (t.dataset.wsGo) { open(t.dataset.wsGo); return; }
    if (t.dataset.wsScroll) {
      const el = $(t.dataset.wsScroll, t.closest(".panel")) || $(t.dataset.wsScroll);
      el?.scrollIntoView({ behavior: "smooth", block: "center" }); el?.focus?.({ preventScroll: true });
      $$(".ws-navitem", t.parentElement).forEach((b) => b.classList.toggle("is-active", b === t));
      return;
    }
    if (act === "open-editor") { const first = $("#builder-pages [data-page]"); if (first) window.cmsBuilder.openPage(first.dataset.page); else $("#page-new").click(); }
    if (act === "new-page") { if (!$('[data-section="builder"]').hidden) $("#page-new").click(); else { open("builder"); click("#page-new"); } }
    if (act === "templates") { open("builder"); setTimeout(() => { const first = $("#builder-pages [data-page]"); if (first) window.cmsBuilder.openPage(first.dataset.page).then(() => $('.bw-left [data-bw-tab="templates"]').click()); else $("#page-new").click(); }, 300); }
    if (act === "scheduled") { pg.tab = "scheduled"; loadPagesTable(); }
    if (act === "add-banner") { open("slider"); click("#slider-add"); }
    if (act === "reorder") $("#home-section-list")?.scrollIntoView({ behavior: "smooth" });
    if (act === "theme-backup") $("#theme-history").click();
    if (act === "theme-export") {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(window.siteGlobals?.state.drafts.theme || {}, null, 2)], { type: "application/json" }));
      a.download = `disom-baha-theme-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
    }
    if (t.dataset.pgTab) { pg.tab = t.dataset.pgTab; loadPagesTable(); }
    if (t.dataset.pgAct) {
      const row = t.closest("[data-pg]");
      if (t.dataset.pgAct === "preview") { $("#pg-preview").src = row.dataset.url; $("#pg-preview-open").href = row.dataset.url; }
      if (t.dataset.pgAct === "edit") { if (row.dataset.pg === "home") open("visual-editor"); else { open("builder"); setTimeout(() => window.cmsBuilder.openPage(row.dataset.pg), 300); } }
    }
    if (t.dataset.wsDev) { $$("[data-ws-dev]", t.parentElement).forEach((b) => b.classList.toggle("is-active", b === t)); t.closest(".card").querySelector(".ws-preview").dataset.dev = t.dataset.wsDev; }
  });
  $("#pg-search")?.addEventListener("input", (e) => { pg.term = e.target.value.trim().toLowerCase(); renderPagesTable(); });
  $("#home-section-list")?.addEventListener("change", hsStats);
  // Quick colours edit the same colour fields as the full list below.
  document.addEventListener("input", (event) => {
    const q = event.target.closest("[data-quick-role]");
    if (!q) return;
    const target = $(`#theme-colours input[data-role="${q.dataset.quickRole}"]`);
    q.nextElementSibling.textContent = q.value;
    if (target) { target.value = q.value; target.dispatchEvent(new Event("input", { bubbles: true })); }
  });
  $("#th-dark")?.addEventListener("change", (e) => { const sel = $('#theme-form [name="darkMode"]'); sel.value = e.target.checked ? "toggle" : "off"; sel.dispatchEvent(new Event("input", { bubbles: true })); sel.dispatchEvent(new Event("change", { bubbles: true })); });
  if (["#builder", "#pages", "#home-sections", "#theme"].includes(location.hash) && !$("#app-view").hidden) route();
})();

// ─── Closer to the reference: tables, toolbars and arrangements ─────────────
(() => {
  const soonChip = '<span class="soon-chip">Soon</span>';
  // Theme library: ready-made colour sets for Theme Settings. "Original" clears
  // every colour change; the others set each colour role. Readable pairings are
  // checked by the readability check after applying.
  const THEME_PRESETS = [
    { key: "original", name: "Disom Baha original", note: "Forest green and warm ivory", tokens: {}, show: { primary: "#1d3b29", accent: "#c58b63", "surface-alt": "#e7ede2", bg: "#f7f6f0" } },
    { key: "terracotta", name: "Terracotta Sun", note: "Warm clay and cream", tokens: { primary: "#7a3b22", "primary-deep": "#4f2414", "on-primary": "#fff8f0", accent: "#c8693d", "accent-deep": "#9c4a26", sage: "#a9b48c", "sage-light": "#e9ecdc", bg: "#fbf6ef", surface: "#fffdf9", "surface-alt": "#f3e6d8", "surface-warm": "#f7ecdf", border: "#e3d3c3", text: "#2b1d16", "text-soft": "#4a3a31", "text-muted": "#6f5d51", "footer-text": "#f6e9dc" } },
    { key: "sage", name: "Sage Mist", note: "Soft green and white", tokens: { primary: "#3f5e4a", "primary-deep": "#263a2d", "on-primary": "#f6fbf5", accent: "#a8764d", "accent-deep": "#83593a", sage: "#9db8a0", "sage-light": "#e4efe4", bg: "#f5f8f3", surface: "#ffffff", "surface-alt": "#e7efe6", "surface-warm": "#f3f1e8", border: "#d6e0d4", text: "#1f2b23", "text-soft": "#3c4a40", "text-muted": "#5f6d63", "footer-text": "#e8f1e7" } },
    { key: "monsoon", name: "Monsoon Teal", note: "Rain-cool teal with amber", tokens: { primary: "#1f4f55", "primary-deep": "#12353a", "on-primary": "#f2fbfb", accent: "#c27a3c", "accent-deep": "#9a5e2a", sage: "#8fb3ad", "sage-light": "#dfeeec", bg: "#f4f8f8", surface: "#ffffff", "surface-alt": "#e3eeee", "surface-warm": "#f5f0e6", border: "#d3e0e0", text: "#142629", "text-soft": "#33474a", "text-muted": "#566a6d", "footer-text": "#e4f2f1" } },
    { key: "marigold", name: "Marigold Festival", note: "Deep green with marigold", tokens: { primary: "#244a2c", "primary-deep": "#15301b", "on-primary": "#fffaf0", accent: "#d98a12", "accent-deep": "#a8670a", sage: "#a3b88a", "sage-light": "#eef2df", bg: "#fffaf0", surface: "#ffffff", "surface-alt": "#f3efd9", "surface-warm": "#fbf0d9", border: "#e6dcc2", text: "#22261c", "text-soft": "#3f4535", "text-muted": "#646a58", "footer-text": "#f4efd9" } }
  ];
  const kpi = (ic, v, l, t) => `<div class="kpi ws-kpi tint-${t}"><span class="kpi-icon">${icon(ic)}</span><div><strong>${v}</strong><span>${esc(l)}</span></div></div>`;
  const pill = (txt, tone) => `<span class="pill pill-${tone}">● ${esc(txt)}</span>`;
  const tag = (txt, tone) => `<span class="ws-tag ws-tag-${tone}">${esc(txt)}</span>`;
  const moveTo = (el, target, where = "beforeend") => { if (el && target) target.insertAdjacentElement(where, el); };

  // Breadcrumb: home icon and the page's own title.
  const TITLES = { builder: "Website Building Editor", pages: "Pages", "home-sections": "Homepage Sections", slider: "Banners & Sliders", navigation: "Navigation Menus", theme: "Theme & Appearance" };
  $("#top-crumbs")?.insertAdjacentHTML("afterbegin", `<a class="ws-crumb-home" href="#dashboard" aria-label="Dashboard">${icon("home")}</a><span aria-hidden="true" class="ws-crumb-sep">›</span>`);
  window.addEventListener("hashchange", () => setTimeout(() => { const t = TITLES[location.hash.slice(1)]; if (t) $("#crumb-page").textContent = t; }, 0));

  // Header buttons exactly as in the reference; the rest move next to what they act on.
  const builderTitle = $("#builder-pages-title");
  if (builderTitle && $("#page-new")) { builderTitle.classList.add("ws-h2-row"); builderTitle.insertAdjacentElement("beforeend", $("#page-new")); }
  $("#pages-view")?.setAttribute("hidden", "");

  // ── Homepage Sections: a table, the original editor only for the open row ──
  const hsPanel = $('[data-section="home-sections"]');
  const hsList = $("#home-section-list");
  const hsActions = $(".ws-actions", hsPanel);
  hsActions?.insertAdjacentHTML("beforeend", `<button class="btn btn-primary" type="button" data-ws-go="builder" title="New sections are built in the Website Builder">${icon("plus")}Add Section</button>`);
  const hsSave = $("#home-sections-save");
  hsList?.insertAdjacentHTML("beforebegin", `<div class="card ws-table-card"><div class="ws-tabs-bar"><div class="ws-tabs" id="hs-tabs"></div><div class="ws-tools"><input type="search" id="hs-search" placeholder="Search section…" aria-label="Search sections"></div></div><div id="hs-table"></div></div>`);
  if (hsSave) $("#hs-table").closest(".card").querySelector(".ws-tools").append(hsSave);
  hsList?.classList.add("ws-editor-list");
  const HS_TYPE = { hero: ["Hero", "green"], previews: ["Slider", "green"], how: ["Features", "sky"], promises: ["Features", "sky"], categories: ["Categories", "sky"], promo: ["Promotion", "sand"], shop: ["Products", "lilac"], reviews: ["Reviews", "peach"], care: ["Content", "green"], journal: ["Blog", "green"], help: ["Content", "green"], contact: ["Form", "sky"] };
  const hs = { tab: "all", term: "", open: null };
  function hsTable() {
    const rows = $$(".section-row", hsList);
    if (!rows.length) return;
    const data = rows.map((r, i) => ({ el: r, key: r.dataset.key, name: $(".switch span", r)?.textContent.trim() || r.dataset.key, on: $("[data-section-toggle]", r)?.checked, note: $(".hint", r)?.textContent.trim() || "", i }));
    const on = data.filter((d) => d.on).length;
    $("#hs-tabs").innerHTML = [["all", `All Sections (${data.length})`], ["on", `Active (${on})`], ["off", `Hidden (${data.length - on})`], ["scheduled", "Scheduled (0)"]].map(([k, l]) => `<button type="button" class="${hs.tab === k ? "is-active" : ""}" data-hs-tab="${k}">${esc(l)}</button>`).join("");
    const shown = data.filter((d) => (hs.tab === "all" || (hs.tab === "on" ? d.on : hs.tab === "off" ? !d.on : false)) && (!hs.term || d.name.toLowerCase().includes(hs.term)));
    $("#hs-table").innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>Section</th><th>Type</th><th>Status</th><th>Order</th><th>Actions</th></tr></thead><tbody>${shown.map((d) => {
      const [type, tone] = HS_TYPE[d.key] || ["Section", "green"];
      return `<tr data-hs="${esc(d.key)}"><td><span class="ws-ptitle"><span class="ws-thumb">${icon("layers")}</span><span><strong>${esc(d.name)}</strong><small class="cell-sub">${esc(d.note.slice(0, 60))}</small></span></span></td><td>${tag(type, tone)}</td><td>${d.on ? pill("Active", "ok") : pill("Hidden", "warn")}</td><td><span class="ws-order">${d.i + 1}</span></td>
        <td class="row-actions"><button class="icon-btn sm" type="button" data-hs-act="edit" aria-label="Edit ${esc(d.name)}">${icon("pen")}</button><button class="icon-btn sm" type="button" data-hs-act="toggle" aria-label="${d.on ? "Hide" : "Show"} ${esc(d.name)}">${icon("eye")}</button><button class="icon-btn sm" type="button" data-hs-act="up" aria-label="Move up"${d.i === 0 ? " disabled" : ""}>${icon("arrowUp")}</button><button class="icon-btn sm" type="button" data-hs-act="down" aria-label="Move down"${d.i === rows.length - 1 ? " disabled" : ""}>${icon("arrowDown")}</button></td></tr>`;
    }).join("") || '<tr><td colspan="5" class="empty">No sections here.</td></tr>'}</tbody></table></div>`;
    rows.forEach((r) => r.classList.toggle("ws-open", r.dataset.key === hs.open));
    hsList.classList.toggle("has-open", Boolean(hs.open));
  }
  if (hsList) new MutationObserver(() => hsTable()).observe(hsList, { childList: true });
  hsList?.addEventListener("change", () => setTimeout(hsTable, 0));
  $("#hs-search")?.addEventListener("input", (e) => { hs.term = e.target.value.trim().toLowerCase(); hsTable(); });

  // ── Banners & Sliders: stats, tabs, table, banner details ──
  const slPanel = $('[data-section="slider"]');
  const slList = $("#slide-list");
  $(".ws-actions", slPanel)?.insertAdjacentHTML("afterbegin", `<button class="btn" type="button" data-sl-analytics aria-expanded="false">${icon("chart")}Banner Analytics</button><button class="btn" type="button" data-ws-scroll="#slider-settings">${icon("sliders")}Settings</button>`);
  const slAdd = $("#slider-add"); if (slAdd) $(".ws-actions", slPanel).append(slAdd);
  $("#slider-stats")?.classList.add("ws-hidden-stats");
  $("#slider-stats")?.insertAdjacentHTML("afterend", '<div class="stat-grid ws-stats" id="sl-stats"></div>');
  slList?.insertAdjacentHTML("beforebegin", `<div class="card ws-table-card"><div class="ws-tabs-bar"><div class="ws-tabs" id="sl-tabs"></div><div class="ws-tools"><input type="search" id="sl-search" placeholder="Search banner…" aria-label="Search banners"></div></div><div id="sl-table"></div></div>`);
  slList?.classList.add("ws-editor-list");
  const slPrev = $("#slider-preview"); if (slPrev) { slPrev.classList.add("btn-small"); $("#sl-table")?.closest(".card").querySelector(".ws-tools").append(slPrev); }
  $("#sl-split .ws-side .card:last-child")?.remove();
  $("#sl-split .ws-side")?.insertAdjacentHTML("beforeend", `<div class="card"><div class="card-head"><h2>Banner Details</h2><button class="btn-link" type="button" data-sl-detail-edit>${icon("pen")}Edit</button></div><div class="mini-list" id="sl-details"><p class="muted small">Choose a banner in the table.</p></div></div>`);
  const sl = { term: "", sel: null, tab: "all" };
  // Category, product and video banners: one list in site_settings.page_banners
  // (live as soon as it is saved). The storefront shows category banners on the
  // shop page for that category, product banners on product pages and video
  // banners under the home page hero.
  const PB_TYPES = [["category", "Category"], ["product", "Product"], ["video", "Video"]];
  const pb = { list: [], loaded: false, cats: [], products: [], edit: null };
  async function pbLoad() {
    const [rows, cats, products] = await Promise.all([
      run(db.from("site_settings").select("value").eq("key", "page_banners")),
      run(db.from("categories").select("slug,name").order("sort_order")).catch(() => []),
      run(db.from("products").select("id,name").order("name")).catch(() => [])
    ]);
    try { const parsed = JSON.parse(rows?.[0]?.value || "[]"); pb.list = Array.isArray(parsed) ? parsed : []; } catch { pb.list = []; }
    pb.cats = cats || []; pb.products = products || []; pb.loaded = true;
    slTable();
  }
  async function pbSave(message) {
    await run(db.from("site_settings").upsert([{ key: "page_banners", value: JSON.stringify(pb.list) }]));
    toast(message);
    slTable();
  }
  const pbWhere = (b) => b.type === "category" ? (pb.cats.find((c) => c.slug === b.target)?.name || b.target || "—") : b.type === "product" ? (b.target === "*" ? "Every product page" : pb.products.find((p) => p.id === b.target)?.name || b.target || "—") : "Home page, under the hero";
  function pbTable(type) {
    const label = PB_TYPES.find(([t]) => t === type)[1];
    const list = pb.list.map((b, i) => ({ ...b, i })).filter((b) => b.type === type && (!sl.term || `${b.title} ${b.text}`.toLowerCase().includes(sl.term)));
    $("#sl-table").innerHTML = `<div class="ws-pb-head"><p class="muted small">${type === "category" ? "Shown at the top of the shop page when visitors open that category." : type === "product" ? "Shown under the plant details on product pages." : "A video band on the home page, right under the hero slider."} Changes are live as soon as you save.</p><button class="btn btn-primary btn-small" type="button" data-pb-add="${type}">${icon("plus")}Add ${label.toLowerCase()} banner</button></div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Banner Preview</th><th>Title</th><th>Shown on</th><th>Status</th><th>Actions</th></tr></thead><tbody>${list.map((b) => `<tr><td>${b.image ? `<img class="ws-banner-thumb" src="${esc(b.image)}" alt="">` : `<span class="ws-banner-thumb ws-banner-empty">${icon(type === "video" ? "play" : "image")}</span>`}</td><td><strong>${esc(b.title || "Untitled")}</strong><small class="cell-sub">${esc(b.text || "")}</small></td><td>${esc(pbWhere(b))}</td><td>${b.active !== false ? pill("Active", "ok") : pill("Hidden", "warn")}</td>
      <td class="row-actions"><button class="icon-btn sm" type="button" data-pb-edit="${b.i}" aria-label="Edit ${esc(b.title)}">${icon("pen")}</button><button class="icon-btn sm" type="button" data-pb-toggle="${b.i}" aria-label="${b.active !== false ? "Hide" : "Show"} ${esc(b.title)}">${icon("eye")}</button><button class="icon-btn sm" type="button" data-pb-del="${b.i}" aria-label="Delete ${esc(b.title)}">✕</button></td></tr>`).join("") || `<tr><td colspan="5" class="empty">No ${label.toLowerCase()} banners yet. Click “Add ${label.toLowerCase()} banner”.</td></tr>`}</tbody></table></div>`;
    if (pb.edit) pbForm();
  }
  function pbForm() {
    const b = pb.edit;
    const opts = b.type === "category" ? pb.cats.map((c) => [c.slug, c.name]) : b.type === "product" ? [["*", "Every product page"], ...pb.products.map((p) => [p.id, p.name])] : [];
    $("#pb-editor")?.remove();
    $("#sl-table").insertAdjacentHTML("beforeend", `<form class="ws-pb-form" id="pb-editor"><h3>${b.i == null ? "New" : "Edit"} ${b.type} banner</h3>
      <div class="form-grid">${opts.length ? `<label>${b.type === "category" ? "Category" : "Product"}<select name="target" required>${opts.map(([v, l]) => `<option value="${esc(v)}"${v === b.target ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>` : ""}
      <label>Title<input name="title" maxlength="80" required value="${esc(b.title || "")}"></label>
      <label class="form-wide">Text<textarea name="text" rows="2" maxlength="240">${esc(b.text || "")}</textarea></label>
      ${b.type === "video" ? `<label class="form-wide">Video address (MP4 or WebM, https://… or assets/…)<input name="video" maxlength="500" required placeholder="https://…/plants.mp4" value="${esc(b.video || "")}"></label>` : ""}
      <label class="form-wide">${b.type === "video" ? "Cover image (shown before the video plays)" : "Image"}<span class="ws-pb-img"><input name="image" maxlength="500" placeholder="https://… or assets/…" value="${esc(b.image || "")}"><button class="btn btn-small" type="button" data-pb-pick>Media library</button></span></label>
      <label>Button text<input name="button" maxlength="40" placeholder="Shop now" value="${esc(b.button || "")}"></label>
      <label>Button link<input name="link" maxlength="300" placeholder="shop.html or https://…" value="${esc(b.link || "")}"></label>
      <label class="check"><input type="checkbox" name="active"${b.active !== false ? " checked" : ""}> Show on the website</label></div>
      <div class="ws-pb-actions"><button class="btn btn-primary" type="submit">Save banner</button><button class="btn" type="button" data-pb-cancel>Cancel</button></div></form>`);
    $("#pb-editor").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  const PB_URL = /^(https:\/\/[^\s"'()<>]+|assets\/[\w./-]+)$/;
  const PB_LINK = /^(https:\/\/[^\s"'<>]+|#[A-Za-z0-9_-]*|[a-z0-9-]+\.html([?#][^\s"'<>]*)?)$/;
  slPanel?.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-sl-tab]");
    if (t) { sl.tab = t.dataset.slTab; pb.edit = null; if (!pb.loaded && sl.tab !== "all" && sl.tab !== "hero") await pbLoad().catch(() => {}); slTable(); return; }
    const add = e.target.closest("[data-pb-add]");
    if (add) { pb.edit = { type: add.dataset.pbAdd, active: true, i: null }; pbForm(); return; }
    const ed = e.target.closest("[data-pb-edit]");
    if (ed) { pb.edit = { ...pb.list[Number(ed.dataset.pbEdit)], i: Number(ed.dataset.pbEdit) }; pbForm(); return; }
    const tg = e.target.closest("[data-pb-toggle]");
    if (tg) { const b = pb.list[Number(tg.dataset.pbToggle)]; b.active = b.active === false; await pbSave(b.active ? "Banner shown on the website." : "Banner hidden from the website."); return; }
    const del = e.target.closest("[data-pb-del]");
    if (del && window.confirm("Delete this banner? It disappears from the website straight away.")) { pb.list.splice(Number(del.dataset.pbDel), 1); pb.edit = null; await pbSave("Banner deleted."); return; }
    if (e.target.closest("[data-pb-cancel]")) { pb.edit = null; $("#pb-editor")?.remove(); return; }
    if (e.target.closest("[data-pb-pick]")) { const url = await window.DisomMedia?.pick(); if (url) $("#pb-editor [name=image]").value = url; }
  });
  // Banner Analytics: views and clicks per banner from banner_stats_daily
  // (daily counts only, no personal data).
  const ba = { days: 30, open: false };
  async function baRender() {
    const card = $("#sl-analytics");
    if (!card) return;
    if (!pb.loaded) await pbLoad().catch(() => {});
    const since = new Date(Date.now() - (ba.days - 1) * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    let rows = [];
    try { rows = await run(db.from("banner_stats_daily").select("banner,kind,count").gte("day", since)) || []; } catch { $("#sl-analytics-body").innerHTML = '<p class="muted">Banner numbers could not be loaded. The database update for banner analytics may not be applied yet.</p>'; return; }
    const names = new Map();
    $$(".slide-row", slList).forEach((r) => names.set(`slide:${r.dataset.id}`, { name: $(".slide-meta strong", r)?.textContent || "Slide", type: "Hero Slider" }));
    pb.list.forEach((b) => names.set(`banner:${b.id}`, { name: b.title || "Untitled", type: PB_TYPES.find(([t]) => t === b.type)?.[1] || b.type }));
    const totals = new Map([...names.keys()].map((k) => [k, { view: 0, click: 0 }]));
    rows.forEach((r) => { const t = totals.get(r.banner) || totals.set(r.banner, { view: 0, click: 0 }).get(r.banner); t[r.kind] = (t[r.kind] || 0) + Number(r.count || 0); });
    const list = [...totals.entries()].map(([k, t]) => ({ k, ...t, ...(names.get(k) || { name: "Deleted banner", type: k.startsWith("slide:") ? "Hero Slider" : "Banner" }) })).sort((a, b) => b.view - a.view || b.click - a.click);
    const sum = list.reduce((a, r) => ({ view: a.view + r.view, click: a.click + r.click }), { view: 0, click: 0 });
    const rate = (c, v) => (v ? `${((c / v) * 100).toFixed(1)}%` : "—");
    $("#sl-analytics-body").innerHTML = `<div class="stat-grid ws-stats">${kpi("eye", sum.view, "Banner views", "green")}${kpi("cursor", sum.click, "Button clicks", "lilac")}${kpi("chart", rate(sum.click, sum.view), "Click rate", "peach")}</div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Banner</th><th>Type</th><th>Views</th><th>Clicks</th><th>Click rate</th></tr></thead><tbody>${list.map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td>${tag(r.type, "green")}</td><td>${r.view}</td><td>${r.click}</td><td>${rate(r.click, r.view)}</td></tr>`).join("") || '<tr><td colspan="5" class="empty">No banners yet.</td></tr>'}</tbody></table></div>
      <p class="muted small ws-foot">A view is counted once per visit when at least half of the banner is on screen; a click is a tap on its button. Counting started when this feature went live, so earlier days show nothing.</p>`;
  }
  slPanel?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-sl-analytics]");
    if (btn) {
      ba.open = !ba.open;
      btn.setAttribute("aria-expanded", String(ba.open));
      if (!ba.open) { $("#sl-analytics")?.remove(); return; }
      $("#sl-stats").insertAdjacentHTML("afterend", `<div class="card" id="sl-analytics"><div class="card-head"><h2>${icon("chart")} Banner Analytics</h2><select id="sl-analytics-days" aria-label="Period"><option value="7">Last 7 days</option><option value="30" selected>Last 30 days</option><option value="90">Last 90 days</option></select></div><div id="sl-analytics-body"><p class="muted">Loading…</p></div></div>`);
      $("#sl-analytics-days").value = String(ba.days);
      $("#sl-analytics-days").addEventListener("change", (ev) => { ba.days = Number(ev.target.value); baRender(); });
      $("#sl-analytics").scrollIntoView({ behavior: "smooth", block: "nearest" });
      baRender();
    }
  });
  slPanel?.addEventListener("submit", async (e) => {
    if (e.target.id !== "pb-editor") return;
    e.preventDefault();
    const f = e.target;
    const v = (n) => (f[n] ? f[n].value.trim() : "");
    const item = { id: pb.edit.id || `pb-${Date.now().toString(36)}`, type: pb.edit.type, title: v("title"), text: v("text"), image: v("image"), button: v("button"), link: v("link"), active: f.active.checked };
    if (f.target) item.target = v("target");
    if (pb.edit.type === "video") item.video = v("video");
    if (item.image && !PB_URL.test(item.image)) { toast("The image needs an address starting with https:// or assets/.", true); return; }
    if (item.type === "video" && !(PB_URL.test(item.video) && /\.(mp4|webm)(\?.*)?$/i.test(item.video))) { toast("The video needs an https:// or assets/ address ending in .mp4 or .webm.", true); return; }
    if (item.link && !PB_LINK.test(item.link)) { toast("The button link should look like shop.html, page.html?p=… or https://…", true); return; }
    if (item.button && !item.link) { toast("Add a button link, or leave the button text empty.", true); return; }
    Object.keys(item).forEach((k) => { if (item[k] === "") delete item[k]; });
    if (pb.edit.i == null) pb.list.push(item); else pb.list[pb.edit.i] = item;
    pb.edit = null;
    await pbSave("Banner saved. It is live on the website now.");
  });
  function slTable() {
    const rows = $$(".slide-row", slList);
    const data = rows.map((r) => ({ el: r, id: r.dataset.id, img: $(".slide-thumb", r)?.getAttribute("src"), title: $(".slide-meta strong", r)?.textContent || "Slide", sub: $(".slide-meta em", r)?.textContent || "", active: !r.classList.contains("is-inactive"), state: $(".slide-status .badge:nth-of-type(2)", r)?.textContent || "", updated: ($(".slide-status small", r)?.textContent || "").replace(/^Updated /, "") }));
    const active = data.filter((d) => d.active).length;
    $("#sl-stats").innerHTML = kpi("image", data.length, "Total Banners", "green") + kpi("checkCircle", active, "Active", "green") + kpi("clock", 0, "Scheduled", "lilac") + kpi("eye", data.length - active, "Hidden / Inactive", "peach");
    if (!pb.loaded && !pb.loading) { pb.loading = true; pbLoad().catch(() => {}).finally(() => { pb.loading = false; }); }
    const pbCount = (t) => pb.list.filter((x) => x.type === t).length;
    $("#sl-tabs").innerHTML = `<button type="button" data-sl-tab="all"${sl.tab === "all" ? ' class="is-active"' : ""}>All Banners (${data.length + pb.list.length})</button><button type="button" data-sl-tab="hero"${sl.tab === "hero" ? ' class="is-active"' : ""}>Hero Sliders (${data.length})</button><button type="button" data-ws-go="promos">Promotional</button>${PB_TYPES.map(([t, l]) => `<button type="button" data-sl-tab="${t}"${sl.tab === t ? ' class="is-active"' : ""}>${l} (${pbCount(t)})</button>`).join("")}`;
    const pbActive = pb.list.filter((x) => x.active !== false).length;
    $("#sl-stats").innerHTML = kpi("image", data.length + pb.list.length, "Total Banners", "green") + kpi("checkCircle", active + pbActive, "Active", "green") + kpi("clock", 0, "Scheduled", "lilac") + kpi("eye", data.length - active + pb.list.length - pbActive, "Hidden / Inactive", "peach");
    if (PB_TYPES.some(([t]) => t === sl.tab)) { pbTable(sl.tab); return; }
    $("#pb-editor")?.remove();
    const shown = data.filter((d) => !sl.term || `${d.title} ${d.sub}`.toLowerCase().includes(sl.term));
    $("#sl-table").innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>Banner Preview</th><th>Title</th><th>Type</th><th>Status</th><th>Schedule</th><th>Actions</th></tr></thead><tbody>${shown.map((d) => `<tr data-sl="${esc(d.id)}" class="${d.id === sl.sel ? "is-selected" : ""}"><td><img class="ws-banner-thumb" src="${esc(d.img || "")}" alt=""></td><td><strong>${esc(d.title)}</strong><small class="cell-sub">${esc(d.sub)}</small></td><td>${tag("Hero Slider", "green")}</td><td>${d.active ? pill("Active", "ok") : pill("Inactive", "warn")}${d.state && d.state !== "Live" ? `<small class="cell-sub">${esc(d.state)}</small>` : ""}</td><td>Always On</td>
      <td class="row-actions"><button class="icon-btn sm" type="button" data-sl-act="edit" aria-label="Edit ${esc(d.title)}">${icon("pen")}</button><button class="icon-btn sm" type="button" data-sl-act="duplicate" aria-label="Duplicate ${esc(d.title)}">${icon("layers")}</button><button class="icon-btn sm" type="button" data-sl-act="preview" aria-label="Preview ${esc(d.title)}">${icon("eye")}</button><button class="icon-btn sm" type="button" data-sl-act="delete" aria-label="Delete ${esc(d.title)}">✕</button></td></tr>`).join("") || '<tr><td colspan="6" class="empty">No banners yet. Click Add Banner.</td></tr>'}</tbody></table></div><p class="muted small ws-foot">Showing ${shown.length} of ${data.length} banners. Drag order: use ↑ ↓ in the editor below.</p>`;
    if (sl.tab === "all" && pb.list.length) $("#sl-table").insertAdjacentHTML("beforeend", `<h3 class="ws-h3 ws-pb-other">Category, product and video banners</h3><div class="table-wrap"><table class="data-table"><tbody>${pb.list.map((b) => `<tr><td>${b.image ? `<img class="ws-banner-thumb" src="${esc(b.image)}" alt="">` : ""}</td><td><strong>${esc(b.title || "Untitled")}</strong><small class="cell-sub">${esc(pbWhere(b))}</small></td><td>${tag(PB_TYPES.find(([t]) => t === b.type)?.[1] || b.type, "green")}</td><td>${b.active !== false ? pill("Active", "ok") : pill("Hidden", "warn")}</td><td><button class="btn btn-small" type="button" data-sl-tab="${esc(b.type)}">Manage</button></td></tr>`).join("")}</tbody></table></div>`);
    const d = data.find((x) => x.id === sl.sel) || data[0];
    if (d) $("#sl-details").innerHTML = [["Title", esc(d.title)], ["Type", tag("Hero Slider", "green")], ["Status", d.active ? pill("Active", "ok") : pill("Inactive", "warn")], ["Schedule", "Always On"], ["Last Updated", esc(d.updated)]].map(([k, v]) => `<div class="mini-row"><span class="muted">${k}</span><span>${v}</span></div>`).join("");
    if (!$("#sl-preview").src) $("#sl-preview").src = "../index.html";
  }
  if (slList) new MutationObserver(() => slTable()).observe(slList, { childList: true });
  $("#sl-search")?.addEventListener("input", (e) => { sl.term = e.target.value.trim().toLowerCase(); slTable(); });

  // ── Navigation Menus: main navigation table, menu preview, breadcrumbs ──
  const navPanel = $('[data-section="navigation"]');
  const navLayout = $(".globals-layout", navPanel);
  if (navLayout) {
    const state = $("#nav-state");
    const actions = $(".ws-actions", navPanel);
    const keepNav = [$("#nav-history"), $("#nav-save"), $("#nav-publish")];
    keepNav.forEach((b) => b?.remove());
    actions.innerHTML = `<button class="btn" type="button" data-ws-scroll="#nav-form">${icon("sliders")}Menu Settings</button><button class="btn" type="button" data-ws-scroll="#ws-breadcrumbs">${icon("layers")}Breadcrumbs</button><button class="btn btn-primary" type="button" data-nav-add>${icon("plus")}Add Menu</button>`;
    const form = $("#nav-form");
    const preview = $(".globals-preview", navLayout);
    navLayout.insertAdjacentHTML("beforeend", `<div class="card ws-navmain"><div class="ws-navmain-head"><div><h2>Main Navigation (Header Menus)</h2><p class="muted small">Build and organize your main website menu.</p></div><div class="ws-navmain-state"></div></div>
      <div class="ws-navmain-bar"><select aria-label="Menu"><option>Main Menu</option></select><button class="btn btn-small" type="button" data-nav-add>${icon("plus")}Add Item</button><button class="btn btn-small" type="button" data-nav-add-dropdown>${icon("plus")}Add Dropdown</button><button class="btn btn-small" type="button" data-nav-add-mega>${icon("plus")}Add Mega Menu</button><span class="bw-spacer"></span><span class="ws-navmain-save"></span></div>
      <div class="ws-navmain-body"><div id="ws-menu-table"></div><div class="ws-menu-preview"><div class="card-head"><h2>Menu Preview</h2><span class="ws-menu-seg"></span></div></div></div></div>
      <div class="card ws-navform"><h2>Link details</h2></div>`);
    $(".ws-navmain-state", navLayout).append(state);
    $(".ws-navmain-save", navLayout).append(...keepNav.filter(Boolean));
    $("#nav-save").innerHTML = `${icon("check")}Save Changes`;
    $(".ws-menu-seg", navLayout).append($(".globals-preview-bar .seg", preview));
    $(".ws-menu-preview", navLayout).append($(".bw-canvas", preview));
    preview.remove();
    $(".ws-navform", navLayout).append(form);
    const BC_STYLES = [["classic", "Classic", "Home / Shop / Plant"], ["pill", "Filled / Pill", "Rounded chips"], ["arrow", "Arrow", "Home → Shop → Plant"], ["minimal", "Minimal", "Home · Shop · Plant"], ["icon", "Icon + Text", "⌂ Home › Shop"], ["modern", "Modern", "Card with › arrows"]];
    navPanel.insertAdjacentHTML("beforeend", `<div class="ws-bc-row" id="ws-breadcrumbs"><div class="card"><div class="card-head"><div class="ws-title"><span class="ws-icon">${icon("layers")}</span><div><h2>Breadcrumbs</h2><p class="muted small">The trail above inner pages, e.g. Home › Shop › Indoor plants. Publish to make a change live.</p></div></div><label class="ws-toggle-inline">Enable Breadcrumbs <input type="checkbox" id="ws-bc-enabled"></label></div>
      <h3 class="ws-h3">Breadcrumb Style</h3><div class="ws-bc-styles" role="radiogroup" aria-label="Breadcrumb style">${BC_STYLES.map(([key, label, hint]) => `<button type="button" class="ws-bc-style" role="radio" data-bc-style="${key}"><span>${esc(hint)}</span><strong>${esc(label)}</strong></button>`).join("")}</div></div>
      <div class="card"><h2>Breadcrumb Preview</h2><nav class="ws-bc-preview" id="ws-bc-preview" aria-label="Example breadcrumb"><ol><li><span>Home</span></li><li><span>Shop</span></li><li><span>Indoor plants</span></li><li><strong>Snake Plant</strong></li></ol></nav><h3 class="ws-h3">Settings</h3><div class="mini-row"><span>Show on pages</span><strong id="ws-bc-where">All inner pages</strong></div></div></div>`);
    const bcState = () => window.siteGlobals?.state.drafts.header.breadcrumbs || {};
    const renderBc = () => {
      const bc = bcState();
      const style = bc.style || "classic";
      const on = bc.enabled !== false;
      $("#ws-bc-enabled").checked = on;
      $$("[data-bc-style]").forEach((b) => { const active = b.dataset.bcStyle === style; b.classList.toggle("is-active", active); b.setAttribute("aria-checked", String(active)); });
      $("#ws-bc-preview").dataset.style = style;
      $("#ws-bc-preview").classList.toggle("is-off", !on);
      $("#ws-bc-where").textContent = on ? "All inner pages" : "Hidden on every page";
    };
    const setBc = (patch) => {
      const st = window.siteGlobals?.state;
      if (!st) return;
      const next = { ...bcState(), ...patch };
      if (next.style === "classic") delete next.style;
      if (next.enabled !== false) delete next.enabled;
      if (Object.keys(next).length) st.drafts.header.breadcrumbs = next; else delete st.drafts.header.breadcrumbs;
      window.siteGlobals.changed("header", "navigation");
      renderBc();
    };
    $("#ws-breadcrumbs").addEventListener("click", (e) => { const b = e.target.closest("[data-bc-style]"); if (b) setBc({ style: b.dataset.bcStyle }); });
    $("#ws-bc-enabled").addEventListener("change", (e) => setBc({ enabled: e.target.checked }));
    renderBc();
    document.addEventListener("click", (e) => { if (e.target.closest('[data-nav="navigation"]')) setTimeout(renderBc, 300); });
  }
  const BUILT_IN = [["home", "Home", "/"], ["box", "Shop All", "shop.html"], ["tag", "Categories", "categories.html"], ["layers", "Collections", "collections.html"], ["file", "Plant Care", "journal.html"], ["help", "Help", "help.html"]];
  function menuTable() {
    const links = window.siteGlobals?.state.drafts.header.links || [];
    $("#ws-menu-table").innerHTML = `<div class="ws-menu-list">${BUILT_IN.map(([ic, l, url]) => `<div class="ws-menu-item is-fixed"><span class="ws-grip">⋮⋮</span>${icon(ic)}<strong>${esc(l)}</strong><code>${esc(url)}</code>${url === "dropdown" ? icon("chevron") : ""}<span class="ws-lock" title="Part of the shop's menu">Built in</span></div>`).join("")}
      ${links.map((l, i) => `<div class="ws-menu-item"><span class="ws-grip">⋮⋮</span>${icon("link")}<strong>${esc(l.label || "New link")}</strong><code>${esc(l.link || "")}</code><button class="icon-btn sm" type="button" data-menu-edit="${i}" aria-label="Edit ${esc(l.label)}">${icon("pen")}</button><button class="icon-btn sm" type="button" data-menu-del="${i}" aria-label="Delete ${esc(l.label)}">✕</button></div>`).join("")}</div>`;
  }
  $("#nav-form")?.addEventListener("input", () => setTimeout(menuTable, 0));
  $("#nav-form")?.addEventListener("click", () => setTimeout(menuTable, 0));

  // ── Theme & Appearance: reference arrangement ──
  const thPanel = $('[data-section="theme"]');
  const thTop = $(".ws-theme-top", thPanel);
  if (thTop) {
    const actions = $(".ws-actions", thPanel);
    const keepTh = ["#theme-state", "#theme-history", "#theme-reset", "#theme-save", "#theme-publish"].map((id) => { const el = $(id); el?.remove(); return el; });
    actions.innerHTML = `<button class="btn" type="button" data-ws-scroll=".ws-library">${icon("layers")}Theme Library</button><button class="btn" type="button" data-ws="theme-backup">${icon("history")}Backup &amp; Restore</button>`;
    keepTh[3].classList.add("btn-primary"); keepTh[3].classList.remove("btn-small");
    actions.append(keepTh[3]);
    const layout = $(".globals-layout", thPanel);
    const preview = $(".globals-preview", layout);
    thTop.insertAdjacentHTML("afterbegin", `<div class="card ws-livetheme"><div class="card-head"><span class="pill pill-ok">Live Theme</span><span class="ws-lt-seg"></span></div></div>`);
    $(".ws-lt-seg", thTop).append($(".globals-preview-bar .seg", preview));
    $(".ws-livetheme", thTop).append($(".bw-canvas", preview));
    preview.remove();
    const right = document.createElement("div");
    right.className = "ws-theme-right";
    [...thTop.children].slice(1).forEach((c) => right.append(c));
    thTop.append(right);
    const cur = $(".ws-current-actions", right);
    cur.insertAdjacentHTML("afterbegin", `<span class="ws-th-state"></span>`);
    $(".ws-th-state", cur).append(keepTh[0]);
    cur.insertAdjacentHTML("beforeend", '<span class="ws-th-more"></span>');
    $(".ws-th-more", cur).append(keepTh[1], keepTh[2], keepTh[4]);
    const addl = $(".ws-addl", thPanel);
    addl.insertAdjacentHTML("beforebegin", `<div class="ws-th-bottom"><div class="card ws-library"><div class="card-head"><div class="ws-title"><span class="ws-icon">${icon("palette")}</span><div><h2>Theme Library</h2><p class="muted small">Professional, plant-focused themes for your website.</p></div></div><span class="muted small">Apply one, check the preview, then Publish</span></div>
      <div class="ws-themes"><div class="ws-theme-card is-current"><div class="ws-theme-shot"><iframe title="Current theme" tabindex="-1" loading="lazy" data-th-mini></iframe></div><strong>Current theme</strong><small>(Live after Publish)</small></div>${THEME_PRESETS.map((p) => `<button type="button" class="ws-theme-card ws-theme-preset" data-theme-preset="${p.key}"><span class="ws-theme-shot ws-theme-swatches">${["primary", "accent", "surface-alt", "bg"].map((r) => `<span data-swatch="${(p.show || p.tokens)[r] || ""}"></span>`).join("")}</span><strong>${esc(p.name)}</strong><small>${esc(p.note)}</small></button>`).join("")}</div></div></div>`);
    $$("[data-swatch]", thPanel).forEach((el) => { el.style.background = el.dataset.swatch || "var(--color-forest-700)"; });
    $(".ws-th-bottom", thPanel).append(addl);
    layout.insertAdjacentHTML("beforebegin", '<details class="card ws-allsettings" id="ws-allsettings" open><summary><strong>All colours, fonts and dark mode</strong> <span class="muted small">every setting, with the readability check</span></summary></details>');
    $("#ws-allsettings").append(layout);
  }

  // ── Events ──
  document.addEventListener("click", (event) => {
    const t = event.target;
    const hsBtn = t.closest("[data-hs-act]");
    if (hsBtn) {
      const key = hsBtn.closest("[data-hs]").dataset.hs;
      const row = $(`.section-row[data-key="${key}"]`, hsList);
      const act = hsBtn.dataset.hsAct;
      if (act === "edit") { hs.open = hs.open === key ? null : key; hsTable(); const d = $("details", row); if (d) d.open = true; row.scrollIntoView({ behavior: "smooth", block: "start" }); }
      if (act === "toggle") $("[data-section-toggle]", row)?.click();
      if (act === "up" || act === "down") $(`[data-section-move="${act === "up" ? -1 : 1}"]`, row)?.click();
      return;
    }
    const hsTab = t.closest("[data-hs-tab]"); if (hsTab) { hs.tab = hsTab.dataset.hsTab; hsTable(); return; }
    const slBtn = t.closest("[data-sl-act]");
    if (slBtn) { const id = slBtn.closest("[data-sl]").dataset.sl; $(`.slide-row[data-id="${id}"] [data-act="${slBtn.dataset.slAct}"]`, slList)?.click(); return; }
    const slRow = t.closest("[data-sl]"); if (slRow) { sl.sel = slRow.dataset.sl; slTable(); return; }
    if (t.closest("[data-sl-detail-edit]")) { const id = sl.sel || $(".slide-row", slList)?.dataset.id; if (id) $(`.slide-row[data-id="${id}"] [data-act="edit"]`, slList)?.click(); return; }
    if (t.closest("[data-nav-add]")) { $('[data-add-link="header"]')?.click(); setTimeout(menuTable, 0); return; }
    // A new header link with dropdown items ready to fill in (mega: wide, with photos).
    const dd = t.closest("[data-nav-add-dropdown], [data-nav-add-mega]");
    if (dd && window.siteGlobals) {
      const st = window.siteGlobals.state;
      const mega = dd.hasAttribute("data-nav-add-mega");
      st.drafts.header.links = [...(st.drafts.header.links || []), { label: mega ? "Shop by room" : "More", link: "", children: [{ label: "Indoor plants", link: "shop.html?category=indoor-plants", ...(mega ? { image: "assets/products/peace-lily.webp" } : {}) }], ...(mega ? { mega: true } : {}) }];
      window.siteGlobals.renderNavigation();
      window.siteGlobals.changed("header", "navigation");
      setTimeout(menuTable, 0);
      const row = $$('.nav-link-row[data-list="header"]').at(-1);
      row?.scrollIntoView({ block: "center" });
      row?.querySelector('[data-k="label"]')?.select();
      toast(mega ? "Mega menu added: name it, list its items (Label | address | photo), then Publish." : "Dropdown added: name it, list its items (Label | address), then Publish.");
      return;
    }
    const preset = t.closest("[data-theme-preset]");
    if (preset && window.siteGlobals) {
      const p = THEME_PRESETS.find((x) => x.key === preset.dataset.themePreset);
      if (!p || !window.confirm(`Use “${p.name}”? Its colours replace your current colour choices as a draft. Nothing changes on the website until you Publish.`)) return;
      const st = window.siteGlobals.state;
      st.drafts.theme.tokens = { ...p.tokens };
      window.siteGlobals.renderTheme();
      window.siteGlobals.changed("theme", "theme");
      $$("[data-theme-preset]").forEach((b) => b.classList.toggle("is-current", b === preset));
      toast(`“${p.name}” applied as a draft. Check the preview and the readability check, then Publish.`);
      return;
    }
    if (t.closest("[data-nav-phone]")) { $('.ws-menu-seg [data-device="mobile"], .ws-menu-seg button:last-child')?.click(); $(".ws-menu-preview")?.scrollIntoView({ block: "center" }); return; }
    const me = t.closest("[data-menu-edit]"); if (me) { const input = $$('.nav-link-row[data-list="header"] [data-k="label"]')[Number(me.dataset.menuEdit)]; input?.scrollIntoView({ block: "center" }); input?.focus(); return; }
    const md = t.closest("[data-menu-del]"); if (md) { $$('.nav-link-row[data-list="header"] [data-remove]')[Number(md.dataset.menuDel)]?.click(); setTimeout(menuTable, 0); return; }
    if (t.closest('[data-ws-scroll="#theme-colours"], [data-ws-scroll="[name=\\"headingFont\\"]"], [data-ws-scroll="[name=\\"buttonCorners\\"]"]')) { const d = $("#ws-allsettings"); if (d) d.open = true; }
  }, true);

  const wrap = (name, after) => { const orig = sections[name]; if (orig) sections[name] = async () => { await orig(); await after(); }; };
  wrap("navigation", async () => menuTable());
  wrap("slider", async () => slTable());
  wrap("home-sections", async () => hsTable());
  wrap("theme", async () => { const f = $("[data-th-mini]"); if (f && !f.src) f.src = "../index.html"; });
  const t = TITLES[location.hash.slice(1)];
  if (t && !$("#app-view").hidden) { route(); setTimeout(() => { $("#crumb-page").textContent = t; }, 0); }
})();
