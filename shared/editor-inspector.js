// Disom Baha visual editing engine: the property inspector shared by both
// admin workspaces. It draws a node's fields from its component schema
// (shared/cms-components.js) and turns every input into an engine change, so
// the same panel, with the same rules, edits a section in either workspace.
//
//   const inspector = DisomEditor.createInspector({ engine, contentEl, styleEl, esc, resolveImage, upload, toast });
//   engine.on("change", ({ render }) => render && inspector.render());
(() => {
  const { getPath, setPath, clone } = window.DisomEditor;
  const DEVICE_NAMES = { desktop: "Desktop", tablet: "Tablet", mobile: "Phone" };

  function createInspector(opts) {
    const CMS = opts.CMS || window.DisomCMS;
    const { engine, contentEl, styleEl, esc } = opts;
    const resolveImage = opts.resolveImage || ((v) => v);
    const toast = opts.toast || (() => {});
    let device = "desktop";

    function fieldHtml(f, value, path) {
      const id = `f-${path.replace(/\./g, "-")}`;
      const hint = f.hint ? `<small>${esc(f.hint)}</small>` : "";
      switch (f.type) {
        case "textarea": return `<label for="${id}">${esc(f.label)}${hint}<textarea id="${id}" data-field="${esc(path)}" rows="${f.rows || 3}">${esc(value ?? "")}</textarea></label>`;
        case "select": return `<label for="${id}">${esc(f.label)}${hint}<select id="${id}" data-field="${esc(path)}">${f.options.map(([v, l]) => `<option value="${esc(v)}"${String(value) === v ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`;
        case "number": return `<label for="${id}">${esc(f.label)}${hint}<input id="${id}" type="number" data-field="${esc(path)}" data-number min="${f.min ?? ""}" max="${f.max ?? ""}" value="${esc(value ?? "")}"></label>`;
        case "toggle": return `<label class="check" for="${id}"><input id="${id}" type="checkbox" data-field="${esc(path)}" data-toggle${value === true || value === "yes" ? " checked" : ""}> ${esc(f.label)}</label>`;
        case "image": return `<div class="field-image" data-image-field="${esc(path)}"><label for="${id}">${esc(f.label)}${hint}<input id="${id}" data-field="${esc(path)}" value="${esc(value ?? "")}" placeholder="https://… or upload"></label>
            <div class="field-image-row">${CMS.safeImage(value) ? `<img src="${esc(resolveImage(value))}" alt="">` : '<span class="field-image-empty">No image</span>'}${opts.pickMedia ? `<button class="btn btn-small" type="button" data-media-field="${esc(path)}">Media library</button>` : ""}<label class="btn btn-small file-btn">Upload<input type="file" accept="image/png,image/jpeg,image/webp" data-upload-field="${esc(path)}"></label>${value ? `<button class="btn btn-small" type="button" data-clear-field="${esc(path)}">Remove</button>` : ""}</div></div>`;
        case "link": return `<label for="${id}">${esc(f.label)}${hint}<input id="${id}" data-field="${esc(path)}" value="${esc(value ?? "")}" placeholder="index.html#shop, page.html?p=about or https://…" list="bw-link-list"></label>`;
        case "list": {
          const items = Array.isArray(value) ? value : [];
          return `<div class="field-list"><div class="field-list-head"><strong>${esc(f.label)}</strong><button class="btn btn-small" type="button" data-list-add="${esc(path)}">Add ${esc((f.itemLabel || "item").toLowerCase())}</button></div>${items.map((item, i) => `
            <details class="list-item"${items.length <= 3 ? " open" : ""}><summary>${esc(f.itemLabel || "Item")} ${i + 1}<span class="list-item-actions"><button type="button" data-list-move="${esc(path)}:${i}:-1" aria-label="Move up"${i === 0 ? " disabled" : ""}>↑</button><button type="button" data-list-move="${esc(path)}:${i}:1" aria-label="Move down"${i === items.length - 1 ? " disabled" : ""}>↓</button><button type="button" data-list-remove="${esc(path)}:${i}" aria-label="Remove">✕</button></span></summary>
            ${f.fields.map((sf) => fieldHtml(sf, item?.[sf.key], `${path}.${i}.${sf.key}`)).join("")}</details>`).join("")}</div>`;
        }
        default: return `<label for="${id}">${esc(f.label)}${hint}<input id="${id}" data-field="${esc(path)}" value="${esc(value ?? "")}"></label>`;
      }
    }

    const empty = '<p class="muted">Select a section on the page or in Layers to edit it.</p>';

    function renderContent() {
      const node = engine.selectedNode();
      if (!node) { contentEl.innerHTML = empty; return; }
      const def = CMS.COMPONENTS[node.type];
      const props = { ...(def?.defaults || {}), ...(node.props || {}) };
      const fields = (def?.fields || []).filter((f) => !opts.tab || (f.tab || "content") === opts.tab);
      contentEl.innerHTML = `<label>Section name <small>Only shown in the editor</small><input data-node-name value="${esc(node.name || "")}" placeholder="${esc(def?.label || node.type)}" maxlength="80"></label>
        ${fields.map((f) => fieldHtml(f, props[f.key], `props.${f.key}`)).join("")}`;
    }

    function renderStyle() {
      if (!styleEl) return;
      const node = engine.selectedNode();
      if (!node) { styleEl.innerHTML = empty; return; }
      const s = node.style?.[device] || {};
      const fields = CMS.STYLE_FIELDS.filter((f) => !opts.styleFilter || opts.styleFilter(f, node));
      styleEl.innerHTML = `<div class="seg" role="group" aria-label="Device to style">${CMS.DEVICES.map(([d]) => `<button type="button" class="${d === device ? "is-active" : ""}" data-style-device="${d}">${DEVICE_NAMES[d]}</button>`).join("")}</div>
        <p class="hint">${device === "desktop" ? "Desktop settings apply everywhere unless a smaller screen sets its own." : `Only for ${device === "tablet" ? "tablets and phones" : "phones"}. Leave “inherit” to use the larger screen's setting.`}</p>
        ${fields.map((f) => {
          if (f.type === "toggle") return `<label class="check"><input type="checkbox" data-style="${f.key}"${s[f.key] === true ? " checked" : ""}> ${esc(f.label)}</label>`;
          if (f.type === "color") return (f.when ? f.when(s) : s.bg === "custom") ? `<label>${esc(f.label)}<input type="color" data-style="${f.key}" value="${esc(/^#[0-9a-f]{6}$/i.test(s[f.key] || "") ? s[f.key] : f.fallback || "#e9eadf")}"></label>` : "";
          return `<label>${esc(f.label)}<select data-style="${f.key}"><option value="">${device === "desktop" ? "Default" : "Inherit (same as larger screens)"}</option>${f.options.map((o) => `<option value="${esc(o)}"${s[f.key] === o ? " selected" : ""}>${esc(String(o).replace(/-/g, " "))}</option>`).join("")}</select></label>`;
        }).join("")}`;
    }

    function render() { renderContent(); renderStyle(); }
    function setDevice(d) { device = d; renderStyle(); }

    // ─── Inputs → engine changes ─────────────────────────────────────────────
    contentEl.addEventListener("input", (event) => {
      const node = engine.selectedNode();
      if (!node) return;
      if (event.target.matches("[data-node-name]")) {
        engine.change(() => { const v = event.target.value.trim(); if (v) node.name = v; else delete node.name; }, { field: `${node.id}:name`, render: false });
        return;
      }
      const path = event.target.dataset.field;
      if (!path || event.target.hasAttribute("data-toggle")) return;
      const value = event.target.hasAttribute("data-number") ? (event.target.value === "" ? "" : Number(event.target.value)) : event.target.value;
      engine.change(() => { node.props = node.props || {}; setPath(node, path, value); }, { field: `${node.id}:${path}`, render: false });
    });
    contentEl.addEventListener("change", async (event) => {
      const node = engine.selectedNode();
      if (!node) return;
      if (event.target.matches("[data-toggle]")) { engine.change(() => setPath(node, event.target.dataset.field, event.target.checked)); return; }
      if (event.target.matches("select[data-field]")) { render(); return; }
      const input = event.target.closest("[data-upload-field]");
      if (!input?.files?.[0] || !opts.upload) return;
      const label = input.closest(".file-btn");
      label?.classList.add("is-busy");
      try { const url = await opts.upload(input.files[0]); engine.change(() => setPath(node, input.dataset.uploadField, url)); toast("Image added"); }
      catch (error) { toast(error.message, true); }
      finally { label?.classList.remove("is-busy"); input.value = ""; }
    });
    contentEl.addEventListener("click", async (event) => {
      const node = engine.selectedNode();
      if (!node) return;
      const def = CMS.COMPONENTS[node.type];
      const listOf = (path) => [...(getPath(node, path) || def.defaults[path.split(".")[1]] || [])];
      const add = event.target.closest("[data-list-add]");
      const remove = event.target.closest("[data-list-remove]");
      const move = event.target.closest("[data-list-move]");
      const clear = event.target.closest("[data-clear-field]");
      const media = event.target.closest("[data-media-field]");
      if (add) {
        const path = add.dataset.listAdd;
        const f = def.fields.find((x) => `props.${x.key}` === path);
        engine.change(() => { const list = getPath(node, path) || clone(def.defaults[f.key] || []); list.push(Object.fromEntries(f.fields.map((x) => [x.key, ""]))); setPath(node, path, list); });
      }
      if (remove) { event.preventDefault(); const [path, i] = remove.dataset.listRemove.split(":"); engine.change(() => { const list = listOf(path); list.splice(Number(i), 1); setPath(node, path, list); }); }
      if (move) { event.preventDefault(); const [path, i, d] = move.dataset.listMove.split(":"); engine.change(() => { const list = listOf(path); const j = Number(i) + Number(d); [list[i], list[j]] = [list[j], list[i]]; setPath(node, path, list); }); }
      if (clear) engine.change(() => setPath(node, clear.dataset.clearField, ""));
      if (media && opts.pickMedia) { const url = await opts.pickMedia(); if (url) engine.change(() => setPath(node, media.dataset.mediaField, url)); }
    });
    // List fields write the whole list once one item is first edited.
    contentEl.addEventListener("focusin", (event) => {
      const path = event.target.dataset?.field;
      const node = engine.selectedNode();
      if (path && node && /^props\.\w+\.\d+\./.test(path)) engine.ensureList(node, path.split(".")[1]);
    });

    if (styleEl) {
      styleEl.addEventListener("click", (event) => { const d = event.target.closest("[data-style-device]"); if (d) { device = d.dataset.styleDevice; renderStyle(); opts.onDevice?.(device); } });
      styleEl.addEventListener("change", (event) => {
        const key = event.target.dataset.style;
        const node = engine.selectedNode();
        if (!key || !node) return;
        engine.setStyle(node.id, device, key, event.target.type === "checkbox" ? event.target.checked : event.target.value);
      });
    }

    return { render, renderContent, renderStyle, setDevice, fieldHtml, get device() { return device; } };
  }

  window.DisomEditor = Object.assign(window.DisomEditor || {}, { createInspector });
})();
