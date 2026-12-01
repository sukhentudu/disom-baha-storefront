// Admin → Media Library, and the image picker both editing workspaces use.
//
// Every image uploaded anywhere in the admin goes through DisomMedia.prepare
// (shrunk to at most 2000 px and turned into WebP in the browser, so the free
// storage plan lasts) and is listed in cms_media with its alt text and folder.
// Before an image is deleted, cms_media_usage() lists where it is used.
//
// Loaded after admin.js; uses its helpers (db, run, esc, toast, withBusy,
// sections, icon, $ and $$, IMAGE_BUCKET).
(() => {
  const MAX_EDGE = 2000;
  const FOLDERS = ["general", "pages", "products", "categories", "collections", "slides", "posts"];
  const m = { items: [], folder: "", term: "", picking: null };

  // ─── Before upload: resize and convert in the browser ──────────────────────
  async function prepare(file) {
    const fallback = { blob: file, mime: file.type, width: null, height: null };
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || typeof createImageBitmap !== "function") return fallback;
    let bitmap;
    try { bitmap = await createImageBitmap(file); } catch { return fallback; }
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.82));
    // Keep the original when the browser can't make WebP, or when it is already smaller.
    if (!blob || blob.type !== "image/webp" || (scale === 1 && blob.size >= file.size)) return { ...fallback, width: bitmap.width ?? width, height: bitmap.height ?? height };
    return { blob, mime: "image/webp", width, height };
  }

  // Uploads to the public image store and lists it in the library.
  async function upload(file, folder = "general") {
    if (!file) return "";
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Please choose a PNG, JPG or WebP image.");
    if (file.size > 10 * 1024 * 1024) throw new Error("Please choose an image under 10 MB.");
    const safeFolder = /^[a-z0-9-]{1,40}$/.test(folder) ? folder : "general";
    const ready = await prepare(file);
    if (ready.blob.size > 5 * 1024 * 1024) throw new Error("That image is still over 5 MB after resizing. Please choose a smaller one.");
    const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[ready.mime];
    const path = `${safeFolder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    await run(db.storage.from(IMAGE_BUCKET).upload(path, ready.blob, { contentType: ready.mime, cacheControl: "31536000", upsert: false }));
    const url = db.storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
    const alt = file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").replace(/\d{6,}/g, "").trim().slice(0, 120);
    const { error } = await db.from("cms_media").insert({ path, url, folder: safeFolder, width: ready.width, height: ready.height, bytes: ready.blob.size, mime: ready.mime, alt });
    if (error) console.warn("Media library:", error.message); // the image still works where it's used
    return url;
  }

  // ─── Library screen ────────────────────────────────────────────────────────
  const size = (b) => (b == null ? "" : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
  const filtered = () => m.items.filter((x) => (!m.folder || x.folder === m.folder) && (!m.term || `${x.alt} ${x.path}`.toLowerCase().includes(m.term)));

  async function loadMedia() {
    m.items = await run(db.from("cms_media").select("*").order("created_at", { ascending: false }));
    renderFolders();
    renderGrid("#media-grid", false);
    const total = m.items.reduce((sum, x) => sum + (x.bytes || 0), 0);
    $("#media-usage").textContent = `${m.items.length} image${m.items.length === 1 ? "" : "s"} · ${size(total) || "0 KB"} of the 1 GB free storage`;
  }

  function renderFolders() {
    const used = [...new Set([...FOLDERS, ...m.items.map((x) => x.folder)])];
    $$("[data-media-folders]").forEach((sel) => {
      const keep = sel.value;
      sel.innerHTML = `<option value="">All folders</option>${used.map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join("")}`;
      sel.value = keep;
    });
  }

  function cardHtml(x, picking) {
    return `<button type="button" class="media-card" data-media="${esc(x.id)}" title="${esc(x.alt || x.path)}">
      <img src="${esc(x.url)}" alt="${esc(x.alt)}" loading="lazy">
      <span class="media-meta">${x.alt ? esc(x.alt) : '<span class="media-noalt">No description</span>'}<small>${esc(x.folder)} · ${x.width && x.height ? `${x.width}×${x.height} · ` : ""}${size(x.bytes)}</small></span>
      ${picking ? '<span class="media-pick-badge">Choose</span>' : ""}</button>`;
  }

  function renderGrid(selector, picking) {
    const list = filtered();
    $(selector).innerHTML = list.length ? list.map((x) => cardHtml(x, picking)).join("") : `<p class="empty">${icon("image")}${m.items.length ? "No images match." : "No images yet. Upload some, or use “Find older uploads” to list the ones already on the website."}</p>`;
  }

  async function uploadMany(files, folder) {
    let done = 0;
    for (const file of files) {
      try { await upload(file, folder || "general"); done += 1; }
      catch (error) { toast(`${file.name}: ${error.message}`, true); }
    }
    if (done) toast(`${done} image${done === 1 ? "" : "s"} added`);
    await loadMedia();
    if (m.picking) renderGrid("#media-pick-grid", true);
  }

  // Images uploaded before the library existed: list them from storage.
  async function importOlder() {
    const known = new Set(m.items.map((x) => x.path));
    const roots = await run(db.storage.from(IMAGE_BUCKET).list("", { limit: 100 }));
    const folders = (roots || []).filter((x) => !x.id && /^[a-z0-9-]{1,40}$/.test(x.name)).map((x) => x.name);
    let added = 0;
    for (const folder of folders) {
      const files = (await run(db.storage.from(IMAGE_BUCKET).list(folder, { limit: 1000 }))) || [];
      const rows = files.filter((f) => f.id && /^[A-Za-z0-9._-]{1,120}$/.test(f.name) && !known.has(`${folder}/${f.name}`)).map((f) => ({
        path: `${folder}/${f.name}`,
        url: db.storage.from(IMAGE_BUCKET).getPublicUrl(`${folder}/${f.name}`).data.publicUrl,
        folder, bytes: f.metadata?.size ?? null,
        mime: ["image/png", "image/jpeg", "image/webp"].includes(f.metadata?.mimetype) ? f.metadata.mimetype : null,
      }));
      if (rows.length) { await run(db.from("cms_media").insert(rows)); added += rows.length; }
    }
    toast(added ? `${added} older image${added === 1 ? "" : "s"} listed` : "Every uploaded image is already listed");
    await loadMedia();
  }

  // ─── Details: alt text, folder, where used, delete ─────────────────────────
  async function openDetails(id) {
    const x = m.items.find((i) => i.id === id);
    if (!x) return;
    const form = $("#media-form");
    form.dataset.id = id;
    $("#media-preview").src = x.url;
    $("#media-preview").alt = x.alt;
    form.alt.value = x.alt;
    form.folder.value = x.folder;
    $("#media-url").value = x.url;
    $("#media-info").textContent = `${x.width && x.height ? `${x.width} × ${x.height} px · ` : ""}${size(x.bytes)}${x.mime ? ` · ${x.mime.replace("image/", "").toUpperCase()}` : ""} · added ${dateTime(x.created_at)}${x.created_by ? ` by ${x.created_by}` : ""}`;
    $("#media-where").innerHTML = '<p class="muted">Checking where it is used…</p>';
    $("#media-delete").disabled = true;
    $("#media-dialog").showModal();
    const used = (await db.rpc("cms_media_usage", { p_url: x.url })).data || [];
    $("#media-where").innerHTML = used.length
      ? `<p class="hint"><strong>Used in ${used.length} place${used.length === 1 ? "" : "s"}:</strong></p><ul class="media-where-list">${used.map((u) => `<li>${esc(u.place)}: ${esc(u.label)}</li>`).join("")}</ul>`
      : '<p class="hint">Not used anywhere on the website.</p>';
    $("#media-delete").disabled = false;
    $("#media-delete").dataset.used = String(used.length);
  }

  // ─── Picker (Website Builder and Visual Editor) ────────────────────────────
  function pick() {
    return new Promise(async (resolve) => {
      m.picking = resolve;
      m.term = "";
      $("#media-pick-search").value = "";
      if (!m.items.length) await loadMedia().catch(() => {});
      renderFolders();
      renderGrid("#media-pick-grid", true);
      $("#media-picker").showModal();
    });
  }
  const finishPick = (url) => { const done = m.picking; m.picking = null; if ($("#media-picker").open) $("#media-picker").close(); done?.(url); };

  function setup() {
    $("#media-upload").addEventListener("change", (event) => { const files = [...event.target.files]; event.target.value = ""; withBusy(null, () => uploadMany(files, $("#media-folder").value)); });
    $("#media-folder").addEventListener("change", (event) => { m.folder = event.target.value; renderGrid("#media-grid", false); });
    $("#media-search").addEventListener("input", (event) => { m.term = event.target.value.trim().toLowerCase(); renderGrid("#media-grid", false); });
    $("#media-import").addEventListener("click", (event) => withBusy(event.currentTarget, importOlder));
    const drop = $("#media-drop");
    drop.addEventListener("dragover", (event) => { event.preventDefault(); drop.classList.add("is-over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("is-over"));
    drop.addEventListener("drop", (event) => { event.preventDefault(); drop.classList.remove("is-over"); const files = [...event.dataTransfer.files].filter((f) => f.type.startsWith("image/")); if (files.length) withBusy(null, () => uploadMany(files, $("#media-folder").value)); });
    $("#media-grid").addEventListener("click", (event) => { const card = event.target.closest("[data-media]"); if (card) openDetails(card.dataset.media); });

    const form = $("#media-form");
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      withBusy($("button[type=submit]", form), async () => {
        const folder = form.folder.value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "general";
        await run(db.from("cms_media").update({ alt: form.alt.value.trim().slice(0, 300), folder }).eq("id", form.dataset.id));
        $("#media-dialog").close();
        toast("Saved");
        await loadMedia();
      });
    });
    $("#media-copy").addEventListener("click", async () => { try { await navigator.clipboard.writeText($("#media-url").value); toast("Address copied"); } catch { $("#media-url").select(); } });
    $("#media-delete").addEventListener("click", (event) => {
      const x = m.items.find((i) => i.id === form.dataset.id);
      const used = Number(event.currentTarget.dataset.used || 0);
      if (!x) return;
      if (used && !window.confirm(`This image is used in ${used} place${used === 1 ? "" : "s"} (listed above). Deleting it leaves an empty space there. Delete anyway?`)) return;
      if (!used && !window.confirm("Delete this image for good?")) return;
      withBusy(event.currentTarget, async () => {
        await run(db.storage.from(IMAGE_BUCKET).remove([x.path]));
        await run(db.from("cms_media").delete().eq("id", x.id));
        $("#media-dialog").close();
        toast("Image deleted");
        await loadMedia();
      });
    });

    $("#media-pick-grid").addEventListener("click", (event) => { const card = event.target.closest("[data-media]"); if (card) finishPick(m.items.find((i) => i.id === card.dataset.media)?.url || null); });
    $("#media-pick-search").addEventListener("input", (event) => { m.term = event.target.value.trim().toLowerCase(); renderGrid("#media-pick-grid", true); });
    $("#media-pick-folder").addEventListener("change", (event) => { m.folder = event.target.value; renderGrid("#media-pick-grid", true); });
    $("#media-pick-upload").addEventListener("change", (event) => { const files = [...event.target.files]; event.target.value = ""; withBusy(null, () => uploadMany(files, m.folder || "pages")); });
    $("#media-picker").addEventListener("close", () => { if (m.picking) finishPick(null); });
  }

  Object.assign(sections, { media: loadMedia });
  window.DisomMedia = { prepare, upload, pick, reload: loadMedia, state: m };
  setup();
  if (window.location.hash === "#media" && !$("#app-view").hidden) route();
})();
