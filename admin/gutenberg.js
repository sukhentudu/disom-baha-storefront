// The WordPress block editor (Gutenberg, via Automattic's Isolated Block
// Editor) for Website Builder pages. Each top-level block is saved as a
// "wp-block" section in cms_pages, so the normal publish, versions and
// page.html work unchanged. Sections made in the normal builder are kept and
// shown above the WordPress content. Owners only.
//
//   admin/gutenberg.html?id=<page id>     edit a page
//   admin/gutenberg.html?new=1            start a new page
(() => {
  const config = window.DISOM_BAHA_CONFIG || {};
  const $ = (s) => document.querySelector(s);
  const status = (text) => { $("#gb-status").textContent = text; };
  const note = (text) => { $("#gb-note").textContent = text; $("#gb-note").hidden = !text; };
  const params = new URLSearchParams(location.search);
  const SAFE_BLOCKS = ["core/paragraph", "core/heading", "core/list", "core/list-item", "core/quote", "core/pullquote", "core/image", "core/gallery",
    "core/buttons", "core/button", "core/columns", "core/column", "core/group", "core/separator", "core/spacer", "core/table", "core/cover",
    "core/media-text", "core/details", "core/verse", "core/preformatted", "core/code"];
  const MAX = 20000; // characters per block (the database's limit for one text value)
  let db = null;
  let page = null;
  let others = []; // sections from the normal builder, kept as they are
  let dirty = false;

  // Split saved block HTML into its top-level blocks (comments mark them).
  function splitBlocks(content) {
    const out = [];
    const re = /<!--\s*(\/)?wp:([a-z0-9/-]+)((?:(?!-->)[\s\S])*?)(\/)?\s*-->/g;
    let depth = 0;
    let start = 0;
    let last = 0;
    let m;
    while ((m = re.exec(content))) {
      const [whole, closing, , , selfClosing] = m;
      if (depth === 0 && !closing) {
        const loose = content.slice(last, m.index).trim();
        if (loose) out.push(loose);
        start = m.index;
      }
      if (selfClosing) { if (depth === 0) { out.push(whole); last = re.lastIndex; } continue; }
      depth += closing ? -1 : 1;
      if (depth === 0) { out.push(content.slice(start, re.lastIndex).trim()); last = re.lastIndex; }
      if (depth < 0) depth = 0;
    }
    const tail = content.slice(last).trim();
    if (tail) out.push(tail);
    return out;
  }

  const newId = () => `wp-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`.slice(0, 40);

  function buildDoc() {
    const blocks = splitBlocks($("#gb-content").value || "");
    const tooLong = blocks.find((b) => b.length > MAX);
    if (tooLong) throw new Error("One block is very long. Please split it into smaller blocks (e.g. separate paragraphs) and try again.");
    if (blocks.some((b) => /<\s*\/?\s*(script|iframe|object|embed|style)\b|javascript:/i.test(b))) throw new Error("Remove embedded code (scripts, frames or styles) before saving.");
    const doc = { ...(page.draft || { v: 1 }), v: 1 };
    doc.sections = [...others, ...blocks.map((html) => ({ type: "wp-block", id: newId(), v: 1, props: { html } }))];
    return doc;
  }

  async function save() {
    const title = $("#gb-title").value.trim() || "Untitled";
    const doc = buildDoc();
    const { data, error } = await db.from("cms_pages").update({ draft: doc, title }).eq("id", page.id).eq("revision", page.revision ?? 0).select("revision");
    if (error) throw new Error(error.message.replace(/^CMS: /, ""));
    if (!data?.length) throw new Error("This page was changed somewhere else since you opened it. Reload to get the latest version (your changes here are not saved).");
    page.revision = data[0].revision;
    page.draft = doc;
    page.title = title;
    dirty = false;
  }

  async function run(button, task, done) {
    button.disabled = true;
    try { await task(); status(done); } catch (error) { status("Not saved"); window.alert(error.message); } finally { button.disabled = false; }
  }

  // Images go to the site-images bucket and the Media Library (folder "wordpress").
  async function mediaUpload({ filesList, onFileChange, onError }) {
    const files = [...(filesList || [])];
    const done = [];
    for (const file of files) {
      try {
        if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error("Please choose a PNG, JPG, WebP or GIF image.");
        if (file.size > 5 * 1024 * 1024) throw new Error("Please choose an image under 5 MB.");
        const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" }[file.type];
        const path = `wordpress/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const up = await db.storage.from("site-images").upload(path, file, { contentType: file.type, cacheControl: "31536000", upsert: false });
        if (up.error) throw new Error(up.error.message);
        const url = db.storage.from("site-images").getPublicUrl(path).data.publicUrl;
        const alt = file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim().slice(0, 120);
        await db.from("cms_media").insert({ path, url, folder: "wordpress", bytes: file.size, mime: file.type, alt });
        done.push({ url, alt, id: path });
        onFileChange?.([...done]);
      } catch (error) { onError?.(error.message); }
    }
  }

  async function start() {
    if (!window.supabase?.createClient || !window.wp?.attachEditor) { status("The editor could not load. Check your internet connection and reload."); return; }
    db = window.supabase.createClient(String(config.supabaseUrl || "").replace(/\/+$/, ""), String(config.supabaseAnonKey || ""), { auth: { persistSession: true, autoRefreshToken: true } });
    const { data: { session } } = await db.auth.getSession();
    if (!session) { status("Please sign in to the admin first."); note("Open the admin, sign in, then come back here."); return; }
    const { data: role } = await db.rpc("my_admin_role");
    if (role !== "owner") { status("Only owners can edit pages."); return; }

    if (params.get("new")) {
      const title = window.prompt("Title of the new page", "New page");
      if (!title) { location.href = "./#builder"; return; }
      const slug = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || `page-${Date.now().toString(36)}`;
      const { data, error } = await db.from("cms_pages").insert({ title, slug, template: "default", draft: { v: 1, sections: [] } }).select("id");
      if (error) { status("Could not create the page"); note(error.message.includes("duplicate") ? "A page with that address already exists. Pick another title." : error.message); return; }
      location.replace(`gutenberg.html?id=${encodeURIComponent(data[0].id)}`);
      return;
    }
    const { data: rows, error } = await db.from("cms_pages").select("*").eq("id", params.get("id") || "").limit(1);
    if (error || !rows?.length) { status("Page not found"); return; }
    page = rows[0];
    if (page.kind === "overlay") { status("This one is edited in the Visual Editor."); return; }
    const sections = page.draft?.sections || [];
    others = sections.filter((s) => s.type !== "wp-block");
    $("#gb-content").value = sections.filter((s) => s.type === "wp-block").map((s) => s.props?.html || "").join("\n\n");
    $("#gb-title").value = page.title || "";
    $("#gb-builder").href = "./#builder";
    $("#gb-builder").hidden = false;
    if (page.status === "published") { $("#gb-view").href = `../page.html?p=${encodeURIComponent(page.slug)}`; $("#gb-view").hidden = false; }
    if (others.length) note(`This page also has ${others.length} section${others.length === 1 ? "" : "s"} made in the normal builder. They stay at the top of the page; edit them there.`);

    window.wp.attachEditor($("#gb-content"), {
      iso: {
        blocks: { allowBlocks: SAFE_BLOCKS },
        moreMenu: { editor: true, fullscreen: false, preview: false, topToolbar: true },
        sidebar: { inserter: true, inspector: true },
        toolbar: { navigation: true, undo: true },
        linkMenu: [{ title: "Shop", url: "shop.html" }, { title: "About us", url: "about.html" }, { title: "Contact us", url: "contact.html" }, { title: "Track your order", url: "track.html" }],
      },
      editor: { mediaUpload, hasUploadPermissions: true, allowedMimeTypes: { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" } },
    });
    // "Media Library" needs WordPress's own media screen, which this site does
    // not have: hide it (Upload and "Insert from URL" work).
    new MutationObserver(() => document.querySelectorAll(".block-editor-media-placeholder button, .components-dropdown-menu__menu-item").forEach((b) => { if (/^Media Library$/.test(b.textContent.trim())) b.hidden = true; }))
      .observe(document.body, { childList: true, subtree: true });
    // The editor writes into the textarea as you type.
    let lastValue = $("#gb-content").value;
    setInterval(() => { if ($("#gb-content").value !== lastValue) { lastValue = $("#gb-content").value; dirty = true; status("Unsaved changes"); } }, 800);
    $("#gb-title").addEventListener("input", () => { dirty = true; status("Unsaved changes"); });
    $("#gb-save").disabled = false;
    $("#gb-publish").disabled = false;
    status(page.status === "published" ? "Published" : "Draft");
    window.gutenbergPage = { splitBlocks, buildDoc, page: () => page };
  }

  $("#gb-save").addEventListener("click", (e) => run(e.currentTarget, save, "Draft saved"));
  $("#gb-publish").addEventListener("click", (e) => run(e.currentTarget, async () => {
    if (dirty) await save();
    const { error } = await db.rpc("cms_publish_page", { p_id: page.id, p_note: "Published from the WordPress editor" });
    if (error) throw new Error(error.message.replace(/^CMS: /, ""));
    page.status = "published";
    $("#gb-view").href = `../page.html?p=${encodeURIComponent(page.slug)}`;
    $("#gb-view").hidden = false;
  }, "Published"));
  document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); $("#gb-save").click(); } });
  window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
  window.addEventListener("DOMContentLoaded", () => start().catch((error) => { status("Something went wrong"); note(error.message); }));
})();
