// Admin → Homepage Management: Hero Slider, Homepage Sections, Featured Plants
// and Promotional Banners. Loaded after admin.js and uses its helpers
// (db, run, esc, toast, withBusy, uploadImage, resolveImage, pages, …).
//
// Data:
//   hero_slides            one row per slide: `draft` (admin's working copy)
//                          and `published` (what visitors see)
//   site_settings          hero_slider_settings, homepage_sections,
//                          announcement and the homepage text keys
//   products               is_featured, featured_order
// Previews are written to this browser's localStorage only and shown through
// index.html?preview=1, so nothing unpublished ever reaches visitors.
(() => {
  const SLIDER_DEFAULTS = {
    autoplay: true, duration: 7, transition: "fade", speed: 900, loop: true,
    pause_hover: true, pause_interaction: true, arrows: true, dots: true
  };
  const SECTION_INFO = [
    { key: "hero", name: "Hero slider", note: "The slides are edited in Hero Slider. The words below are the original banner, shown only if no slide is active." },
    { key: "promises", name: "Three promises" },
    { key: "categories", name: "Categories" },
    { key: "promo", name: "Promotional banner", note: "Its words are edited in Promotional Banners." },
    { key: "shop", name: "Plant list (The bestsellers)", note: "Featured plants come first; choose them in Featured Plants." },
    { key: "reviews", name: "Customer reviews", note: "Appears once you approve a 4 or 5 star review." },
    { key: "care", name: "Plant care" },
    { key: "journal", name: "Plant care journal" },
    { key: "help", name: "Help band (WhatsApp)" }
  ];
  const DEFAULT_SECTIONS = SECTION_INFO.map((s) => ({ key: s.key, on: s.key !== "promo" }));
  const DEFAULT_ANNOUNCEMENT = "Free delivery across India|Orders & payments coordinated by our WhatsApp concierge";
  const PREVIEW_KEY = "disom-baha-homepage-preview";
  const LINK_RE = /^(https:\/\/[^\s"'<>]+|#[A-Za-z0-9_-]*|[a-z0-9-]+\.html([?#][^\s"'<>]*)?|\?[^\s"'<>]*)$/;
  const IMAGE_RE = /^(https:\/\/[^\s"'()<>]+|assets\/[\w./-]+)$/i;
  const NEW_SLIDE = () => ({
    plant_name: "", botanical_name: "", common_name: "", image: "", image_mobile: "", image_alt: "",
    headline: "Bring a little\n*green* into your life.", emphasis: "green-italic",
    description: "Thoughtfully grown plants for slower mornings, brighter corners, and happier homes.",
    shop_text: "Shop Plants", shop_url: "shop.html", explore_text: "Explore Collections", explore_url: "collections.html",
    x: 70, y: 50, width: 45, scale: 100, rotation: 0, m_x: 50, m_y: 50, m_width: 100, m_scale: 100,
    foreground: true, fade: false, duration: null, order: 1, active: true
  });

  const hs = { slides: [], saved: {}, slider: { ...SLIDER_DEFAULTS }, sections: DEFAULT_SECTIONS, editing: null, products: [], messages: [] };
  const siteRoot = () => new URL("../", window.location.href).href;
  const parseJson = (value) => { if (value && typeof value === "object") return value; try { return JSON.parse(value || "null"); } catch { return null; } };
  const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const plain = (text) => String(text ?? "").replace(/\*/g, "").replace(/\s+/g, " ").trim();

  function readSlider(saved) {
    const s = parseJson(saved) || {};
    const n = (v, lo, hi, d) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Math.min(hi, Math.max(lo, Number(v))) : d);
    return {
      autoplay: s.autoplay !== false, duration: n(s.duration, 3, 30, 7), transition: s.transition === "slide" ? "slide" : "fade",
      speed: n(s.speed, 200, 2000, 900), loop: s.loop !== false, pause_hover: s.pause_hover !== false,
      pause_interaction: s.pause_interaction !== false, arrows: s.arrows !== false, dots: s.dots !== false
    };
  }

  function readSections(saved) {
    const list = parseJson(saved);
    if (!Array.isArray(list)) return DEFAULT_SECTIONS.map((s) => ({ ...s }));
    const known = new Set(DEFAULT_SECTIONS.map((s) => s.key));
    const out = list.filter((s) => s && known.has(s.key)).map((s) => ({ key: s.key, on: s.on !== false }));
    DEFAULT_SECTIONS.forEach((s) => { if (!out.some((o) => o.key === s.key)) out.push({ ...s }); });
    return out;
  }

  async function loadSettings() {
    const rows = await run(db.from("site_settings").select("key,value"));
    hs.saved = Object.fromEntries(rows.map((row) => [row.key, row.value]));
    pages.saved = hs.saved;
    return hs.saved;
  }

  async function ensureDefaults() {
    if (!Object.keys(pages.defaults || {}).length) pages.defaults = await loadPageDefaults();
  }

  // ─── Preview (this browser only) ──────────────────────────────────────────

  const previewFrames = new Map();
  let previewTimer = null;

  function writePreview(payload) {
    try { localStorage.setItem(PREVIEW_KEY, JSON.stringify(payload)); } catch { toast("Preview needs browser storage, which is blocked here.", true); }
  }

  function previewUrl(slideId, embed = true) {
    const url = new URL("index.html", siteRoot());
    url.searchParams.set("preview", "1");
    if (embed) url.searchParams.set("embed", "1");
    if (slideId) url.searchParams.set("slide", slideId);
    return url.href;
  }

  // Desktop iframes are 1440 px wide and scaled to fit; phones are 390 px.
  function fitFrames(root) {
    $$(".preview-frame", root).forEach((box) => {
      const desktop = box.classList.contains("preview-desktop");
      const base = desktop ? 1440 : 390;
      const height = desktop ? 760 : 780;
      const scale = Math.min(1, box.clientWidth / base);
      box.style.setProperty("--scale", scale);
      box.style.height = `${Math.round(height * scale)}px`;
    });
  }

  function showPreview(root, payload, slideId) {
    writePreview(payload);
    $$("iframe[data-preview-frame]", root).forEach((frame) => {
      previewFrames.set(frame, { payload, slideId });
      frame.src = previewUrl(slideId);
    });
    requestAnimationFrame(() => fitFrames(root));
  }

  function updatePreview(root, payload, slideId) {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      writePreview(payload);
      $$("iframe[data-preview-frame]", root).forEach((frame) => {
        try { frame.contentWindow?.postMessage({ type: "disombaha-preview", payload, slideId }, window.location.origin); } catch { /* Frame not ready. */ }
      });
    }, 250);
  }

  function openPreviewDialog(title, payload, slideId) {
    const dialog = $("#preview-dialog");
    $("#preview-dialog-title").textContent = title;
    $("#preview-dialog-open").href = previewUrl(slideId, false);
    dialog.showModal();
    showPreview(dialog, payload, slideId);
  }

  window.addEventListener("resize", () => { $$("dialog[open]").forEach(fitFrames); });

  async function liveSlides() {
    try {
      const { data } = await db.rpc("get_hero_slides");
      return Array.isArray(data) ? data : [];
    } catch { return []; }
  }

  // ─── Hero Slider ──────────────────────────────────────────────────────────

  const slideState = (row) => (!row.published ? "never" : sameJson(row.draft, row.published) ? "live" : "changed");
  const STATE_LABEL = { never: ["Not published", "badge-warn"], changed: ["Unpublished changes", "badge-warn"], live: ["Published", "badge-ok"] };

  async function loadSlider() {
    const [rows] = await Promise.all([run(db.from("hero_slides").select("*")), loadSettings()]);
    hs.slides = rows.sort((a, b) => (Number(a.draft.order) || 0) - (Number(b.draft.order) || 0) || a.created_at.localeCompare(b.created_at));
    hs.slider = readSlider(hs.saved.hero_slider_settings);
    renderSlider();
    fillSliderSettings();
  }

  function renderSlider() {
    const total = hs.slides.length;
    const active = hs.slides.filter((r) => r.draft.active !== false).length;
    const live = hs.slides.filter((r) => r.published && r.published.active !== false).length;
    $("#slider-stats").innerHTML = [
      ["Total slides", total, ""], ["Active", active, `${live} live on the website`], ["Inactive", total - active, ""],
      ["Autoplay", hs.slider.autoplay ? "On" : "Off", hs.slider.loop ? "Loops" : "Stops at the end"], ["Default duration", `${hs.slider.duration} s`, hs.slider.transition === "fade" ? "Crossfade" : "Slide"]
    ].map(([label, value, sub]) => `<div class="stat"><span>${esc(label)}</span><strong>${esc(value)}</strong>${sub ? `<small class="muted">${esc(sub)}</small>` : ""}</div>`).join("");

    const pending = hs.slides.filter((r) => slideState(r) !== "live").length;
    $("#slider-publish-bar").hidden = pending === 0;
    $("#slider-publish-text").textContent = `${pending} slide${pending === 1 ? " has" : "s have"} changes that aren't on the website yet.`;
    const navBadge = $("#badge-slider");
    navBadge.textContent = pending || "";
    navBadge.hidden = !pending;

    $("#slide-list").innerHTML = total ? hs.slides.map((row, i) => {
      const d = row.draft;
      const [stateText, stateClass] = STATE_LABEL[slideState(row)];
      return `<article class="slide-row${d.active === false ? " is-inactive" : ""}" draggable="true" data-id="${esc(row.id)}">
        <span class="drag-handle" title="Drag to reorder" aria-hidden="true">⋮⋮</span>
        <img class="slide-thumb" src="${esc(resolveImage(d.image))}" alt="">
        <div class="slide-meta"><span class="slide-num">Slide ${i + 1}</span><strong>${esc(d.plant_name)}</strong><em>${esc(d.botanical_name && d.botanical_name !== d.plant_name ? d.botanical_name : d.common_name || "")}</em></div>
        <div class="slide-status"><span class="badge ${d.active === false ? "" : "badge-ok"}">${d.active === false ? "Inactive" : "Active"}</span> <span class="badge ${stateClass}">${stateText}</span><small class="muted">Updated ${dateTime(row.updated_at)}</small></div>
        <div class="slide-actions">
          <button class="btn btn-small" type="button" data-move="-1" aria-label="Move ${esc(d.plant_name)} up"${i === 0 ? " disabled" : ""}>↑</button>
          <button class="btn btn-small" type="button" data-move="1" aria-label="Move ${esc(d.plant_name)} down"${i === total - 1 ? " disabled" : ""}>↓</button>
          <button class="btn btn-small btn-primary" type="button" data-act="edit">Edit</button>
          <button class="btn btn-small" type="button" data-act="preview">Preview</button>
          <button class="btn btn-small" type="button" data-act="duplicate">Duplicate</button>
          <button class="btn btn-small btn-danger" type="button" data-act="delete">Delete</button>
        </div>
      </article>`;
    }).join("") : '<div class="card muted">No slides yet. The homepage shows the original banner until you add and publish one. Click <strong>+ Add new slide</strong>.</div>';
  }

  // Draft slides as the website would show them, for previews.
  function draftSlides(override) {
    return hs.slides.map((row) => (override && override.id === row.id ? { ...override.draft, id: row.id } : { ...row.draft, id: row.id }))
      .concat(override && !override.id ? [{ ...override.draft, id: "new" }] : []);
  }

  function sliderPayload(slides, focusId) {
    return {
      slides: slides.filter((s) => s.active !== false || s.id === focusId),
      slider: readSlider($("#slider-settings") ? sliderSettingsFromForm() : hs.slider),
      sections: hs.sections,
      content: hs.saved
    };
  }

  async function saveOrder(ids) {
    const changed = [];
    ids.forEach((id, i) => {
      const row = hs.slides.find((r) => r.id === id);
      if (row && Number(row.draft.order) !== i + 1) changed.push({ row, draft: { ...row.draft, order: i + 1 } });
    });
    for (const { row, draft } of changed) await run(db.from("hero_slides").update({ draft }).eq("id", row.id));
    if (changed.length) toast("Order saved as a draft. Publish to show it on the website.");
    await loadSlider();
  }

  function setupSliderList() {
    const list = $("#slide-list");
    list.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      const rowEl = event.target.closest(".slide-row");
      if (!button || !rowEl) return;
      const row = hs.slides.find((r) => r.id === rowEl.dataset.id);
      if (!row) return;
      if (button.dataset.move) {
        const ids = hs.slides.map((r) => r.id);
        const from = ids.indexOf(row.id);
        const to = from + Number(button.dataset.move);
        if (to < 0 || to >= ids.length) return;
        ids.splice(to, 0, ids.splice(from, 1)[0]);
        withBusy(button, () => saveOrder(ids));
        return;
      }
      const act = button.dataset.act;
      if (act === "edit") openSlide(row.id);
      if (act === "preview") openPreviewDialog(`Preview: ${row.draft.plant_name}`, sliderPayload(draftSlides(), row.id), row.id);
      if (act === "duplicate") withBusy(button, async () => {
        const order = Math.max(0, ...hs.slides.map((r) => Number(r.draft.order) || 0)) + 1;
        const draft = { ...row.draft, plant_name: `${row.draft.plant_name} (copy)`.slice(0, 80), active: false, order: Math.min(order, 999) };
        await run(db.from("hero_slides").insert({ draft }));
        toast("Slide duplicated as an inactive draft.");
        await loadSlider();
      });
      if (act === "delete") {
        if (!window.confirm(`Delete the "${row.draft.plant_name}" slide? It disappears from the website straight away. You can bring it back later from History & Backups.`)) return;
        withBusy(button, async () => {
          await run(db.from("hero_slides").delete().eq("id", row.id));
          toast("Slide deleted.");
          await loadSlider();
        });
      }
    });

    // Drag and drop to reorder.
    let dragId = null;
    list.addEventListener("dragstart", (event) => {
      const rowEl = event.target.closest(".slide-row");
      if (!rowEl) return;
      dragId = rowEl.dataset.id;
      rowEl.classList.add("is-dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", dragId);
    });
    list.addEventListener("dragend", (event) => { event.target.closest(".slide-row")?.classList.remove("is-dragging"); });
    list.addEventListener("dragover", (event) => {
      if (!dragId) return;
      event.preventDefault();
      const over = event.target.closest(".slide-row");
      const dragging = $(".slide-row.is-dragging", list);
      if (!over || !dragging || over === dragging) return;
      const after = event.clientY > over.getBoundingClientRect().top + over.offsetHeight / 2;
      over[after ? "after" : "before"](dragging);
    });
    list.addEventListener("drop", (event) => {
      if (!dragId) return;
      event.preventDefault();
      dragId = null;
      saveOrder($$(".slide-row", list).map((el) => el.dataset.id)).catch((error) => toast(error.message, true));
    });

    $("#slider-add").addEventListener("click", () => openSlide(null));
    $("#slider-preview").addEventListener("click", () => openPreviewDialog("Preview: homepage with draft slides", sliderPayload(draftSlides())));
    $("#slider-preview-changes").addEventListener("click", () => openPreviewDialog("Preview: unpublished changes", sliderPayload(draftSlides())));
    $("#slider-publish-all").addEventListener("click", (event) => withBusy(event.currentTarget, async () => {
      const { data, error } = await db.rpc("publish_all_hero_slides");
      if (error) throw error;
      toast(`${data} slide${data === 1 ? "" : "s"} published. The homepage shows them now.`);
      await loadSlider();
    }));
  }

  // Slider settings
  function fillSliderSettings() {
    const form = $("#slider-settings");
    Object.entries(hs.slider).forEach(([key, value]) => {
      const input = form.elements[key];
      if (!input) return;
      if (input.type === "checkbox") input.checked = Boolean(value); else input.value = value;
    });
  }

  function sliderSettingsFromForm() {
    const form = $("#slider-settings");
    const out = {};
    Object.keys(SLIDER_DEFAULTS).forEach((key) => {
      const input = form.elements[key];
      out[key] = input.type === "checkbox" ? input.checked : input.type === "number" ? Number(input.value) : input.value;
    });
    return out;
  }

  function setupSliderSettings() {
    const form = $("#slider-settings");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      withBusy($("button[type=submit]", form), async () => {
        const value = readSlider(sliderSettingsFromForm());
        await run(db.from("site_settings").upsert({ key: "hero_slider_settings", value: JSON.stringify(value) }));
        hs.slider = value;
        renderSlider();
        toast("Slider settings saved. The website uses them now.");
      });
    });
    $("#slider-settings-reset").addEventListener("click", () => {
      hs.slider = { ...SLIDER_DEFAULTS };
      fillSliderSettings();
      hs.slider = readSlider(hs.saved.hero_slider_settings);
      toast("Recommended settings filled in. Click Save settings to use them.");
    });
  }

  // ─── Slide editor ─────────────────────────────────────────────────────────

  const slideForm = () => $("#slide-form");
  const NUMBER_FIELDS = ["x", "y", "width", "scale", "rotation", "m_x", "m_y", "m_width", "m_scale", "order"];
  const TEXT_FIELDS = ["plant_name", "botanical_name", "common_name", "image", "image_mobile", "image_alt", "headline", "emphasis", "description", "shop_text", "shop_url", "explore_text", "explore_url"];

  function fillSlideForm(draft) {
    const form = slideForm();
    TEXT_FIELDS.forEach((key) => { form.elements[key].value = draft[key] ?? ""; });
    NUMBER_FIELDS.forEach((key) => { form.elements[key].value = draft[key] ?? NEW_SLIDE()[key]; });
    form.elements.duration.value = draft.duration ?? "";
    ["foreground", "fade", "active"].forEach((key) => { form.elements[key].checked = draft[key] ?? NEW_SLIDE()[key]; });
    updateRangeOutputs();
    showImage("image");
    showImage("image_mobile");
  }

  function readSlideForm() {
    const form = slideForm();
    const draft = {};
    TEXT_FIELDS.forEach((key) => { draft[key] = form.elements[key].value.replace(/\r/g, "").trim(); });
    NUMBER_FIELDS.forEach((key) => { draft[key] = Number(form.elements[key].value); });
    const duration = form.elements.duration.value.trim();
    draft.duration = duration === "" ? null : Number(duration);
    ["foreground", "fade", "active"].forEach((key) => { draft[key] = form.elements[key].checked; });
    return draft;
  }

  function validateSlide(draft, publishing) {
    if (!draft.plant_name) return "Please enter the plant name.";
    if (draft.image && !IMAGE_RE.test(draft.image)) return "The desktop image must be uploaded or be an https:// address.";
    if (draft.image_mobile && !IMAGE_RE.test(draft.image_mobile)) return "The mobile image must be uploaded or be an https:// address.";
    if (publishing && draft.active && !draft.image) return "Add a desktop image before publishing an active slide.";
    for (const [key, label] of [["shop_url", "Shop Plants link"], ["explore_url", "Explore Collections link"]]) {
      if (draft[key] && !LINK_RE.test(draft[key])) return `The ${label} must start with #, https://, or be a page like index.html#shop.`;
    }
    if (draft.duration !== null && !(draft.duration >= 3 && draft.duration <= 30)) return "Seconds on screen must be between 3 and 30, or blank.";
    if (!(draft.order >= 0 && draft.order <= 999)) return "Display order must be between 0 and 999.";
    return "";
  }

  function updateRangeOutputs() {
    $$(".range-row", slideForm()).forEach((row) => {
      const input = $("input", row);
      $("output", row).textContent = input.value;
    });
  }

  function showImage(key) {
    const form = slideForm();
    const box = $(`.slide-image[data-image="${key}"]`, form);
    const url = form.elements[key].value.trim();
    const img = $("img", box);
    const info = $("[data-image-info]", box);
    box.classList.toggle("is-empty", !url);
    if (!url) { img.removeAttribute("src"); info.textContent = key === "image" ? "No image yet" : "Uses the desktop image"; return; }
    img.onload = () => { info.textContent = `${img.naturalWidth} × ${img.naturalHeight} px`; };
    img.onerror = () => { info.textContent = "This image could not be loaded"; };
    img.src = resolveImage(url);
  }

  // Checks an upload, converts it to WebP (keeping transparency) and resizes it.
  async function prepareImage(file, key) {
    if (!file) throw new Error("No file chosen.");
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("Please choose a PNG, WebP or JPEG image.");
    if (file.size > 10 * 1024 * 1024) throw new Error("Please choose an image under 10 MB.");
    const minWidth = key === "image" ? 800 : 500;
    const maxWidth = key === "image" ? 2000 : 1100;
    const bitmap = await createImageBitmap(file);
    if (bitmap.width < minWidth) throw new Error(`This image is ${bitmap.width} px wide. Please use one at least ${minWidth} px wide so it stays sharp.`);
    if (bitmap.width > 8000 || bitmap.height > 8000) throw new Error("This image is too large (over 8000 px). Please resize it first.");
    const scale = Math.min(1, maxWidth / bitmap.width, maxWidth / bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.86));
    if (blob && blob.type === "image/webp") return new File([blob], "slide.webp", { type: "image/webp" });
    if (file.size > 5 * 1024 * 1024) throw new Error("This browser can't optimise images. Please upload one under 5 MB.");
    return file; // Older browsers: upload the original.
  }

  function editorPayload() {
    const form = slideForm();
    const draft = readSlideForm();
    const id = hs.editing?.id || null;
    const payload = sliderPayload(draftSlides({ id, draft }), id || "new");
    return { payload, slideId: id || "new" };
  }

  function refreshEditorPreview() {
    const { payload, slideId } = editorPayload();
    updatePreview($("#slide-dialog"), payload, slideId);
  }

  function openSlide(id) {
    const row = id ? hs.slides.find((r) => r.id === id) : null;
    hs.editing = row ? { id: row.id } : { id: null };
    const draft = row ? { ...NEW_SLIDE(), ...row.draft } : { ...NEW_SLIDE(), order: Math.min(999, Math.max(0, ...hs.slides.map((r) => Number(r.draft.order) || 0)) + 1) };
    const form = slideForm();
    form.reset();
    fillSlideForm(draft);
    $(".form-status", form).textContent = "";
    $("#slide-form-title").textContent = row ? `Edit slide: ${row.draft.plant_name}` : "Add new slide";
    $("#slide-delete").hidden = !row;
    const dialog = $("#slide-dialog");
    dialog.showModal();
    const { payload, slideId } = editorPayload();
    showPreview(dialog, payload, slideId);
  }

  function setupSlideEditor() {
    const form = slideForm();
    form.addEventListener("input", (event) => {
      if (event.target.type === "range") updateRangeOutputs();
      refreshEditorPreview();
    });
    form.addEventListener("change", async (event) => {
      const input = event.target.closest("[data-slide-upload]");
      if (!input) return;
      const key = input.dataset.slideUpload;
      const button = input.closest(".file-btn");
      button.classList.add("is-busy");
      try {
        const prepared = await prepareImage(input.files[0], key);
        form.elements[key].value = await uploadImage(prepared, "hero");
        showImage(key);
        refreshEditorPreview();
        toast("Image uploaded. Save to keep it.");
      } catch (error) { toast(error.message, true); }
      finally { input.value = ""; button.classList.remove("is-busy"); }
    });
    form.addEventListener("click", (event) => {
      const clear = event.target.closest("[data-image-clear]");
      if (!clear) return;
      form.elements[clear.dataset.imageClear].value = "";
      showImage(clear.dataset.imageClear);
      refreshEditorPreview();
    });
    $("#slide-open-preview").addEventListener("click", () => {
      const { payload, slideId } = editorPayload();
      writePreview(payload);
      window.open(previewUrl(slideId, false), "_blank", "noopener");
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const publishing = event.submitter?.value === "publish";
      const draft = readSlideForm();
      const problem = validateSlide(draft, publishing);
      const status = $(".form-status", form);
      status.textContent = problem;
      if (problem) return;
      withBusy(event.submitter, async () => {
        let id = hs.editing?.id;
        if (id) {
          await run(db.from("hero_slides").update({ draft }).eq("id", id));
        } else {
          const rows = await run(db.from("hero_slides").insert({ draft }).select("id"));
          id = rows[0].id;
        }
        if (publishing) {
          const { error } = await db.rpc("publish_hero_slide", { p_id: id });
          if (error) throw error;
        }
        $("#slide-dialog").close();
        toast(publishing ? "Slide published. The homepage shows it now." : "Draft saved. It isn't on the website until you publish.");
        await loadSlider();
      });
    });
    $("#slide-delete").addEventListener("click", (event) => {
      const row = hs.slides.find((r) => r.id === hs.editing?.id);
      if (!row || !window.confirm(`Delete the "${row.draft.plant_name}" slide? It disappears from the website straight away. You can bring it back later from History & Backups.`)) return;
      withBusy(event.currentTarget, async () => {
        await run(db.from("hero_slides").delete().eq("id", row.id));
        $("#slide-dialog").close();
        toast("Slide deleted.");
        await loadSlider();
      });
    });
  }

  // ─── Homepage Sections ────────────────────────────────────────────────────

  // "Change plant care photos" (Banners & Sliders) opens the care row's fields.
  let openCare = false;
  document.addEventListener("click", (event) => { if (event.target.closest("[data-open-care]")) openCare = true; });

  function sectionRowMarkup(section, i, total) {
    const info = SECTION_INFO.find((s) => s.key === section.key);
    const fields = (HOMEPAGE_TEXT[section.key] || []);
    const editable = section.key !== "promo" && fields.length;
    return `<article class="section-row${section.on ? "" : " is-off"}" draggable="true" data-key="${esc(section.key)}">
      <div class="section-row-head">
        <span class="drag-handle" title="Drag to reorder" aria-hidden="true">⋮⋮</span>
        <label class="switch"><input type="checkbox" data-section-toggle ${section.on ? "checked" : ""}><span>${esc(info.name)}</span></label>
        <span class="section-row-state">${section.on ? "Shown" : "Hidden"}</span>
        <div class="slide-actions">
          <button class="btn btn-small" type="button" data-section-move="-1" aria-label="Move ${esc(info.name)} up"${i === 0 ? " disabled" : ""}>↑</button>
          <button class="btn btn-small" type="button" data-section-move="1" aria-label="Move ${esc(info.name)} down"${i === total - 1 ? " disabled" : ""}>↓</button>
          ${section.key === "promo" ? '<a class="btn btn-small" href="#promos">Edit words</a>' : section.key === "hero" ? '<a class="btn btn-small" href="#slider">Edit slides</a>' : ""}
        </div>
      </div>
      ${info.note ? `<p class="hint">${esc(info.note)}</p>` : ""}
      ${editable ? `<details class="section-fields"${section.key === "care" && openCare ? " open" : ""}><summary>${section.key === "care" ? "Edit words and slider photos (up to 6)" : "Edit words and photos"}</summary>${fields.map(pageFieldMarkup).join("")}</details>` : ""}
    </article>`;
  }

  function renderSections() {
    const list = $("#home-section-list");
    list.innerHTML = hs.sections.map((s, i, all) => sectionRowMarkup(s, i, all.length)).join("");
    $$("[data-field]", list).forEach(refreshPageField);
  }

  // The site settings as they would be after saving the fields inside `root`.
  function intendedContent(root) {
    const content = { ...hs.saved };
    for (const wrapper of $$("[data-field]", root)) {
      const key = wrapper.dataset.field;
      const value = readPageField(wrapper);
      if (value === String(pages.defaults[key] ?? "").trim()) delete content[key];
      else content[key] = value;
    }
    return content;
  }

  function checkFields(root) {
    for (const wrapper of $$("[data-field]", root)) {
      const value = readPageField(wrapper);
      if (wrapper.dataset.type === "image" && value && !IMAGE_RE.test(value)) return "Photos must be uploaded, or be an https:// address.";
      if (wrapper.dataset.field === "promo_link" && value && !LINK_RE.test(value)) return "The button link must start with #, https://, or be a page like index.html#shop.";
    }
    return "";
  }

  async function saveFields(root, extra = []) {
    const upserts = [...extra];
    const removals = [];
    for (const wrapper of $$("[data-field]", root)) {
      const key = wrapper.dataset.field;
      const value = readPageField(wrapper);
      if (value === String(pages.defaults[key] ?? "").trim()) { if (key in hs.saved) removals.push(key); }
      else if (hs.saved[key] !== value) upserts.push({ key, value });
    }
    if (upserts.length) await run(db.from("site_settings").upsert(upserts));
    if (removals.length) await run(db.from("site_settings").delete().in("key", removals));
    upserts.forEach(({ key, value }) => { hs.saved[key] = value; });
    removals.forEach((key) => { delete hs.saved[key]; });
  }

  async function homePayload(root) {
    return { slides: await liveSlides(), slider: readSlider(hs.saved.hero_slider_settings), sections: hs.sections, content: intendedContent(root) };
  }

  async function loadHomeSections() {
    await Promise.all([ensureDefaults(), loadSettings()]);
    hs.sections = readSections(hs.saved.homepage_sections);
    renderSections();
    if (openCare) { openCare = false; $('#home-section-list [data-key="care"]')?.scrollIntoView({ block: "start" }); }
    $("#home-sections-status").textContent = "";
  }

  function readSectionOrder() {
    return $$("#home-section-list .section-row").map((row) => ({ key: row.dataset.key, on: $("[data-section-toggle]", row).checked }));
  }

  function setupSections() {
    const list = $("#home-section-list");
    const status = $("#home-sections-status");
    const dirty = () => { status.textContent = "Unsaved changes. Preview them, or Save & publish."; };
    list.addEventListener("input", (event) => {
      const wrapper = event.target.closest("[data-field]");
      if (wrapper) refreshPageField(wrapper);
      if (event.target.matches("[data-section-toggle]")) {
        const row = event.target.closest(".section-row");
        row.classList.toggle("is-off", !event.target.checked);
        $(".section-row-state", row).textContent = event.target.checked ? "Shown" : "Hidden";
        hs.sections = readSectionOrder();
      }
      dirty();
    });
    list.addEventListener("click", (event) => {
      const restore = event.target.closest("[data-restore]");
      const move = event.target.closest("[data-section-move]");
      if (restore) {
        const wrapper = restore.closest("[data-field]");
        const field = Object.values(HOMEPAGE_TEXT).flat().find((f) => f.key === restore.dataset.restore);
        const saved = hs.saved;
        pages.saved = { ...saved };
        delete pages.saved[field.key];
        wrapper.outerHTML = pageFieldMarkup(field);
        pages.saved = saved;
        refreshPageField($(`[data-field="${field.key}"]`, list));
        dirty();
      }
      if (move) {
        const row = move.closest(".section-row");
        const sibling = move.dataset.sectionMove === "-1" ? row.previousElementSibling : row.nextElementSibling;
        if (!sibling) return;
        hs.sections = readSectionOrder();
        const keys = hs.sections.map((s) => s.key);
        const from = keys.indexOf(row.dataset.key);
        const to = from + Number(move.dataset.sectionMove);
        hs.sections.splice(to, 0, hs.sections.splice(from, 1)[0]);
        const openKeys = $$("details[open]", list).map((d) => d.closest(".section-row").dataset.key);
        const values = Object.fromEntries($$("[data-field]", list).map((w) => [w.dataset.field, readPageField(w)]));
        renderSections();
        restoreFieldValues(list, values);
        openKeys.forEach((k) => { const d = $(`.section-row[data-key="${k}"] details`, list); if (d) d.open = true; });
        dirty();
      }
    });
    list.addEventListener("change", async (event) => {
      const input = event.target.closest("[data-page-upload]");
      if (!input) return;
      await uploadInto(input);
      dirty();
    });
    let dragKey = null;
    list.addEventListener("dragstart", (event) => {
      const row = event.target.closest(".section-row");
      if (!row || event.target.closest("details")) return;
      dragKey = row.dataset.key;
      row.classList.add("is-dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", dragKey);
    });
    list.addEventListener("dragend", (event) => { event.target.closest(".section-row")?.classList.remove("is-dragging"); });
    list.addEventListener("dragover", (event) => {
      if (!dragKey) return;
      event.preventDefault();
      const over = event.target.closest(".section-row");
      const dragging = $(".section-row.is-dragging", list);
      if (!over || !dragging || over === dragging) return;
      over[event.clientY > over.getBoundingClientRect().top + over.offsetHeight / 2 ? "after" : "before"](dragging);
    });
    list.addEventListener("drop", (event) => {
      if (!dragKey) return;
      event.preventDefault();
      dragKey = null;
      hs.sections = readSectionOrder();
      const total = hs.sections.length;
      $$(".section-row", list).forEach((row, i) => {
        $('[data-section-move="-1"]', row).disabled = i === 0;
        $('[data-section-move="1"]', row).disabled = i === total - 1;
      });
      dirty();
    });
    $("#home-sections-preview").addEventListener("click", async (event) => {
      const problem = checkFields(list);
      if (problem) { toast(problem, true); return; }
      hs.sections = readSectionOrder();
      openPreviewDialog("Preview: homepage sections", await homePayload(list));
    });
    $("#home-sections-save").addEventListener("click", (event) => {
      const problem = checkFields(list);
      if (problem) { toast(problem, true); return; }
      withBusy(event.currentTarget, async () => {
        hs.sections = readSectionOrder();
        await saveFields(list, [{ key: "homepage_sections", value: JSON.stringify(hs.sections) }]);
        hs.saved.homepage_sections = JSON.stringify(hs.sections);
        $$("[data-field]", list).forEach(refreshPageField);
        status.textContent = "Saved. The homepage shows these sections now.";
        toast("Homepage sections saved");
      });
    });
  }

  function restoreFieldValues(root, values) {
    Object.entries(values).forEach(([key, value]) => {
      const wrapper = $(`[data-field="${key}"]`, root);
      if (!wrapper || wrapper.dataset.type === "sections") return;
      const input = $("input[type=text], textarea", wrapper);
      if (input) input.value = value;
      refreshPageField(wrapper);
    });
  }

  async function uploadInto(input) {
    const wrapper = input.closest("[data-field]");
    const button = input.closest(".file-btn");
    button.classList.add("is-busy");
    try {
      $("input[type=text]", wrapper).value = await uploadImage(input.files[0], "pages");
      refreshPageField(wrapper);
      toast("Photo uploaded. Save to put it on the website.");
    } catch (error) { toast(error.message, true); }
    finally { input.value = ""; button.classList.remove("is-busy"); }
  }

  // ─── Featured Plants ──────────────────────────────────────────────────────

  async function loadFeatured() {
    hs.products = await run(db.from("products").select("id,name,botanical,image,is_active,is_featured,featured_order,sort_order,bestseller_hidden").order("sort_order").order("name"));
    hs.products.sort((a, b) => (Number(b.is_featured) - Number(a.is_featured)) || (a.is_featured && b.is_featured ? a.featured_order - b.featured_order : 0));
    renderFeatured();
    $("#featured-status").textContent = "";
  }

  function renderFeatured() {
    const rows = hs.products;
    let rank = 0;
    $("#featured-table").innerHTML = `<thead><tr><th></th><th>Pinned</th><th>Hide</th><th>Plant</th><th class="hide-sm">On the homepage</th><th>Order</th></tr></thead><tbody>${
      rows.length ? rows.map((p, i) => {
        const place = p.bestseller_hidden ? "Never in bestsellers" : p.is_featured ? `Pinned #${++rank}` : "Ranked by sales";
        return `<tr class="featured-row" draggable="true" data-id="${esc(p.id)}">
          <td class="drag-handle" aria-hidden="true">⋮⋮</td>
          <td><input type="checkbox" data-featured aria-label="Pin ${esc(p.name)} to the bestsellers" ${p.is_featured ? "checked" : ""}></td>
          <td><input type="checkbox" data-bs-hidden aria-label="Hide ${esc(p.name)} from the bestsellers" ${p.bestseller_hidden ? "checked" : ""}></td>
          <td><div class="featured-plant"><img src="${esc(resolveImage(p.image))}" alt=""><span><strong>${esc(p.name)}</strong><span class="cell-sub">${esc(p.botanical || "")}${p.is_active ? "" : " · hidden from the website"}</span></span></div></td>
          <td class="hide-sm">${place}</td>
          <td><button class="btn btn-small" type="button" data-feature-move="-1" aria-label="Move ${esc(p.name)} up"${i === 0 ? " disabled" : ""}>↑</button> <button class="btn btn-small" type="button" data-feature-move="1" aria-label="Move ${esc(p.name)} down"${i === rows.length - 1 ? " disabled" : ""}>↓</button></td>
        </tr>`;
      }).join("") : emptyRow(6, "No plants yet. Add them in Products.")
    }</tbody>`;
  }

  function setupFeatured() {
    const table = $("#featured-table");
    const dirty = () => { $("#featured-status").textContent = "Unsaved changes."; };
    table.addEventListener("change", (event) => {
      if (event.target.matches("[data-bs-hidden]")) {
        hs.products.find((p) => p.id === event.target.closest("tr").dataset.id).bestseller_hidden = event.target.checked;
        renderFeatured();
        dirty();
        return;
      }
      if (!event.target.matches("[data-featured]")) return;
      const product = hs.products.find((p) => p.id === event.target.closest("tr").dataset.id);
      product.is_featured = event.target.checked;
      // Newly featured plants join the end of the featured list.
      hs.products.sort((a, b) => (Number(b.is_featured) - Number(a.is_featured)));
      renderFeatured();
      dirty();
    });
    table.addEventListener("click", (event) => {
      const move = event.target.closest("[data-feature-move]");
      if (!move) return;
      const from = hs.products.findIndex((p) => p.id === move.closest("tr").dataset.id);
      const to = from + Number(move.dataset.featureMove);
      if (to < 0 || to >= hs.products.length) return;
      hs.products.splice(to, 0, hs.products.splice(from, 1)[0]);
      renderFeatured();
      dirty();
    });
    let dragId = null;
    table.addEventListener("dragstart", (event) => { const row = event.target.closest("tr[data-id]"); if (!row) return; dragId = row.dataset.id; row.classList.add("is-dragging"); event.dataTransfer.setData("text/plain", dragId); });
    table.addEventListener("dragend", (event) => { event.target.closest("tr")?.classList.remove("is-dragging"); });
    table.addEventListener("dragover", (event) => {
      if (!dragId) return;
      event.preventDefault();
      const over = event.target.closest("tr[data-id]");
      const dragging = $("tr.is-dragging", table);
      if (!over || !dragging || over === dragging) return;
      over[event.clientY > over.getBoundingClientRect().top + over.offsetHeight / 2 ? "after" : "before"](dragging);
    });
    table.addEventListener("drop", (event) => {
      if (!dragId) return;
      event.preventDefault();
      dragId = null;
      const order = $$("tr[data-id]", table).map((row) => row.dataset.id);
      hs.products.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      renderFeatured();
      dirty();
    });
    $("#featured-save").addEventListener("click", (event) => withBusy(event.currentTarget, async () => {
      let rank = 0;
      const current = await run(db.from("products").select("id,is_featured,featured_order,bestseller_hidden"));
      const before = Object.fromEntries(current.map((p) => [p.id, p]));
      for (const p of hs.products) {
        const next = { is_featured: Boolean(p.is_featured), featured_order: p.is_featured ? ++rank : 0 };
        const old = before[p.id];
        if (old && Boolean(old.bestseller_hidden) !== Boolean(p.bestseller_hidden)) next.bestseller_hidden = Boolean(p.bestseller_hidden);
        if (old && old.is_featured === next.is_featured && old.featured_order === next.featured_order && !("bestseller_hidden" in next)) continue;
        await run(db.from("products").update(next).eq("id", p.id));
      }
      $("#featured-status").textContent = "Saved. Pinned plants come first in the bestsellers, then the best-selling plants.";
      toast("Featured plants saved");
      await loadFeatured();
    }));
  }

  // ─── Promotional Banners ──────────────────────────────────────────────────

  function renderMessages() {
    $("#promo-messages").innerHTML = hs.messages.length ? hs.messages.map((text, i) => `<div class="promo-message" data-index="${i}">
      <input type="text" maxlength="80" value="${esc(text)}" aria-label="Message ${i + 1}" data-message>
      <button class="btn btn-small" type="button" data-message-move="-1" aria-label="Move message up"${i === 0 ? " disabled" : ""}>↑</button>
      <button class="btn btn-small" type="button" data-message-move="1" aria-label="Move message down"${i === hs.messages.length - 1 ? " disabled" : ""}>↓</button>
      <button class="btn btn-small btn-danger" type="button" data-message-remove>Remove</button>
    </div>`).join("") : '<p class="muted">No messages: the announcement bar is hidden.</p>';
  }

  const readMessages = () => $$("#promo-messages [data-message]").map((input) => plain(input.value).replace(/\|/g, "/")).filter(Boolean);

  async function loadPromos() {
    await Promise.all([ensureDefaults(), loadSettings()]);
    hs.messages = String(hs.saved.announcement ?? DEFAULT_ANNOUNCEMENT).split("|").map((t) => t.trim()).filter(Boolean);
    hs.sections = readSections(hs.saved.homepage_sections);
    renderMessages();
    $("#promo-scroll").value = hs.saved.announcement_scroll || "normal";
    $("#promo-fields").innerHTML = HOMEPAGE_TEXT.promo.map(pageFieldMarkup).join("");
    $$("#promo-fields [data-field]").forEach(refreshPageField);
    const on = hs.sections.find((s) => s.key === "promo")?.on;
    $("#promo-on").checked = Boolean(on);
    $("#promo-state").textContent = on ? "on" : "off";
  }

  function setupPromos() {
    $("#promo-message-add").addEventListener("click", () => {
      hs.messages = readMessages();
      hs.messages.push("");
      renderMessages();
      $$("#promo-messages [data-message]").at(-1)?.focus();
    });
    $("#promo-messages").addEventListener("click", (event) => {
      const row = event.target.closest(".promo-message");
      if (!row) return;
      const i = Number(row.dataset.index);
      const all = $$("#promo-messages [data-message]").map((input) => input.value);
      if (event.target.closest("[data-message-remove]")) all.splice(i, 1);
      const move = event.target.closest("[data-message-move]");
      if (move) { const to = i + Number(move.dataset.messageMove); if (to < 0 || to >= all.length) return; all.splice(to, 0, all.splice(i, 1)[0]); }
      if (!event.target.closest("[data-message-remove], [data-message-move]")) return;
      hs.messages = all;
      renderMessages();
    });
    const fields = $("#promo-fields");
    fields.addEventListener("input", (event) => { const w = event.target.closest("[data-field]"); if (w) refreshPageField(w); });
    fields.addEventListener("click", (event) => {
      const restore = event.target.closest("[data-restore]");
      if (!restore) return;
      const field = HOMEPAGE_TEXT.promo.find((f) => f.key === restore.dataset.restore);
      const saved = hs.saved;
      pages.saved = { ...saved };
      delete pages.saved[field.key];
      restore.closest("[data-field]").outerHTML = pageFieldMarkup(field);
      pages.saved = saved;
      refreshPageField($(`[data-field="${field.key}"]`, fields));
    });
    $("#promo-on").addEventListener("change", (event) => { $("#promo-state").textContent = event.target.checked ? "on" : "off"; });

    const promoSections = () => hs.sections.map((s) => (s.key === "promo" ? { ...s, on: $("#promo-on").checked } : s));
    $("#promos-preview").addEventListener("click", async () => {
      const problem = checkFields(fields);
      if (problem) { toast(problem, true); return; }
      const payload = await homePayload(fields);
      payload.sections = promoSections();
      payload.content.announcement = readMessages().join("|");
      payload.content.announcement_scroll = $("#promo-scroll").value;
      openPreviewDialog("Preview: promotional banners", payload);
    });
    $("#promos-save").addEventListener("click", (event) => {
      const problem = checkFields(fields);
      if (problem) { toast(problem, true); return; }
      withBusy(event.currentTarget, async () => {
        hs.sections = promoSections();
        const messages = readMessages();
        await saveFields(fields, [
          { key: "announcement", value: messages.join("|") },
          { key: "announcement_scroll", value: $("#promo-scroll").value },
          { key: "homepage_sections", value: JSON.stringify(hs.sections) }
        ]);
        hs.saved.announcement = messages.join("|");
        hs.saved.announcement_scroll = $("#promo-scroll").value;
        hs.messages = messages;
        renderMessages();
        $$("[data-field]", fields).forEach(refreshPageField);
        toast("Promotional banners saved. The website shows them now.");
      });
    });
  }

  // ─── History & Backups ────────────────────────────────────────────────────
  // homepage_versions holds the last 20 live versions (saved by the database
  // on every live change). Backups are the same JSON document as a file.

  const history = { versions: [] };
  const BACKUP_FORMAT = "disom-baha-homepage-backup";
  const MAX_BACKUP_BYTES = 2 * 1024 * 1024;

  function liveSlidesOf(snapshot) {
    return (snapshot?.slides || [])
      .filter((s) => s && s.published && s.published.active !== false)
      .map((s) => ({ ...s.published, id: s.id }))
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  }

  function versionSummary(snapshot) {
    const names = liveSlidesOf(snapshot).map((s) => s.plant_name);
    return `${names.length} live slide${names.length === 1 ? "" : "s"}${names.length ? `: ${names.join(", ")}` : ""}`;
  }

  function versionPayload(snapshot) {
    const settings = snapshot?.settings || {};
    return { slides: liveSlidesOf(snapshot), slider: readSlider(settings.hero_slider_settings), sections: readSections(settings.homepage_sections), content: settings };
  }

  function backupFileName(date = new Date()) {
    return `disom-baha-homepage-${istDay(date)}-${String(date.getHours()).padStart(2, "0")}${String(date.getMinutes()).padStart(2, "0")}.json`;
  }

  async function loadHistory() {
    history.versions = await run(db.from("homepage_versions").select("id,created_at,created_by,reason,snapshot").order("id", { ascending: false }));
    $("#history-list").innerHTML = history.versions.length ? history.versions.map((v, i) => `
      <article class="version-row" data-version="${esc(v.id)}">
        <div class="version-meta">
          <strong>Version ${esc(v.id)}</strong>${i === 0 ? ' <span class="badge badge-ok">Live now</span>' : ""}
          <span>${esc(v.reason || "Homepage updated")}</span>
          <small class="muted">${dateTime(v.created_at)} · ${esc(v.created_by || "automatic")}</small>
          <small class="muted">${esc(versionSummary(v.snapshot))}</small>
        </div>
        <div class="slide-actions">
          <button class="btn btn-small" type="button" data-version-act="preview">Preview</button>
          <button class="btn btn-small" type="button" data-version-act="download">Download</button>
          <button class="btn btn-small btn-primary" type="button" data-version-act="restore"${i === 0 ? ' disabled title="This is what the website shows now"' : ""}>Restore</button>
        </div>
      </article>`).join("")
      : '<p class="muted">No versions yet. One is saved the next time you publish a change.</p>';
  }

  async function afterRestore(message) {
    await Promise.all([loadSettings(), loadHistory()]);
    hs.slides = [];
    toast(message);
  }

  function setupHistory() {
    $("#history-list").addEventListener("click", (event) => {
      const button = event.target.closest("[data-version-act]");
      if (!button) return;
      const version = history.versions.find((v) => String(v.id) === button.closest("[data-version]").dataset.version);
      if (!version) return;
      const when = dateTime(version.created_at);
      if (button.dataset.versionAct === "preview") {
        openPreviewDialog(`Version ${version.id} · ${when}`, versionPayload(version.snapshot), null);
      } else if (button.dataset.versionAct === "download") {
        downloadFile(backupFileName(new Date(version.created_at)).replace(".json", `-v${version.id}.json`), JSON.stringify(version.snapshot, null, 2), "application/json");
      } else if (window.confirm(`Put the live homepage back to version ${version.id} (${when})?\n\n${versionSummary(version.snapshot)}\n\nThe current homepage is saved first, so you can undo this.`)) {
        withBusy(button, async () => {
          await run(db.rpc("homepage_restore_version", { p_id: version.id }));
          await afterRestore(`Version ${version.id} is live again.`);
        });
      }
    });

    $("#backup-download").addEventListener("click", (event) => withBusy(event.currentTarget, async () => {
      const backup = await run(db.rpc("homepage_export"));
      downloadFile(backupFileName(), JSON.stringify(backup, null, 2), "application/json");
      toast("Backup downloaded. Keep the file somewhere safe.");
    }));

    $("#backup-upload").addEventListener("change", async (event) => {
      const input = event.currentTarget;
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      try {
        if (file.size > MAX_BACKUP_BYTES) throw new Error("That file is too large to be a homepage backup.");
        let backup;
        try { backup = JSON.parse(await file.text()); } catch { throw new Error("That file isn't a backup (it couldn't be read)."); }
        if (!backup || backup.format !== BACKUP_FORMAT || !Array.isArray(backup.slides) || typeof backup.settings !== "object") {
          throw new Error("That file isn't a Disom Baha homepage backup.");
        }
        const taken = backup.taken_at ? dateTime(backup.taken_at) : "an unknown date";
        if (!window.confirm(`Restore the homepage from "${file.name}" (saved ${taken})?\n\n${versionSummary(backup)}\n\nThe current homepage is saved first, so you can undo this.`)) return;
        await run(db.rpc("homepage_restore", { p_snapshot: backup, p_label: file.name.slice(0, 80) }));
        await afterRestore("Backup restored. The website shows it now.");
      } catch (error) {
        toast(error.message, true);
      }
    });
  }

  // ─── Wiring ───────────────────────────────────────────────────────────────

  Object.assign(sections, { slider: loadSlider, "home-sections": loadHomeSections, featured: loadFeatured, promos: loadPromos, "home-history": loadHistory });
  setupSliderList();
  setupSliderSettings();
  setupSlideEditor();
  setupSections();
  setupFeatured();
  setupPromos();
  setupHistory();
  $$("#slide-dialog, #preview-dialog").forEach((dialog) => dialog.addEventListener("close", () => {
    $$("iframe[data-preview-frame]", dialog).forEach((frame) => { frame.removeAttribute("src"); previewFrames.delete(frame); });
  }));
  // admin.js may have routed before this file loaded: route again if needed.
  if (["#slider", "#home-sections", "#featured", "#promos", "#home-history"].includes(window.location.hash) && !$("#app-view").hidden) route();
})();
