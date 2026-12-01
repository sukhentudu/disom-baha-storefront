// Disom Baha visual editing engine: the property inspector shared by both
// admin workspaces. It draws the selected node's settings from its component
// schema (shared/cms-components.js) on five tabs and turns every input into an
// engine change, so the same panel, with the same rules, edits a section in
// either workspace.
//
//   Content     what the section says (text, images, links, lists)
//   Layout      how it is arranged (columns, layout choices) + spacing and size
//   Style       colours and typography
//   Responsive  tablet and phone overrides, hide per device
//   Advanced    name, link anchor, hidden, locked
//
//   const inspector = DisomEditor.createInspector({ engine, panes: { content, layout, style, responsive, advanced }, esc });
(() => {
  const { getPath, setPath, clone } = window.DisomEditor;
  const DEVICE_NAMES = { desktop: "Desktop", tablet: "Tablet", mobile: "Phone" };
  const GROUP_NAMES = { spacing: "Spacing", size: "Size and shape", colour: "Colour", type: "Typography", visibility: "Visibility" };

  function createInspector(opts) {
    const CMS = opts.CMS || window.DisomCMS;
    const { engine, esc } = opts;
    const panes = opts.panes || { content: opts.contentEl, style: opts.styleEl };
    const resolveImage = opts.resolveImage || ((v) => v);
    const toast = opts.toast || (() => {});
    let device = "tablet"; // the Responsive tab's device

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

    function styleFieldHtml(f, s, dev) {
      const at = `data-style="${f.key}" data-device="${dev}"`;
      if (f.type === "toggle") return `<label class="check"><input type="checkbox" ${at}${s[f.key] === true ? " checked" : ""}> ${esc(f.label)}</label>`;
      if (f.type === "color") return (f.when ? f.when(s) : s.bg === "custom") ? `<label>${esc(f.label)}<input type="color" ${at} value="${esc(/^#[0-9a-f]{6}$/i.test(s[f.key] || "") ? s[f.key] : f.fallback || "#e9eadf")}"></label>` : "";
      return `<label>${esc(f.label)}<select ${at}><option value="">${dev === "desktop" ? "Default" : "Inherit (same as larger screens)"}</option>${f.options.map((o) => `<option value="${esc(o)}"${s[f.key] === o ? " selected" : ""}>${esc(String(o).replace(/-/g, " "))}</option>`).join("")}</select></label>`;
    }
    const styleGroups = (node, dev, groups) => {
      const s = node.style?.[dev] || {};
      return groups.map((g) => {
        const exclude = CMS.COMPONENTS[node.type]?.styleExclude || [];
        const fields = CMS.STYLE_FIELDS.filter((f) => f.group === g && !exclude.includes(f.key) && (!opts.styleFilter || opts.styleFilter(f, node)));
        const html = fields.map((f) => styleFieldHtml(f, s, dev)).join("");
        return html ? `<fieldset class="insp-group"><legend>${GROUP_NAMES[g]}</legend>${html}</fieldset>` : "";
      }).join("");
    };

    const empty = '<p class="muted">Select a section on the page or in Layers to edit it.</p>';
    const fieldsFor = (node, tab) => {
      const def = CMS.COMPONENTS[node.type];
      const props = { ...(def?.defaults || {}), ...(opts.liveProps ? opts.liveProps(node) : {}), ...(node.props || {}) };
      return (def?.fields || []).filter((f) => (f.tab || "content") === tab).map((f) => fieldHtml(f, props[f.key], `props.${f.key}`)).join("");
    };
    const put = (pane, html) => { if (panes[pane]) panes[pane].innerHTML = html; };
    const locked = (node) => (node.locked ? '<p class="hint insp-locked">This section is locked: it can be edited but not moved or deleted. Unlock it under Advanced.</p>' : "");

    function render() {
      const node = engine.selectedNode();
      if (!node) { Object.keys(panes).forEach((k) => put(k, empty)); return; }
      const def = CMS.COMPONENTS[node.type];
      put("content", `${locked(node)}${fieldsFor(node, "content") || '<p class="muted">This section has no text or images. See Layout and Style.</p>'}`);
      const layoutFields = fieldsFor(node, "layout");
      put("layout", `${layoutFields ? `<fieldset class="insp-group"><legend>${esc(def?.label || "Section")}</legend>${layoutFields}</fieldset>` : ""}${styleGroups(node, "desktop", ["spacing", "size"])}<p class="hint">Desktop values; tablet and phone can differ under Responsive.</p>`);
      put("style", `${styleGroups(node, "desktop", ["colour", "type"])}<p class="hint">Colours come from the site's theme, so they change with it. Tablet and phone can differ under Responsive.</p>`);
      renderResponsive(node);
      if (opts.advancedHtml) { put("advanced", opts.advancedHtml(node)); if (opts.contentNote) put("content", `${opts.contentNote(node) || ""}${panes.content.innerHTML}`); return; }
      const anchorOk = !node.props?.anchorId || CMS.ANCHOR_RE.test(node.props.anchorId);
      put("advanced", `<label>Section name <small>Only shown in the editor</small><input data-node-name value="${esc(node.name || "")}" placeholder="${esc(def?.label || node.type)}" maxlength="80"></label>
        <label>Link anchor <small>Lets a link jump here: page.html?p=…#${esc(node.props?.anchorId || "anchor")}</small><input data-anchor value="${esc(node.props?.anchorId || "")}" placeholder="e.g. delivery" maxlength="40"${anchorOk ? "" : ' aria-invalid="true"'}></label>
        <label class="check"><input type="checkbox" data-node-flag="hidden"${node.hidden ? " checked" : ""}> Hidden (kept in the page, not shown to visitors)</label>
        <label class="check"><input type="checkbox" data-node-flag="locked"${node.locked ? " checked" : ""}> Locked (can't be moved or deleted)</label>
        <p class="hint">Type: ${esc(def?.label || node.type)} · id <code>${esc(node.id)}</code></p>`);
    }

    function renderResponsive(node = engine.selectedNode()) {
      if (!panes.responsive || !node) return;
      const pick = `<div class="seg" role="group" aria-label="Device to adjust">${["tablet", "mobile"].map((d) => `<button type="button" class="${d === device ? "is-active" : ""}" data-style-device="${d}">${DEVICE_NAMES[d]}</button>`).join("")}</div>`;
      put("responsive", `${pick}<p class="hint">Only for ${device === "tablet" ? "tablets and phones" : "phones"}. “Inherit” keeps the larger screen's setting.</p>${styleGroups(node, device, ["visibility", "spacing", "size", "colour", "type"])}`);
    }

    function setDevice(d) { device = d === "desktop" ? device : d; renderResponsive(); }

    // ─── Inputs → engine changes ─────────────────────────────────────────────
    const onInput = (event) => {
      const node = engine.selectedNode();
      if (!node) return;
      const t = event.target;
      if (t.matches("[data-node-name]")) { engine.change(() => { const v = t.value.trim(); if (v) node.name = v; else delete node.name; }, { field: `${node.id}:name`, render: false }); return; }
      if (t.matches("[data-anchor]")) {
        const v = t.value.trim().toLowerCase();
        t.setAttribute("aria-invalid", String(Boolean(v) && !CMS.ANCHOR_RE.test(v)));
        if (!v || CMS.ANCHOR_RE.test(v)) engine.change(() => { node.props = node.props || {}; if (v) node.props.anchorId = v; else delete node.props.anchorId; }, { field: `${node.id}:anchor`, render: false });
        return;
      }
      const path = t.dataset.field;
      if (!path || t.hasAttribute("data-toggle") || t.tagName === "SELECT") return;
      const value = t.hasAttribute("data-number") ? (t.value === "" ? "" : Number(t.value)) : t.value;
      engine.change(() => { node.props = node.props || {}; setPath(node, path, value); }, { field: `${node.id}:${path}`, render: false });
    };
    const onChange = async (event) => {
      const node = engine.selectedNode();
      if (!node) return;
      const t = event.target;
      if (t.dataset.style) { engine.setStyle(node.id, t.dataset.device || "desktop", t.dataset.style, t.type === "checkbox" ? t.checked : t.value); return; }
      if (t.matches("[data-node-flag]")) { engine.change(() => { if (t.checked) node[t.dataset.nodeFlag] = true; else delete node[t.dataset.nodeFlag]; }); return; }
      if (t.matches("[data-toggle]")) { engine.change(() => setPath(node, t.dataset.field, t.checked)); return; }
      if (t.matches("select[data-field]")) { engine.change(() => { node.props = node.props || {}; setPath(node, t.dataset.field, t.value); }); return; }
      const input = t.closest("[data-upload-field]");
      if (!input?.files?.[0] || !opts.upload) return;
      const label = input.closest(".file-btn");
      label?.classList.add("is-busy");
      try { const url = await opts.upload(input.files[0]); engine.change(() => setPath(node, input.dataset.uploadField, url)); toast("Image added"); }
      catch (error) { toast(error.message, true); }
      finally { label?.classList.remove("is-busy"); input.value = ""; }
    };
    const onClick = async (event) => {
      const d = event.target.closest("[data-style-device]");
      if (d) { device = d.dataset.styleDevice; renderResponsive(); opts.onDevice?.(device); return; }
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
      if (move) { event.preventDefault(); const [path, i, dd] = move.dataset.listMove.split(":"); engine.change(() => { const list = listOf(path); const j = Number(i) + Number(dd); [list[i], list[j]] = [list[j], list[i]]; setPath(node, path, list); }); }
      if (clear) engine.change(() => setPath(node, clear.dataset.clearField, ""));
      if (media && opts.pickMedia) { const url = await opts.pickMedia(); if (url) engine.change(() => setPath(node, media.dataset.mediaField, url)); }
    };
    // List fields write the whole list once one item is first edited.
    const onFocus = (event) => {
      const path = event.target.dataset?.field;
      const node = engine.selectedNode();
      if (path && node && /^props\.\w+\.\d+\./.test(path)) engine.ensureList(node, path.split(".")[1]);
    };
    Object.values(panes).filter(Boolean).forEach((el) => {
      el.addEventListener("input", onInput);
      el.addEventListener("change", onChange);
      el.addEventListener("click", onClick);
      el.addEventListener("focusin", onFocus);
    });

    return { render, renderResponsive, setDevice, fieldHtml, get device() { return device; } };
  }

  window.DisomEditor = Object.assign(window.DisomEditor || {}, { createInspector });
})();
