// Admin → Live Visual Editor (direct editing mode). The real storefront page
// opens in a frame; click any outlined text, photo, button or section to edit
// it, with a floating toolbar on the page and the shared inspector on the right.
//
// It runs on the same shared engine as the Website Builder
// (shared/editor-engine.js + shared/editor-inspector.js): one document, one
// undo/redo history, one set of style fields, drafts, versions and publishing.
//
//   Storefront pages (index, product, journal, policies, track): the document is
//   the page's overlay (cms_pages, kind = 'overlay'). Each edited element is a
//   bind-* node pointing at markup already in the HTML. Publishing writes its
//   text, photos and links to site_settings (as the Pages screen did) and its
//   styles go live through shared/site-overlay.js.
//   Builder pages: the same page document the Website Builder edits, shown in
//   direct mode (page.html?builder=1&direct=1) with the toolbar on the page.
//
// Loaded after admin.js and builder.js; uses admin.js helpers (db, run, esc,
// toast, withBusy, uploadImage, resolveImage, elementToMarkup, sections, $, $$).
(() => {
  const CMS = window.DisomCMS;
  const E = window.DisomEditor;
  if (!CMS || !E) return;
  const STORE_PAGES = [
    ["index.html", "Homepage"],
    ["product.html", "Product page"],
    ["journal.html", "Journal"],
    ["policies.html", "Delivery & plant promise"],
    ["track.html", "Track an order"],
  ];
  const FRAME_QUERY = { "product.html": "product=snake" };
  const OVERLAY_PREVIEW = "disom-cms-overlay-preview";
  const PAGE_PREVIEW = "disom-cms-page-preview";
  const TARGETS = "[data-c], [data-c-src], [data-c-bg], [data-c-href], [data-home-section], [data-cms-section]";
  const ve = { mode: null, path: "index.html", row: null, settings: {}, defaults: {}, pages: [], frameReady: false, device: "desktop", touched: new Set() };

  const engine = E.createEngine({ CMS, needsSeo: false, save: (doc) => saveDoc(doc) });
  const frame = () => $("#ve-frame");
  const frameDoc = () => frame()?.contentDocument;
  const overlayApi = () => frame()?.contentWindow?.DisomOverlay;

  // ─── Targets on a storefront page ──────────────────────────────────────────
  // An element → "c:hero_title" (text), "src:hero_image" (photo), "href:promo_link"
  // (button link) or "section:hero".
  function targetOf(el) {
    if (el.dataset.c) return `c:${el.dataset.c}`;
    if (el.dataset.cSrc) return `src:${el.dataset.cSrc}`;
    if (el.dataset.cBg) return `bg:${el.dataset.cBg}`;
    if (el.dataset.cHref) return `href:${el.dataset.cHref}`;
    const s = el.dataset.homeSection || el.dataset.cmsSection;
    return s ? `section:${s}` : null;
  }
  const idFor = (target) => target.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 40);
  const nodeFor = (target) => engine.find(idFor(target))?.node || null;
  const elementsFor = (target) => [...(frameDoc()?.querySelectorAll(overlayApi()?.selectorFor(target) || "#none") || [])];

  // The value visitors see today: saved in site_settings, else what the HTML says.
  function liveValue(target) {
    const [kind, key] = target.split(":");
    if (kind === "section") return "";
    return Object.prototype.hasOwnProperty.call(ve.settings, key) ? ve.settings[key] : ve.defaults[`${kind}:${key}`] ?? "";
  }
  // The value with the draft applied.
  function draftValue(target) {
    const node = nodeFor(target);
    if (node?.props?.reset) return ve.defaults[target] ?? "";
    if (node && typeof node.props?.value === "string") return node.props.value;
    return liveValue(target);
  }

  async function loadDefaults(path) {
    try {
      const html = await fetch(new URL(`../${path}`, location.href), { cache: "no-store" }).then((r) => r.text());
      const doc = new DOMParser().parseFromString(html, "text/html");
      doc.querySelectorAll("[data-c]").forEach((el) => { ve.defaults[`c:${el.dataset.c}`] ??= elementToMarkup(el); });
      doc.querySelectorAll("[data-c-src]").forEach((el) => { ve.defaults[`src:${el.dataset.cSrc}`] ??= el.getAttribute("src") || ""; });
      doc.querySelectorAll("[data-c-href]").forEach((el) => { ve.defaults[`href:${el.dataset.cHref}`] ??= el.getAttribute("href") || ""; });
      doc.querySelectorAll("[data-c-bg]").forEach((el) => { ve.defaults[`bg:${el.dataset.cBg}`] ??= ((el.getAttribute("style") || "").match(/url\(['"]?([^'")]+)['"]?\)/) || [])[1] || ""; });
    } catch { /* "Original" is then the current value. */ }
  }

  // ─── Loading ───────────────────────────────────────────────────────────────

  async function loadVisualEditor() {
    const [rows, pages] = await Promise.all([
      run(db.from("site_settings").select("key,value")),
      db.from("cms_pages").select("id,title,slug,status,kind").neq("status", "archived").neq("kind", "overlay").order("title").then((r) => r.data || []),
    ]);
    ve.settings = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    ve.pages = pages;
    $("#ve-page").innerHTML = `<optgroup label="Website pages">${STORE_PAGES.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("")}</optgroup>
      ${pages.length ? `<optgroup label="Pages made in the Website Builder">${pages.map((p) => `<option value="cms:${esc(p.id)}">${esc(p.title)}${p.status === "published" ? "" : " (draft)"}</option>`).join("")}</optgroup>` : ""}`;
    const want = window.visualEditor?.pending || (ve.mode === "cms" ? `cms:${ve.row?.id}` : ve.path);
    window.visualEditor.pending = null;
    $("#ve-page").value = want;
    if (!ve.mode || want !== currentValue()) await openTarget(want);
    else updateBar();
  }
  const currentValue = () => (ve.mode === "cms" ? `cms:${ve.row?.id}` : ve.path);

  async function openTarget(value) {
    if (engine.state.dirty) await engine.save().catch(() => {});
    if (String(value).startsWith("cms:")) return openCmsPage(value.slice(4));
    return openStorePage(value);
  }

  async function openStorePage(path) {
    ve.mode = "store";
    ve.path = path;
    ve.frameReady = false;
    ve.touched = new Set();
    await loadDefaults(path);
    let [row] = await run(db.from("cms_pages").select("*").eq("kind", "overlay").eq("target_path", path));
    if (!row) {
      const label = STORE_PAGES.find(([p]) => p === path)?.[1] || path;
      const { data, error } = await db.from("cms_pages").insert({ kind: "overlay", target_path: path, slug: `overlay-${path.replace(/\.html$/, "")}`, title: `${label} (page edits)`, draft: { v: 1, sections: [] } }).select("*");
      if (error) throw new Error(error.message.replace(/^CMS: /, ""));
      row = data[0];
    }
    ve.row = row;
    engine.load(row.draft || { v: 1, sections: [] }, { selected: null });
    setState(row.status === "published" ? `Live · version ${row.published_version}` : "No changes yet", "ok");
    frame().onload = attachStore;
    frame().src = `../${path}?visual-edit=1${FRAME_QUERY[path] ? `&${FRAME_QUERY[path]}` : ""}`;
    E.fitFrame($("#ve-canvas"));
    renderPanel();
  }

  async function openCmsPage(id) {
    const [row] = await run(db.from("cms_pages").select("*").eq("id", id));
    if (!row) { toast("That page no longer exists.", true); return; }
    ve.mode = "cms";
    ve.row = row;
    ve.frameReady = false;
    engine.load(row.draft || { v: 1, sections: [] }, { selected: null });
    setState(row.status === "published" ? `Live · version ${row.published_version}` : "Draft", "ok");
    frame().onload = null;
    frame().src = `../page.html?builder=1&direct=1&page=${encodeURIComponent(id)}`;
    E.fitFrame($("#ve-canvas"));
    renderPanel();
  }

  // ─── Storefront page in the frame ──────────────────────────────────────────

  function attachStore() {
    const doc = frameDoc();
    if (!doc?.body || ve.mode !== "store") return;
    ve.frameReady = true;
    doc.documentElement.classList.add("ve-editing");
    const mark = () => doc.querySelectorAll(TARGETS).forEach((el) => el.setAttribute("data-ve", ""));
    mark();
    doc.addEventListener("click", onFrameClick, true);
    doc.addEventListener("submit", (event) => event.preventDefault(), true);
    doc.addEventListener("dblclick", onFrameDblClick, true);
    doc.addEventListener("keydown", (event) => {
      if (event.target.isContentEditable) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? engine.redo() : engine.undo(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") { event.preventDefault(); engine.redo(); }
      if (event.key === "Escape") select(null);
    });
    frame().contentWindow.addEventListener("scroll", placeToolbar, { passive: true });
    frame().contentWindow.addEventListener("resize", placeToolbar);
    // The page loads its saved content a moment after it opens; put the draft back on top.
    doc.addEventListener("disom:content-applied", () => { mark(); paint(); });
    paint();
  }

  // Draws the draft onto the page: styles for every node, values for every
  // element the draft (or this session's undo history) touched.
  function paint() {
    const api = overlayApi();
    const doc = frameDoc();
    if (ve.mode !== "store" || !api || !doc) return;
    api.applyCss(engine.state.doc, doc);
    engine.state.doc.sections.forEach((n) => ve.touched.add(n.props?.target));
    const values = [...ve.touched].filter((t) => t && !t.startsWith("section:")).map((target) => ({ props: { target, value: draftValue(target) } }));
    api.applyValues({ sections: values }, doc);
    placeToolbar();
  }

  function onFrameClick(event) {
    const t = event.target;
    if (t.closest(".ve-toolbar")) return; // the toolbar handles itself
    if (t.closest("a, button, label, input, select, textarea, summary")) event.preventDefault();
    if (t.isContentEditable) return;
    const el = t.closest("[data-c], [data-c-src], [data-c-bg], [data-c-href]") || t.closest("[data-home-section], [data-cms-section]");
    event.stopPropagation();
    select(el ? targetOf(el) : null);
  }

  function onFrameDblClick(event) {
    const el = event.target.closest("[data-c]");
    if (!el) return;
    event.preventDefault();
    select(targetOf(el));
    editInline(el);
  }

  function editInline(el) {
    if (!el || el.isContentEditable) return;
    const target = targetOf(el);
    const before = draftValue(target);
    el.hidden = false;
    el.textContent = before;
    el.contentEditable = "plaintext-only";
    if (el.contentEditable !== "plaintext-only") el.contentEditable = "true";
    el.focus();
    const range = frameDoc().createRange();
    range.selectNodeContents(el);
    const sel = frame().contentWindow.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const done = (save) => {
      el.removeEventListener("blur", onBlur);
      el.removeEventListener("keydown", onKey);
      el.removeAttribute("contenteditable");
      const value = el.innerText.replace(/ /g, " ").replace(/\n{3,}/g, "\n\n").trim();
      if (save && value !== before) setValue(target, value);
      else paint();
    };
    const onBlur = () => done(true);
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); done(false); }
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); el.blur(); }
    };
    el.addEventListener("blur", onBlur);
    el.addEventListener("keydown", onKey);
  }

  // Selecting gives the element its (empty) node; nothing is saved until an edit.
  function select(target) {
    if (target && ve.mode === "store") {
      const id = idFor(target);
      if (!engine.find(id)) engine.adopt((doc) => { doc.sections.push({ type: CMS.bindType(target), id, props: { target } }); });
      ve.touched.add(target);
    }
    engine.select(target ? idFor(target) : null);
  }

  function setValue(target, value) {
    select(target);
    engine.change((doc) => {
      const node = engine.find(idFor(target)).node;
      node.props = { target, value };
    });
  }

  // ─── Floating toolbar ──────────────────────────────────────────────────────

  function toolbarButtons(target) {
    const kind = target.split(":")[0];
    const b = [];
    if (kind === "c") b.push(["edit", "Edit text"]);
    if (kind === "src" || kind === "bg") b.push(["image", "Replace photo"]);
    if (kind === "href") b.push(["link", "Edit link"]);
    const el = elementsFor(target)[0];
    if (kind === "c" && el?.closest("[data-c-href]")) b.push(["link", "Edit link"]);
    b.push(["style", "Style"]);
    if (kind !== "section") {
      const section = el?.closest("[data-home-section], [data-cms-section]");
      if (section) b.push(["section", "Select section"]);
    }
    b.push(["hide", "Hide"], ["reset", "Original"]);
    return b;
  }

  function placeToolbar() {
    const doc = frameDoc();
    if (!doc || ve.mode !== "store") return;
    let bar = doc.querySelector(".ve-toolbar");
    const node = engine.selectedNode();
    doc.querySelectorAll(".ve-selected").forEach((n) => n.classList.remove("ve-selected"));
    if (!node) { bar?.remove(); return; }
    const target = node.props.target;
    const el = elementsFor(target).find((x) => x.getClientRects().length) || elementsFor(target)[0];
    if (!el) { bar?.remove(); return; }
    el.classList.add("ve-selected");
    if (!bar) {
      bar = doc.createElement("div");
      bar.className = "ve-toolbar";
      bar.setAttribute("role", "toolbar");
      bar.addEventListener("mousedown", (e) => e.preventDefault()); // keep the selection
      bar.addEventListener("click", (e) => { const btn = e.target.closest("[data-ve-act]"); if (btn) { e.preventDefault(); e.stopPropagation(); toolbarAction(btn.dataset.veAct); } }, true);
      doc.body.append(bar);
    }
    const label = CMS.COMPONENTS[node.type]?.label || "Element";
    bar.setAttribute("aria-label", `${label} tools`);
    bar.innerHTML = `<span class="ve-toolbar-name">${esc(label)}</span>${toolbarButtons(target).map(([act, text]) => `<button type="button" data-ve-act="${act}">${esc(text)}</button>`).join("")}`;
    const r = el.getBoundingClientRect();
    const win = frame().contentWindow;
    const top = r.top + win.scrollY - bar.offsetHeight - 8;
    bar.style.top = `${Math.max(win.scrollY + 4, top < win.scrollY + 4 ? r.bottom + win.scrollY + 8 : top)}px`;
    bar.style.left = `${Math.max(8, Math.min(r.left + win.scrollX, win.scrollX + win.innerWidth - bar.offsetWidth - 8))}px`;
  }

  function toolbarAction(act) {
    const node = engine.selectedNode();
    if (!node) return;
    const target = node.props.target;
    const tab = (name) => $$("#ve-workspace [data-bw-tab]").find((t) => t.dataset.bwTab === name)?.click();
    if (act === "edit") editInline(elementsFor(target)[0]);
    if (act === "image") { tab("content"); $("#ve-content [data-upload-field]")?.click(); }
    if (act === "link") {
      const link = elementsFor(target)[0]?.closest("[data-c-href]");
      if (link && !target.startsWith("href:")) select(`href:${link.dataset.cHref}`);
      tab("content");
      $('#ve-content [data-field="props.value"]')?.focus();
    }
    if (act === "style") tab("style");
    if (act === "section") { const s = elementsFor(target)[0]?.closest("[data-home-section], [data-cms-section]"); if (s) select(targetOf(s)); }
    if (act === "hide") {
      const device = ve.device;
      const hidden = node.style?.[device]?.hide === true;
      engine.setStyle(node.id, device, "hide", !hidden);
      toast(hidden ? "Shown again" : `Hidden on ${device === "desktop" ? "every screen" : device === "tablet" ? "tablets and phones" : "phones"}. Undo or Advanced brings it back.`);
    }
    if (act === "reset") resetNode(node);
  }

  function resetNode(node) {
    const target = node.props.target;
    engine.change(() => {
      delete node.style;
      if (target.startsWith("section:")) node.props = { target };
      else if (Object.prototype.hasOwnProperty.call(ve.settings, target.split(":")[1])) node.props = { target, reset: true };
      else node.props = { target };
    });
    toast("Back to the original. Publish to make it live.");
  }

  // ─── Builder pages in direct mode ──────────────────────────────────────────

  function sendToCanvas(extra = {}) {
    if (ve.mode !== "cms" || !ve.frameReady) return;
    frame().contentWindow.postMessage({ source: "disom-cms-builder", type: "render", doc: engine.state.doc, selected: engine.state.selected, ...extra }, location.origin);
  }

  window.addEventListener("message", (event) => {
    if (ve.mode !== "cms" || event.origin !== location.origin || event.source !== frame()?.contentWindow || event.data?.source !== "disom-cms-canvas") return;
    const msg = event.data;
    if (msg.type === "ready") { ve.frameReady = true; sendToCanvas({ reloadCatalog: true }); }
    if (msg.type === "select") engine.select(msg.id);
    if (msg.type === "edit") engine.setProp(msg.id, msg.path, String(msg.value).slice(0, 20000));
    if (msg.type === "pick-image") { engine.select(msg.id); $$("#ve-workspace [data-bw-tab]").find((t) => t.dataset.bwTab === "content")?.click(); }
    if (msg.type === "move") engine.move(msg.id, msg.index, msg.parent || null);
    if (msg.type === "toolbar") {
      if (msg.act === "up") engine.moveBy(msg.id, -1);
      if (msg.act === "down") engine.moveBy(msg.id, 1);
      if (msg.act === "duplicate") engine.duplicate(msg.id);
      if (msg.act === "delete" && window.confirm("Delete this section? Undo brings it back.")) engine.remove(msg.id);
      if (msg.act === "style") $$("#ve-workspace [data-bw-tab]").find((t) => t.dataset.bwTab === "style")?.click();
    }
    if (msg.type === "key") {
      if (msg.key === "z" && !msg.shift) engine.undo();
      else if (msg.key === "y" || (msg.key === "z" && msg.shift)) engine.redo();
    }
  });

  // ─── Engine → screen ───────────────────────────────────────────────────────

  const inspector = E.createInspector({
    CMS, engine, esc, resolveImage, toast,
    panes: { content: $("#ve-content"), style: $("#ve-style"), layout: $("#ve-layout"), responsive: $("#ve-responsive"), advanced: $("#ve-advanced") },
    upload: (file) => uploadImage(file, "pages"),
    pickMedia: () => window.DisomMedia?.pick(),
    onDevice: (d) => setDevice(d),
    liveProps: (node) => (node.type?.startsWith("bind-") && node.props?.target && !node.props.target.startsWith("section:") ? { value: draftValue(node.props.target) } : {}),
    contentNote: (node) => {
      if (!node.type?.startsWith("bind-")) return "";
      const t = node.props.target;
      const notes = {
        "section:hero": ["The slides have their own editor with scheduling and preview.", "#slider", "Open Banners & Sliders"],
        "section:shop": ["Plants, prices and photos come from your product list.", "#products", "Open Products"],
        "section:product": ["This page shows whichever product a visitor opens; its words come from the product list.", "#products", "Open Products"],
        "section:policies": ["The numbered promise sections are edited as a list.", "#pages", "Open Page text & photos"],
        "section:journal": ["Journal guides are written in Blog & Content.", "#content", "Open Blog & Content"],
      }[t];
      const shared = ["c:footer_tagline", "src:logo_image", "src:logo_footer_image", "c:header_tagline"].includes(t) ? '<p class="hint insp-locked">Shown on every page of the website.</p>' : "";
      if (t.startsWith("section:")) return `<p class="hint">A whole section. Change its background, spacing and size under Style and Layout; click the words or photos inside it to edit them.</p>${notes ? `<p class="hint">${esc(notes[0])} <a href="${notes[1]}">${esc(notes[2])} →</a></p>` : ""}`;
      return shared;
    },
    advancedHtml: (node) => {
      if (!node.type?.startsWith("bind-")) return "";
      return `<p class="hint">Page element <code>${esc(node.props.target)}</code>${node.props.reset ? " · set back to the original" : ""}.</p>
        <button class="btn btn-small" type="button" data-ve-reset>Use the original</button>
        <p class="hint">Hiding: Responsive → “Hide on this device”, or the toolbar's Hide button.</p>`;
    },
  });
  $("#ve-advanced").addEventListener("click", (event) => { if (event.target.closest("[data-ve-reset]")) { const n = engine.selectedNode(); if (n) resetNode(n); } });

  function renderPanel() {
    const node = engine.selectedNode();
    $("#ve-help").hidden = Boolean(node);
    inspector.render();
  }

  engine.on("change", ({ render }) => {
    if (ve.mode === "store") paint(); else sendToCanvas();
    if (render) renderPanel();
    updateBar();
  });
  engine.on("select", () => { renderPanel(); if (ve.mode === "store") placeToolbar(); else sendToCanvas(); });
  engine.on("save-state", ({ text, tone }) => setState(text, tone));
  engine.on("locked", () => toast("That section is locked. Unlock it in the Website Builder (Advanced).", true));
  engine.on("error", ({ error }) => toast(`Couldn't save: ${error.message}`, true));

  function setState(text, tone) {
    const el = $("#ve-state");
    el.textContent = text;
    el.className = `pill pill-${tone}`;
  }
  function updateBar() {
    $("#ve-undo").disabled = !engine.canUndo();
    $("#ve-redo").disabled = !engine.canRedo();
  }
  function setDevice(device) {
    ve.device = device;
    $$("[data-ve-device]").forEach((b) => b.classList.toggle("is-active", b.dataset.veDevice === device));
    $("#ve-canvas").dataset.device = device;
    E.fitFrame($("#ve-canvas"));
    inspector.setDevice(device);
    setTimeout(placeToolbar, 60);
  }

  // ─── Saving, previewing, publishing, history ───────────────────────────────

  // Overlay drafts keep only nodes that change something.
  const meaningful = (n) => !n.type?.startsWith("bind-") || n.props?.reset || typeof n.props?.value === "string" || (n.style && Object.keys(n.style).length);

  async function saveDoc(doc) {
    const row = ve.row;
    const draft = ve.mode === "store" ? { ...doc, sections: doc.sections.filter(meaningful) } : doc;
    const save = (check) => {
      let q = db.from("cms_pages").update({ draft }).eq("id", row.id);
      if (check) q = q.eq("revision", row.revision ?? 0);
      return q.select("revision");
    };
    let { data, error } = await save(true);
    if (error) throw new Error(error.message.replace(/^CMS: /, ""));
    if (!data?.length) {
      if (!window.confirm("This page was changed somewhere else (another tab or another admin) since you opened it.\n\nOK: keep your version (theirs is replaced).\nCancel: stop and load their version.")) {
        engine.cancelAutosave();
        setTimeout(() => openTarget(currentValue()), 0);
        throw new Error("the page was changed elsewhere; their version is loaded");
      }
      ({ data, error } = await save(false));
      if (error) throw new Error(error.message.replace(/^CMS: /, ""));
    }
    row.revision = data?.[0]?.revision ?? row.revision;
    row.draft = draft;
  }

  // Photos and links must be safe addresses (the database refuses others at publish, too).
  function unsafeValues() {
    const api = overlayApi() || window.DisomOverlay;
    return engine.state.doc.sections.filter((n) => {
      if (typeof n.props?.value !== "string" || !n.props.value) return false;
      const kind = String(n.props.target || "").split(":")[0];
      if (kind === "src" || kind === "bg") return !CMS.safeImage(n.props.value);
      if (kind === "href") return !(api?.safeLink ? api.safeLink(n.props.value) : CMS.safeLink(n.props.value));
      return false;
    });
  }

  async function publish() {
    const bad = ve.mode === "store" ? unsafeValues() : [];
    if (bad.length) throw new Error(`${bad.map((n) => n.props.target.split(":")[1].replace(/_/g, " ")).join(", ")}: not a safe address. Use https://… or upload a photo.`);
    const problems = ve.mode === "cms" ? engine.checks() : [];
    if (problems.length && !window.confirm(`Before publishing, please check:\n\n• ${problems.join("\n• ")}\n\nPublish anyway?`)) return;
    if (!window.confirm(ve.mode === "store" ? "Publish your changes to this page? Visitors see them straight away. The previous version is kept in History." : "Publish this page? Visitors see it straight away.")) return;
    await engine.save();
    const result = await run(db.rpc("cms_publish_page", { p_id: ve.row.id, p_note: "Published from the Visual Editor" }));
    ve.row.status = "published";
    ve.row.published_version = result?.version ?? ve.row.published_version;
    if (ve.mode === "store") ve.settings = Object.fromEntries((await run(db.from("site_settings").select("key,value"))).map((r) => [r.key, r.value]));
    setState(`Published · version ${ve.row.published_version}`, "ok");
    toast("Published. Visitors see the changes now.");
  }

  function preview() {
    try {
      if (ve.mode === "store") localStorage.setItem(OVERLAY_PREVIEW, JSON.stringify({ path: ve.path, doc: { ...engine.state.doc, sections: engine.state.doc.sections.filter(meaningful).map((n) => (n.type.startsWith("bind-") && !n.props.target.startsWith("section:") ? { ...n, props: { ...n.props, value: draftValue(n.props.target), reset: false } } : n)) } }));
      else localStorage.setItem(PAGE_PREVIEW, JSON.stringify({ doc: engine.state.doc, title: ve.row.title, slug: ve.row.slug }));
    } catch { toast("Preview needs browser storage.", true); return; }
    const url = ve.mode === "store" ? `../${ve.path}?cms-preview=1${FRAME_QUERY[ve.path] ? `&${FRAME_QUERY[ve.path]}` : ""}` : "../page.html?preview=1";
    window.open(url, "_blank", "noopener");
  }

  async function openHistory() {
    const list = await run(db.from("cms_versions").select("version,created_at,created_by,note").eq("entity", "page").eq("entity_id", ve.row.id).order("version", { ascending: false }));
    $("#ve-versions-list").innerHTML = list.length ? list.map((v) => `<div class="mini-row"><span class="grow"><strong>Version ${v.version}</strong>${v.version === ve.row.published_version && ve.row.status === "published" ? ' <span class="pill pill-ok">Live</span>' : ""}<span class="cell-sub">${esc(dateTime(v.created_at))} · ${esc(v.created_by || "")}${v.note ? ` · ${esc(v.note)}` : ""}</span></span><button class="btn btn-small" type="button" data-ve-restore="${v.version}">Restore</button><button class="btn btn-small" type="button" data-ve-restore="${v.version}" data-publish="1">Restore and publish</button></div>`).join("") : '<p class="muted">Nothing published yet. Each publish is kept here, so you can always go back.</p>';
    $("#ve-versions-dialog").showModal();
  }

  // ─── Wiring ────────────────────────────────────────────────────────────────

  function setupVisualEditor() {
    $("#ve-page").addEventListener("change", (event) => withBusy(event.target, () => openTarget(event.target.value)));
    $("#ve-exit").addEventListener("click", async () => { if (engine.state.dirty) await engine.save().catch(() => {}); location.hash = "#dashboard"; });
    $$("[data-ve-device]").forEach((btn) => btn.addEventListener("click", () => setDevice(btn.dataset.veDevice)));
    // On a phone the editor starts with the phone-size page, readable and tappable.
    if (window.matchMedia?.("(max-width: 760px)").matches) setDevice("mobile");
    $("#ve-undo").addEventListener("click", () => engine.undo());
    $("#ve-redo").addEventListener("click", () => engine.redo());
    $("#ve-save").addEventListener("click", (event) => withBusy(event.currentTarget, () => engine.save()));
    $("#ve-publish").addEventListener("click", (event) => withBusy(event.currentTarget, publish));
    $("#ve-preview").addEventListener("click", preview);
    $("#ve-history").addEventListener("click", (event) => withBusy(event.currentTarget, openHistory));
    $("#ve-versions-list").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-ve-restore]");
      if (!btn) return;
      const v = Number(btn.dataset.veRestore);
      const live = Boolean(btn.dataset.publish);
      if (!window.confirm(live ? `Make version ${v} live again now?` : `Put version ${v} into the draft? The live page doesn't change until you publish.`)) return;
      withBusy(btn, async () => {
        if (engine.state.dirty) await engine.save().catch(() => {});
        await run(db.rpc("cms_restore_page_version", { p_id: ve.row.id, p_version: v, p_publish: live }));
        $("#ve-versions-dialog").close();
        await openTarget(currentValue());
        if (live && ve.mode === "store") ve.settings = Object.fromEntries((await run(db.from("site_settings").select("key,value"))).map((r) => [r.key, r.value]));
        toast(live ? `Version ${v} is live again.` : `Version ${v} is in the draft. Publish to make it live.`);
      });
    });
    document.addEventListener("keydown", (event) => {
      if ($('[data-section="visual-editor"]').hidden || event.target.closest("input, textarea, select")) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? engine.redo() : engine.undo(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") { event.preventDefault(); engine.redo(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); engine.save().catch(() => {}); }
    });
    window.addEventListener("beforeunload", (event) => { if (engine.state.dirty) { event.preventDefault(); event.returnValue = ""; } });
  }

  Object.assign(sections, { "visual-editor": loadVisualEditor });
  // Tests and other screens read the editor through this; `pending` opens a page next time.
  window.visualEditor = { engine, state: ve, open: (value) => { window.visualEditor.pending = value; location.hash = "#visual-editor"; }, pending: null };
  setupVisualEditor();
  if (window.location.hash === "#visual-editor" && !$("#app-view").hidden) route();
})();
