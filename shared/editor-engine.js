// Disom Baha visual editing engine: the one editing core behind both admin
// workspaces (Website Builder and Live Visual Editor).
//
// It owns the open document, the selection, the undo/redo history, autosave
// and the checks before publishing. It knows nothing about the screen: the
// workspaces draw what they need when the engine tells them something changed.
//
//   const engine = DisomEditor.createEngine({ save: async (doc) => {...} });
//   engine.on("change", ({ render }) => redraw());
//   engine.load(doc);
//   engine.change((doc) => { doc.sections.push(node); });
//
// Documents follow the CMS page schema (docs/cms/README.md): {v, seo?, settings?,
// sections: [node]}, node = {type, id, props?, style?, children?, hidden?, name?}.
(() => {
  const clone = (v) => JSON.parse(JSON.stringify(v));

  // ─── Paths inside a node ("props.items.0.title") ──────────────────────────
  const getPath = (obj, path) => String(path).split(".").reduce((v, k) => (v == null ? v : v[k]), obj);
  function setPath(obj, path, value) {
    const keys = String(path).split(".");
    let cur = obj;
    keys.slice(0, -1).forEach((k, i) => { if (cur[k] == null) cur[k] = /^\d+$/.test(keys[i + 1]) ? [] : {}; cur = cur[k]; });
    cur[keys[keys.length - 1]] = value;
  }

  // ─── Walking the tree (sections and their children) ───────────────────────
  function find(doc, id, list = doc?.sections || [], parent = null) {
    for (let i = 0; i < list.length; i += 1) {
      const node = list[i];
      if (node.id === id) return { node, list, index: i, parent };
      if (Array.isArray(node.children)) {
        const hit = find(doc, id, node.children, node);
        if (hit) return hit;
      }
    }
    return null;
  }
  function walk(list, fn, parent = null) {
    (list || []).forEach((node, i) => { fn(node, parent, i); if (Array.isArray(node.children)) walk(node.children, fn, node); });
  }
  // New ids for a copied node and everything inside it.
  function reId(node, newId) {
    const copy = clone(node);
    walk([copy], (n) => { n.id = newId(n.type || "node"); });
    return copy;
  }

  function createEngine(options = {}) {
    const CMS = options.CMS || window.DisomCMS;
    const autosaveMs = options.autosaveMs ?? 2500;
    const listeners = {};
    const state = { doc: { v: 1, sections: [] }, selected: null, dirty: false, saving: false };
    let history = [];
    let future = [];
    let lastField = "";
    let lastPush = 0;
    let saveTimer = null;

    const emit = (event, detail = {}) => (listeners[event] || []).forEach((fn) => fn(detail));
    const on = (event, fn) => { (listeners[event] = listeners[event] || []).push(fn); return engine; };
    const saveState = (text, tone) => emit("save-state", { text, tone });

    function load(doc, { selected } = {}) {
      state.doc = clone(doc || { v: 1, sections: [] });
      state.doc.v = state.doc.v || 1;
      state.doc.sections = state.doc.sections || [];
      state.selected = selected !== undefined ? selected : state.doc.sections[0]?.id || null;
      history = [JSON.stringify(state.doc)];
      future = [];
      lastField = "";
      state.dirty = false;
      clearTimeout(saveTimer);
      emit("change", { render: true, loaded: true });
    }

    function markDirty() {
      state.dirty = true;
      saveState("Unsaved changes", "warn");
      clearTimeout(saveTimer);
      if (autosaveMs > 0 && options.save) saveTimer = setTimeout(() => save().catch(() => {}), autosaveMs);
    }

    // Every edit goes through here. Typing in one field within a moment is one
    // undo step, so undo doesn't go back a letter at a time.
    function change(mutate, { field = "", render = true } = {}) {
      mutate(state.doc);
      const now = Date.now();
      const snapshot = JSON.stringify(state.doc);
      if (field && field === lastField && now - lastPush < 900 && history.length > 1) history[history.length - 1] = snapshot;
      else history.push(snapshot);
      if (history.length > 100) history.shift();
      lastPush = now;
      lastField = field;
      future = [];
      if (state.selected && !find(state.doc, state.selected)) state.selected = state.doc.sections[0]?.id || null;
      markDirty();
      emit("change", { render });
    }

    // A change that isn't an edit (e.g. giving a just-clicked page element its
    // empty node): no undo step, not "unsaved".
    function adopt(mutate) {
      mutate(state.doc);
      history[history.length - 1] = JSON.stringify(state.doc);
    }

    function restore(snapshot) {
      state.doc = JSON.parse(snapshot);
      if (!find(state.doc, state.selected)) state.selected = state.doc.sections[0]?.id || null;
      lastField = "";
      markDirty();
      emit("change", { render: true });
    }
    function undo() { if (history.length <= 1) return; future.push(history.pop()); restore(history[history.length - 1]); }
    function redo() { if (!future.length) return; const next = future.pop(); history.push(next); restore(next); }

    function select(id) {
      state.selected = id && find(state.doc, id) ? id : null;
      emit("select", { id: state.selected });
    }
    const selectedNode = () => (state.selected ? find(state.doc, state.selected)?.node || null : null);

    // ─── Structure operations ────────────────────────────────────────────────
    const listFor = (doc, parentId) => {
      if (!parentId) return doc.sections;
      const parent = find(doc, parentId)?.node;
      if (!parent) return doc.sections;
      parent.children = parent.children || [];
      return parent.children;
    };
    function insert(node, index, parentId = null) {
      change((doc) => {
        let list = listFor(doc, parentId);
        let at = index;
        if (at == null) {
          const sel = state.selected && find(doc, state.selected);
          if (sel && !parentId) { list = sel.list; at = sel.index + 1; } else at = list.length;
        }
        list.splice(Math.max(0, Math.min(at, list.length)), 0, node);
        state.selected = node.id;
      });
    }
    const isLocked = (id) => Boolean(find(state.doc, id)?.node.locked);
    function move(id, to, parentId) {
      if (isLocked(id)) { emit("locked", { id }); return; }
      change((doc) => {
        const hit = find(doc, id);
        if (!hit) return;
        const target = parentId === undefined ? hit.list : listFor(doc, parentId);
        const [node] = hit.list.splice(hit.index, 1);
        const at = target === hit.list && to > hit.index ? to - 1 : to;
        target.splice(Math.max(0, Math.min(at, target.length)), 0, node);
      });
    }
    function moveBy(id, delta) {
      if (isLocked(id)) { emit("locked", { id }); return; }
      const hit = find(state.doc, id);
      if (!hit) return;
      const to = hit.index + (delta < 0 ? -1 : 2);
      if (to < 0 || to > hit.list.length) return;
      move(id, to);
    }
    function duplicate(id) {
      const hit = find(state.doc, id);
      if (!hit) return;
      const copy = reId(hit.node, CMS.newId);
      change(() => { hit.list.splice(hit.index + 1, 0, copy); state.selected = copy.id; });
    }
    function remove(id) {
      if (isLocked(id)) { emit("locked", { id }); return; }
      change(() => {
        const hit = find(state.doc, id);
        if (!hit) return;
        hit.list.splice(hit.index, 1);
        state.selected = (hit.list[Math.min(hit.index, hit.list.length - 1)] || hit.parent)?.id || state.doc.sections[0]?.id || null;
      });
    }
    function toggleHidden(id) {
      change(() => { const node = find(state.doc, id)?.node; if (node) { if (node.hidden) delete node.hidden; else node.hidden = true; } });
    }
    // A list still on its default items is copied into the node before one item changes.
    function ensureList(node, key) {
      node.props = node.props || {};
      const fallback = CMS.COMPONENTS[node.type]?.defaults?.[key];
      if (Array.isArray(fallback) && !Array.isArray(node.props[key])) node.props[key] = clone(fallback);
    }
    // Inline edit from a canvas: a value at a path inside one node's props.
    function setProp(id, path, value, opts = {}) {
      const node = find(state.doc, id)?.node;
      if (!node) return;
      change(() => { ensureList(node, String(path).split(".")[0]); node.props = node.props || {}; setPath(node.props, path, value); }, opts);
    }
    function setStyle(id, device, key, value) {
      const node = find(state.doc, id)?.node;
      if (!node) return;
      change(() => {
        node.style = node.style || {};
        const s = node.style[device] = node.style[device] || {};
        if (value === "" || value == null || (value === false && device === "desktop")) delete s[key]; else s[key] = value;
        if (key === "bg" && value === "custom" && !s.bgColor) s.bgColor = "#e9eadf";
        if (key === "ink" && value === "custom" && !s.inkColor) s.inkColor = "#243b31";
        if (!Object.keys(s).length) delete node.style[device];
        if (!Object.keys(node.style).length) delete node.style;
      });
    }

    // ─── Saving ──────────────────────────────────────────────────────────────
    async function save() {
      if (!options.save || state.saving) return;
      clearTimeout(saveTimer);
      state.saving = true;
      saveState("Saving…", "info");
      try {
        await options.save(clone(state.doc));
        state.dirty = false;
        saveState(`Draft saved ${new Date().toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`, "ok");
        emit("saved", {});
      } catch (error) {
        saveState("Not saved", "bad");
        emit("error", { error });
        throw error;
      } finally { state.saving = false; }
    }

    // ─── Checks before publishing ────────────────────────────────────────────
    function checks() {
      const problems = [];
      walk(state.doc.sections, (node) => {
        const def = CMS.COMPONENTS[node.type];
        if (!def || node.hidden) return;
        const name = node.name || def.label;
        const props = { ...def.defaults, ...(node.props || {}) };
        const problem = typeof def.check === "function" ? def.check(props) : null;
        if (problem) problems.push(`${name}: ${problem}`);
        if (props.image === "" && ["hero", "image", "image-text"].includes(node.type) && props.layout !== "center") problems.push(`${name}: no image chosen`);
        if (props.buttonLabel && !CMS.safeLink(props.buttonLink)) problems.push(`${name}: the button “${props.buttonLabel}” has no valid link`);
        if (node.type === "video" && props.url && !/youtu|vimeo/.test(props.url)) problems.push(`${name}: the video address isn't YouTube or Vimeo`);
      });
      if (!state.doc.sections.length) problems.push("the page has no sections");
      if (options.needsSeo !== false && !state.doc.seo?.description) problems.push("no SEO description (Page tab)");
      return problems;
    }

    const engine = {
      state, on, emit, load, change, adopt, undo, redo, select, selectedNode, markDirty, save, checks,
      insert, move, moveBy, duplicate, remove, toggleHidden, setProp, setStyle, ensureList,
      find: (id) => find(state.doc, id), isLocked,
      canUndo: () => history.length > 1,
      canRedo: () => future.length > 0,
      cancelAutosave: () => clearTimeout(saveTimer),
    };
    return engine;
  }

  // ─── Device frames: real screen widths, scaled to fit the canvas ─────────
  const DEVICE_WIDTH = { desktop: 1280, tablet: 820, mobile: 390 };
  function fitFrame(canvas) {
    const frame = canvas?.querySelector("iframe");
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
  function watchFrames(selector = ".bw-canvas") {
    if (!window.ResizeObserver) return;
    const ro = new ResizeObserver((entries) => entries.forEach((e) => fitFrame(e.target)));
    const attach = () => document.querySelectorAll(selector).forEach((c) => ro.observe(c));
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", attach); else attach();
  }

  window.DisomEditor = Object.assign(window.DisomEditor || {}, { createEngine, getPath, setPath, find, walk, reId, clone, fitFrame, watchFrames, DEVICE_WIDTH });
})();
