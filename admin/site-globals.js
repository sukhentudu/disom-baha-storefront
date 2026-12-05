// Admin → Theme Settings and Navigation: the site-wide settings every page
// shares (cms_globals "theme", "header" and "footer"). Drafts are saved in the
// database; Publish uses cms_publish_global, every publish is a version that can
// be restored. The preview on the right is the real homepage showing the
// unpublished draft (shared/site-overlay.js, ?globals-preview=1), updated as
// you type. The storefront applies the published versions on every page.
//
// Loaded after admin.js; uses its helpers (db, run, esc, toast, withBusy,
// sections, $ and $$, dateTime).
(() => {
  const PREVIEW_KEY = "disom-cms-globals-preview";
  const ROLE_GROUPS = [
    ["Text", [["text", "Headings and main text"], ["text-soft", "Body text"], ["text-muted", "Secondary text"]]],
    ["Backgrounds", [["bg", "Page background"], ["surface", "Cards and panels"], ["surface-alt", "Soft sage sections"], ["surface-warm", "Warm cream sections"], ["border", "Lines and borders"]]],
    ["Brand", [["primary", "Dark green: buttons, strong surfaces"], ["primary-deep", "Deepest green"], ["on-primary", "Text on dark green"], ["accent", "Accent (terracotta)"], ["accent-deep", "Accent details, ratings"], ["sage", "Sage accents"], ["sage-light", "Light sage fills"], ["footer-text", "Footer text"]]],
  ];
  const DARK_ROLES = [["bg", "Page background"], ["surface", "Cards and panels"], ["surface-alt", "Soft sections"], ["text", "Headings and main text"], ["text-soft", "Body text"], ["strong", "Buttons"], ["strong-surface", "Top strip and footer"], ["accent", "Accent"], ["border", "Lines and borders"]];
  const g = { previewMode: "light", darkDefaults: {}, rows: {}, drafts: { theme: { tokens: {} }, header: {}, footer: {} }, defaults: {}, dirty: new Set(), timer: null };
  const clone = (v) => JSON.parse(JSON.stringify(v ?? {}));
  const HEX = /^#[0-9a-fA-F]{6}$/;
  // The same links shared/site-overlay.js will show (anything else is dropped there).
  const NAV_LINK = /^(https:\/\/[^\s"'<>]+|#[A-Za-z0-9_-]*|[a-z0-9-]+\.html([?#][^\s"'<>]*)?|\?[^\s"'<>]*)$/;

  // ─── Loading ───────────────────────────────────────────────────────────────
  async function loadRows() {
    const rows = await run(db.from("cms_globals").select("key,draft,published,published_version,published_at").in("key", ["theme", "header", "footer"]));
    rows.forEach((r) => { g.rows[r.key] = r; if (!g.dirty.has(r.key)) g.drafts[r.key] = clone(r.draft); });
    g.drafts.theme.tokens = g.drafts.theme.tokens || {};
    if (!Object.keys(g.defaults).length) {
      try {
        const css = await fetch(new URL("../styles.css", location.href), { cache: "no-store" }).then((r) => r.text());
        const root = css.slice(css.indexOf(":root"), css.indexOf("}", css.indexOf(":root")));
        root.replace(/--color-([a-z-]+):\s*(#[0-9a-fA-F]{6})/g, (_, role, hex) => { g.defaults[role] = hex.toLowerCase(); return ""; });
        const at = css.indexOf(':root[data-theme="dark"]');
        if (at >= 0) css.slice(at, css.indexOf("}", at)).replace(/--color-([a-z-]+):\s*(#[0-9a-fA-F]{6})/g, (_, role, hex) => { g.darkDefaults[role] = hex.toLowerCase(); return ""; });
      } catch { /* Colour pickers then start black. */ }
    }
  }

  function writePreview() {
    try { localStorage.setItem(PREVIEW_KEY, JSON.stringify({ ...g.drafts, _previewMode: g.previewMode })); } catch { /* The preview then shows the live site. */ }
  }
  function frameFor(name) {
    const frame = $(`#${name}-preview`);
    if (!frame.src.includes("globals-preview=1")) frame.src = "../index.html?globals-preview=1";
  }

  // ─── Theme ─────────────────────────────────────────────────────────────────
  async function loadTheme() {
    await loadRows();
    renderTheme();
    writePreview();
    frameFor("theme");
    state("theme");
  }

  function renderTheme() {
    const t = g.drafts.theme;
    $("#theme-colours").innerHTML = ROLE_GROUPS.map(([group, roles]) => `<fieldset class="insp-group"><legend>${esc(group)}</legend>${roles.map(([role, label]) => {
      const value = HEX.test(t.tokens?.[role] || "") ? t.tokens[role] : g.defaults[role] || "#000000";
      const changed = HEX.test(t.tokens?.[role] || "") && t.tokens[role].toLowerCase() !== g.defaults[role];
      return `<div class="theme-row${changed ? " is-changed" : ""}"><input type="color" data-role="${role}" value="${esc(value)}" aria-label="${esc(label)}"><span class="grow"><strong>${esc(label)}</strong><code>${esc(value)}</code></span>${changed ? `<button class="btn-link" type="button" data-role-reset="${role}">Original</button>` : ""}</div>`;
    }).join("")}</fieldset>`).join("");
    const form = $("#theme-form");
    form.headingFont.value = t.headingFont || "serif";
    form.bodyFont.value = t.bodyFont || "sans";
    form.buttonCorners.value = t.buttonCorners || "square";
    form.darkMode.value = t.darkMode || "off";
    if (form.glass) form.glass.value = t.glass || "off";
    $("#theme-dark-colours").hidden = !t.darkMode || t.darkMode === "off";
    $("#theme-dark-colours").innerHTML = DARK_ROLES.map(([role, label]) => {
      const value = HEX.test(t.darkTokens?.[role] || "") ? t.darkTokens[role] : g.darkDefaults[role] || "#000000";
      const changed = HEX.test(t.darkTokens?.[role] || "") && t.darkTokens[role].toLowerCase() !== g.darkDefaults[role];
      return `<div class="theme-row${changed ? " is-changed" : ""}"><input type="color" data-dark-role="${role}" value="${esc(value)}" aria-label="Dark mode: ${esc(label)}"><span class="grow"><strong>${esc(label)}</strong><code>${esc(value)}</code></span>${changed ? `<button class="btn-link" type="button" data-dark-reset="${role}">Original</button>` : ""}</div>`;
    }).join("");
    $$("[data-preview-mode]").forEach((b) => b.classList.toggle("is-active", b.dataset.previewMode === g.previewMode));
    renderContrast();
  }

  // WCAG contrast between two colours.
  function contrast(a, b) {
    const lum = (hex) => { const [r, gg, bb] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * gg + 0.0722 * bb; };
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  }
  function renderContrast() {
    const c = (role) => (HEX.test(g.drafts.theme.tokens?.[role] || "") ? g.drafts.theme.tokens[role] : g.defaults[role]);
    const pairs = [["text", "bg", "Main text on the page background"], ["text-soft", "bg", "Body text on the page background"], ["on-primary", "primary", "Text on dark green buttons"], ["text", "surface", "Text on cards"]];
    const rows = pairs.filter(([a, b]) => c(a) && c(b)).map(([a, b, label]) => {
      const ratio = contrast(c(a), c(b));
      const ok = ratio >= 4.5;
      return `<li class="${ok ? "ok" : "bad"}">${ok ? "✓" : "!"} ${esc(label)}: ${ratio.toFixed(1)} : 1${ok ? "" : " (too faint: aim for 4.5 or more)"}</li>`;
    });
    $("#theme-contrast").innerHTML = `<p class="hint"><strong>Readability check</strong></p><ul class="contrast-list">${rows.join("")}</ul>`;
  }

  // ─── Navigation ────────────────────────────────────────────────────────────
  async function loadNavigation() {
    await loadRows();
    renderNavigation();
    writePreview();
    frameFor("nav");
    state("navigation");
  }

  // Dropdown items for a header link: one per line, "Label | address | photo".
  const childText = (l) => (l.children || []).map((c) => [c.label, c.link, c.image].filter(Boolean).join(" | ")).join("\n");
  const subEditor = (l) => `<details class="nav-sub-editor"${l.children?.length ? " open" : ""}><summary>Dropdown items${l.children?.length ? ` (${l.children.length})` : ""}</summary><textarea data-k="children" rows="3" maxlength="3000" aria-label="Dropdown items for ${esc(l.label || "this link")}" placeholder="One per line: Label | address | photo (photo only for mega menus)">${esc(childText(l))}</textarea><label class="check"><input type="checkbox" data-k="mega"${l.mega ? " checked" : ""}> Mega menu: wide, in columns, with photos</label></details>`;
  const linkRows = (list, name) => `${(list || []).map((l, i) => `<div class="nav-link-row" data-list="${name}" data-i="${i}"><input data-k="label" value="${esc(l.label || "")}" placeholder="Label" maxlength="40" aria-label="Link label"><input data-k="link" value="${esc(l.link || "")}" placeholder="journal.html, page.html?p=about or https://…" list="bw-link-list" maxlength="300" aria-label="Link address"><button class="icon-btn sm" type="button" data-move="-1" aria-label="Move up"${i === 0 ? " disabled" : ""}>↑</button><button class="icon-btn sm" type="button" data-move="1" aria-label="Move down"${i === list.length - 1 ? " disabled" : ""}>↓</button><button class="icon-btn sm" type="button" data-remove aria-label="Remove">✕</button>${name === "header" ? subEditor(l) : ""}</div>`).join("")}`;

  function renderNavigation() {
    const h = g.drafts.header;
    const f = g.drafts.footer;
    const ann = h.announcement || [];
    $$("#nav-form [data-ann]").forEach((input, i) => { input.value = ann[i] || ""; });
    $("#nav-header-links").innerHTML = linkRows(h.links || [], "header") || '<p class="muted small">No extra links. The usual menu (Shop all, Categories, Collections, Plant care, Help) always stays.</p>';
    $("#nav-footer-links").innerHTML = linkRows(f.links || [], "footer") || '<p class="muted small">No custom footer links: the footer keeps its usual links.</p>';
    $("#nav-form").copyright.value = f.copyright || "";
  }

  // ─── Saving, publishing, history ───────────────────────────────────────────
  const KEYS = { theme: ["theme"], navigation: ["header", "footer"] };
  function state(screen, text) {
    const el = $(`#${screen === "theme" ? "theme" : "nav"}-state`);
    const keys = KEYS[screen];
    const unpublished = keys.some((k) => JSON.stringify(g.rows[k]?.draft ?? {}) !== JSON.stringify(g.rows[k]?.published ?? {}) || g.dirty.has(k));
    el.textContent = text || (g.dirty.size && keys.some((k) => g.dirty.has(k)) ? "Unsaved changes" : unpublished ? "Draft not published yet" : keys.every((k) => g.rows[k]?.published_version) ? "Live" : "Using the original design");
    el.className = `pill pill-${/Unsaved|not published/.test(el.textContent) ? "warn" : "ok"}`;
  }

  function changed(key, screen) {
    g.dirty.add(key);
    writePreview();
    state(screen);
    clearTimeout(g.timer);
    g.timer = setTimeout(() => save(screen).catch(() => {}), 2500);
  }

  async function save(screen) {
    clearTimeout(g.timer);
    for (const key of KEYS[screen]) {
      if (!g.dirty.has(key)) continue;
      const { error } = await db.from("cms_globals").update({ draft: g.drafts[key] }).eq("key", key);
      if (error) { toast(`Couldn't save: ${error.message.replace(/^CMS: /, "")}`, true); throw new Error(error.message); }
      g.rows[key] = { ...(g.rows[key] || { key }), draft: clone(g.drafts[key]) };
      g.dirty.delete(key);
    }
    state(screen, `Draft saved ${new Date().toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`);
  }

  function problems(screen) {
    const out = [];
    if (screen === "navigation") {
      [...(g.drafts.header.links || []), ...(g.drafts.footer.links || [])].forEach((l) => {
        if (!l.label?.trim()) out.push("a link has no label");
        else if (!(l.children?.length && !String(l.link || "").trim()) && !NAV_LINK.test(String(l.link || "").trim())) out.push(`“${l.label}” needs an address like journal.html, page.html?p=about or https://…`);
        (l.children || []).forEach((c) => {
          if (!c.label?.trim()) out.push(`a dropdown item under “${l.label}” has no label`);
          else if (!NAV_LINK.test(String(c.link || "").trim())) out.push(`“${c.label}” (under “${l.label}”) needs an address like shop.html or https://…`);
          else if (c.image && !/^(https:\/\/[^\s"'()<>]+|assets\/[\w./-]+)$/.test(c.image)) out.push(`the photo for “${c.label}” should be an https:// or assets/ address`);
        });
      });
    }
    return out;
  }

  async function publish(screen) {
    const bad = problems(screen);
    if (bad.length) throw new Error(`Please fix: ${bad.join("; ")}.`);
    if (!window.confirm(screen === "theme" ? "Publish this theme? Every page of the website changes straight away. The previous theme is kept in History." : "Publish the menu, announcement and footer? Every page changes straight away.")) return;
    await save(screen);
    for (const key of KEYS[screen]) {
      const result = await run(db.rpc("cms_publish_global", { p_key: key, p_note: `Published from ${screen === "theme" ? "Theme Settings" : "Navigation"}` }));
      g.rows[key] = { ...g.rows[key], published: clone(g.drafts[key]), published_version: result?.version ?? g.rows[key]?.published_version };
    }
    state(screen, "Published");
    toast("Published. Every page shows it now.");
  }

  async function history(screen) {
    const keys = KEYS[screen];
    const list = await run(db.from("cms_versions").select("entity_id,version,created_at,created_by,note").eq("entity", "global").in("entity_id", keys).order("created_at", { ascending: false }));
    const label = { theme: "Theme", header: "Menu & announcement", footer: "Footer" };
    $("#globals-versions-list").innerHTML = list.length ? list.map((v) => `<div class="mini-row"><span class="grow"><strong>${esc(label[v.entity_id] || v.entity_id)} · version ${v.version}</strong>${v.version === g.rows[v.entity_id]?.published_version ? ' <span class="pill pill-ok">Live</span>' : ""}<span class="cell-sub">${esc(dateTime(v.created_at))} · ${esc(v.created_by || "")}</span></span><button class="btn btn-small" type="button" data-g-restore="${esc(v.entity_id)}:${v.version}">Restore and publish</button></div>`).join("") : '<p class="muted">Nothing published yet.</p>';
    $("#globals-versions-dialog").dataset.screen = screen;
    $("#globals-versions-dialog").showModal();
  }

  // ─── Wiring ────────────────────────────────────────────────────────────────
  function setup() {
    const theme = $("#theme-form");
    theme.addEventListener("input", (event) => {
      const t = g.drafts.theme;
      const role = event.target.dataset.role;
      if (role) {
        t.tokens = t.tokens || {};
        if (event.target.value.toLowerCase() === g.defaults[role]) delete t.tokens[role]; else t.tokens[role] = event.target.value.toLowerCase();
        event.target.closest(".theme-row").querySelector("code").textContent = event.target.value;
        renderContrast();
      }
      const darkRole = event.target.dataset.darkRole;
      if (darkRole) {
        t.darkTokens = t.darkTokens || {};
        if (event.target.value.toLowerCase() === g.darkDefaults[darkRole]) delete t.darkTokens[darkRole]; else t.darkTokens[darkRole] = event.target.value.toLowerCase();
        if (!Object.keys(t.darkTokens).length) delete t.darkTokens;
        event.target.closest(".theme-row").querySelector("code").textContent = event.target.value;
      }
      if (["headingFont", "bodyFont", "buttonCorners", "darkMode", "glass"].includes(event.target.name)) {
        const def = { headingFont: "serif", bodyFont: "sans", buttonCorners: "square", darkMode: "off", glass: "off" }[event.target.name];
        if (event.target.value === def) delete t[event.target.name]; else t[event.target.name] = event.target.value;
      }
      changed("theme", "theme");
    });
    theme.addEventListener("change", (event) => { if (event.target.dataset.role || event.target.dataset.darkRole || event.target.name === "darkMode") renderTheme(); });
    theme.addEventListener("click", (event) => {
      const reset = event.target.closest("[data-role-reset]");
      if (reset) { delete g.drafts.theme.tokens[reset.dataset.roleReset]; renderTheme(); changed("theme", "theme"); }
      const darkReset = event.target.closest("[data-dark-reset]");
      if (darkReset) { delete g.drafts.theme.darkTokens?.[darkReset.dataset.darkReset]; renderTheme(); changed("theme", "theme"); }
      const mode = event.target.closest("[data-preview-mode]");
      if (mode) { g.previewMode = mode.dataset.previewMode; renderTheme(); writePreview(); }
    });
    $("#theme-reset").addEventListener("click", () => {
      if (!window.confirm("Put every colour, font and corner back to the original design? (Saved as a draft; publish to make it live.)")) return;
      g.drafts.theme = { tokens: {} };
      renderTheme();
      changed("theme", "theme");
    });
    $("#theme-save").addEventListener("click", (event) => withBusy(event.currentTarget, () => save("theme")));
    $("#theme-publish").addEventListener("click", (event) => withBusy(event.currentTarget, () => publish("theme")));
    $("#theme-history").addEventListener("click", (event) => withBusy(event.currentTarget, () => history("theme")));

    const nav = $("#nav-form");
    nav.addEventListener("input", (event) => {
      const t = event.target;
      if (t.dataset.ann !== undefined) {
        g.drafts.header.announcement = $$("#nav-form [data-ann]").map((i) => i.value.trim()).filter(Boolean);
        if (!g.drafts.header.announcement.length) delete g.drafts.header.announcement;
        changed("header", "navigation");
      }
      const row = t.closest(".nav-link-row");
      if (row) {
        const key = row.dataset.list;
        const draft = g.drafts[key];
        const link = draft.links[Number(row.dataset.i)];
        if (t.dataset.k === "children") {
          const children = t.value.split("\n").map((line) => line.split("|").map((x) => x.trim())).filter((parts) => parts[0] || parts[1])
            .slice(0, 24).map(([label, address, image]) => ({ label: label || "", link: address || "", ...(image ? { image } : {}) }));
          if (children.length) link.children = children; else delete link.children;
        } else if (t.dataset.k === "mega") {
          if (t.checked) link.mega = true; else delete link.mega;
        } else link[t.dataset.k] = t.value;
        changed(key, "navigation");
      }
      if (t.name === "copyright") { if (t.value.trim()) g.drafts.footer.copyright = t.value; else delete g.drafts.footer.copyright; changed("footer", "navigation"); }
    });
    nav.addEventListener("click", (event) => {
      const add = event.target.closest("[data-add-link]");
      const row = event.target.closest(".nav-link-row");
      if (add) {
        const key = add.dataset.addLink;
        g.drafts[key].links = [...(g.drafts[key].links || []), { label: "", link: "" }];
        renderNavigation();
        changed(key, "navigation");
        $$(`.nav-link-row[data-list="${key}"] input[data-k="label"]`).at(-1)?.focus();
        return;
      }
      if (!row) return;
      const key = row.dataset.list;
      const links = g.drafts[key].links;
      const i = Number(row.dataset.i);
      const move = event.target.closest("[data-move]");
      if (move) { const j = i + Number(move.dataset.move); [links[i], links[j]] = [links[j], links[i]]; }
      else if (event.target.closest("[data-remove]")) links.splice(i, 1);
      else return;
      if (!links.length) delete g.drafts[key].links;
      renderNavigation();
      changed(key, "navigation");
    });
    $("#nav-save").addEventListener("click", (event) => withBusy(event.currentTarget, () => save("navigation")));
    $("#nav-publish").addEventListener("click", (event) => withBusy(event.currentTarget, () => publish("navigation")));
    $("#nav-history").addEventListener("click", (event) => withBusy(event.currentTarget, () => history("navigation")));

    $("#globals-versions-list").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-g-restore]");
      if (!btn) return;
      const [key, version] = btn.dataset.gRestore.split(":");
      if (!window.confirm(`Make this version live again on every page?`)) return;
      withBusy(btn, async () => {
        await run(db.rpc("cms_restore_global_version", { p_key: key, p_version: Number(version), p_publish: true }));
        g.dirty.delete(key);
        $("#globals-versions-dialog").close();
        const screen = $("#globals-versions-dialog").dataset.screen;
        await (screen === "theme" ? loadTheme() : loadNavigation());
        toast(`Version ${version} is live again.`);
      });
    });
    $$("[data-g-device]").forEach((btn) => btn.addEventListener("click", () => {
      const canvas = btn.closest(".globals-layout").querySelector(".bw-canvas");
      $$("[data-g-device]", btn.parentElement).forEach((b) => b.classList.toggle("is-active", b === btn));
      canvas.dataset.device = btn.dataset.gDevice;
      window.DisomEditor?.fitFrame(canvas);
    }));
    window.addEventListener("beforeunload", (event) => { if (g.dirty.size) { event.preventDefault(); event.returnValue = ""; } });
  }

  Object.assign(sections, { theme: loadTheme, navigation: loadNavigation });
  window.siteGlobals = { state: g, changed, renderNavigation, renderTheme };
  setup();
  if (["#theme", "#navigation"].includes(window.location.hash) && !$("#app-view").hidden) route();
})();
