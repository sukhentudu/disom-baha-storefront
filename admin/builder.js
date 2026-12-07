// Admin → Website Builder: pages made of sections from shared/cms-components.js.
// Loaded after admin.js and uses its helpers (db, run, esc, toast, withBusy,
// uploadImage, resolveImage, slugify, sections, icon, $ and $$, dateTime).
//
// Data: cms_pages (draft / published copies), cms_versions (history),
// cms_sections (saved sections). Publishing, unpublishing and restoring go
// through the database functions, so the live copy changes only there.
// The canvas is page.html?builder=1 in an iframe: the same renderer visitors
// get. It receives the draft by postMessage and reports clicks, inline edits
// and drops back.
(() => {
  const CMS = window.DisomCMS;
  const E = window.DisomEditor;
  if (!CMS || !E) return;
  const PREVIEW_KEY = "disom-cms-page-preview";
  // Page metadata lives here; the document, selection, history and saving are the shared engine's.
  const b = { pages: [], page: null, device: "desktop", frameReady: false, saved: [], templates: [], insertAt: null };
  const engine = E.createEngine({ CMS, save: (doc) => saveDoc(doc) });

  // Starting layouts for a new page (made from the same components).
  const TEMPLATES = {
    blank: { label: "Blank page", sections: [] },
    landing: { label: "Landing page", sections: ["hero", "features", "product-grid", "testimonials", "cta"] },
    about: { label: "About us", sections: ["hero", "image-text", "features", "cta"] },
    faq: { label: "FAQ", sections: ["heading", "faq", "cta"] },
    contact: { label: "Contact", sections: ["heading", "text", "cta"] },
  };
  const fitFrame = E.fitFrame;
  window.cmsFitFrame = fitFrame;
  E.watchFrames();

  const docFor = (template) => {
    const saved = b.templates.find((t) => `saved:${t.id}` === template);
    if (saved) return { v: 1, sections: (saved.doc?.sections || []).map((n) => E.reId(n, CMS.newId)) };
    return { v: 1, sections: (TEMPLATES[template]?.sections || []).map((t) => CMS.createNode(t)) };
  };

  // ─── Pages list ────────────────────────────────────────────────────────────

  async function loadBuilder() {
    if (b.page && !$("#builder-workspace").hidden) return;
    loadTemplates();
    b.pages = await run(db.from("cms_pages").select("id,slug,title,status,published_version,published_at,updated_at,template,kind").neq("kind", "overlay").order("updated_at", { ascending: false }));
    showList();
  }

  function showList() {
    $("#builder-list").hidden = false;
    $("#builder-workspace").hidden = true;
    document.body.classList.remove("builder-open");
    const pill = (s) => ({ published: '<span class="pill pill-ok">Published</span>', draft: '<span class="pill pill-warn">Draft</span>', archived: '<span class="pill">Archived</span>' })[s] || esc(s);
    $("#builder-pages").innerHTML = b.pages.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Page</th><th>Address</th><th>Status</th><th>Version</th><th>Last edited</th><th></th></tr></thead><tbody>${b.pages.map((p) => `
        <tr data-page="${esc(p.id)}"><td><strong>${esc(p.title || "Untitled")}</strong></td><td><code>/page.html?p=${esc(p.slug)}</code></td><td>${pill(p.status)}</td><td>${p.published_version ? `v${p.published_version}` : "—"}</td><td>${esc(dateTime(p.updated_at))}</td>
        <td class="row-actions"><button class="btn btn-small btn-primary" type="button" data-page-act="edit">Edit</button><a class="btn btn-small" href="gutenberg.html?id=${encodeURIComponent(p.id)}" title="Edit with the WordPress block editor">WordPress editor</a><button class="btn btn-small" type="button" data-page-act="duplicate">Duplicate</button>${p.status === "published" ? `<a class="btn btn-small" href="../page.html?p=${encodeURIComponent(p.slug)}" target="_blank" rel="noopener">View ↗</a><button class="btn btn-small" type="button" data-page-act="unpublish">Unpublish</button>` : `<button class="btn btn-small btn-danger" type="button" data-page-act="delete">Delete</button>`}</td></tr>`).join("")}</tbody></table></div>`
      : `<p class="empty">${icon("builder")}No pages yet. Create your first page, for example “About us” or “Plant care guide”.</p>`;
  }

  function openNewPage() {
    const form = $("#page-new-form");
    form.reset();
    delete form.slug.dataset.touched;
    $(".form-status", form).textContent = "";
    $$("option[data-saved-template]", form.template).forEach((o) => o.remove());
    b.templates.forEach((t) => form.template.insertAdjacentHTML("beforeend", `<option value="saved:${esc(t.id)}" data-saved-template>${esc(t.name)} (saved template)</option>`));
    $("#page-new-dialog").showModal();
    form.title.focus();
  }

  async function createPage(title, slug, doc, template = "default") {
    const { data, error } = await db.from("cms_pages").insert({ title, slug, template, draft: doc }).select("*");
    if (error) throw new Error(/duplicate/i.test(error.message) ? "Another page already uses that address." : /reserved/i.test(error.message) ? "That address is used by the website itself. Choose another." : error.message);
    return data?.[0];
  }

  // ─── Workspace ─────────────────────────────────────────────────────────────

  async function openPage(id) {
    const rows = await run(db.from("cms_pages").select("*").eq("id", id));
    if (!rows?.[0]) { toast("That page no longer exists.", true); return; }
    b.page = rows[0];
    $("#builder-list").hidden = true;
    $("#builder-workspace").hidden = false;
    document.body.classList.add("builder-open");
    $("#bw-title").value = b.page.title || "";
    $("#bw-page-switch").innerHTML = b.pages.map((p) => `<option value="${esc(p.id)}"${p.id === id ? " selected" : ""}>${esc(p.title || p.slug)}</option>`).join("") || `<option value="${esc(id)}">${esc(b.page.title)}</option>`;
    setInsertAt(null);
    setDevice(window.matchMedia?.("(max-width: 760px)").matches ? "mobile" : "desktop");
    renderLibrary();
    loadSaved();
    loadTemplates();
    engine.load(b.page.draft || { v: 1, sections: [] });
    setSaveState(b.page.status === "published" ? "Published" : "Draft saved", "ok");
    const frame = $("#builder-frame");
    b.frameReady = false;
    frame.src = `../page.html?builder=1&page=${encodeURIComponent(b.page.id)}`;
    requestAnimationFrame(() => fitFrame($("#builder-canvas")));
  }

  function sendToCanvas(extra = {}) {
    if (!b.frameReady) return;
    $("#builder-frame").contentWindow.postMessage({ source: "disom-cms-builder", type: "render", doc: engine.state.doc, selected: engine.state.selected, ...extra }, location.origin);
  }

  function updateHistoryButtons() {
    $("#bw-undo").disabled = !engine.canUndo();
    $("#bw-redo").disabled = !engine.canRedo();
  }

  function renderAll() {
    renderLayers();
    inspector.render();
    if ($("#page-settings-dialog").open) renderPageSettings();
    sendToCanvas();
    updateHistoryButtons();
  }

  // Engine → screen.
  engine.on("change", ({ render }) => {
    if (render) renderAll();
    else { renderLayers(); sendToCanvas(); updateHistoryButtons(); }
  });
  engine.on("select", () => { renderLayers(); inspector.render(); });
  engine.on("save-state", ({ text, tone }) => setSaveState(text, tone));
  engine.on("error", ({ error }) => toast(`Couldn't save: ${error.message}`, true));
  const markDirty = () => engine.markDirty();
  const undo = () => engine.undo();
  const redo = () => engine.redo();

  function setSaveState(text, tone) {
    const el = $("#bw-save-state");
    el.textContent = text;
    el.className = `pill pill-${tone}`;
  }

  async function saveDoc(doc) {
    const title = $("#bw-title").value.trim() || "Untitled";
    const page = b.page;
    const save = (checkRevision) => {
      let q = db.from("cms_pages").update({ draft: doc, title, slug: page.slug }).eq("id", page.id);
      if (checkRevision) q = q.eq("revision", page.revision ?? 0);
      return q.select("revision");
    };
    let { data, error } = await save(true);
    if (error) throw new Error(error.message.replace(/^CMS: /, ""));
    if (!data?.length) {
      // Someone saved this page since it was opened (another tab or another admin).
      if (!window.confirm("This page was changed somewhere else (another tab or another admin) since you opened it.\n\nOK: keep your version (theirs is replaced).\nCancel: stop and load their version.")) {
        engine.cancelAutosave();
        setTimeout(() => openPage(page.id), 0);
        throw new Error("the page was changed elsewhere; their version is loaded");
      }
      ({ data, error } = await save(false));
      if (error) throw new Error(error.message.replace(/^CMS: /, ""));
    }
    page.revision = data?.[0]?.revision ?? page.revision;
    page.title = title;
    page.draft = doc;
  }
  const saveDraft = () => (b.page ? engine.save() : Promise.resolve());

  async function publish() {
    if (!b.page) return;
    const problems = engine.checks();
    if (problems.length && !window.confirm(`Before publishing, please check:\n\n• ${problems.join("\n• ")}\n\nPublish anyway?`)) return;
    if (!window.confirm(`Publish “${$("#bw-title").value.trim() || "this page"}”? It will be live at disombaha.com/page.html?p=${b.page.slug} straight away.`)) return;
    await saveDraft();
    const result = await run(db.rpc("cms_publish_page", { p_id: b.page.id, p_note: "Published from the Website Builder" }));
    b.page.status = "published";
    b.page.published_version = result?.version || b.page.published_version;
    setSaveState(`Published · version ${result?.version ?? ""}`.trim(), "ok");
    toast("Published. The page is live.");
  }

  function setDevice(device) {
    b.device = device;
    inspector.setDevice(device);
    $$("[data-device]").forEach((btn) => btn.classList.toggle("is-active", btn.dataset.device === device));
    $("#builder-canvas").dataset.device = device;
    fitFrame($("#builder-canvas"));
  }

  // ─── Left: library, layers, saved ──────────────────────────────────────────

  // Blocks (can go anywhere, also inside Columns and Grid) and full-width sections.
  const isBlock = (type) => CMS.CHILD_TYPES.includes(type) || CMS.COMPONENTS[type]?.container;
  function libraryHtml(filter) {
    const term = $("#bw-search").value.trim().toLowerCase();
    const groups = {};
    Object.entries(CMS.COMPONENTS).forEach(([type, def]) => {
      if (def.bind || def.wordpress || !filter(type) || (term && !`${def.label} ${def.category}`.toLowerCase().includes(term))) return;
      (groups[def.category] = groups[def.category] || []).push([type, def]);
    });
    return Object.entries(groups).map(([group, items]) => `<h4>${esc(group)}</h4><div class="lib-grid">${items.map(([type, def]) =>
      `<button class="lib-item" type="button" draggable="true" data-component="${esc(type)}" title="Drag onto the page, or click to add">${icon(def.icon || "builder")}<span>${esc(def.label)}</span></button>`).join("")}</div>`).join("") || '<p class="muted">Nothing matches.</p>';
  }
  function renderLibrary() {
    $("#bw-library-blocks").innerHTML = libraryHtml(isBlock);
    $("#bw-library").innerHTML = libraryHtml((t) => !isBlock(t));
  }

  // "+" on the canvas: the next section chosen goes exactly there.
  function setInsertAt(index) {
    b.insertAt = index;
    const note = $("#bw-insert-note");
    note.hidden = index == null;
    if (index != null) {
      $("span", note).textContent = `Choose a section or block to add at position ${index + 1}.`;
      $$("[data-bw-tab]").find((t) => t.dataset.bwTab === "sections")?.click();
    }
  }

  // Click-to-add: inside the selected Columns/Grid, next to a selected block in
  // one, or after the selected section.
  function addComponent(type) {
    if (b.insertAt != null) { const at = b.insertAt; setInsertAt(null); engine.insert(CMS.createNode(type), at, null); return; }
    const sel = engine.state.selected && engine.find(engine.state.selected);
    const isChild = CMS.CHILD_TYPES.includes(type);
    if (sel && CMS.COMPONENTS[sel.node.type]?.container && isChild) { engine.insert(CMS.createNode(type, { nested: true }), null, sel.node.id); return; }
    if (sel?.parent && isChild) { engine.insert(CMS.createNode(type, { nested: true }), sel.index + 1, sel.parent.id); return; }
    let top = sel;
    while (top?.parent) top = engine.find(top.parent.id);
    engine.insert(CMS.createNode(type), top ? top.index + 1 : undefined, null);
  }
  const insertNode = (node, index, parent = null) => engine.insert(node, index, parent);

  function renderLayers() {
    const doc = engine.state.doc;
    const rows = [];
    const add = (list, depth) => list.forEach((n, i) => {
      const def = CMS.COMPONENTS[n.type];
      rows.push(`<li class="layer depth-${Math.min(depth, 3)}${n.id === engine.state.selected ? " is-selected" : ""}${n.hidden ? " is-hidden" : ""}" draggable="true" data-layer="${esc(n.id)}" data-depth="${depth}">
        <span class="layer-grip" aria-hidden="true">⋮⋮</span>${icon(def?.icon || "file")}<span class="layer-name">${esc(n.name || def?.label || n.type)}</span>
        <span class="layer-actions"><button type="button" data-layer-act="hide" title="${n.hidden ? "Show" : "Hide"}" aria-label="${n.hidden ? "Show" : "Hide"} section">${n.hidden ? "◌" : "●"}</button><button type="button" data-layer-act="up" aria-label="Move up"${i === 0 ? " disabled" : ""}>↑</button><button type="button" data-layer-act="down" aria-label="Move down"${i === list.length - 1 ? " disabled" : ""}>↓</button><button type="button" data-layer-act="duplicate" aria-label="Duplicate">⧉</button><button type="button" data-layer-act="delete" aria-label="Delete">✕</button></span></li>`);
      if (Array.isArray(n.children)) add(n.children, depth + 1);
    });
    add(doc.sections, 0);
    $("#bw-layers").innerHTML = rows.join("") || '<li class="muted">No sections yet. Add one from the library.</li>';
  }

  const moveNode = (id, to) => engine.move(id, to);

  engine.on("locked", () => toast("That section is locked. Unlock it under Advanced to move or delete it.", true));
  function layerAction(id, act) {
    const hit = engine.find(id);
    if (!hit) return;
    if (act === "delete" && hit.node.locked) { engine.remove(id); return; }
    if (act === "up") engine.moveBy(id, -1);
    if (act === "down") engine.moveBy(id, 1);
    if (act === "hide") engine.toggleHidden(id);
    if (act === "lock") engine.change(() => { const n = engine.find(id)?.node; if (n) { if (n.locked) delete n.locked; else n.locked = true; } });
    if (act === "duplicate") engine.duplicate(id);
    if (act === "delete") {
      const name = hit.node.name || CMS.COMPONENTS[hit.node.type]?.label || "this section";
      if (!window.confirm(`Delete “${name}”? You can bring it back with Undo.`)) return;
      engine.remove(id);
    }
  }

  async function loadTemplates() {
    const { data } = await db.from("cms_sections").select("id,name,doc,kind").eq("kind", "template").order("name");
    b.templates = data || [];
    const builtIn = Object.entries(TEMPLATES).filter(([k]) => k !== "blank").map(([k, t]) => ({ key: k, name: t.label, count: t.sections.length }));
    if (!$("#bw-templates")) return;
    $("#bw-templates").innerHTML = [
      ...builtIn.map((t) => `<li class="tpl-row"><span class="grow"><strong>${esc(t.name)}</strong><span class="cell-sub">${t.count} sections · built in</span></span><button class="btn btn-small" type="button" data-template="${esc(t.key)}" data-mode="add">Add</button><button class="btn btn-small" type="button" data-template="${esc(t.key)}" data-mode="replace">Replace</button></li>`),
      ...b.templates.map((t) => `<li class="tpl-row"><span class="grow"><strong>${esc(t.name)}</strong><span class="cell-sub">${(t.doc?.sections || []).length} sections · saved</span></span><button class="btn btn-small" type="button" data-template="saved:${esc(t.id)}" data-mode="add">Add</button><button class="btn btn-small" type="button" data-template="saved:${esc(t.id)}" data-mode="replace">Replace</button><button class="icon-btn sm" type="button" data-template-delete="${esc(t.id)}" aria-label="Delete template ${esc(t.name)}">✕</button></li>`),
    ].join("");
  }

  async function loadSaved() {
    const { data } = await db.from("cms_sections").select("id,name,doc,kind").eq("kind", "section").order("name");
    b.saved = data || [];
    $("#bw-saved").innerHTML = b.saved.length ? b.saved.map((s) => `<li><button class="lib-item wide" type="button" data-saved="${esc(s.id)}">${icon(CMS.COMPONENTS[s.doc?.type]?.icon || "layers")}<span>${esc(s.name)}</span></button><button class="icon-btn sm" type="button" data-saved-delete="${esc(s.id)}" aria-label="Delete saved section ${esc(s.name)}">✕</button></li>`).join("") : '<li class="muted">Nothing saved yet. Select a section and use “Save for reuse”.</li>';
  }

  // ─── Right: inspector (shared) and page settings ───────────────────────────

  const inspector = E.createInspector({
    CMS, engine, esc, resolveImage, toast,
    panes: { content: $("#bw-content"), layout: $("#bw-layout"), style: $("#bw-style"), responsive: $("#bw-responsive"), advanced: $("#bw-advanced") },
    upload: (file) => uploadImage(file, "pages"),
    pickMedia: () => window.DisomMedia?.pick(),
    onDevice: (d) => setDevice(d),
  });
  const selectedNode = () => engine.selectedNode();
  engine.on("select", () => { $("#bw-node-tools").hidden = !engine.selectedNode(); });
  engine.on("change", () => { $("#bw-node-tools").hidden = !engine.selectedNode(); });

  function renderPageSettings() {
    const seo = engine.state.doc.seo || {};
    $("#bw-page").innerHTML = `<label>Page address <small>disombaha.com/page.html?p=…</small><input data-page-slug value="${esc(b.page?.slug || "")}" pattern="[a-z0-9]+(-[a-z0-9]+)*" maxlength="60"></label>
      <label>SEO title <small>About 60 characters</small><input data-seo="title" value="${esc(seo.title || "")}" maxlength="70"></label>
      <label>SEO description <small>About 155 characters</small><textarea data-seo="description" rows="3" maxlength="170">${esc(seo.description || "")}</textarea></label>
      <label>Social share title<input data-seo="og_title" value="${esc(seo.og_title || "")}" maxlength="90"></label>
      <label>Social share image <small>https:// address, 1200 × 630</small><input data-seo="og_image" value="${esc(seo.og_image || "")}" maxlength="500"></label>
      <label class="check"><input type="checkbox" data-seo-noindex${seo.noindex ? " checked" : ""}> Hide this page from search engines</label>
      <div class="page-meta">${b.page?.published_version ? `Live version: v${b.page.published_version}` : "Not published yet"}</div>
      <button class="btn btn-small" type="button" id="bw-versions">Version history…</button>`;
  }

  // ─── Wiring ────────────────────────────────────────────────────────────────

  function setupBuilder() {
    $("#page-new").addEventListener("click", openNewPage);
    const newForm = $("#page-new-form");
    newForm.title.addEventListener("input", () => { if (!newForm.slug.dataset.touched) newForm.slug.value = slugify(newForm.title.value); });
    newForm.slug.addEventListener("input", () => { newForm.slug.dataset.touched = "1"; });
    newForm.addEventListener("submit", (event) => {
      event.preventDefault();
      withBusy($("button[type=submit]", newForm), async () => {
        try {
          const page = await createPage(newForm.title.value.trim(), newForm.slug.value.trim(), docFor(newForm.template.value));
          $("#page-new-dialog").close();
          await openPage(page.id);
        } catch (error) { $(".form-status", newForm).textContent = error.message; }
      });
    });

    $("#builder-pages").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-page-act]");
      if (!btn) return;
      const id = btn.closest("[data-page]").dataset.page;
      const page = b.pages.find((p) => p.id === id);
      const act = btn.dataset.pageAct;
      if (act === "edit") withBusy(btn, () => openPage(id));
      if (act === "duplicate") withBusy(btn, async () => {
        const [full] = await run(db.from("cms_pages").select("draft,title,slug,template").eq("id", id));
        let slug = `${full.slug}-copy`;
        for (let n = 2; b.pages.some((p) => p.slug === slug); n += 1) slug = `${full.slug}-copy-${n}`;
        await createPage(`${full.title} (copy)`, slug, full.draft, full.template);
        toast("Page duplicated as a draft");
        b.page = null;
        await loadBuilder();
      });
      if (act === "unpublish" && window.confirm(`Take “${page.title}” off the website? It stays here as a draft, with its history.`)) withBusy(btn, async () => {
        await run(db.rpc("cms_unpublish_page", { p_id: id }));
        toast("Page unpublished");
        b.page = null;
        await loadBuilder();
      });
      if (act === "delete" && window.confirm(`Delete “${page.title}” for good? Its version history is kept, but the page is removed from this list.`)) withBusy(btn, async () => {
        await run(db.from("cms_pages").delete().eq("id", id));
        toast("Page deleted");
        b.page = null;
        await loadBuilder();
      });
    });

    // Toolbar.
    $("#bw-back").addEventListener("click", async () => {
      if (engine.state.dirty) await saveDraft().catch(() => {});
      b.page = null;
      await loadBuilder();
    });
    $("#bw-title").addEventListener("input", () => markDirty());
    $("#bw-undo").addEventListener("click", undo);
    $("#bw-redo").addEventListener("click", redo);
    $$("[data-device]").forEach((btn) => btn.addEventListener("click", () => setDevice(btn.dataset.device)));
    $("#bw-save").addEventListener("click", (event) => withBusy(event.currentTarget, saveDraft));
    $("#bw-publish").addEventListener("click", (event) => withBusy(event.currentTarget, publish));
    $("#bw-preview").addEventListener("click", () => {
      try { localStorage.setItem(PREVIEW_KEY, JSON.stringify({ doc: engine.state.doc, title: $("#bw-title").value, slug: b.page.slug })); } catch { toast("Preview needs browser storage.", true); return; }
      window.open("../page.html?preview=1", "_blank", "noopener");
    });
    $$("[data-bw-tab]").forEach((tab) => tab.addEventListener("click", () => {
      const group = tab.closest("[data-tabs]");
      $$("[data-bw-tab]", group).forEach((t) => t.classList.toggle("is-active", t === tab));
      $$("[data-bw-pane]", group).forEach((p) => { p.hidden = p.dataset.bwPane !== tab.dataset.bwTab; });
      if (group.classList.contains("bw-left")) $("#bw-search").hidden = !["components", "sections"].includes(tab.dataset.bwTab);
    }));

    // Library: drag onto the canvas, or click to add.
    $("#bw-search").addEventListener("input", renderLibrary);
    $$("#bw-library, #bw-library-blocks").forEach((lib) => lib.addEventListener("dragstart", (event) => {
      const item = event.target.closest("[data-component]");
      if (!item) return;
      event.dataTransfer.setData("application/x-disom-component", item.dataset.component);
      event.dataTransfer.effectAllowed = "copy";
      // The canvas can't read the dragged type until the drop, so tell it now.
      $("#builder-frame").contentWindow?.postMessage({ source: "disom-cms-builder", type: "dragging", component: item.dataset.component }, location.origin);
    }));
    $$("#bw-library, #bw-library-blocks").forEach((lib) => lib.addEventListener("click", (event) => {
      const item = event.target.closest("[data-component]");
      if (item) addComponent(item.dataset.component);
    }));

    // Layers: click, actions, drag to reorder.
    const layers = $("#bw-layers");
    layers.addEventListener("click", (event) => {
      const li = event.target.closest("[data-layer]");
      if (!li) return;
      const act = event.target.closest("[data-layer-act]");
      if (act) { layerAction(li.dataset.layer, act.dataset.layerAct); return; }
      engine.select(li.dataset.layer);
      sendToCanvas();
    });
    let dragId = null;
    layers.addEventListener("dragstart", (event) => { dragId = event.target.closest("[data-layer]")?.dataset.layer || null; event.dataTransfer.effectAllowed = "move"; });
    layers.addEventListener("dragover", (event) => {
      const li = event.target.closest("[data-layer]");
      if (!li || (!dragId && ![...event.dataTransfer.types].includes("application/x-disom-component"))) return;
      event.preventDefault();
      $$(".layer", layers).forEach((l) => l.classList.remove("drop-before", "drop-after"));
      const r = li.getBoundingClientRect();
      li.classList.add(event.clientY < r.top + r.height / 2 ? "drop-before" : "drop-after");
    });
    layers.addEventListener("drop", (event) => {
      const li = event.target.closest("[data-layer]");
      if (!li) return;
      event.preventDefault();
      const target = engine.find(li.dataset.layer);
      const index = (target?.index ?? 0) + (li.classList.contains("drop-after") ? 1 : 0);
      const parent = target?.parent?.id || null;
      $$(".layer", layers).forEach((l) => l.classList.remove("drop-before", "drop-after"));
      const component = event.dataTransfer.getData("application/x-disom-component");
      if (component && (!parent || CMS.CHILD_TYPES.includes(component))) insertNode(CMS.createNode(component, { nested: Boolean(parent) }), index, parent);
      else if (dragId && dragId !== target?.node.id && (!parent || CMS.CHILD_TYPES.includes(engine.find(dragId)?.node.type))) engine.move(dragId, index, parent);
      dragId = null;
    });

    // Saved sections.
    $("#bw-save-section").addEventListener("click", (event) => withBusy(event.currentTarget, async () => {
      const node = selectedNode();
      if (!node) return;
      const name = window.prompt("Name for this saved section:", node.name || CMS.COMPONENTS[node.type]?.label || "Section");
      if (!name) return;
      const copy = JSON.parse(JSON.stringify(node));
      delete copy.hidden;
      await run(db.from("cms_sections").insert({ name: name.slice(0, 80), kind: "section", doc: copy }));
      toast("Saved. Find it under Saved in the left panel.");
      await loadSaved();
    }));
    $("#bw-saved").addEventListener("click", (event) => {
      const del = event.target.closest("[data-saved-delete]");
      if (del) {
        if (!window.confirm("Delete this saved section? Pages that already use a copy keep it.")) return;
        withBusy(del, async () => { await run(db.from("cms_sections").delete().eq("id", del.dataset.savedDelete)); await loadSaved(); });
        return;
      }
      const item = event.target.closest("[data-saved]");
      const saved = item && b.saved.find((s) => s.id === item.dataset.saved);
      if (saved) insertNode(E.reId(saved.doc, CMS.newId));
    });

    $("#bw-save-node-default").addEventListener("click", () => { const node = selectedNode(); if (node) layerAction(node.id, "duplicate"); });
    $("#bw-delete-node").addEventListener("click", () => { const node = selectedNode(); if (node) layerAction(node.id, "delete"); });

    // Inspector: page settings.
    const page = $("#bw-page");
    page.addEventListener("input", (event) => {
      if (event.target.dataset.seo) engine.change((doc) => { doc.seo = doc.seo || {}; const v = event.target.value.trim(); if (v) doc.seo[event.target.dataset.seo] = v; else delete doc.seo[event.target.dataset.seo]; }, { field: `seo:${event.target.dataset.seo}`, render: false });
    });
    page.addEventListener("change", (event) => {
      if (event.target.matches("[data-seo-noindex]")) engine.change((doc) => { doc.seo = doc.seo || {}; if (event.target.checked) doc.seo.noindex = true; else delete doc.seo.noindex; }, { render: false });
      if (event.target.matches("[data-page-slug]")) {
        const slug = slugify(event.target.value);
        if (!slug || slug === b.page.slug) { event.target.value = b.page.slug; return; }
        if (b.page.status === "published" && !window.confirm(`Change the address to “${slug}”? The old address will redirect to the new one after you publish.`)) { event.target.value = b.page.slug; return; }
        b.page.slug = slug;
        event.target.value = slug;
        markDirty();
      }
    });
    page.addEventListener("click", (event) => { if (event.target.closest("#bw-versions")) { $("#page-settings-dialog").close(); openVersions(); } });
    $("#bw-page-settings").addEventListener("click", () => { renderPageSettings(); $("#page-settings-dialog").showModal(); });
    $("#bw-page-switch").addEventListener("change", async (event) => {
      const id = event.target.value;
      if (engine.state.dirty) await saveDraft().catch(() => {});
      await openPage(id);
    });
    $("#bw-insert-cancel").addEventListener("click", () => setInsertAt(null));

    // Templates: built-in layouts and saved ones.
    $("#bw-templates").addEventListener("click", (event) => {
      const del = event.target.closest("[data-template-delete]");
      if (del) {
        if (window.confirm("Delete this saved template? Pages made from it keep their sections.")) withBusy(del, async () => { await run(db.from("cms_sections").delete().eq("id", del.dataset.templateDelete)); await loadTemplates(); });
        return;
      }
      const btn = event.target.closest("[data-template]");
      if (!btn) return;
      const nodes = docFor(btn.dataset.template).sections;
      if (btn.dataset.mode === "replace") {
        if (engine.state.doc.sections.length && !window.confirm("Replace all sections on this page with this template? You can undo it.")) return;
        engine.change((doc) => { doc.sections = nodes; });
        engine.select(nodes[0]?.id || null);
      } else engine.change((doc) => { doc.sections.push(...nodes); });
      toast(btn.dataset.mode === "replace" ? "Template applied" : "Template sections added");
    });
    $("#bw-save-template").addEventListener("click", (event) => withBusy(event.currentTarget, async () => {
      if (!engine.state.doc.sections.length) { toast("Add some sections first.", true); return; }
      const name = window.prompt("Name for this template:", `${$("#bw-title").value.trim() || "Page"} layout`);
      if (!name) return;
      const doc = { v: 1, sections: E.clone(engine.state.doc.sections) };
      await run(db.from("cms_sections").insert({ name: name.slice(0, 80), kind: "template", doc }));
      toast("Template saved. Find it under Templates, and when creating a page.");
      await loadTemplates();
    }));

    // Messages from the canvas.
    window.addEventListener("message", (event) => {
      const frame = $("#builder-frame");
      if (event.origin !== location.origin || event.source !== frame.contentWindow || event.data?.source !== "disom-cms-canvas") return;
      const msg = event.data;
      if (msg.type === "ready") { b.frameReady = true; sendToCanvas({ reloadCatalog: true }); }
      if (msg.type === "select") engine.select(msg.id);
      if (msg.type === "edit") engine.setProp(msg.id, msg.path, String(msg.value).slice(0, 20000));
      if (msg.type === "pick-image") {
        engine.select(msg.id);
        $$("[data-bw-tab]").find((t) => t.dataset.bwTab === "content")?.click();
        const field = $(`[data-image-field="props.${CSS.escape(msg.path)}"]`);
        field?.scrollIntoView({ block: "center" });
        field?.classList.add("flash");
        setTimeout(() => field?.classList.remove("flash"), 1200);
      }
      if (msg.type === "drop" && CMS.COMPONENTS[msg.component]) insertNode(CMS.createNode(msg.component, { nested: Boolean(msg.parent) }), msg.index, msg.parent || null);
      if (msg.type === "move") engine.move(msg.id, msg.index, msg.parent || null);
      if (msg.type === "toolbar") layerAction(msg.id, msg.act);
      if (msg.type === "insert-at") setInsertAt(Math.max(0, Number(msg.index) || 0));
      if (msg.type === "key") handleKey(msg.key, msg.shift);
    });

    document.addEventListener("keydown", (event) => {
      if ($("#builder-workspace").hidden || event.target.closest("input, textarea, select, [contenteditable]")) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { event.preventDefault(); handleKey("z", event.shiftKey); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") { event.preventDefault(); handleKey("y"); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); saveDraft().catch(() => {}); }
      if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown") && engine.state.selected) { event.preventDefault(); layerAction(engine.state.selected, event.key === "ArrowUp" ? "up" : "down"); }
      if (event.key === "Delete" && engine.state.selected) handleKey("delete");
    });
    window.addEventListener("beforeunload", (event) => { if (engine.state.dirty && !$("#builder-workspace").hidden) { event.preventDefault(); event.returnValue = ""; } });
  }

  function handleKey(key, shift) {
    if (key === "z" && !shift) undo();
    else if (key === "y" || (key === "z" && shift)) redo();
    else if (key === "delete" && engine.state.selected) layerAction(engine.state.selected, "delete");
  }

  async function openVersions() {
    const list = await run(db.from("cms_versions").select("version,created_at,created_by,note").eq("entity", "page").eq("entity_id", b.page.id).order("version", { ascending: false }));
    $("#versions-list").innerHTML = list.length ? list.map((v) => `<div class="mini-row"><span class="grow"><strong>Version ${v.version}</strong>${v.version === b.page.published_version && b.page.status === "published" ? ' <span class="pill pill-ok">Live</span>' : ""}<span class="cell-sub">${esc(dateTime(v.created_at))} · ${esc(v.created_by || "")}${v.note ? ` · ${esc(v.note)}` : ""}</span></span><button class="btn btn-small" type="button" data-restore="${v.version}">Restore into draft</button></div>`).join("") : '<p class="muted">No published versions yet. Each publish is saved here.</p>';
    $("#versions-dialog").showModal();
  }

  function setupVersions() {
    $("#versions-list").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-restore]");
      if (!btn || !window.confirm(`Put version ${btn.dataset.restore} back into the draft? Your current draft is replaced (the live page doesn't change until you publish).`)) return;
      withBusy(btn, async () => {
        await run(db.rpc("cms_restore_page_version", { p_id: b.page.id, p_version: Number(btn.dataset.restore), p_publish: false }));
        $("#versions-dialog").close();
        await openPage(b.page.id);
        toast(`Version ${btn.dataset.restore} is back in the draft. Publish to make it live.`);
      });
    });
  }

  Object.assign(sections, { builder: loadBuilder });
  // Tests and the Visual Editor read the open page through this.
  window.cmsBuilder = { openPage, engine, state: { get doc() { return engine.state.doc; }, get selected() { return engine.state.selected; }, get page() { return b.page; } } };
  setupBuilder();
  setupVersions();
  if (window.location.hash === "#builder" && !$("#app-view").hidden) route();
})();
