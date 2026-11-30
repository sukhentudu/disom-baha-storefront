// Admin → Visual Editor: the real storefront in a frame, with its editable
// text, photos and links outlined. Click one to edit it in the side panel, or
// double-click text to type on the page. Changes show at once and go live with
// "Publish changes". It writes the same site_settings keys as Pages → Page text
// & photos, and the storefront shows them the same way (script.js,
// applyPageContent), so there is one copy of the content.
//
// Loaded after admin.js; uses its helpers (db, run, esc, toast, withBusy,
// uploadImage, resolveImage, elementToMarkup, sections, $ and $$). The frame is
// same-origin, so this script works on the frame's page directly: nothing is
// added to the storefront pages and visitors never load editor code.
(() => {
  const STORE_PAGES = [
    ["index.html", "Homepage"],
    ["product.html?product=snake", "Product page"],
    ["journal.html", "Journal"],
    ["policies.html", "Delivery & plant promise"],
    ["track.html", "Track an order"],
  ];
  const IMAGE_RE = /^(https:\/\/[^\s"'()<>]+|assets\/[\w./-]+)$/i;
  const LINK_RE = /^(https:\/\/[^\s"'<>]+|#[A-Za-z0-9_-]*|[a-z0-9-]+\.html([?#][^\s"'<>]*)?|\?[^\s"'<>]*)$/;
  const ve = { page: "index.html", saved: {}, defaults: {}, pending: {}, history: [], future: [], selected: null, ready: false };

  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const frameDoc = () => $("#ve-frame").contentDocument;
  const markup = (text) => esc(text).replace(/\*([^*\n]+)\*/g, "<em>$1</em>").replace(/\r?\n/g, "<br>");
  // The value the website would show for a key with the pending changes applied.
  const current = (key) => (has(ve.pending, key) ? (ve.pending[key] ?? ve.defaults[key] ?? "") : has(ve.saved, key) ? ve.saved[key] : ve.defaults[key] ?? "");

  async function loadVisualEditor() {
    const [rows, pages] = await Promise.all([
      run(db.from("site_settings").select("key,value")),
      db.from("cms_pages").select("id,title,slug,status").neq("status", "archived").order("title").then((r) => r.data || []),
    ]);
    ve.saved = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    $("#ve-page").innerHTML = `<optgroup label="Website pages">${STORE_PAGES.map(([v, l]) => `<option value="${esc(v)}"${v === ve.page ? " selected" : ""}>${esc(l)}</option>`).join("")}</optgroup>
      ${pages.length ? `<optgroup label="Pages made in the Website Builder">${pages.map((p) => `<option value="cms:${esc(p.id)}">${esc(p.title)}${p.status === "published" ? "" : " (draft)"}</option>`).join("")}</optgroup>` : ""}`;
    if (!ve.ready) { ve.ready = true; openPage(ve.page); }
    updateBar();
  }

  async function openPage(page) {
    ve.page = page;
    ve.selected = null;
    showPanel();
    // Defaults: the text written in the page's HTML, for "Original".
    try {
      const html = await fetch(new URL(`../${page.split("?")[0]}`, location.href), { cache: "no-store" }).then((r) => r.text());
      const doc = new DOMParser().parseFromString(html, "text/html");
      doc.querySelectorAll("[data-c]").forEach((el) => { ve.defaults[el.dataset.c] ??= elementToMarkup(el); });
      doc.querySelectorAll("[data-c-src]").forEach((el) => { ve.defaults[el.dataset.cSrc] ??= el.getAttribute("src") || ""; });
      doc.querySelectorAll("[data-c-href]").forEach((el) => { ve.defaults[el.dataset.cHref] ??= el.getAttribute("href") || ""; });
      doc.querySelectorAll("[data-c-bg]").forEach((el) => { ve.defaults[el.dataset.cBg] ??= ((el.getAttribute("style") || "").match(/url\(['"]?([^'")]+)['"]?\)/) || [])[1] || ""; });
    } catch { /* "Original" is then unavailable for this page. */ }
    const frame = $("#ve-frame");
    frame.onload = attach;
    requestAnimationFrame(() => window.cmsFitFrame?.($("#ve-canvas")));
    frame.src = `../${page}${page.includes("?") ? "&" : "?"}visual-edit=1`;
  }

  // ─── Frame overlay ─────────────────────────────────────────────────────────

  function attach() {
    const doc = frameDoc();
    if (!doc?.body) return;
    doc.documentElement.classList.add("ve-editing");
    doc.querySelectorAll("[data-c], [data-c-src], [data-c-bg], [data-c-href]").forEach((el) => el.setAttribute("data-ve", ""));
    doc.addEventListener("click", onFrameClick, true);
    doc.addEventListener("submit", (event) => event.preventDefault(), true);
    doc.addEventListener("dblclick", onFrameDblClick, true);
    doc.addEventListener("keydown", (event) => {
      if (event.target.isContentEditable) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? redo() : undo(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") { event.preventDefault(); redo(); }
    });
    // The page loads its saved content a moment after it opens; put pending edits back on top.
    applyAll();
    setTimeout(applyAll, 1200);
  }

  const editableOf = (target) => target.closest?.("[data-c], [data-c-src], [data-c-bg], [data-c-href]");

  function onFrameClick(event) {
    const el = editableOf(event.target);
    if (event.target.closest("a, button, label, input, select, textarea, summary")) event.preventDefault();
    if (event.target.isContentEditable) return;
    if (!el) {
      if (event.target.closest(".hero-carousel")) select({ note: "hero" });
      else if (event.target.closest("[data-c-sections]")) select({ note: "sections" });
      else if (event.target.closest("#product-grid, .product-card, .product-page, [data-product-grid]")) select({ note: "products" });
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    select(describe(el));
  }

  function onFrameDblClick(event) {
    const el = event.target.closest("[data-c]");
    if (!el || el.isContentEditable) return;
    event.preventDefault();
    select(describe(el));
    const key = el.dataset.c;
    const before = current(key);
    el.textContent = before;
    el.contentEditable = "plaintext-only";
    if (el.contentEditable !== "plaintext-only") el.contentEditable = "true";
    el.focus();
    const done = (save) => {
      el.removeEventListener("blur", onBlur);
      el.removeEventListener("keydown", onKey);
      el.contentEditable = "false";
      el.removeAttribute("contenteditable");
      const value = el.innerText.replace(/ /g, " ").replace(/\n{3,}/g, "\n\n").trim();
      if (save && value !== before) commit(key, value);
      else applyKey(key);
    };
    const onBlur = () => done(true);
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); done(false); }
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); el.blur(); }
    };
    el.addEventListener("blur", onBlur);
    el.addEventListener("keydown", onKey);
  }

  // What can be edited on this element: its text, its photo, its link.
  function describe(el) {
    const link = el.closest("[data-c-href]") || el.querySelector?.("[data-c-href]");
    const text = el.dataset.c ? el : el.querySelector?.("[data-c]");
    return {
      el,
      text: text?.dataset.c || null,
      image: el.dataset.cSrc || el.dataset.cBg || null,
      link: link?.dataset.cHref || null,
    };
  }

  function select(info) {
    const doc = frameDoc();
    doc?.querySelectorAll(".ve-selected").forEach((n) => n.classList.remove("ve-selected"));
    info.el?.classList.add("ve-selected");
    ve.selected = info;
    showPanel();
  }

  // ─── Applying values to the frame ──────────────────────────────────────────

  function applyKey(key) {
    const doc = frameDoc();
    if (!doc) return;
    const value = String(current(key) ?? "");
    doc.querySelectorAll(`[data-c="${CSS.escape(key)}"]`).forEach((el) => { if (!el.isContentEditable) { el.innerHTML = markup(value); el.hidden = value.trim() === ""; } });
    doc.querySelectorAll(`[data-c-plain="${CSS.escape(key)}"]`).forEach((el) => { const v = value.replace(/\*/g, "").replace(/\s+/g, " ").trim(); if (v) el.textContent = v; });
    doc.querySelectorAll(`[data-c-src="${CSS.escape(key)}"]`).forEach((el) => { if (IMAGE_RE.test(value)) el.setAttribute("src", value); });
    doc.querySelectorAll(`[data-c-bg="${CSS.escape(key)}"]`).forEach((el) => { if (IMAGE_RE.test(value)) el.style.setProperty("--category-image", `url("${value}")`); });
    doc.querySelectorAll(`[data-c-href="${CSS.escape(key)}"]`).forEach((el) => { if (LINK_RE.test(value)) el.setAttribute("href", value); });
  }
  const applyAll = () => Object.keys(ve.pending).forEach(applyKey);

  // ─── Changes, undo, redo ───────────────────────────────────────────────────

  function commit(key, value, { merge = false } = {}) {
    const before = has(ve.pending, key) ? { v: ve.pending[key] } : null;
    const last = ve.history[ve.history.length - 1];
    if (merge && last && last.key === key && Date.now() - last.at < 900) { last.after = value; last.at = Date.now(); }
    else ve.history.push({ key, before, after: value, at: Date.now() });
    if (ve.history.length > 100) ve.history.shift();
    ve.future = [];
    setPending(key, value);
  }

  function setPending(key, value) {
    if (value === undefined) delete ve.pending[key];
    else ve.pending[key] = value;
    // A change back to what is already live is no change.
    if (has(ve.pending, key) && ve.pending[key] !== null && ve.pending[key] === (has(ve.saved, key) ? ve.saved[key] : ve.defaults[key])) delete ve.pending[key];
    if (has(ve.pending, key) && ve.pending[key] === null && !has(ve.saved, key)) delete ve.pending[key];
    applyKey(key);
    updateBar();
    refreshPanelValues();
  }

  function undo() {
    const step = ve.history.pop();
    if (!step) return;
    ve.future.push(step);
    setPending(step.key, step.before ? step.before.v : undefined);
  }

  function redo() {
    const step = ve.future.pop();
    if (!step) return;
    ve.history.push(step);
    setPending(step.key, step.after);
  }

  function updateBar() {
    const count = Object.keys(ve.pending).length;
    const state = $("#ve-state");
    state.textContent = count ? `${count} unpublished change${count === 1 ? "" : "s"}` : "No changes";
    state.className = `pill pill-${count ? "warn" : "ok"}`;
    $("#ve-save").disabled = !count;
    $("#ve-discard").disabled = !count;
    $("#ve-undo").disabled = !ve.history.length;
    $("#ve-redo").disabled = !ve.future.length;
  }

  async function publish() {
    const upserts = [];
    const removals = [];
    for (const [key, value] of Object.entries(ve.pending)) {
      if (value === null || value === ve.defaults[key]) { if (has(ve.saved, key)) removals.push(key); }
      else upserts.push({ key, value: String(value) });
    }
    if (upserts.length) await run(db.from("site_settings").upsert(upserts));
    if (removals.length) await run(db.from("site_settings").delete().in("key", removals));
    upserts.forEach(({ key, value }) => { ve.saved[key] = value; });
    removals.forEach((key) => { delete ve.saved[key]; });
    ve.pending = {};
    ve.history = [];
    ve.future = [];
    updateBar();
    showPanel();
    toast("Published. Visitors see the changes now.");
  }

  // ─── Side panel ────────────────────────────────────────────────────────────

  const NOTES = {
    hero: ["The banner slider", "The homepage slides have their own editor with scheduling and preview.", "#slider", "Open Banners & Sliders"],
    sections: ["Delivery & plant promise sections", "These numbered sections are edited as a list.", "#pages", "Open Page text & photos"],
    products: ["Products", "Plant names, prices and photos come from your product list.", "#products", "Open Products"],
  };

  function showPanel() {
    const panel = $("#ve-panel");
    const sel = ve.selected;
    if (!sel) {
      panel.innerHTML = `<p class="hint">Click any outlined text, photo or button on the page. Double-click text to type straight onto the page. Changes show at once; <strong>Publish changes</strong> puts them live.</p>
        <p class="hint">Wrap a word in <strong>*stars*</strong> for the green italic style. Press Shift+Enter for a new line.</p>`;
      return;
    }
    if (sel.note) {
      const [title, text, href, label] = NOTES[sel.note];
      panel.innerHTML = `<h3>${esc(title)}</h3><p class="hint">${esc(text)}</p><a class="btn btn-small" href="${href}">${esc(label)} →</a>`;
      return;
    }
    const parts = [];
    if (sel.text) parts.push(`<label>Text <small>*word* = green italic</small><textarea id="ve-text" rows="${Math.min(8, String(current(sel.text)).split("\n").length + 2)}" maxlength="1000"></textarea></label>
      <button class="btn-link" type="button" data-ve-original="${esc(sel.text)}">Use the original text</button>`);
    if (sel.image) parts.push(`<div class="field-image"><label>Photo <small>https:// address or upload</small><input id="ve-image" maxlength="500"></label>
      <div class="field-image-row"><img id="ve-image-preview" alt=""><label class="btn btn-small file-btn">Upload<input type="file" accept="image/png,image/jpeg,image/webp" id="ve-upload"></label></div>
      <button class="btn-link" type="button" data-ve-original="${esc(sel.image)}">Use the original photo</button></div>`);
    if (sel.link) parts.push(`<label>Button link <small>index.html#shop, page.html?p=… or https://…</small><input id="ve-link" maxlength="500" list="bw-link-list"></label>
      <button class="btn-link" type="button" data-ve-original="${esc(sel.link)}">Use the original link</button>`);
    panel.innerHTML = `<h3>${sel.image && !sel.text ? "Photo" : sel.link && !sel.text ? "Button" : "Text"}</h3>${parts.join("")}<p class="hint small">Shows on the page straight away. Visitors see it after <strong>Publish changes</strong>.</p>`;
    refreshPanelValues();
  }

  function refreshPanelValues() {
    const sel = ve.selected;
    if (!sel || sel.note) return;
    const set = (id, value) => { const el = $(id); if (el && document.activeElement !== el) el.value = value; };
    if (sel.text) set("#ve-text", current(sel.text));
    if (sel.image) { set("#ve-image", current(sel.image)); const img = $("#ve-image-preview"); if (img) img.src = resolveImage(current(sel.image)); }
    if (sel.link) set("#ve-link", current(sel.link));
  }

  function setupVisualEditor() {
    $("#ve-page").addEventListener("change", (event) => {
      const value = event.target.value;
      if (value.startsWith("cms:")) {
        event.target.value = ve.page;
        location.hash = "#builder";
        setTimeout(() => window.cmsBuilder?.openPage(value.slice(4)), 50);
        return;
      }
      openPage(value);
    });
    $$("[data-ve-device]").forEach((btn) => btn.addEventListener("click", () => {
      $$("[data-ve-device]").forEach((b) => b.classList.toggle("is-active", b === btn));
      $("#ve-canvas").dataset.device = btn.dataset.veDevice;
      window.cmsFitFrame?.($("#ve-canvas"));
    }));
    $("#ve-undo").addEventListener("click", undo);
    $("#ve-redo").addEventListener("click", redo);
    $("#ve-discard").addEventListener("click", () => {
      if (!window.confirm("Discard all unpublished changes?")) return;
      ve.pending = {};
      ve.history = [];
      ve.future = [];
      updateBar();
      openPage(ve.page);
    });
    $("#ve-save").addEventListener("click", (event) => withBusy(event.currentTarget, publish));

    const panel = $("#ve-panel");
    panel.addEventListener("input", (event) => {
      const sel = ve.selected;
      if (!sel) return;
      if (event.target.id === "ve-text") commit(sel.text, event.target.value, { merge: true });
      if (event.target.id === "ve-image") {
        const v = event.target.value.trim();
        event.target.setCustomValidity(v && !IMAGE_RE.test(v) ? "Use an https:// address or upload a photo." : "");
        if (!v || IMAGE_RE.test(v)) commit(sel.image, v || null, { merge: true });
      }
      if (event.target.id === "ve-link") {
        const v = event.target.value.trim();
        event.target.setCustomValidity(v && !LINK_RE.test(v) ? "Use a page like index.html#shop, page.html?p=about or an https:// address." : "");
        if (!v || LINK_RE.test(v)) commit(sel.link, v || null, { merge: true });
      }
    });
    panel.addEventListener("change", async (event) => {
      if (event.target.id !== "ve-upload" || !event.target.files?.[0]) return;
      const label = event.target.closest(".file-btn");
      label.classList.add("is-busy");
      try { commit(ve.selected.image, await uploadImage(event.target.files[0], "pages")); toast("Photo added. Publish to make it live."); }
      catch (error) { toast(error.message, true); }
      finally { label.classList.remove("is-busy"); event.target.value = ""; }
    });
    panel.addEventListener("click", (event) => {
      const original = event.target.closest("[data-ve-original]");
      if (original) commit(original.dataset.veOriginal, null);
    });
    document.addEventListener("keydown", (event) => {
      if ($('[data-section="visual-editor"]').hidden || event.target.closest("input, textarea, select")) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? redo() : undo(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") { event.preventDefault(); redo(); }
    });
    window.addEventListener("beforeunload", (event) => { if (Object.keys(ve.pending).length) { event.preventDefault(); event.returnValue = ""; } });
  }

  Object.assign(sections, { "visual-editor": loadVisualEditor });
  window.visualEditor = { state: ve };
  setupVisualEditor();
  if (window.location.hash === "#visual-editor" && !$("#app-view").hidden) route();
})();
