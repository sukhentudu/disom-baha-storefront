// Website Builder in the style of the WordPress block editor:
//   • full screen while editing (admin menu and top bar hidden; ← goes back)
//   • "+" opens the block inserter (Blocks, Patterns, Page layouts, My patterns)
//   • "List view" shows the page's blocks as a list
//   • the Settings panel (⚙) opens when a block is selected, and can be closed
//   • shortcuts: "/" add a block, Ctrl+S save, Ctrl+Shift+D duplicate,
//     Ctrl+C / Ctrl+V copy and paste a block, Delete removes it (builder.js)
// It only rearranges the builder's existing parts; builder.js does the work.
(() => {
  const ws = $("#builder-workspace");
  if (!ws) return;
  const app = $("#app-view");
  const bar = $(".bw-bar", ws);
  const left = $(".bw-left", ws);
  const right = $(".bw-right", ws);
  const ic = (name) => (typeof icon === "function" ? icon(name) : "");

  // Top bar: back, +, undo/redo (already there), list view … settings.
  const back = $("#bw-back");
  back.innerHTML = `${ic("arrowLeft") || "←"}<span class="sr-only">All pages</span>`;
  back.title = "Back to all pages";
  back.classList.add("wp-back");
  back.insertAdjacentHTML("afterend", `<button class="wp-tool wp-add" type="button" id="wp-inserter" aria-pressed="false" title="Add a block ( / )" aria-label="Add a block">+</button><button class="wp-tool" type="button" id="wp-listview" aria-pressed="false" title="List view: every block on this page">${ic("menu")}<span>List view</span></button>`);
  const undo = $("#bw-undo"), redo = $("#bw-redo");
  $("#wp-listview").after(undo, redo);
  $("#bw-publish").insertAdjacentHTML("afterend", `<button class="wp-tool" type="button" id="wp-settings" aria-pressed="true" title="Show or hide block settings">${ic("sliders")}<span class="sr-only">Settings</span></button>`);
  $("#bw-save").textContent = "Save draft";

  // Friendlier names for the panels' tabs.
  const rename = (sel, text) => { const t = $(sel, ws); if (t) t.textContent = text; };
  rename('.bw-left [data-bw-tab="sections"]', "Patterns");
  rename('.bw-left [data-bw-tab="templates"]', "Page layouts");
  rename('.bw-left [data-bw-tab="saved"]', "My patterns");
  rename('.bw-right [data-bw-tab="content"]', "Block");
  rename('.bw-right [data-bw-tab="style"]', "Style");
  right.insertAdjacentHTML("afterbegin", '<p class="wp-empty muted">Click a block on the page to change its words, photos, colours and spacing.</p>');

  const refit = () => setTimeout(() => window.dispatchEvent(new Event("resize")), 30);
  const tab = (name) => $(`.bw-left [data-bw-tab="${name}"]`, ws)?.click();
  function openLeft(mode) {
    const same = !ws.classList.contains("wp-left-closed") && ws.dataset.leftMode === mode;
    ws.classList.toggle("wp-left-closed", same);
    ws.dataset.leftMode = same ? "" : mode;
    $("#wp-inserter").setAttribute("aria-pressed", String(!same && mode === "insert"));
    $("#wp-listview").setAttribute("aria-pressed", String(!same && mode === "list"));
    if (!same) { tab(mode === "list" ? "layers" : "components"); if (mode === "insert") $("#bw-search")?.focus(); }
    refit();
  }
  function setRight(open) {
    ws.classList.toggle("wp-right-closed", !open);
    $("#wp-settings").setAttribute("aria-pressed", String(open));
    refit();
  }
  $("#wp-inserter").addEventListener("click", () => openLeft("insert"));
  $("#wp-listview").addEventListener("click", () => openLeft("list"));
  $("#wp-settings").addEventListener("click", () => setRight(ws.classList.contains("wp-right-closed")));
  ws.classList.add("wp-left-closed");

  // Show the empty hint until a block is chosen; open Settings on selection.
  let lastSelected = null;
  setInterval(() => {
    const selected = window.cmsBuilder?.state.selected || null;
    if (selected === lastSelected) return;
    lastSelected = selected;
    ws.classList.toggle("wp-has-block", Boolean(selected));
    if (selected && ws.classList.contains("wp-right-closed") && !ws.dataset.rightClosedByUser) setRight(true);
  }, 250);
  $("#wp-settings").addEventListener("click", () => { ws.dataset.rightClosedByUser = ws.classList.contains("wp-right-closed") ? "1" : ""; });

  // Full screen while the workspace is open.
  const sync = () => {
    const on = !ws.hidden && location.hash.replace("#", "") === "builder";
    app.classList.toggle("wp-fullscreen", on);
    refit();
  };
  new MutationObserver(sync).observe(ws, { attributes: true, attributeFilter: ["hidden"] });
  window.addEventListener("hashchange", sync);

  // Keyboard shortcuts (not while typing in a field).
  const COPY_KEY = "disom-builder-clipboard";
  const typing = (el) => el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
  // Returns true when the key was a shortcut (so the browser's own action is skipped).
  function shortcut(key, mod, shift) {
    const engine = window.cmsBuilder?.engine;
    const selected = engine?.state.selected;
    if (mod && key === "s" && !shift) { $("#bw-save").click(); return true; }
    if (key === "/" && !mod) { if (ws.classList.contains("wp-left-closed") || ws.dataset.leftMode !== "insert") openLeft("insert"); return true; }
    if (mod && shift && key === "d" && selected) { engine.duplicate(selected); toast("Block duplicated"); return true; }
    if (mod && !shift && key === "c" && selected) {
      const hit = engine.find(selected);
      if (hit) { try { localStorage.setItem(COPY_KEY, JSON.stringify(hit.node)); } catch { /* Not available. */ } toast("Block copied. Press Ctrl+V to paste it."); }
      return true;
    }
    if (mod && !shift && key === "v") {
      let node = null;
      try { node = JSON.parse(localStorage.getItem(COPY_KEY) || "null"); } catch { node = null; }
      if (!node?.type) return false;
      const copy = window.DisomEditor.reId(node, window.DisomCMS.newId);
      const hit = selected ? engine.find(selected) : null;
      engine.insert(copy, hit ? hit.index + 1 : null, hit?.parent?.id || null);
      engine.select(copy.id);
      toast("Block pasted");
      return true;
    }
    return false;
  }
  document.addEventListener("keydown", (e) => {
    if (!app.classList.contains("wp-fullscreen")) return;
    const mod = e.ctrlKey || e.metaKey;
    if (typing(document.activeElement) && !(mod && e.key.toLowerCase() === "s")) return;
    if (shortcut(e.key.toLowerCase(), mod, e.shiftKey)) e.preventDefault();
  }, true);
  // The same shortcuts pressed on the page itself (the canvas frame forwards them).
  window.addEventListener("message", (e) => {
    const msg = e.data;
    if (e.origin !== location.origin || msg?.source !== "disom-cms-canvas" || msg.type !== "key" || !("mod" in msg)) return;
    if (app.classList.contains("wp-fullscreen")) shortcut(msg.key, msg.mod, msg.shift);
  });
})();
