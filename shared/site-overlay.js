// Disom Baha: page-editor overlay reader for the hand-written storefront pages
// (index, product, journal, policies, track). Read-only and small.
//
// The Visual Editor saves an "overlay" for each page: per-device styles for
// elements and sections already in the HTML, plus text, photos and links.
// Text, photos and links reach visitors through site_settings (script.js), as
// before; this script adds the published styles. With ?cms-preview=1 it shows
// the admin's unpublished draft instead (handed over in this browser's
// localStorage only, so nothing unpublished is ever public).
//
// The same code builds the CSS inside the admin's editor, so what the owner
// sees while editing is exactly what visitors get.
(() => {
  // Fixed choices → CSS, the same lists as STYLE_FIELDS in cms-components.js.
  const PAD = { none: "0", sm: "24px", md: "48px", lg: "80px", xl: "120px" };
  const PADX = { none: "0", sm: "16px", md: "32px", lg: "64px" };
  const MARGIN = { none: "0", sm: "16px", md: "32px", lg: "64px" };
  const BG = { none: "transparent", bg: "var(--color-bg)", surface: "var(--color-surface)", "surface-alt": "var(--color-surface-alt)", "surface-warm": "var(--color-surface-warm)", "sage-light": "var(--color-sage-light)", primary: "var(--color-primary)", accent: "var(--color-accent)" };
  const INK = { text: "var(--color-text)", "on-primary": "var(--color-on-primary)", primary: "var(--color-primary)", accent: "var(--color-accent)", muted: "var(--color-text-muted)" };
  const WIDTH = { narrow: "760px", normal: "1120px", wide: "1320px", full: "none" };
  const SCALE = { sm: ".85", md: "1", lg: "1.15", xl: "1.3" };
  const RADIUS = { none: "0", sm: "8px", md: "16px", lg: "28px" };
  const MINH = { none: "0", sm: "240px", md: "400px", lg: "600px", screen: "100vh" };
  const FONT = { serif: "var(--serif)", sans: "var(--sans)" };
  const WEIGHT = { normal: "400", medium: "500", bold: "700" };
  const BORDER = { none: "0", thin: "1px solid var(--color-border)", strong: "2px solid var(--color-primary)" };
  const SHADOW = { none: "none", soft: "0 10px 30px color-mix(in srgb, var(--color-text) 12%, transparent)" };
  const MEDIA = { desktop: "", tablet: "@media (max-width: 1000px)", mobile: "@media (max-width: 720px)" };
  const HEX = /^#[0-9a-fA-F]{3,8}$/;
  const KEY = /^[a-z0-9_]{1,60}$/;
  const SECTION = /^[a-z0-9-]{1,40}$/;

  // "c:hero_title" → the elements it means on the page.
  function selectorFor(target) {
    const [kind, name] = String(target || "").split(":");
    if (kind === "section") return SECTION.test(name || "") ? `[data-home-section="${name}"],[data-cms-section="${name}"]` : "";
    if (!KEY.test(name || "")) return "";
    return { c: `[data-c="${name}"]`, src: `[data-c-src="${name}"]`, bg: `[data-c-bg="${name}"]`, href: `[data-c-href="${name}"]` }[kind] || "";
  }

  function declarations(s) {
    const d = [];
    const add = (prop, value) => d.push(`${prop}:${value} !important`);
    if (s.padTop in PAD) add("padding-top", PAD[s.padTop]);
    if (s.padBottom in PAD) add("padding-bottom", PAD[s.padBottom]);
    if (s.padX in PADX) { add("padding-left", PADX[s.padX]); add("padding-right", PADX[s.padX]); }
    if (s.marginTop in MARGIN) add("margin-top", MARGIN[s.marginTop]);
    if (s.marginBottom in MARGIN) add("margin-bottom", MARGIN[s.marginBottom]);
    if (s.bg === "custom" && HEX.test(s.bgColor || "")) add("background", s.bgColor);
    else if (s.bg in BG) add("background", BG[s.bg]);
    if (s.ink === "custom" && HEX.test(s.inkColor || "")) add("color", s.inkColor);
    else if (s.ink in INK) add("color", INK[s.ink]);
    if (s.font in FONT) add("font-family", FONT[s.font]);
    if (s.weight in WEIGHT) add("font-weight", WEIGHT[s.weight]);
    if (s.scale in SCALE) add("zoom", SCALE[s.scale]);
    if (["left", "center", "right"].includes(s.align)) add("text-align", s.align);
    if (s.width in WIDTH) { add("max-width", WIDTH[s.width]); add("margin-left", "auto"); add("margin-right", "auto"); }
    if (s.minHeight in MINH) add("min-height", MINH[s.minHeight]);
    if (s.radius in RADIUS) { add("border-radius", RADIUS[s.radius]); add("overflow", "hidden"); }
    if (s.border in BORDER) add("border", BORDER[s.border]);
    if (s.shadow in SHADOW) add("box-shadow", SHADOW[s.shadow]);
    if (s.hide === true) add("display", "none");
    return d.join(";");
  }

  function css(doc) {
    const rules = [];
    (doc?.sections || []).forEach((node) => {
      const sel = selectorFor(node.props?.target);
      if (!sel || !node.style) return;
      Object.entries(MEDIA).forEach(([device, media]) => {
        const s = node.style[device];
        if (!s) return;
        const decl = declarations(s);
        if (!decl) return;
        // A section's text colour also reaches its headings and paragraphs.
        const inner = node.props.target.startsWith("section:") && /(^|;)color:/.test(decl)
          ? `${sel.split(",").map((x) => `${x} :is(h1,h2,h3,h4,p,li,strong)`).join(",")}{color:${(decl.match(/(?:^|;)color:([^;]+)/) || [])[1]}}` : "";
        const rule = `${sel}{${decl}}${inner}`;
        rules.push(media ? `${media}{${rule}}` : rule);
      });
    });
    return rules.join("\n");
  }

  // Same text rules as script.js: *word* = accent, new line = line break.
  const escapeHtml = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const markup = (text) => escapeHtml(text).replace(/\*([^*\n]+)\*/g, "<em>$1</em>").replace(/\r?\n/g, "<br>");
  const safeImage = (v) => (/^(https:\/\/[^\s"'()<>]+|assets\/[\w./-]+)$/i.test(String(v || "").trim()) ? String(v).trim() : "");
  const safeLink = (v) => (/^(https:\/\/[^\s"'<>]+|#[A-Za-z0-9_-]*|[a-z0-9-]+\.html([?#][^\s"'<>]*)?|\?[^\s"'<>]*)$/.test(String(v || "").trim()) ? String(v).trim() : "");

  // Draft values on the page (preview and the editor). Published values come from site_settings.
  function applyValues(doc, root = document) {
    (doc?.sections || []).forEach((node) => {
      const p = node.props || {};
      if (!("value" in p) || p.reset) return;
      const [kind, name] = String(p.target || "").split(":");
      if (!KEY.test(name || "")) return;
      const v = String(p.value ?? "");
      if (kind === "c") root.querySelectorAll(`[data-c="${name}"]`).forEach((el) => { if (el.isContentEditable) return; el.innerHTML = markup(v); el.hidden = v.trim() === ""; });
      if (kind === "c") root.querySelectorAll(`[data-c-plain="${name}"]`).forEach((el) => { const t = v.replace(/\*/g, "").replace(/\s+/g, " ").trim(); if (t) el.textContent = t; });
      if (kind === "src" && safeImage(v)) root.querySelectorAll(`[data-c-src="${name}"]`).forEach((el) => el.setAttribute("src", v));
      if (kind === "bg" && safeImage(v)) root.querySelectorAll(`[data-c-bg="${name}"]`).forEach((el) => el.style.setProperty("--category-image", `url("${v}")`));
      if (kind === "href" && safeLink(v)) root.querySelectorAll(`[data-c-href="${name}"]`).forEach((el) => el.setAttribute("href", v));
    });
  }

  function applyCss(doc, root = document) {
    let sheet = root.getElementById("cms-overlay-styles");
    if (!sheet) { sheet = root.createElement("style"); sheet.id = "cms-overlay-styles"; root.head.append(sheet); }
    sheet.textContent = css(doc);
  }

  // ─── Site-wide settings (Theme Settings and Navigation in the admin) ──────
  // theme:  { tokens: { primary: "#1d3b29", … }, headingFont, bodyFont, buttonCorners }
  // header: { announcement: ["…", "…"], links: [{ label, link }] }   extra menu links
  // footer: { links: [{ label, link }], copyright }
  const THEME_ROLES = ["text", "text-soft", "text-muted", "bg", "surface", "surface-alt", "surface-warm", "primary", "primary-deep", "on-primary", "accent", "accent-deep", "border", "sage", "sage-light", "footer-text"];
  const FONT_STACK = { serif: '"Playfair Display", Georgia, serif', sans: '"DM Sans", Arial, sans-serif' };
  const CORNERS = { square: "2px", rounded: "10px", pill: "999px" };
  const DARK_ROLES = ["bg", "surface", "surface-alt", "text", "text-soft", "primary", "strong", "strong-surface", "accent", "border"];

  function themeCss(theme) {
    if (!theme) return "";
    const d = [];
    Object.entries(theme.tokens || {}).forEach(([role, value]) => { if (THEME_ROLES.includes(role) && /^#[0-9a-fA-F]{6}$/.test(value)) d.push(`--color-${role}:${value}`); });
    if (theme.headingFont in FONT_STACK) d.push(`--serif:${FONT_STACK[theme.headingFont]}`);
    if (theme.bodyFont in FONT_STACK) d.push(`--sans:${FONT_STACK[theme.bodyFont]}`);
    if (theme.buttonCorners in CORNERS) d.push(`--radius-button:${CORNERS[theme.buttonCorners]}`);
    // Dark mode colours the owner changed (Theme Settings → Dark mode).
    const dark = Object.entries(theme.darkTokens || {}).filter(([role, value]) => DARK_ROLES.includes(role) && /^#[0-9a-fA-F]{6}$/.test(value)).map(([role, value]) => `--color-${role}:${value}`);
    return `${d.length ? `:root{${d.join(";")}}` : ""}${dark.length ? `:root[data-theme="dark"]{${dark.join(";")}}` : ""}`;
  }

  // Remembers what the page had before, so a later version (or preview) can put it back.
  const originals = new WeakMap();
  const keep = (el) => { if (!originals.has(el)) originals.set(el, el.innerHTML); return originals.get(el); };
  const linkHtml = (l) => (l?.label && safeLink(l.link) ? `<a href="${escapeHtml(safeLink(l.link))}" data-cms-nav>${escapeHtml(l.label)}</a>` : "");
  // A header link with dropdown items (Admin → Navigation): a menu button and
  // its list; "mega" shows a wide panel in columns with optional photos.
  const safeImg = (v) => { const u = String(v || "").trim(); return /^(https:\/\/[^\s"'()<>]+|assets\/[\w./-]+)$/.test(u) ? u : ""; };
  const menuHtml = (l, i) => {
    const items = (l.children || []).filter((c) => c?.label && safeLink(c.link)).slice(0, 24);
    if (!l?.label || !items.length) return linkHtml(l);
    const id = `cms-nav-menu-${i}`;
    const top = safeLink(l.link) ? `<a class="nav-dropdown-all" href="${escapeHtml(safeLink(l.link))}">All ${escapeHtml(l.label)}</a>` : "";
    return `<div class="nav-menu${l.mega ? " nav-menu-mega" : ""}" data-cms-nav><button class="nav-menu-toggle" type="button" aria-expanded="false" aria-controls="${id}">${escapeHtml(l.label)} <svg class="nav-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button><div class="nav-dropdown${l.mega ? " nav-mega" : ""}" id="${id}">${items.map((c) => `<a href="${escapeHtml(safeLink(c.link))}">${l.mega && safeImg(c.image) ? `<img src="${escapeHtml(safeImg(c.image))}" alt="" loading="lazy">` : ""}<span>${escapeHtml(c.label)}</span></a>`).join("")}${top}</div></div>`;
  };

  function applyGlobals(globals, root = document) {
    let sheet = root.getElementById("cms-theme");
    if (!sheet) { sheet = root.createElement("style"); sheet.id = "cms-theme"; root.head.append(sheet); }
    sheet.textContent = themeCss(globals?.theme);
    window.DisomThemeMode?.apply(globals?.theme, globals?._previewMode ?? null);
    const header = globals?.header || {};
    const footer = globals?.footer || {};
    // Breadcrumbs (Admin → Navigation → Breadcrumbs): on/off and style.
    const crumbs = header.breadcrumbs || {};
    const html = root.documentElement;
    if (["pill", "arrow", "minimal", "icon", "modern"].includes(crumbs.style)) html.dataset.crumbs = crumbs.style; else delete html.dataset.crumbs;
    if (crumbs.enabled === false) html.dataset.crumbsOff = ""; else delete html.dataset.crumbsOff;
    root.querySelectorAll(".announcement:not(.cms-preview-bar)").forEach((bar) => {
      const original = keep(bar);
      const lines = (header.announcement || []).map((t) => String(t || "").trim()).filter(Boolean).slice(0, 3);
      if (lines.length) { bar.innerHTML = lines.map((t) => `<span>${escapeHtml(t)}</span>`).join('<span class="announcement-dot">✳</span>'); bar.dataset.cmsReplaced = "1"; }
      else if (bar.dataset.cmsReplaced) { bar.innerHTML = original; delete bar.dataset.cmsReplaced; }
      window.disomAnnouncementTicker?.();
    });
    root.querySelectorAll(".primary-nav").forEach((nav) => {
      nav.querySelectorAll("[data-cms-nav]").forEach((a) => a.remove());
      (header.links || []).slice(0, 8).forEach((l, i) => nav.insertAdjacentHTML("beforeend", menuHtml(l, i)));
      window.disomBindNavMenus?.();
    });
    root.querySelectorAll(".site-footer .footer-links").forEach((box) => {
      const original = keep(box);
      const links = (footer.links || []).slice(0, 12).map(linkHtml).filter(Boolean);
      if (!links.length) {
        if (box.dataset.cmsReplaced) { box.innerHTML = original; delete box.dataset.cmsReplaced; window.applyWhatsappLinks?.(); }
        return;
      }
      const whatsapp = [...box.querySelectorAll("[data-whatsapp]")]; // keep the live WhatsApp link
      box.innerHTML = links.join("");
      box.append(...whatsapp);
      box.dataset.cmsReplaced = "1";
    });
    root.querySelectorAll(".site-footer > small").forEach((small) => {
      const original = keep(small);
      if (String(footer.copyright || "").trim()) small.textContent = footer.copyright;
      else small.innerHTML = original;
    });
  }

  window.DisomOverlay = { css, applyCss, applyValues, selectorFor, markup, safeImage, safeLink, themeCss, applyGlobals, THEME_ROLES, DARK_ROLES };

  // ─── On the storefront ────────────────────────────────────────────────────
  if (/\/admin\//.test(location.pathname)) return;
  const page = (location.pathname.split("/").pop() || "index.html").toLowerCase();
  if (!/^[a-z0-9-]+\.html$/.test(page)) return;
  const config = window.DISOM_BAHA_CONFIG || {};
  const url = String(config.supabaseUrl || "").trim().replace(/\/+$/, "");
  const key = String(config.supabaseAnonKey || "").trim();
  const rpc = (name, body) => fetch(`${url}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: key, "Content-Type": "application/json" }, body: JSON.stringify(body || {}) }).then((r) => (r.ok ? r.json() : null));

  // Site-wide settings: on every page, also inside the editors' frames.
  if (/[?&]globals-preview=1/.test(location.search)) {
    // The admin's unpublished theme / navigation, live while they edit it.
    const read = () => { try { return JSON.parse(localStorage.getItem("disom-cms-globals-preview") || "null"); } catch { return null; } };
    const show = () => applyGlobals(read() || {});
    show();
    window.addEventListener("storage", (e) => { if (e.key === "disom-cms-globals-preview") show(); });
    document.addEventListener("disom:content-applied", show);
  } else {
    const GCACHE = "disom-globals";
    try { const cached = JSON.parse(localStorage.getItem(GCACHE) || "null"); if (cached) applyGlobals(cached); } catch { /* Not available. */ }
    if (url && key) rpc("cms_get_globals").then((all) => {
      const g = { theme: all?.theme?.doc || null, header: all?.header?.doc || null, footer: all?.footer?.doc || null };
      applyGlobals(g);
      try { localStorage.setItem(GCACHE, JSON.stringify(g)); } catch { /* Not available. */ }
    }).catch(() => { /* The page keeps its own look. */ });
  }

  if (window.parent !== window && /[?&](visual-edit|builder)=1/.test(location.search)) return; // the editor draws the overlay
  if (page === "page.html") return; // builder pages have no overlay
  const CACHE = `disom-overlay-${page}`;

  if (/[?&]cms-preview=1/.test(location.search)) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem("disom-cms-overlay-preview") || "null"); } catch { saved = null; }
    if (saved?.path !== page || !saved.doc) return;
    const show = () => { applyCss(saved.doc); applyValues(saved.doc); };
    show();
    document.addEventListener("disom:content-applied", show);
    const bar = document.createElement("div");
    bar.className = "announcement cms-preview-bar";
    bar.textContent = "Preview of your unpublished changes. Only you can see this.";
    document.body.prepend(bar);
    return;
  }

  // Published styles: last known straight away (no flash), then the current ones.
  try { const cached = JSON.parse(localStorage.getItem(CACHE) || "null"); if (cached) applyCss(cached); } catch { /* Not available. */ }
  if (!url || !key) return;
  rpc("cms_get_overlay", { p_path: page })
    .then((overlay) => {
      const doc = overlay?.doc || { sections: [] };
      applyCss(doc);
      try { if (overlay?.doc) localStorage.setItem(CACHE, JSON.stringify(doc)); else localStorage.removeItem(CACHE); } catch { /* Not available. */ }
    })
    .catch(() => { /* The page keeps its own look. */ });
})();
