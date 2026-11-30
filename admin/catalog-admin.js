// Admin → Categories, Collections and extra product photos (CMS Phase 2.4).
// Loaded after admin.js and uses its helpers (db, run, esc, toast, withBusy,
// uploadImage, resolveImage, slugify, sections, state, icon, $ and $$).
//
// Data (see supabase/upgrade-2026-11-catalog.sql):
//   categories            nested by parent_id; products list category slugs
//   collections           rule = null → hand-picked (collection_products, ordered)
//   product_images        extra photos per product, ordered, with alt text
(() => {
  const cat = { categories: [], collections: [], editingCategory: null, editingCollection: null, picked: [], photos: [] };

  // Categories as a tree: [{...category, depth}] in display order.
  function categoryTree() {
    const byParent = new Map();
    cat.categories.forEach((c) => {
      const key = c.parent_id || "";
      if (!byParent.has(key)) byParent.set(key, []);
      byParent.get(key).push(c);
    });
    byParent.forEach((list) => list.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)));
    const out = [];
    const walk = (parent, depth) => (byParent.get(parent) || []).forEach((c) => { out.push({ ...c, depth }); walk(c.id, depth + 1); });
    walk("", 0);
    // Anything left (a parent was deleted) is shown at the top level.
    cat.categories.filter((c) => !out.some((o) => o.id === c.id)).forEach((c) => out.push({ ...c, depth: 0 }));
    return out;
  }

  async function loadCategoryData() {
    cat.categories = await run(db.from("categories").select("*").order("sort_order").order("name"));
    return cat.categories;
  }

  async function ensureProducts() {
    if (!state.products.length) state.products = await run(db.from("products").select("*").order("sort_order").order("name"));
    return state.products;
  }

  const seoOf = (form) => Object.fromEntries([["title", form.seo_title.value.trim()], ["description", form.seo_description.value.trim()]].filter(([, v]) => v));
  const preview = (form, field) => {
    const img = $(".image-preview", form);
    const src = form[field].value.trim();
    img.hidden = !src;
    if (src) img.src = resolveImage(src);
  };

  // ─── Categories ───────────────────────────────────────────────────────────

  async function loadCategories() {
    await Promise.all([loadCategoryData(), ensureProducts()]);
    const tree = categoryTree();
    const count = (slug) => state.products.filter((p) => (p.categories || []).includes(slug)).length;
    $("#category-list").innerHTML = tree.length
      ? `<div class="table-wrap"><table class="data-table cat-table"><thead><tr><th>Category</th><th>Web address</th><th>Products</th><th>Visible</th><th></th></tr></thead><tbody>${tree.map((c) => `
        <tr data-category="${esc(c.id)}"><td><span class="cat-name depth-${Math.min(c.depth, 4)}">${c.depth ? "↳ " : ""}${c.image ? `<img src="${esc(resolveImage(c.image))}" alt="" loading="lazy">` : ""}<strong>${esc(c.name)}</strong></span></td>
        <td><code>${esc(c.slug)}</code></td><td>${count(c.slug)}</td><td>${c.is_visible ? '<span class="pill pill-ok">Shown</span>' : '<span class="pill pill-warn">Hidden</span>'}</td>
        <td><button class="btn btn-small" type="button" data-edit-category="${esc(c.id)}">Edit</button></td></tr>`).join("")}</tbody></table></div>`
      : `<p class="empty">${icon("tag")}No categories yet. Add your first one.</p>`;
  }

  function openCategory(id) {
    cat.editingCategory = id ? cat.categories.find((c) => c.id === id) : null;
    const c = cat.editingCategory || { name: "", slug: "", parent_id: null, sort_order: (cat.categories.length + 1) * 10, description: "", image: "", is_visible: true, seo: {} };
    const form = $("#category-form");
    form.reset();
    $("#category-form-title").textContent = cat.editingCategory ? `Edit ${c.name}` : "Add category";
    form.name.value = c.name;
    form.slug.value = c.slug;
    form.slug.dataset.touched = cat.editingCategory ? "1" : "";
    form.sort_order.value = c.sort_order;
    form.description.value = c.description || "";
    form.image.value = c.image || "";
    form.is_visible.checked = Boolean(c.is_visible);
    form.seo_title.value = c.seo?.title || "";
    form.seo_description.value = c.seo?.description || "";
    // A category cannot go inside itself or its own sub-categories.
    const blocked = new Set();
    if (cat.editingCategory) {
      const mark = (pid) => { blocked.add(pid); cat.categories.filter((x) => x.parent_id === pid).forEach((x) => mark(x.id)); };
      mark(c.id);
    }
    form.parent_id.innerHTML = `<option value="">— Main category —</option>${categoryTree().filter((x) => !blocked.has(x.id)).map((x) => `<option value="${esc(x.id)}"${x.id === c.parent_id ? " selected" : ""}>${"— ".repeat(x.depth)}${esc(x.name)}</option>`).join("")}`;
    $("#category-delete").hidden = !cat.editingCategory;
    $(".form-status", form).textContent = "";
    preview(form, "image");
    $("#category-dialog").showModal();
  }

  function setupCategories() {
    const form = $("#category-form");
    $("#category-add").addEventListener("click", () => openCategory(null));
    $("#category-list").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-edit-category]");
      if (btn) openCategory(btn.dataset.editCategory);
    });
    form.name.addEventListener("input", () => { if (!form.slug.dataset.touched) form.slug.value = slugify(form.name.value); });
    form.slug.addEventListener("input", () => { form.slug.dataset.touched = "1"; });
    form.image.addEventListener("change", () => preview(form, "image"));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const status = $(".form-status", form);
      withBusy($("button[type=submit]", form), async () => {
        const record = {
          name: form.name.value.trim(), slug: form.slug.value.trim(), parent_id: form.parent_id.value || null,
          sort_order: Math.round(Number(form.sort_order.value)) || 0, description: form.description.value.trim(),
          image: form.image.value.trim(), is_visible: form.is_visible.checked, seo: seoOf(form)
        };
        const old = cat.editingCategory;
        if (old && old.slug !== record.slug) {
          const using = state.products.filter((p) => (p.categories || []).includes(old.slug));
          if (using.length && !window.confirm(`Change the address from “${old.slug}” to “${record.slug}”? The ${using.length} product(s) in this category are moved to the new address too.`)) return;
        }
        const { error } = old
          ? await db.from("categories").update(record).eq("id", old.id)
          : await db.from("categories").insert(record);
        if (error) { status.textContent = /duplicate/i.test(error.message) ? "Another category already uses that web address." : error.message; return; }
        // Keep products pointing at the category after an address change.
        if (old && old.slug !== record.slug) {
          for (const p of state.products.filter((x) => (x.categories || []).includes(old.slug))) {
            const categories = p.categories.map((c) => (c === old.slug ? record.slug : c));
            await run(db.from("products").update({ categories }).eq("id", p.id));
            p.categories = categories;
          }
        }
        $("#category-dialog").close();
        toast(`${record.name} saved`);
        await loadCategories();
      });
    });
    $("#category-delete").addEventListener("click", (event) => {
      const c = cat.editingCategory;
      if (!c) return;
      const using = state.products.filter((p) => (p.categories || []).includes(c.slug)).length;
      const children = cat.categories.filter((x) => x.parent_id === c.id).length;
      const warn = [using ? `${using} product(s) are in it (they keep the label, but it won't be shown as a category)` : "", children ? `${children} sub-categor${children === 1 ? "y moves" : "ies move"} to the top level` : ""].filter(Boolean).join("; ");
      if (!window.confirm(`Delete the category “${c.name}”?${warn ? `\n\n${warn}.` : ""}\n\nTo keep it but hide it from visitors, untick “Show on website” instead.`)) return;
      withBusy(event.currentTarget, async () => {
        await run(db.from("categories").delete().eq("id", c.id));
        $("#category-dialog").close();
        toast("Category deleted");
        await loadCategories();
      });
    });
  }

  // ─── Collections ──────────────────────────────────────────────────────────

  const RULE_LABEL = { category: "In category", tag: "Tagged", featured: "Featured plants", new: "Added in the last", max_price: "Price up to" };
  function describeRule(rule) {
    if (!rule) return "Picked by hand";
    if (rule.type === "featured") return RULE_LABEL.featured;
    if (rule.type === "new") return `${RULE_LABEL.new} ${rule.days || 30} days`;
    if (rule.type === "max_price") return `${RULE_LABEL.max_price} ₹${rule.value}`;
    return `${RULE_LABEL[rule.type] || rule.type} “${rule.value}”`;
  }

  // Same rules as collection_product_ids() in the database, for the admin's count.
  function ruleMatches(rule, p) {
    if (!p.is_active) return false;
    switch (rule.type) {
      case "category": return (p.categories || []).includes(rule.value);
      case "tag": return (p.tags || []).includes(rule.value);
      case "featured": return Boolean(p.is_featured);
      case "new": return Date.now() - new Date(p.created_at) < (Number(rule.days) || 30) * 86400000;
      case "max_price": return p.price <= Number(rule.value);
      default: return false;
    }
  }

  async function loadCollections() {
    const [collections, links] = await Promise.all([
      run(db.from("collections").select("*").order("sort_order").order("name")),
      run(db.from("collection_products").select("collection_id,product_id,position").order("position")),
      ensureProducts(), loadCategoryData()
    ]);
    cat.collections = collections;
    cat.links = links;
    const onSale = new Set(state.products.filter((p) => p.is_active).map((p) => p.id));
    $("#collection-list").innerHTML = collections.length
      ? collections.map((c) => {
        const ids = c.rule ? state.products.filter((p) => ruleMatches(c.rule, p)).map((p) => p.id) : links.filter((l) => l.collection_id === c.id && onSale.has(l.product_id)).map((l) => l.product_id);
        const thumbs = ids.slice(0, 4).map((id) => state.products.find((p) => p.id === id)).filter(Boolean);
        return `<article class="card collection-card" data-collection="${esc(c.id)}">
          <div class="collection-banner">${c.banner || c.image ? `<img src="${esc(resolveImage(c.banner || c.image))}" alt="" loading="lazy">` : `<span>${icon("layers")}</span>`}</div>
          <div class="collection-body"><div class="card-head"><h2>${esc(c.name)}</h2>${c.is_visible ? '<span class="pill pill-ok">Shown</span>' : '<span class="pill pill-warn">Hidden</span>'}</div>
            <p class="muted">${esc(describeRule(c.rule))} · ${ids.length} product${ids.length === 1 ? "" : "s"} on sale · <code>${esc(c.slug)}</code></p>
            <div class="collection-thumbs">${thumbs.map((p) => p.image ? `<img src="${esc(resolveImage(p.image))}" alt="${esc(p.name)}" title="${esc(p.name)}" loading="lazy">` : "").join("")}</div>
            <button class="btn btn-small" type="button" data-edit-collection="${esc(c.id)}">Edit</button></div></article>`;
      }).join("")
      : `<p class="empty">${icon("layers")}No collections yet. Create one such as “Best sellers” or “Under ₹500”.</p>`;
  }

  function renderPickList() {
    const picked = cat.picked;
    const rest = state.products.filter((p) => !picked.includes(p.id));
    const row = (p, i) => `<div class="pick-row${p.is_active ? "" : " is-off"}" data-pick="${esc(p.id)}">
        <label class="check"><input type="checkbox" ${i >= 0 ? "checked" : ""} data-pick-toggle> ${p.image ? `<img src="${esc(resolveImage(p.image))}" alt="" loading="lazy">` : ""}<strong>${esc(p.name)}</strong></label>
        <span class="muted">${p.is_active ? "" : "not on sale"}</span>
        ${i >= 0 ? `<span class="pick-pos">${i + 1}</span><button class="icon-btn sm" type="button" data-pick-move="-1" aria-label="Move ${esc(p.name)} up"${i === 0 ? " disabled" : ""}>↑</button><button class="icon-btn sm" type="button" data-pick-move="1" aria-label="Move ${esc(p.name)} down"${i === picked.length - 1 ? " disabled" : ""}>↓</button>` : ""}
      </div>`;
    $("#collection-products").innerHTML = [...picked.map((id, i) => row(state.products.find((p) => p.id === id) || { id, name: id }, i)), ...rest.map((p) => row(p, -1))].join("")
      || '<p class="muted">Add products first.</p>';
  }

  function syncRuleFields(form) {
    const manual = form.mode.value === "manual";
    $("#rule-fields").hidden = manual;
    $("#manual-fields").hidden = !manual;
    const type = form.rule_type.value;
    const label = $("#rule-value-label");
    label.hidden = type === "featured";
    label.firstChild.textContent = { category: "Category address", tag: "Tag", new: "Days", max_price: "Price (₹)" }[type] || "Value";
  }

  async function openCollection(id) {
    await Promise.all([ensureProducts(), loadCategoryData()]);
    cat.editingCollection = id ? cat.collections.find((c) => c.id === id) : null;
    const c = cat.editingCollection || { name: "", slug: "", description: "", banner: "", rule: null, sort_order: (cat.collections.length + 1) * 10, is_visible: true, seo: {} };
    const form = $("#collection-form");
    form.reset();
    $("#collection-form-title").textContent = cat.editingCollection ? `Edit ${c.name}` : "Create collection";
    form.name.value = c.name;
    form.slug.value = c.slug;
    form.slug.dataset.touched = cat.editingCollection ? "1" : "";
    form.description.value = c.description || "";
    form.banner.value = c.banner || "";
    form.sort_order.value = c.sort_order;
    form.is_visible.checked = Boolean(c.is_visible);
    form.seo_title.value = c.seo?.title || "";
    form.seo_description.value = c.seo?.description || "";
    form.mode.value = c.rule ? "rule" : "manual";
    form.rule_type.value = c.rule?.type || "category";
    form.rule_value.value = c.rule?.type === "new" ? (c.rule.days || 30) : (c.rule?.value ?? "");
    cat.picked = c.rule || !cat.editingCollection ? [] : (cat.links || []).filter((l) => l.collection_id === c.id).sort((a, b) => a.position - b.position).map((l) => l.product_id);
    renderPickList();
    syncRuleFields(form);
    $("#collection-delete").hidden = !cat.editingCollection;
    $(".form-status", form).textContent = "";
    preview(form, "banner");
    $("#collection-dialog").showModal();
  }

  function setupCollections() {
    const form = $("#collection-form");
    $("#collection-add").addEventListener("click", () => openCollection(null));
    document.addEventListener("click", (event) => {
      if (event.target.closest('[data-quick="add-collection"]')) setTimeout(() => openCollection(null), 0);
    });
    $("#collection-list").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-edit-collection]");
      if (btn) openCollection(btn.dataset.editCollection);
    });
    form.name.addEventListener("input", () => { if (!form.slug.dataset.touched) form.slug.value = slugify(form.name.value); });
    form.slug.addEventListener("input", () => { form.slug.dataset.touched = "1"; });
    form.banner.addEventListener("change", () => preview(form, "banner"));
    form.addEventListener("change", (event) => { if (event.target.name === "mode" || event.target.name === "rule_type") syncRuleFields(form); });
    $("#collection-products").addEventListener("click", (event) => {
      const row = event.target.closest("[data-pick]");
      if (!row) return;
      const id = row.dataset.pick;
      if (event.target.closest("[data-pick-toggle]")) {
        cat.picked = event.target.checked ? [...cat.picked, id] : cat.picked.filter((x) => x !== id);
        renderPickList();
      } else if (event.target.closest("[data-pick-move]")) {
        const i = cat.picked.indexOf(id);
        const j = i + Number(event.target.closest("[data-pick-move]").dataset.pickMove);
        if (j < 0 || j >= cat.picked.length) return;
        [cat.picked[i], cat.picked[j]] = [cat.picked[j], cat.picked[i]];
        renderPickList();
      }
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const status = $(".form-status", form);
      withBusy($("button[type=submit]", form), async () => {
        let rule = null;
        if (form.mode.value === "rule") {
          const type = form.rule_type.value;
          const value = form.rule_value.value.trim();
          if (type === "featured") rule = { type };
          else if (type === "new") rule = { type, days: Math.max(1, Math.round(Number(value)) || 30) };
          else if (type === "max_price") {
            if (!/^\d{1,7}$/.test(value)) { status.textContent = "Enter the price as a whole number of rupees."; return; }
            rule = { type, value: Number(value) };
          } else {
            const slug = slugify(value);
            if (!slug) { status.textContent = type === "category" ? "Enter a category address, e.g. indoor." : "Enter a tag, e.g. gift."; return; }
            rule = { type, value: slug };
          }
        }
        const record = {
          name: form.name.value.trim(), slug: form.slug.value.trim(), description: form.description.value.trim(),
          banner: form.banner.value.trim(), rule, sort_order: Math.round(Number(form.sort_order.value)) || 0,
          is_visible: form.is_visible.checked, seo: seoOf(form)
        };
        const old = cat.editingCollection;
        const res = old
          ? await db.from("collections").update(record).eq("id", old.id).select("id")
          : await db.from("collections").insert(record).select("id");
        if (res.error) { status.textContent = /duplicate/i.test(res.error.message) ? "Another collection already uses that web address." : res.error.message; return; }
        const id = old ? old.id : res.data?.[0]?.id;
        // Hand-picked list: replace it in the chosen order (cleared when a rule is used).
        if (id) {
          await run(db.from("collection_products").delete().eq("collection_id", id));
          if (!rule && cat.picked.length) {
            await run(db.from("collection_products").insert(cat.picked.map((product_id, i) => ({ collection_id: id, product_id, position: i + 1 }))));
          }
        }
        $("#collection-dialog").close();
        toast(`${record.name} saved`);
        await loadCollections();
      });
    });
    $("#collection-delete").addEventListener("click", (event) => {
      const c = cat.editingCollection;
      if (!c || !window.confirm(`Delete the collection “${c.name}”? The products themselves are not touched. To keep it but hide it, untick “Show on website” instead.`)) return;
      withBusy(event.currentTarget, async () => {
        await run(db.from("collections").delete().eq("id", c.id));
        $("#collection-dialog").close();
        toast("Collection deleted");
        await loadCollections();
      });
    });
  }

  // ─── Product photos (inside the product editor) ───────────────────────────

  function renderPhotos() {
    $("#product-photos").innerHTML = cat.photos.length
      ? cat.photos.map((ph, i) => `<div class="photo-row" data-photo="${i}"><img src="${esc(resolveImage(ph.url))}" alt="">
          <input value="${esc(ph.alt)}" maxlength="200" placeholder="Describe the photo (alt text)" data-photo-alt aria-label="Alt text for photo ${i + 1}">
          <button class="icon-btn sm" type="button" data-photo-move="-1" aria-label="Move photo up"${i === 0 ? " disabled" : ""}>↑</button>
          <button class="icon-btn sm" type="button" data-photo-move="1" aria-label="Move photo down"${i === cat.photos.length - 1 ? " disabled" : ""}>↓</button>
          <button class="btn btn-small btn-danger" type="button" data-photo-remove>Remove</button></div>`).join("")
      : '<p class="muted">No extra photos. The main image above is shown on its own.</p>';
  }

  async function loadPhotos(productId) {
    cat.photos = [];
    renderPhotos();
    if (!productId) return;
    const rows = await run(db.from("product_images").select("url,alt,position").eq("product_id", productId).order("position"));
    cat.photos = rows.map((r) => ({ url: r.url, alt: r.alt || "" }));
    renderPhotos();
  }

  async function savePhotos(productId) {
    if (!productId) return;
    await run(db.from("product_images").delete().eq("product_id", productId));
    if (cat.photos.length) {
      await run(db.from("product_images").insert(cat.photos.map((ph, i) => ({ product_id: productId, url: ph.url, alt: ph.alt, position: i + 1 }))));
    }
  }

  function addPhoto(url) {
    if (!/^(https:\/\/[^\s"'()<>]+|assets\/[\w./-]+)$/i.test(url)) { toast("Photos must be uploaded, or be an https:// address.", true); return; }
    cat.photos.push({ url, alt: "" });
    renderPhotos();
  }

  function setupPhotos() {
    $("#photo-add-url").addEventListener("click", () => { const input = $("#photo-url"); addPhoto(input.value.trim()); input.value = ""; });
    $("#photo-upload").addEventListener("change", async (event) => {
      const input = event.currentTarget;
      const label = input.closest(".file-btn");
      label.classList.add("is-busy");
      try { addPhoto(await uploadImage(input.files[0], "products")); toast("Photo uploaded. Save the product to keep it."); }
      catch (error) { toast(error.message, true); }
      finally { input.value = ""; label.classList.remove("is-busy"); }
    });
    $("#product-photos").addEventListener("input", (event) => {
      const row = event.target.closest("[data-photo]");
      if (row && event.target.matches("[data-photo-alt]")) cat.photos[Number(row.dataset.photo)].alt = event.target.value;
    });
    $("#product-photos").addEventListener("click", (event) => {
      const row = event.target.closest("[data-photo]");
      if (!row) return;
      const i = Number(row.dataset.photo);
      if (event.target.closest("[data-photo-remove]")) cat.photos.splice(i, 1);
      const move = event.target.closest("[data-photo-move]");
      if (move) {
        const j = i + Number(move.dataset.photoMove);
        if (j >= 0 && j < cat.photos.length) [cat.photos[i], cat.photos[j]] = [cat.photos[j], cat.photos[i]];
      }
      renderPhotos();
    });
  }

  // Uploads for the category image and collection banner.
  function setupUploads() {
    $$("[data-catalog-upload]").forEach((input) => input.addEventListener("change", async () => {
      const form = input.closest("form");
      const field = form.image ? "image" : "banner";
      const label = input.closest(".file-btn");
      label.classList.add("is-busy");
      try { form[field].value = await uploadImage(input.files[0], input.dataset.catalogUpload); preview(form, field); toast("Image uploaded. Save to keep it."); }
      catch (error) { toast(error.message, true); }
      finally { input.value = ""; label.classList.remove("is-busy"); }
    }));
  }

  // ─── Wiring ───────────────────────────────────────────────────────────────

  window.catalogAdmin = {
    categoryChoices: () => (cat.categories.length ? categoryTree().map((c) => ({ slug: c.slug, label: `${"— ".repeat(c.depth)}${c.name}` })) : null),
    loadPhotos: (id) => loadPhotos(id).catch((error) => toast(error.message, true)),
    savePhotos,
  };
  Object.assign(sections, { categories: loadCategories, collections: loadCollections });
  // The product editor lists categories by name, so load them with the products.
  const loadProductsAndCategories = sections.products;
  sections.products = () => Promise.all([loadProductsAndCategories(), loadCategoryData()]);
  setupCategories();
  setupCollections();
  setupPhotos();
  setupUploads();
  // Categories are needed by the product editor too; load them once signed in.
  loadCategoryData().catch(() => {});
  if (["#categories", "#collections"].includes(window.location.hash) && !$("#app-view").hidden) route();
})();
