// page.html: shows a page made in Admin → Website Builder.
//
//   page.html?p=about         the published page "about" (public, from cms_get_page)
//   page.html?preview=1       the admin's unpublished draft, handed over through this
//                             browser's localStorage (only the admin who clicked
//                             Preview ever sees it; nothing unpublished is public)
//   page.html?builder=1       inside the admin's builder: the draft arrives by
//                             postMessage from the admin page (same site only) and
//                             sections become selectable, editable and draggable
(() => {
  const CMS = window.DisomCMS;
  const root = document.getElementById("cms-page");
  if (!CMS || !root) return;
  const config = window.DISOM_BAHA_CONFIG || {};
  const SB_URL = String(config.supabaseUrl || "").trim().replace(/\/+$/, "");
  const SB_KEY = String(config.supabaseAnonKey || "").trim();
  const params = new URLSearchParams(location.search);
  const builder = params.get("builder") === "1" && window.parent !== window;
  // Direct mode: the Live Visual Editor shows this page with a toolbar on the selected section.
  const direct = builder && params.get("direct") === "1";
  const preview = params.get("preview") === "1";
  const PREVIEW_KEY = "disom-cms-page-preview";
  const ctx = { products: [], categories: [], collections: {}, productsLoaded: false, editable: builder };
  let doc = null;
  let selected = null;

  const api = async (path, body) => {
    if (!SB_URL || !SB_KEY) return null;
    const res = await fetch(`${SB_URL}/rest/v1/${path}`, {
      method: body ? "POST" : "GET",
      headers: { apikey: SB_KEY, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`Content could not be loaded (${res.status})`);
    const text = await res.text(); // a function with no result answers with an empty body
    return text ? JSON.parse(text) : null;
  };

  // Loads only the shop data the page's sections use (or everything, in the builder).
  const loaded = {};
  async function loadCatalog(forDoc) {
    const need = builder ? { products: true, categories: true, collections: true, posts: true, reviews: true } : CMS.needs(forDoc);
    const get = async (key, path) => {
      if (!need[key] || loaded[key]) return;
      loaded[key] = true;
      try { ctx[key === "collections" ? "collectionList" : key] = (await api(path)) || []; } catch { loaded[key] = false; }
    };
    await Promise.all([
      get("products", "products?select=id,name,price,compare_at_price,image,categories,tags,is_featured,sort_order&is_active=eq.true&order=sort_order.asc,name.asc"),
      get("categories", "categories?select=id,slug,name,image,parent_id,sort_order&order=sort_order.asc,name.asc"),
      get("collections", "collections?select=slug,name,description,banner,sort_order&order=sort_order.asc,name.asc"),
      get("posts", "posts?select=slug,title,meta_line,image,excerpt&is_published=eq.true&order=sort_order.asc,published_at.desc.nullslast&limit=24"),
      get("reviews", "reviews?select=author_name,city,rating,body&status=eq.approved&order=created_at.desc&limit=24"),
    ]);
    try {
      for (const slug of CMS.collectionsUsed(forDoc)) {
        if (!(slug in ctx.collections)) ctx.collections[slug] = ((await api("rpc/collection_product_ids", { p_slug: slug })) || []).sort((a, b) => a.pos - b.pos).map((r) => r.product_id);
      }
    } catch { /* Product sections show their empty state. */ }
    ctx.productsLoaded = true;
  }

  // ─── Behaviour of the drawn sections (visitors and preview) ────────────────
  function wireSections() {
    root.querySelectorAll(".cms-product-slider").forEach((section) => {
      const track = section.querySelector(".cms-slider");
      section.querySelectorAll("[data-slide]").forEach((btn) => btn.addEventListener("click", () => {
        track?.scrollBy({ left: Number(btn.dataset.slide) * track.clientWidth * 0.8, behavior: "smooth" });
      }));
    });
    root.querySelectorAll("form[data-cms-newsletter]").forEach((form) => form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const status = form.querySelector(".cms-form-status");
      const email = String(new FormData(form).get("email") || "").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { status.textContent = "Please enter your email address."; return; }
      if (!form.consent.checked) { status.textContent = "Please tick the box to agree to receive emails."; return; }
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      status.textContent = "Signing you up…";
      try {
        await api("rpc/subscribe_newsletter", { p_email: email, p_source: `page.html${location.search}`.slice(0, 80).toLowerCase() });
        form.reset();
        status.textContent = form.dataset.success || "Thank you!";
      } catch { status.textContent = "Sorry, that didn't work. Please try again in a minute."; }
      finally { button.disabled = false; }
    }));
    root.querySelectorAll("form[data-cms-contact]").forEach((form) => form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const status = form.querySelector(".cms-form-status");
      const data = new FormData(form);
      const message = { name: String(data.get("name") || "").trim(), contact: String(data.get("contact") || "").trim(), message: String(data.get("message") || "").trim() };
      if (!message.name || !message.contact || message.message.length < 5) { status.textContent = "Please fill in your name, how to reach you and a message."; return; }
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      status.textContent = "Sending…";
      try {
        if (typeof window.callShop !== "function") throw new Error("unavailable");
        await window.callShop("contact", message);
        form.reset();
        status.textContent = "Thank you. We'll reply soon.";
      } catch { status.textContent = "Sorry, the message couldn't be sent. Please try WhatsApp instead."; }
      finally { button.disabled = false; }
    }));
  }

  function setMeta(selector, attr, value) {
    let el = document.head.querySelector(selector);
    if (!el && value) { el = document.createElement("meta"); const [k, v] = selector.replace(/^meta\[|\]$/g, "").split("="); el.setAttribute(k, v.replace(/"/g, "")); document.head.append(el); }
    if (el && value) el.setAttribute(attr, value);
  }

  function applySeo(page) {
    const seo = page.doc?.seo || {};
    const title = seo.title || page.title || page.doc?.title;
    if (title) document.title = `${title} — Disom Baha`;
    setMeta('meta[name="description"]', "content", seo.description);
    setMeta('meta[property="og:title"]', "content", seo.og_title || title);
    setMeta('meta[property="og:description"]', "content", seo.og_description || seo.description);
    if (CMS.safeImage(seo.og_image)) setMeta('meta[property="og:image"]', "content", seo.og_image);
    if (seo.noindex) setMeta('meta[name="robots"]', "content", "noindex");
    const canonical = document.head.querySelector('link[rel="canonical"]');
    const url = `${(config.siteUrl || location.origin + "/").replace(/\/?$/, "/")}page.html?p=${encodeURIComponent(page.slug || "")}`;
    if (canonical && page.slug) canonical.href = url;
    if (page.slug) setMeta('meta[property="og:url"]', "content", url);
  }

  let sheet = null;
  function draw() {
    if (!doc) return;
    if (!sheet) { sheet = document.createElement("style"); sheet.id = "cms-styles"; document.head.append(sheet); }
    sheet.textContent = CMS.pageCss(doc);
    // WordPress blocks need WordPress's own block styles (columns, buttons, cover…).
    if (CMS.flat(doc).some((n) => n.type === "wp-block") && !document.getElementById("wp-block-styles")) {
      const link = document.createElement("link");
      link.id = "wp-block-styles";
      link.rel = "stylesheet";
      link.href = "https://cdn.jsdelivr.net/npm/@wordpress/block-library@9.24.0/build-style/style.min.css";
      document.head.prepend(link);
    }
    root.innerHTML = CMS.renderPage(doc, ctx) || (builder ? '<p class="cms-status">Drag a section here from the library, or click one to add it.</p>' : "");
    if (!builder) wireSections();
    if (builder) {
      root.querySelectorAll(".cms-node").forEach((el) => {
        el.draggable = true;
        const node = CMS.flat(doc).find((n) => n.id === el.dataset.node);
        const tag = document.createElement("span");
        tag.className = "cms-node-tag";
        tag.textContent = `${node?.locked ? "Locked · " : ""}${node?.name || CMS.COMPONENTS[node?.type]?.label || node?.type || ""}`;
        el.prepend(tag);
      });
      // "+" between sections: add a section exactly there (Website Builder only).
      if (!direct) root.querySelectorAll(":scope > .cms-node").forEach((el, i) => {
        const add = document.createElement("button");
        add.type = "button";
        add.className = "cms-add-here";
        add.dataset.insertAt = String(i + 1);
        add.title = "Add a section here";
        add.setAttribute("aria-label", "Add a section here");
        add.innerHTML = '<span aria-hidden="true">+</span> Add section';
        el.append(add);
      });
      markSelected();
    }
  }

  const status = (text) => { root.innerHTML = `<div class="cms-status"><h1>${CMS.esc(text)}</h1><p><a class="button button-dark" href="index.html">Back to the shop</a></p></div>`; };

  // ─── Public and preview ────────────────────────────────────────────────────
  async function loadPublished() {
    const slug = (params.get("p") || "").replace(/^\/+|\/+$/g, "");
    if (!slug) { status("Page not found"); return; }
    try {
      const page = await api("rpc/cms_get_page", { p_slug: slug });
      if (!page || !page.doc) { document.title = "Page not found — Disom Baha"; setMeta('meta[name="robots"]', "content", "noindex"); status("This page isn't available"); return; }
      doc = page.doc;
      applySeo(page);
      draw();
      await loadCatalog(doc);
      draw();
    } catch { status("This page couldn't be loaded. Please try again."); }
  }

  async function loadPreview() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(PREVIEW_KEY) || "null"); } catch { saved = null; }
    if (!saved?.doc) { status("Nothing to preview. Use Preview in the Website Builder."); return; }
    doc = saved.doc;
    applySeo({ doc, title: saved.title, slug: saved.slug });
    setMeta('meta[name="robots"]', "content", "noindex");
    const bar = document.createElement("div");
    bar.className = "announcement";
    bar.textContent = "Preview of your unpublished draft. Only you can see this.";
    document.body.prepend(bar);
    draw();
    await loadCatalog(doc);
    draw();
  }

  // ─── Builder frame ─────────────────────────────────────────────────────────
  const post = (message) => window.parent.postMessage({ source: "disom-cms-canvas", ...message }, location.origin);

  function markSelected() {
    root.querySelectorAll(".cms-node").forEach((el) => el.classList.toggle("is-selected", el.dataset.node === selected));
    placeToolbar();
  }

  // Floating toolbar on the selected section (direct mode).
  function placeToolbar() {
    let bar = document.querySelector(".ve-toolbar");
    const el = selected && root.querySelector(`.cms-node[data-node="${CSS.escape(selected)}"]`);
    if (!el) { bar?.remove(); return; }
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "ve-toolbar";
      bar.setAttribute("role", "toolbar");
      bar.addEventListener("mousedown", (e) => e.preventDefault());
      bar.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-ve-act]");
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        if (btn.dataset.veAct === "edit") { const t = root.querySelector(`.cms-node[data-node="${CSS.escape(selected)}"] [data-edit]`); if (t) startEdit(t); return; }
        post({ type: "toolbar", act: btn.dataset.veAct, id: selected });
      });
      document.body.append(bar);
    }
    const node = CMS.flat(doc).find((n) => n.id === selected);
    const label = node?.name || CMS.COMPONENTS[node?.type]?.label || "Section";
    const canEdit = Boolean(el.querySelector("[data-edit]"));
    bar.setAttribute("aria-label", `${label} tools`);
    if (!direct) {
      // Website Builder: icon tools at the top right of the selected section.
      const ic = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
      bar.classList.add("is-builder");
      bar.innerHTML = [
        ["duplicate", "Duplicate", ic('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>')],
        ["hide", node?.hidden ? "Show on the page" : "Hide from visitors", ic(node?.hidden ? '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>' : '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>')],
        ["lock", node?.locked ? "Unlock" : "Lock in place", ic(node?.locked ? '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>' : '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>')],
        ["up", "Move up", ic('<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>')],
        ["down", "Move down", ic('<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>')],
        ["delete", "Delete", ic('<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>')]
      ].map(([act, title, svg]) => `<button type="button" data-ve-act="${act}" title="${title}" aria-label="${title}"${act === "delete" ? ' class="is-danger"' : ""}${node?.locked && act === "lock" ? ' aria-pressed="true"' : ""}>${svg}</button>`).join("");
      bar.setAttribute("aria-label", `${label} tools`);
      const box = el.getBoundingClientRect();
      bar.style.top = `${Math.max(window.scrollY + 4, box.top + window.scrollY + 10)}px`;
      bar.style.left = `${Math.max(8, box.right + window.scrollX - bar.offsetWidth - 12)}px`;
      return;
    }
    bar.innerHTML = `<span class="ve-toolbar-name"></span>${canEdit ? '<button type="button" data-ve-act="edit">Edit text</button>' : ""}<button type="button" data-ve-act="style">Style</button><button type="button" data-ve-act="up" aria-label="Move up">↑</button><button type="button" data-ve-act="down" aria-label="Move down">↓</button><button type="button" data-ve-act="duplicate">Duplicate</button><button type="button" data-ve-act="delete">Delete</button>`;
    bar.querySelector(".ve-toolbar-name").textContent = label;
    const r = el.getBoundingClientRect();
    const top = r.top + window.scrollY - bar.offsetHeight - 8;
    bar.style.top = `${Math.max(window.scrollY + 4, top < window.scrollY + 4 ? r.top + window.scrollY + 8 : top)}px`;
    bar.style.left = `${Math.max(8, Math.min(r.left + window.scrollX + 8, window.scrollX + window.innerWidth - bar.offsetWidth - 8))}px`;
  }

  function rawValue(nodeId, path) {
    const node = CMS.flat(doc).find((n) => n.id === nodeId);
    const def = CMS.COMPONENTS[node?.type];
    const props = { ...(def?.defaults || {}), ...(node?.props || {}) };
    return String(path.split(".").reduce((v, k) => (v == null ? v : v[k]), props) ?? "");
  }

  function startEdit(el) {
    const nodeEl = el.closest(".cms-node");
    if (!nodeEl || el.isContentEditable) return;
    const nodeId = nodeEl.dataset.node;
    const path = el.dataset.edit;
    const before = rawValue(nodeId, path);
    el.textContent = before; // edit the stored text (with *accents* and blank lines), not the drawn HTML
    el.contentEditable = "plaintext-only";
    if (el.contentEditable !== "plaintext-only") el.contentEditable = "true";
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    const finish = (save) => {
      el.removeEventListener("blur", onBlur);
      el.removeEventListener("keydown", onKey);
      el.contentEditable = "false";
      const value = el.innerText.replace(/ /g, " ").replace(/\n{3,}/g, "\n\n").trim();
      if (save && value !== before) post({ type: "edit", id: nodeId, path, value });
      else draw();
    };
    const onBlur = () => finish(true);
    const onKey = (event) => {
      if (event.key === "Escape") { event.preventDefault(); finish(false); }
      if (event.key === "Enter" && !event.shiftKey && el.tagName !== "DIV") { event.preventDefault(); el.blur(); }
    };
    el.addEventListener("blur", onBlur);
    el.addEventListener("keydown", onKey);
  }

  // Where would a drop land? Index among top-level sections, by pointer height.
  let line = null;
  function dropIndex(y) {
    const nodes = [...root.querySelectorAll(":scope > .cms-node")];
    let index = nodes.length;
    for (let i = 0; i < nodes.length; i += 1) {
      const r = nodes[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) { index = i; break; }
    }
    if (!line) { line = document.createElement("div"); line.className = "cms-drop-line"; }
    const anchor = nodes[index] || nodes[nodes.length - 1];
    const top = anchor ? (nodes[index] ? anchor.offsetTop : anchor.offsetTop + anchor.offsetHeight) : root.offsetTop;
    line.style.top = `${top}px`;
    if (!line.isConnected) { root.style.position = "relative"; root.append(line); }
    return index;
  }
  const clearLine = () => { line?.remove(); root.querySelectorAll(".is-drop-target").forEach((c) => c.classList.remove("is-drop-target")); };

  // A drop over a Columns or Grid block goes inside it, at the cell under the pointer.
  function containerDrop(x, y, component, dragId) {
    if (component && !CMS.CHILD_TYPES.includes(component)) return null;
    if (dragId && !CMS.CHILD_TYPES.includes(CMS.flat(doc).find((n) => n.id === dragId)?.type)) return null;
    const box = document.elementFromPoint(x, y)?.closest(".cms-container");
    if (!box || (dragId && (box.dataset.node === dragId || box.closest(`[data-node="${CSS.escape(dragId)}"]`)))) return null;
    const kids = [...box.querySelectorAll(":scope > .cms-inner > .cms-layout > .cms-node")];
    let index = kids.length;
    for (let i = 0; i < kids.length; i += 1) {
      const r = kids[i].getBoundingClientRect();
      if (y < r.top || (y <= r.bottom && x < r.left + r.width / 2)) { index = i; break; }
    }
    return { parent: box.dataset.node, index, box };
  }

  function setupBuilder() {
    document.documentElement.classList.add("cms-editing");
    document.body.classList.add("cms-editing");
    window.addEventListener("message", (event) => {
      if (event.origin !== location.origin || event.source !== window.parent || event.data?.source !== "disom-cms-builder") return;
      const msg = event.data;
      if (msg.type === "render") {
        const first = !doc;
        doc = msg.doc;
        selected = msg.selected || null;
        draw();
        if (first || msg.reloadCatalog) loadCatalog(doc).then(draw);
        else if (CMS.collectionsUsed(doc).some((s) => !(s in ctx.collections))) loadCatalog(doc).then(draw);
      } else if (msg.type === "select") {
        selected = msg.id;
        markSelected();
        root.querySelector(`.cms-node[data-node="${CSS.escape(msg.id || "")}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    });
    // Links don't navigate inside the builder.
    if (builder) { window.addEventListener("scroll", placeToolbar, { passive: true }); window.addEventListener("resize", placeToolbar); }
    root.addEventListener("click", (event) => {
      const addHere = event.target.closest("[data-insert-at]");
      if (addHere) { event.preventDefault(); event.stopPropagation(); post({ type: "insert-at", index: Number(addHere.dataset.insertAt) }); return; }
      if (event.target.closest("a, button")) event.preventDefault();
      const image = event.target.closest("[data-edit-image]");
      const nodeEl = event.target.closest(".cms-node");
      if (!nodeEl) return;
      selected = nodeEl.dataset.node;
      markSelected();
      post({ type: "select", id: selected });
      if (image) post({ type: "pick-image", id: selected, path: image.dataset.editImage });
    });
    root.addEventListener("dblclick", (event) => {
      const el = event.target.closest("[data-edit]");
      if (el) { event.preventDefault(); startEdit(el); }
    });
    root.addEventListener("dragstart", (event) => {
      const nodeEl = event.target.closest?.(".cms-node");
      if (!nodeEl) return;
      event.stopPropagation();
      event.dataTransfer.setData("application/x-disom-node", nodeEl.dataset.node);
      event.dataTransfer.effectAllowed = "move";
    });
    const accepts = (event) => [...event.dataTransfer.types].some((t) => t === "application/x-disom-component" || t === "application/x-disom-node");
    let dragNode = null;
    root.addEventListener("dragstart", (event) => { dragNode = event.target.closest?.(".cms-node")?.dataset.node || null; }, true);
    document.addEventListener("dragend", () => { dragNode = null; clearLine(); });
    let dragComponent = "";
    window.addEventListener("message", (event) => { if (event.origin === location.origin && event.source === window.parent && event.data?.type === "dragging") dragComponent = event.data.component || ""; });
    document.addEventListener("dragover", (event) => {
      if (!accepts(event)) return;
      event.preventDefault();
      const inside = containerDrop(event.clientX, event.clientY, dragComponent || null, dragNode);
      clearLine();
      if (inside) inside.box.classList.add("is-drop-target");
      else dropIndex(event.clientY);
    });
    document.addEventListener("dragleave", (event) => { if (!event.relatedTarget) clearLine(); });
    document.addEventListener("drop", (event) => {
      if (!accepts(event)) return;
      event.preventDefault();
      const component = event.dataTransfer.getData("application/x-disom-component");
      const nodeId = event.dataTransfer.getData("application/x-disom-node");
      const inside = containerDrop(event.clientX, event.clientY, component || null, nodeId || null);
      const index = inside ? inside.index : dropIndex(event.clientY);
      const parent = inside ? inside.parent : null;
      clearLine();
      if (component) post({ type: "drop", component, index, parent });
      else if (nodeId) post({ type: "move", id: nodeId, index, parent });
    });
    document.addEventListener("keydown", (event) => {
      if (event.target.isContentEditable) return;
      if ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())) { event.preventDefault(); post({ type: "key", key: event.key.toLowerCase(), shift: event.shiftKey }); }
      if ((event.key === "Delete" || event.key === "Backspace") && selected) post({ type: "key", key: "delete" });
      // WordPress-style shortcuts, handled by the builder (admin/builder-wp.js).
      const mod = event.ctrlKey || event.metaKey;
      const k = event.key.toLowerCase();
      if ((mod && ["s", "c", "v"].includes(k) && !event.shiftKey) || (mod && event.shiftKey && k === "d") || (!mod && event.key === "/")) {
        event.preventDefault();
        post({ type: "key", key: k, mod, shift: event.shiftKey });
      }
    });
    post({ type: "ready" });
  }

  if (builder) setupBuilder();
  else if (preview) loadPreview();
  else loadPublished();
})();
