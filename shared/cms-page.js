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
    return res.json();
  };

  async function loadCatalog(forDoc) {
    try {
      const [products, categories] = await Promise.all([
        api("products?select=id,name,price,compare_at_price,image,categories,tags,is_featured,sort_order&is_active=eq.true&order=sort_order.asc,name.asc"),
        api("categories?select=id,slug,name,image,parent_id,sort_order&order=sort_order.asc,name.asc"),
      ]);
      ctx.products = products || [];
      ctx.categories = categories || [];
      for (const slug of CMS.collectionsUsed(forDoc)) {
        if (!(slug in ctx.collections)) ctx.collections[slug] = ((await api("rpc/collection_product_ids", { p_slug: slug })) || []).sort((a, b) => a.pos - b.pos).map((r) => r.product_id);
      }
    } catch { /* Product sections show their empty state. */ }
    ctx.productsLoaded = true;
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
    root.innerHTML = CMS.renderPage(doc, ctx) || (builder ? '<p class="cms-status">Drag a section here from the library, or click one to add it.</p>' : "");
    if (builder) {
      root.querySelectorAll(".cms-node").forEach((el) => {
        el.draggable = true;
        const node = doc.sections.find((n) => n.id === el.dataset.node);
        const tag = document.createElement("span");
        tag.className = "cms-node-tag";
        tag.textContent = node?.name || CMS.COMPONENTS[node?.type]?.label || node?.type || "";
        el.prepend(tag);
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
  }

  function rawValue(nodeId, path) {
    const node = doc.sections.find((n) => n.id === nodeId);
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
  const clearLine = () => line?.remove();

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
    root.addEventListener("click", (event) => {
      if (event.target.closest("a")) event.preventDefault();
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
      event.dataTransfer.setData("application/x-disom-node", nodeEl.dataset.node);
      event.dataTransfer.effectAllowed = "move";
    });
    const accepts = (event) => [...event.dataTransfer.types].some((t) => t === "application/x-disom-component" || t === "application/x-disom-node");
    document.addEventListener("dragover", (event) => {
      if (!accepts(event)) return;
      event.preventDefault();
      dropIndex(event.clientY + window.scrollY - window.scrollY);
    });
    document.addEventListener("dragleave", (event) => { if (!event.relatedTarget) clearLine(); });
    document.addEventListener("drop", (event) => {
      if (!accepts(event)) return;
      event.preventDefault();
      const index = dropIndex(event.clientY);
      clearLine();
      const component = event.dataTransfer.getData("application/x-disom-component");
      const nodeId = event.dataTransfer.getData("application/x-disom-node");
      if (component) post({ type: "drop", component, index });
      else if (nodeId) post({ type: "move", id: nodeId, index });
    });
    document.addEventListener("keydown", (event) => {
      if (event.target.isContentEditable) return;
      if ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())) { event.preventDefault(); post({ type: "key", key: event.key.toLowerCase(), shift: event.shiftKey }); }
      if ((event.key === "Delete" || event.key === "Backspace") && selected) post({ type: "key", key: "delete" });
    });
    post({ type: "ready" });
  }

  if (builder) setupBuilder();
  else if (preview) loadPreview();
  else loadPublished();
})();
