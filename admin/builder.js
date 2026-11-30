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
  if (!CMS) return;
  const PREVIEW_KEY = "disom-cms-page-preview";
  const b = { pages: [], page: null, doc: null, selected: null, device: "desktop", styleDevice: "desktop", history: [], future: [], dirty: false, saving: false, lastPush: 0, lastField: "", saveTimer: null, frameReady: false, saved: [] };

  // Starting layouts for a new page (made from the same components).
  const TEMPLATES = {
    blank: { label: "Blank page", sections: [] },
    landing: { label: "Landing page", sections: ["hero", "features", "product-grid", "testimonials", "cta"] },
    about: { label: "About us", sections: ["hero", "image-text", "features", "cta"] },
    faq: { label: "FAQ", sections: ["heading", "faq", "cta"] },
    contact: { label: "Contact", sections: ["heading", "text", "cta"] },
  };
  // The preview frame keeps a real screen width (so desktop, tablet and phone
  // layouts are the ones visitors get) and is scaled down to fit the canvas.
  const DEVICE_WIDTH = { desktop: 1280, tablet: 820, mobile: 390 };
  function fitFrame(canvas) {
    const frame = canvas.querySelector("iframe");
    if (!frame || canvas.offsetParent === null) return;
    const pad = 12;
    const logical = DEVICE_WIDTH[canvas.dataset.device] || 1280;
    const available = canvas.clientWidth - pad * 2;
    const scale = Math.min(1, available / logical);
    const height = Math.max(400, canvas.clientHeight - pad * 2);
    frame.style.width = `${logical}px`;
    frame.style.height = `${Math.round(height / scale)}px`;
    frame.style.transform = scale < 1 ? `scale(${scale.toFixed(4)})` : "";
    frame.style.left = `${Math.round((canvas.clientWidth - logical * scale) / 2)}px`;
    let tag = canvas.querySelector(".bw-canvas-size");
    if (!tag) { tag = document.createElement("span"); tag.className = "bw-canvas-size"; canvas.append(tag); }
    tag.textContent = `${logical}px${scale < 1 ? ` · ${Math.round(scale * 100)}%` : ""}`;
  }
  window.cmsFitFrame = fitFrame;
  if (window.ResizeObserver) {
    const ro = new ResizeObserver((entries) => entries.forEach((e) => fitFrame(e.target)));
    document.addEventListener("DOMContentLoaded", () => document.querySelectorAll(".bw-canvas").forEach((c) => ro.observe(c)));
    document.querySelectorAll(".bw-canvas").forEach((c) => ro.observe(c));
  }

  const docFor = (template) => ({ v: 1, sections: (TEMPLATES[template]?.sections || []).map((t) => CMS.createNode(t)) });

  // ─── Pages list ────────────────────────────────────────────────────────────

  async function loadBuilder() {
    if (b.page && !$("#builder-workspace").hidden) return;
    b.pages = await run(db.from("cms_pages").select("id,slug,title,status,published_version,published_at,updated_at,template").order("updated_at", { ascending: false }));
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
        <td class="row-actions"><button class="btn btn-small btn-primary" type="button" data-page-act="edit">Edit</button><button class="btn btn-small" type="button" data-page-act="duplicate">Duplicate</button>${p.status === "published" ? `<a class="btn btn-small" href="../page.html?p=${encodeURIComponent(p.slug)}" target="_blank" rel="noopener">View ↗</a><button class="btn btn-small" type="button" data-page-act="unpublish">Unpublish</button>` : `<button class="btn btn-small btn-danger" type="button" data-page-act="delete">Delete</button>`}</td></tr>`).join("")}</tbody></table></div>`
      : `<p class="empty">${icon("builder")}No pages yet. Create your first page, for example “About us” or “Plant care guide”.</p>`;
  }

  function openNewPage() {
    const form = $("#page-new-form");
    form.reset();
    delete form.slug.dataset.touched;
    $(".form-status", form).textContent = "";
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
    b.doc = JSON.parse(JSON.stringify(b.page.draft || { v: 1, sections: [] }));
    b.doc.sections = b.doc.sections || [];
    b.selected = b.doc.sections[0]?.id || null;
    b.history = [JSON.stringify(b.doc)];
    b.future = [];
    b.dirty = false;
    $("#builder-list").hidden = true;
    $("#builder-workspace").hidden = false;
    document.body.classList.add("builder-open");
    $("#bw-title").value = b.page.title || "";
    setDevice("desktop");
    renderLibrary();
    loadSaved();
    renderAll();
    setSaveState(b.page.status === "published" ? "Published" : "Draft saved", "ok");
    const frame = $("#builder-frame");
    b.frameReady = false;
    frame.src = `../page.html?builder=1&page=${encodeURIComponent(b.page.id)}`;
    requestAnimationFrame(() => fitFrame($("#builder-canvas")));
  }

  function sendToCanvas(extra = {}) {
    if (!b.frameReady) return;
    $("#builder-frame").contentWindow.postMessage({ source: "disom-cms-builder", type: "render", doc: b.doc, selected: b.selected, ...extra }, location.origin);
  }

  function renderAll() {
    renderLayers();
    renderInspector();
    renderPageSettings();
    sendToCanvas();
    $("#bw-undo").disabled = b.history.length <= 1;
    $("#bw-redo").disabled = !b.future.length;
  }

  // Every change goes through here: history (undo/redo), canvas, autosave.
  function change(mutate, { field = "", render = true } = {}) {
    mutate(b.doc);
    const now = Date.now();
    const snapshot = JSON.stringify(b.doc);
    if (field && field === b.lastField && now - b.lastPush < 900 && b.history.length > 1) b.history[b.history.length - 1] = snapshot;
    else b.history.push(snapshot);
    if (b.history.length > 100) b.history.shift();
    b.lastPush = now;
    b.lastField = field;
    b.future = [];
    markDirty();
    if (render) renderAll(); else { renderLayers(); sendToCanvas(); $("#bw-undo").disabled = b.history.length <= 1; $("#bw-redo").disabled = true; }
  }

  function undo() {
    if (b.history.length <= 1) return;
    b.future.push(b.history.pop());
    b.doc = JSON.parse(b.history[b.history.length - 1]);
    if (!b.doc.sections.some((n) => n.id === b.selected)) b.selected = b.doc.sections[0]?.id || null;
    b.lastField = "";
    markDirty();
    renderAll();
  }

  function redo() {
    if (!b.future.length) return;
    const next = b.future.pop();
    b.history.push(next);
    b.doc = JSON.parse(next);
    b.lastField = "";
    markDirty();
    renderAll();
  }

  function markDirty() {
    b.dirty = true;
    setSaveState("Unsaved changes", "warn");
    clearTimeout(b.saveTimer);
    b.saveTimer = setTimeout(() => saveDraft().catch(() => {}), 2500); // autosave
  }

  function setSaveState(text, tone) {
    const el = $("#bw-save-state");
    el.textContent = text;
    el.className = `pill pill-${tone}`;
  }

  async function saveDraft() {
    if (!b.page || b.saving) return;
    clearTimeout(b.saveTimer);
    b.saving = true;
    setSaveState("Saving…", "info");
    try {
      const title = $("#bw-title").value.trim() || "Untitled";
      const { error } = await db.from("cms_pages").update({ draft: b.doc, title, slug: b.page.slug }).eq("id", b.page.id);
      if (error) throw new Error(error.message.replace(/^CMS: /, ""));
      b.page.title = title;
      b.page.draft = JSON.parse(JSON.stringify(b.doc));
      b.dirty = false;
      setSaveState(`Draft saved ${new Date().toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`, "ok");
    } catch (error) {
      setSaveState("Not saved", "bad");
      toast(`Couldn't save: ${error.message}`, true);
      throw error;
    } finally { b.saving = false; }
  }

  async function publish() {
    if (!b.page) return;
    const problems = checkPage();
    if (problems.length && !window.confirm(`Before publishing, please check:\n\n• ${problems.join("\n• ")}\n\nPublish anyway?`)) return;
    if (!window.confirm(`Publish “${$("#bw-title").value.trim() || "this page"}”? It will be live at disombaha.com/page.html?p=${b.page.slug} straight away.`)) return;
    await saveDraft();
    const result = await run(db.rpc("cms_publish_page", { p_id: b.page.id, p_note: "Published from the Website Builder" }));
    b.page.status = "published";
    b.page.published_version = result?.version || b.page.published_version;
    setSaveState(`Published · version ${result?.version ?? ""}`.trim(), "ok");
    toast("Published. The page is live.");
  }

  // Checks before publishing: missing images and links that don't go anywhere.
  function checkPage() {
    const problems = [];
    b.doc.sections.forEach((node) => {
      const def = CMS.COMPONENTS[node.type];
      if (!def || node.hidden) return;
      const props = { ...def.defaults, ...(node.props || {}) };
      const name = node.name || def.label;
      if (props.image === "" && ["hero", "image", "image-text"].includes(node.type) && props.layout !== "center") problems.push(`${name}: no image chosen`);
      if (props.buttonLabel && !CMS.safeLink(props.buttonLink)) problems.push(`${name}: the button “${props.buttonLabel}” has no valid link`);
      if (node.type === "video" && props.url && !/youtu|vimeo/.test(props.url)) problems.push(`${name}: the video address isn't YouTube or Vimeo`);
    });
    if (!b.doc.sections.length) problems.push("the page has no sections");
    if (!(b.doc.seo?.description)) problems.push("no SEO description (Page tab)");
    return problems;
  }

  function setDevice(device) {
    b.device = device;
    b.styleDevice = device;
    $$("[data-device]").forEach((btn) => btn.classList.toggle("is-active", btn.dataset.device === device));
    $("#builder-canvas").dataset.device = device;
    fitFrame($("#builder-canvas"));
    renderInspector();
  }

  // ─── Left: library, layers, saved ──────────────────────────────────────────

  function renderLibrary() {
    const term = $("#bw-search").value.trim().toLowerCase();
    const groups = {};
    Object.entries(CMS.COMPONENTS).forEach(([type, def]) => {
      if (term && !`${def.label} ${def.category}`.toLowerCase().includes(term)) return;
      (groups[def.category] = groups[def.category] || []).push([type, def]);
    });
    $("#bw-library").innerHTML = Object.entries(groups).map(([group, items]) => `<h4>${esc(group)}</h4><div class="lib-grid">${items.map(([type, def]) =>
      `<button class="lib-item" type="button" draggable="true" data-component="${esc(type)}" title="Drag onto the page, or click to add after the selected section">${icon(def.icon || "builder")}<span>${esc(def.label)}</span></button>`).join("")}</div>`).join("") || '<p class="muted">No sections match.</p>';
  }

  function insertNode(node, index) {
    change((doc) => {
      const at = index ?? (b.selected ? doc.sections.findIndex((n) => n.id === b.selected) + 1 : doc.sections.length);
      doc.sections.splice(Math.max(0, Math.min(at, doc.sections.length)), 0, node);
      b.selected = node.id;
    });
  }

  function renderLayers() {
    $("#bw-layers").innerHTML = b.doc.sections.length ? b.doc.sections.map((n, i) => {
      const def = CMS.COMPONENTS[n.type];
      return `<li class="layer${n.id === b.selected ? " is-selected" : ""}${n.hidden ? " is-hidden" : ""}" draggable="true" data-layer="${esc(n.id)}">
        <span class="layer-grip" aria-hidden="true">⋮⋮</span>${icon(def?.icon || "file")}<span class="layer-name">${esc(n.name || def?.label || n.type)}</span>
        <span class="layer-actions"><button type="button" data-layer-act="hide" title="${n.hidden ? "Show" : "Hide"}" aria-label="${n.hidden ? "Show" : "Hide"} section">${n.hidden ? "◌" : "●"}</button><button type="button" data-layer-act="up" aria-label="Move up"${i === 0 ? " disabled" : ""}>↑</button><button type="button" data-layer-act="down" aria-label="Move down"${i === b.doc.sections.length - 1 ? " disabled" : ""}>↓</button><button type="button" data-layer-act="duplicate" aria-label="Duplicate">⧉</button><button type="button" data-layer-act="delete" aria-label="Delete">✕</button></span></li>`;
    }).join("") : '<li class="muted">No sections yet. Add one from the library.</li>';
  }

  function moveNode(id, to) {
    change((doc) => {
      const from = doc.sections.findIndex((n) => n.id === id);
      if (from < 0) return;
      const [node] = doc.sections.splice(from, 1);
      doc.sections.splice(Math.max(0, Math.min(to > from ? to - 1 : to, doc.sections.length)), 0, node);
    });
  }

  function layerAction(id, act) {
    const i = b.doc.sections.findIndex((n) => n.id === id);
    if (i < 0) return;
    if (act === "up" && i > 0) moveNode(id, i - 1);
    if (act === "down") moveNode(id, i + 2);
    if (act === "hide") change((doc) => { doc.sections[i].hidden = !doc.sections[i].hidden; });
    if (act === "duplicate") {
      const copy = JSON.parse(JSON.stringify(b.doc.sections[i]));
      copy.id = CMS.newId(copy.type);
      insertNode(copy, i + 1);
    }
    if (act === "delete") {
      const name = b.doc.sections[i].name || CMS.COMPONENTS[b.doc.sections[i].type]?.label || "this section";
      if (!window.confirm(`Delete “${name}”? You can bring it back with Undo.`)) return;
      change((doc) => { doc.sections.splice(i, 1); b.selected = doc.sections[Math.min(i, doc.sections.length - 1)]?.id || null; });
    }
  }

  async function loadSaved() {
    const { data } = await db.from("cms_sections").select("id,name,doc,kind").eq("kind", "section").order("name");
    b.saved = data || [];
    $("#bw-saved").innerHTML = b.saved.length ? b.saved.map((s) => `<li><button class="lib-item wide" type="button" data-saved="${esc(s.id)}">${icon(CMS.COMPONENTS[s.doc?.type]?.icon || "layers")}<span>${esc(s.name)}</span></button><button class="icon-btn sm" type="button" data-saved-delete="${esc(s.id)}" aria-label="Delete saved section ${esc(s.name)}">✕</button></li>`).join("") : '<li class="muted">Nothing saved yet. Select a section and use “Save for reuse”.</li>';
  }

  // ─── Right: inspector (content, style, page) ───────────────────────────────

  const getPath = (obj, path) => path.split(".").reduce((v, k) => (v == null ? v : v[k]), obj);
  function setPath(obj, path, value) {
    const keys = path.split(".");
    let cur = obj;
    keys.slice(0, -1).forEach((k, i) => { if (cur[k] == null) cur[k] = /^\d+$/.test(keys[i + 1]) ? [] : {}; cur = cur[k]; });
    cur[keys[keys.length - 1]] = value;
  }
  // A list still on its default items is copied into the section before one item changes.
  function ensureList(node, key) {
    node.props = node.props || {};
    const fallback = CMS.COMPONENTS[node.type]?.defaults?.[key];
    if (Array.isArray(fallback) && !Array.isArray(node.props[key])) node.props[key] = JSON.parse(JSON.stringify(fallback));
  }
  const selectedNode = () => b.doc.sections.find((n) => n.id === b.selected);

  function fieldHtml(f, value, path) {
    const id = `f-${path.replace(/\./g, "-")}`;
    const hint = f.hint ? `<small>${esc(f.hint)}</small>` : "";
    switch (f.type) {
      case "textarea": return `<label for="${id}">${esc(f.label)}${hint}<textarea id="${id}" data-field="${esc(path)}" rows="${f.rows || 3}">${esc(value ?? "")}</textarea></label>`;
      case "select": return `<label for="${id}">${esc(f.label)}<select id="${id}" data-field="${esc(path)}">${f.options.map(([v, l]) => `<option value="${esc(v)}"${String(value) === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`;
      case "number": return `<label for="${id}">${esc(f.label)}<input id="${id}" type="number" data-field="${esc(path)}" data-number min="${f.min ?? ""}" max="${f.max ?? ""}" value="${esc(value ?? "")}"></label>`;
      case "image": return `<div class="field-image" data-image-field="${esc(path)}"><label for="${id}">${esc(f.label)}<input id="${id}" data-field="${esc(path)}" value="${esc(value ?? "")}" placeholder="https://… or upload"></label>
          <div class="field-image-row">${CMS.safeImage(value) ? `<img src="${esc(resolveImage(value))}" alt="">` : '<span class="field-image-empty">No image</span>'}<label class="btn btn-small file-btn">Upload<input type="file" accept="image/png,image/jpeg,image/webp" data-upload-field="${esc(path)}"></label>${value ? `<button class="btn btn-small" type="button" data-clear-field="${esc(path)}">Remove</button>` : ""}</div></div>`;
      case "link": return `<label for="${id}">${esc(f.label)}<input id="${id}" data-field="${esc(path)}" value="${esc(value ?? "")}" placeholder="index.html#shop, page.html?p=about or https://…" list="bw-link-list"></label>`;
      case "list": {
        const items = Array.isArray(value) ? value : [];
        return `<div class="field-list"><div class="field-list-head"><strong>${esc(f.label)}</strong><button class="btn btn-small" type="button" data-list-add="${esc(path)}">Add ${esc((f.itemLabel || "item").toLowerCase())}</button></div>${items.map((item, i) => `
          <details class="list-item"${items.length <= 3 ? " open" : ""}><summary>${esc(f.itemLabel || "Item")} ${i + 1}<span class="list-item-actions"><button type="button" data-list-move="${esc(path)}:${i}:-1" aria-label="Move up"${i === 0 ? " disabled" : ""}>↑</button><button type="button" data-list-move="${esc(path)}:${i}:1" aria-label="Move down"${i === items.length - 1 ? " disabled" : ""}>↓</button><button type="button" data-list-remove="${esc(path)}:${i}" aria-label="Remove">✕</button></span></summary>
          ${f.fields.map((sf) => fieldHtml(sf, item?.[sf.key], `${path}.${i}.${sf.key}`)).join("")}</details>`).join("")}</div>`;
      }
      default: return `<label for="${id}">${esc(f.label)}${hint}<input id="${id}" data-field="${esc(path)}" value="${esc(value ?? "")}"></label>`;
    }
  }

  function renderInspector() {
    const node = selectedNode();
    const content = $("#bw-content");
    const style = $("#bw-style");
    if (!node) {
      content.innerHTML = '<p class="muted">Select a section on the page or in Layers to edit it.</p>';
      style.innerHTML = content.innerHTML;
      $("#bw-node-tools").hidden = true;
      return;
    }
    $("#bw-node-tools").hidden = false;
    const def = CMS.COMPONENTS[node.type];
    const props = { ...(def?.defaults || {}), ...(node.props || {}) };
    content.innerHTML = `<label>Section name <small>Only shown in the builder</small><input data-node-name value="${esc(node.name || "")}" placeholder="${esc(def?.label || node.type)}" maxlength="80"></label>
      ${(def?.fields || []).map((f) => fieldHtml(f, props[f.key], `props.${f.key}`)).join("")}`;
    const dev = b.styleDevice;
    const s = node.style?.[dev] || {};
    const inherited = dev === "desktop" ? "" : " (same as larger screens)";
    style.innerHTML = `<div class="seg" role="group" aria-label="Device to style">${CMS.DEVICES.map(([d]) => `<button type="button" class="${d === dev ? "is-active" : ""}" data-style-device="${d}">${{ desktop: "Desktop", tablet: "Tablet", mobile: "Phone" }[d]}</button>`).join("")}</div>
      <p class="hint">${dev === "desktop" ? "Desktop settings apply everywhere unless a smaller screen sets its own." : `Only for ${dev === "tablet" ? "tablets and phones" : "phones"}. Leave “inherit” to use the larger screen's setting.`}</p>
      ${CMS.STYLE_FIELDS.map((f) => {
        const path = `style.${dev}.${f.key}`;
        if (f.type === "toggle") return `<label class="check"><input type="checkbox" data-style="${f.key}"${s[f.key] === true ? " checked" : ""}> ${esc(f.label)}</label>`;
        if (f.type === "color") return (s.bg === "custom") ? `<label>${esc(f.label)}<input type="color" data-style="${f.key}" value="${esc(/^#[0-9a-f]{6}$/i.test(s.bgColor || "") ? s.bgColor : "#e9eadf")}"></label>` : "";
        return `<label>${esc(f.label)}<select data-style="${f.key}"><option value="">${dev === "desktop" ? "Default" : `Inherit${inherited}`}</option>${f.options.map((o) => `<option value="${esc(o)}"${s[f.key] === o ? " selected" : ""}>${esc(o.replace(/-/g, " "))}</option>`).join("")}</select></label>`;
      }).join("")}`;
  }

  function renderPageSettings() {
    const seo = b.doc.seo || {};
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
      if (b.dirty) await saveDraft().catch(() => {});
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
      try { localStorage.setItem(PREVIEW_KEY, JSON.stringify({ doc: b.doc, title: $("#bw-title").value, slug: b.page.slug })); } catch { toast("Preview needs browser storage.", true); return; }
      window.open("../page.html?preview=1", "_blank", "noopener");
    });
    $$("[data-bw-tab]").forEach((tab) => tab.addEventListener("click", () => {
      const group = tab.closest("[data-tabs]");
      $$("[data-bw-tab]", group).forEach((t) => t.classList.toggle("is-active", t === tab));
      $$("[data-bw-pane]", group).forEach((p) => { p.hidden = p.dataset.bwPane !== tab.dataset.bwTab; });
    }));

    // Library: drag onto the canvas, or click to add.
    $("#bw-search").addEventListener("input", renderLibrary);
    $("#bw-library").addEventListener("dragstart", (event) => {
      const item = event.target.closest("[data-component]");
      if (!item) return;
      event.dataTransfer.setData("application/x-disom-component", item.dataset.component);
      event.dataTransfer.effectAllowed = "copy";
    });
    $("#bw-library").addEventListener("click", (event) => {
      const item = event.target.closest("[data-component]");
      if (item) insertNode(CMS.createNode(item.dataset.component));
    });

    // Layers: click, actions, drag to reorder.
    const layers = $("#bw-layers");
    layers.addEventListener("click", (event) => {
      const li = event.target.closest("[data-layer]");
      if (!li) return;
      const act = event.target.closest("[data-layer-act]");
      if (act) { layerAction(li.dataset.layer, act.dataset.layerAct); return; }
      b.selected = li.dataset.layer;
      renderAll();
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
      const index = b.doc.sections.findIndex((n) => n.id === li.dataset.layer) + (li.classList.contains("drop-after") ? 1 : 0);
      $$(".layer", layers).forEach((l) => l.classList.remove("drop-before", "drop-after"));
      const component = event.dataTransfer.getData("application/x-disom-component");
      if (component) insertNode(CMS.createNode(component), index);
      else if (dragId) moveNode(dragId, index);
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
      if (saved) { const copy = JSON.parse(JSON.stringify(saved.doc)); copy.id = CMS.newId(copy.type || "section"); insertNode(copy); }
    });

    // Inspector: content fields.
    const content = $("#bw-content");
    content.addEventListener("input", (event) => {
      const node = selectedNode();
      if (!node) return;
      if (event.target.matches("[data-node-name]")) { change(() => { node.name = event.target.value.trim() || undefined; if (!node.name) delete node.name; }, { field: "name", render: false }); return; }
      const path = event.target.dataset.field;
      if (!path) return;
      const value = event.target.hasAttribute("data-number") ? (event.target.value === "" ? "" : Number(event.target.value)) : event.target.value;
      change(() => { node.props = node.props || {}; setPath(node, path, value); }, { field: `${node.id}:${path}`, render: false });
    });
    content.addEventListener("change", (event) => { if (event.target.matches("select[data-field]")) renderInspector(); });
    content.addEventListener("click", (event) => {
      const node = selectedNode();
      if (!node) return;
      const add = event.target.closest("[data-list-add]");
      const remove = event.target.closest("[data-list-remove]");
      const move = event.target.closest("[data-list-move]");
      const clear = event.target.closest("[data-clear-field]");
      if (add) {
        const path = add.dataset.listAdd;
        const def = CMS.COMPONENTS[node.type].fields.find((f) => `props.${f.key}` === path);
        change(() => { const list = getPath(node, path) || JSON.parse(JSON.stringify(CMS.COMPONENTS[node.type].defaults[def.key] || [])); list.push(Object.fromEntries(def.fields.map((f) => [f.key, ""]))); setPath(node, path, list); });
      }
      if (remove) { event.preventDefault(); const [path, i] = remove.dataset.listRemove.split(":"); change(() => { const list = [...(getPath(node, path) || CMS.COMPONENTS[node.type].defaults[path.split(".")[1]] || [])]; list.splice(Number(i), 1); setPath(node, path, list); }); }
      if (move) { event.preventDefault(); const [path, i, d] = move.dataset.listMove.split(":"); change(() => { const list = [...(getPath(node, path) || CMS.COMPONENTS[node.type].defaults[path.split(".")[1]] || [])]; const j = Number(i) + Number(d); [list[i], list[j]] = [list[j], list[i]]; setPath(node, path, list); }); }
      if (clear) change(() => setPath(node, clear.dataset.clearField, ""));
    });
    content.addEventListener("change", async (event) => {
      const input = event.target.closest("[data-upload-field]");
      if (!input?.files?.[0]) return;
      const node = selectedNode();
      const label = input.closest(".file-btn");
      label.classList.add("is-busy");
      try { const url = await uploadImage(input.files[0], "pages"); change(() => setPath(node, input.dataset.uploadField, url)); toast("Image added"); }
      catch (error) { toast(error.message, true); }
      finally { label.classList.remove("is-busy"); }
    });
    // List fields write the whole list once they're first edited.
    content.addEventListener("focusin", (event) => {
      const path = event.target.dataset?.field;
      const node = selectedNode();
      if (!path || !node || !/^props\.\w+\.\d+\./.test(path)) return;
      ensureList(node, path.split(".")[1]);
    });

    // Inspector: style.
    const style = $("#bw-style");
    style.addEventListener("click", (event) => { const d = event.target.closest("[data-style-device]"); if (d) { b.styleDevice = d.dataset.styleDevice; renderInspector(); } });
    style.addEventListener("change", (event) => {
      const key = event.target.dataset.style;
      const node = selectedNode();
      if (!key || !node) return;
      change(() => {
        node.style = node.style || {};
        const s = node.style[b.styleDevice] = node.style[b.styleDevice] || {};
        const value = event.target.type === "checkbox" ? event.target.checked : event.target.value;
        if (value === "" || (value === false && b.styleDevice === "desktop")) delete s[key]; else s[key] = value;
        if (key === "bg" && value === "custom" && !s.bgColor) s.bgColor = "#e9eadf";
        if (!Object.keys(s).length) delete node.style[b.styleDevice];
      });
    });
    $("#bw-save-node-default").addEventListener("click", () => { const node = selectedNode(); if (node) layerAction(node.id, "duplicate"); });
    $("#bw-delete-node").addEventListener("click", () => { const node = selectedNode(); if (node) layerAction(node.id, "delete"); });

    // Inspector: page settings.
    const page = $("#bw-page");
    page.addEventListener("input", (event) => {
      if (event.target.dataset.seo) change((doc) => { doc.seo = doc.seo || {}; const v = event.target.value.trim(); if (v) doc.seo[event.target.dataset.seo] = v; else delete doc.seo[event.target.dataset.seo]; }, { field: `seo:${event.target.dataset.seo}`, render: false });
    });
    page.addEventListener("change", (event) => {
      if (event.target.matches("[data-seo-noindex]")) change((doc) => { doc.seo = doc.seo || {}; if (event.target.checked) doc.seo.noindex = true; else delete doc.seo.noindex; }, { render: false });
      if (event.target.matches("[data-page-slug]")) {
        const slug = slugify(event.target.value);
        if (!slug || slug === b.page.slug) { event.target.value = b.page.slug; return; }
        if (b.page.status === "published" && !window.confirm(`Change the address to “${slug}”? The old address will redirect to the new one after you publish.`)) { event.target.value = b.page.slug; return; }
        b.page.slug = slug;
        event.target.value = slug;
        markDirty();
      }
    });
    page.addEventListener("click", (event) => { if (event.target.closest("#bw-versions")) openVersions(); });

    // Messages from the canvas.
    window.addEventListener("message", (event) => {
      const frame = $("#builder-frame");
      if (event.origin !== location.origin || event.source !== frame.contentWindow || event.data?.source !== "disom-cms-canvas") return;
      const msg = event.data;
      if (msg.type === "ready") { b.frameReady = true; sendToCanvas({ reloadCatalog: true }); }
      if (msg.type === "select") { b.selected = msg.id; renderLayers(); renderInspector(); }
      if (msg.type === "edit") { const node = b.doc.sections.find((n) => n.id === msg.id); if (node) change(() => { ensureList(node, msg.path.split(".")[0]); setPath(node.props, msg.path, String(msg.value).slice(0, 20000)); }); }
      if (msg.type === "pick-image") {
        b.selected = msg.id;
        renderAll();
        $$("[data-bw-tab]").find((t) => t.dataset.bwTab === "content")?.click();
        const field = $(`[data-image-field="props.${CSS.escape(msg.path)}"]`);
        field?.scrollIntoView({ block: "center" });
        field?.classList.add("flash");
        setTimeout(() => field?.classList.remove("flash"), 1200);
      }
      if (msg.type === "drop" && CMS.COMPONENTS[msg.component]) insertNode(CMS.createNode(msg.component), msg.index);
      if (msg.type === "move") moveNode(msg.id, msg.index);
      if (msg.type === "key") handleKey(msg.key, msg.shift);
    });

    document.addEventListener("keydown", (event) => {
      if ($("#builder-workspace").hidden || event.target.closest("input, textarea, select, [contenteditable]")) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { event.preventDefault(); handleKey("z", event.shiftKey); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") { event.preventDefault(); handleKey("y"); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); saveDraft().catch(() => {}); }
      if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown") && b.selected) { event.preventDefault(); layerAction(b.selected, event.key === "ArrowUp" ? "up" : "down"); }
      if (event.key === "Delete" && b.selected) handleKey("delete");
    });
    window.addEventListener("beforeunload", (event) => { if (b.dirty && !$("#builder-workspace").hidden) { event.preventDefault(); event.returnValue = ""; } });
  }

  function handleKey(key, shift) {
    if (key === "z" && !shift) undo();
    else if (key === "y" || (key === "z" && shift)) redo();
    else if (key === "delete" && b.selected) layerAction(b.selected, "delete");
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
  window.cmsBuilder = { openPage, state: b };
  setupBuilder();
  setupVersions();
  if (window.location.hash === "#builder" && !$("#app-view").hidden) route();
})();
