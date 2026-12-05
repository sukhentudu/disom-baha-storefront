// Admin → Products: Product Variants, Inventory, Stock Adjustments, Suppliers;
// Analytics → Inventory Reports. Loaded after admin.js and uses its helpers
// (db, run, esc, toast, withBusy, money, dateTime, emptyRow, sections, state,
// sizesToText, textToSizes, downloadFile, toCsv, $ and $$).
//
// Data (see supabase/upgrade-2026-12-inventory.sql): products.stock (empty =
// not tracked), products.size_options / pot_colors, suppliers, and
// stock_adjustments written only by adjust_stock().
(() => {
  const inv = { products: [], suppliers: [], adjustments: [], threshold: 5, adjusting: null, editingSupplier: null };
  const REASONS = { received: "Received", damaged: "Damaged", sold_offline: "Sold offline", returned: "Returned", correction: "Stock count", other: "Other" };
  const level = (p) => (p.stock == null ? "untracked" : p.stock <= 0 ? "out" : p.stock <= inv.threshold ? "low" : "ok");
  const LEVEL_BADGE = { ok: '<span class="badge badge-ok">In stock</span>', low: '<span class="badge badge-warn">Low</span>', out: '<span class="badge badge-bad">Out</span>', untracked: '<span class="badge">Not tracked</span>' };

  async function loadProductsData() {
    inv.products = await run(db.from("products").select("id,name,sku,price,stock,size_options,pot_colors,is_active,status").order("name")) || [];
  }
  async function loadThreshold() {
    const rows = await run(db.from("site_settings").select("value").eq("key", "low_stock_threshold")).catch(() => []);
    const n = Number(rows?.[0]?.value);
    inv.threshold = Number.isFinite(n) && n >= 0 ? n : 5;
  }
  function lowBadge() {
    const n = inv.products.filter((p) => p.is_active !== false && ["low", "out"].includes(level(p))).length;
    const node = $("#badge-lowstock");
    if (node) { node.textContent = n || ""; node.hidden = !n; }
  }

  // ── Product Variants ──
  async function loadVariants() { await loadProductsData(); renderVariants(); }
  function renderVariants() {
    const term = $("#variants-search").value.trim().toLowerCase();
    const list = inv.products.filter((p) => !term || `${p.name} ${p.sku || ""}`.toLowerCase().includes(term));
    $("#variants-table").innerHTML = `<thead><tr><th>Plant</th><th class="num">Base price</th><th>Sizes (extra price)</th><th>Pot colours</th><th></th></tr></thead><tbody>${list.length ? list.map((p) => `<tr data-variant-row="${esc(p.id)}"><td><strong>${esc(p.name)}</strong>${p.sku ? `<span class="cell-sub">${esc(p.sku)}</span>` : ""}</td><td class="num">${money(p.price)}</td>
      <td>${(p.size_options || []).map((o) => `<span class="ws-tag ws-tag-green">${esc(o.label)}${Number(o.extra) ? ` +${money(o.extra)}` : ""}</span>`).join(" ") || '<span class="muted">One size</span>'}</td>
      <td>${(p.pot_colors || []).map((c) => esc(c)).join(", ") || '<span class="muted">—</span>'}</td><td><button class="btn btn-small" type="button" data-variant-edit="${esc(p.id)}">Edit</button></td></tr>`).join("") : emptyRow(5, "No plants match.")}</tbody>`;
  }
  function variantEditor(p) {
    $$("#variants-table .variant-editor").forEach((r) => r.remove());
    const row = $(`[data-variant-row="${CSS.escape(p.id)}"]`);
    row.insertAdjacentHTML("afterend", `<tr class="variant-editor"><td colspan="5"><form class="form-grid" data-variant-form="${esc(p.id)}">
      <label class="form-wide">Sizes, one per line as “label : extra price”<textarea name="sizes" rows="3" placeholder="4 inch nursery plant : 0&#10;6 inch fuller plant : 200">${esc(sizesToText(p.size_options))}</textarea></label>
      <label class="form-wide">Pot colours, separated by commas<input name="colours" maxlength="300" value="${esc((p.pot_colors || []).join(", "))}"></label>
      <footer class="modal-foot form-wide"><span></span><button class="btn" type="button" data-variant-cancel>Cancel</button><button class="btn btn-primary" type="submit">Save variants</button></footer></form></td></tr>`);
  }
  function setupVariants() {
    $("#variants-search").addEventListener("input", renderVariants);
    $("#variants-table").addEventListener("click", (e) => {
      const edit = e.target.closest("[data-variant-edit]");
      if (edit) variantEditor(inv.products.find((p) => p.id === edit.dataset.variantEdit));
      if (e.target.closest("[data-variant-cancel]")) e.target.closest(".variant-editor").remove();
    });
    $("#variants-table").addEventListener("submit", (e) => {
      e.preventDefault();
      const form = e.target;
      let sizes;
      try { sizes = textToSizes(form.sizes.value); } catch (error) { toast(error.message, true); return; }
      if (sizes.some((o) => !o.label || o.label.length > 60 || o.extra < 0 || o.extra > 100000)) { toast("Each size needs a name (up to 60 letters) and an extra price from ₹0 to ₹1,00,000.", true); return; }
      const colours = form.colours.value.split(",").map((c) => c.trim()).filter(Boolean);
      if (colours.some((c) => c.length > 40)) { toast("Keep each pot colour under 40 letters.", true); return; }
      withBusy($("button[type=submit]", form), async () => {
        await run(db.from("products").update({ size_options: sizes, pot_colors: colours }).eq("id", form.dataset.variantForm));
        toast("Variants saved. The plant page shows them now.");
        await loadVariants();
      });
    });
  }

  // ── Inventory ──
  async function loadInventory() {
    await Promise.all([loadProductsData(), loadThreshold(), loadSuppliersData()]);
    $("#inventory-threshold").value = String(inv.threshold);
    renderInventory();
  }
  function inventoryRows() {
    const term = $("#inventory-search").value.trim().toLowerCase();
    const filter = $("#inventory-filter").value;
    return inv.products.filter((p) => (!filter || level(p) === filter) && (!term || `${p.name} ${p.sku || ""}`.toLowerCase().includes(term)));
  }
  function renderInventory() {
    const tracked = inv.products.filter((p) => p.stock != null);
    const units = tracked.reduce((n, p) => n + Math.max(0, p.stock), 0);
    const value = tracked.reduce((n, p) => n + Math.max(0, p.stock) * (Number(p.price) || 0), 0);
    $("#inventory-stats").innerHTML = [["Plants in stock", units], ["Stock value", money(value)], ["Low stock", inv.products.filter((p) => level(p) === "low").length], ["Out of stock", inv.products.filter((p) => level(p) === "out").length]]
      .map(([label, v]) => `<div class="kpi"><div><strong>${esc(v)}</strong><span>${esc(label)}</span></div></div>`).join("");
    const rows = inventoryRows();
    $("#inventory-table").innerHTML = `<thead><tr><th>Plant</th><th class="hide-sm">SKU</th><th class="num">Stock</th><th>Status</th><th class="num hide-sm">Value</th><th></th></tr></thead><tbody>${rows.length ? rows.map((p) => `<tr><td><strong>${esc(p.name)}</strong>${p.is_active === false ? '<span class="cell-sub">Hidden from the shop</span>' : ""}</td><td class="hide-sm">${esc(p.sku || "—")}</td><td class="num">${p.stock == null ? "—" : p.stock}</td><td>${LEVEL_BADGE[level(p)]}</td><td class="num hide-sm">${p.stock == null ? "—" : money(Math.max(0, p.stock) * p.price)}</td><td><button class="btn btn-small" type="button" data-adjust="${esc(p.id)}">Adjust</button></td></tr>`).join("") : emptyRow(6, "No plants match these filters.")}</tbody>`;
    lowBadge();
  }
  function adjustForm(p) {
    inv.adjusting = p;
    const form = $("#adjust-form");
    form.innerHTML = `<h2 class="form-wide">Adjust stock: ${esc(p.name)} <span class="muted small">(now ${p.stock == null ? "not tracked" : p.stock})</span></h2>
      <label>What happened<select name="reason">${Object.entries(REASONS).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
      <label><span data-adjust-label>Plants received</span><input name="amount" type="number" min="0" max="100000" step="1" required></label>
      <label data-adjust-supplier>Supplier<select name="supplier"><option value="">—</option>${inv.suppliers.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("")}</select></label>
      <label class="form-wide">Note<input name="note" maxlength="500" placeholder="e.g. Invoice 1043, two pots cracked"></label>
      <footer class="modal-foot form-wide"><span></span><button class="btn" type="button" data-adjust-cancel>Cancel</button><button class="btn btn-primary" type="submit">Save</button></footer>`;
    form.hidden = false;
    syncAdjustForm();
    form.scrollIntoView({ behavior: "smooth", block: "nearest" });
    form.amount.focus();
  }
  // Received / returned add; damaged / sold offline remove; a stock count sets
  // the new total; Other takes a signed number.
  const ADJUST_LABEL = { received: "Plants received", returned: "Plants returned to stock", damaged: "Plants damaged", sold_offline: "Plants sold", correction: "Plants counted (new total)", other: "Change (+ add, − remove)" };
  function syncAdjustForm() {
    const form = $("#adjust-form");
    const reason = form.reason.value;
    $("[data-adjust-label]", form).textContent = ADJUST_LABEL[reason];
    form.amount.min = reason === "other" ? "-100000" : "0";
    $("[data-adjust-supplier]", form).hidden = reason !== "received";
  }
  function changeFor(reason, amount, current) {
    if (reason === "correction") return amount - (current ?? 0);
    if (reason === "damaged" || reason === "sold_offline") return -amount;
    return amount;
  }
  function setupInventory() {
    $("#inventory-search").addEventListener("input", renderInventory);
    $("#inventory-filter").addEventListener("change", renderInventory);
    $("#inventory-threshold").addEventListener("change", (e) => {
      const n = Math.max(0, Math.min(1000, Math.round(Number(e.target.value) || 0)));
      inv.threshold = n;
      run(db.from("site_settings").upsert([{ key: "low_stock_threshold", value: String(n) }])).then(() => toast(`Low stock now means ${n} or fewer.`)).catch((error) => toast(error.message, true));
      renderInventory();
    });
    $("#inventory-table").addEventListener("click", (e) => { const b = e.target.closest("[data-adjust]"); if (b) adjustForm(inv.products.find((p) => p.id === b.dataset.adjust)); });
    $("#adjust-form").addEventListener("change", (e) => { if (e.target.name === "reason") syncAdjustForm(); });
    $("#adjust-form").addEventListener("click", (e) => { if (e.target.closest("[data-adjust-cancel]")) $("#adjust-form").hidden = true; });
    $("#adjust-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const p = inv.adjusting;
      const amount = Math.round(Number(form.amount.value));
      const change = changeFor(form.reason.value, amount, p.stock);
      if (!Number.isFinite(change) || change === 0) { toast(form.reason.value === "correction" ? "That is already the stock. Nothing to change." : "Enter how many plants.", true); return; }
      withBusy($("button[type=submit]", form), async () => {
        const after = await run(db.rpc("adjust_stock", { p_product: p.id, p_change: change, p_reason: form.reason.value, p_note: form.note.value.trim(), p_supplier: form.supplier?.value || null }));
        form.hidden = true;
        toast(`${p.name}: stock is now ${after}.`);
        await loadProductsData();
        renderInventory();
      });
    });
    $("#inventory-export").addEventListener("click", () => {
      const rows = [["Plant", "SKU", "Stock", "Status", "Base price", "Stock value"]];
      inventoryRows().forEach((p) => rows.push([p.name, p.sku || "", p.stock ?? "", level(p), p.price, p.stock == null ? "" : Math.max(0, p.stock) * p.price]));
      downloadFile(`disom-baha-inventory-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows), "text/csv");
    });
  }

  // ── Stock Adjustments ──
  async function loadAdjustments() {
    const [rows] = await Promise.all([run(db.from("stock_adjustments").select("*").order("created_at", { ascending: false }).limit(2000)), loadProductsData(), loadSuppliersData()]);
    inv.adjustments = rows || [];
    renderAdjustments();
  }
  const productName = (id) => inv.products.find((p) => p.id === id)?.name || id;
  function adjustmentRows() {
    const term = $("#adjustments-search").value.trim().toLowerCase();
    const reason = $("#adjustments-reason").value;
    return inv.adjustments.filter((a) => (!reason || a.reason === reason) && (!term || `${productName(a.product_id)} ${a.note}`.toLowerCase().includes(term)));
  }
  function renderAdjustments() {
    const rows = adjustmentRows();
    $("#adjustments-table").innerHTML = `<thead><tr><th>When</th><th>Plant</th><th>Reason</th><th class="num">Change</th><th class="num">Stock after</th><th class="hide-sm">Note</th><th class="hide-sm">By</th></tr></thead><tbody>${rows.length ? rows.map((a) => `<tr><td>${dateTime(a.created_at)}</td><td><strong>${esc(productName(a.product_id))}</strong></td><td>${esc(REASONS[a.reason] || a.reason)}${a.supplier_id ? `<span class="cell-sub">${esc(inv.suppliers.find((s) => s.id === a.supplier_id)?.name || "")}</span>` : ""}</td><td class="num">${a.change > 0 ? "+" : ""}${a.change}</td><td class="num">${a.stock_after}</td><td class="hide-sm">${esc(a.note || "")}</td><td class="hide-sm">${esc(a.created_by || "")}</td></tr>`).join("") : emptyRow(7, inv.adjustments.length ? "No changes match." : "No stock changes yet. Use Adjust in Inventory.")}</tbody>`;
  }
  function setupAdjustments() {
    $("#adjustments-reason").insertAdjacentHTML("beforeend", Object.entries(REASONS).map(([k, l]) => `<option value="${k}">${l}</option>`).join(""));
    $("#adjustments-search").addEventListener("input", renderAdjustments);
    $("#adjustments-reason").addEventListener("change", renderAdjustments);
    $("#adjustments-export").addEventListener("click", () => {
      const rows = [["When", "Plant", "Reason", "Change", "Stock after", "Supplier", "Note", "By"]];
      adjustmentRows().forEach((a) => rows.push([a.created_at, productName(a.product_id), REASONS[a.reason] || a.reason, a.change, a.stock_after, inv.suppliers.find((s) => s.id === a.supplier_id)?.name || "", a.note, a.created_by]));
      downloadFile(`disom-baha-stock-changes-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows), "text/csv");
    });
  }

  // ── Suppliers ──
  async function loadSuppliersData() { inv.suppliers = await run(db.from("suppliers").select("*").order("name")) || []; }
  async function loadSuppliers() {
    const [, adjustments] = await Promise.all([loadSuppliersData(), run(db.from("stock_adjustments").select("supplier_id,change,created_at").not("supplier_id", "is", null)).catch(() => [])]);
    inv.supplierStats = adjustments || [];
    renderSuppliers();
  }
  function renderSuppliers() {
    const stats = (id) => (inv.supplierStats || []).filter((a) => a.supplier_id === id);
    $("#suppliers-table").innerHTML = `<thead><tr><th>Supplier</th><th>Contact</th><th class="num">Plants received</th><th class="hide-sm">Last delivery</th><th></th></tr></thead><tbody>${inv.suppliers.length ? inv.suppliers.map((s) => {
      const got = stats(s.id);
      const last = got.map((a) => a.created_at).sort().pop();
      return `<tr><td><strong>${esc(s.name)}</strong>${s.notes ? `<span class="cell-sub">${esc(s.notes)}</span>` : ""}</td><td>${esc(s.contact_name || "")}${s.phone ? `<span class="cell-sub">${esc(s.phone)}</span>` : ""}${s.email ? `<span class="cell-sub">${esc(s.email)}</span>` : ""}</td><td class="num">${got.reduce((n, a) => n + a.change, 0)}</td><td class="hide-sm">${last ? dateTime(last) : "—"}</td><td><button class="btn btn-small" type="button" data-supplier-edit="${esc(s.id)}">Edit</button></td></tr>`;
    }).join("") : emptyRow(5, "No suppliers yet. Click Add supplier.")}</tbody>`;
  }
  function supplierForm(s) {
    inv.editingSupplier = s || null;
    const f = $("#supplier-form");
    const v = s || {};
    f.innerHTML = `<h2 class="form-wide">${s ? "Edit supplier" : "New supplier"}</h2>
      <label>Name<input name="name" required maxlength="120" value="${esc(v.name || "")}"></label>
      <label>Contact person<input name="contact_name" maxlength="120" value="${esc(v.contact_name || "")}"></label>
      <label>Phone<input name="phone" maxlength="40" value="${esc(v.phone || "")}"></label>
      <label>Email<input name="email" type="email" maxlength="160" value="${esc(v.email || "")}"></label>
      <label class="form-wide">Notes<textarea name="notes" rows="2" maxlength="1000" placeholder="What they grow, delivery days, payment terms">${esc(v.notes || "")}</textarea></label>
      <footer class="modal-foot form-wide">${s ? '<button class="btn btn-danger" type="button" data-supplier-delete>Delete</button>' : ""}<span></span><button class="btn" type="button" data-supplier-cancel>Cancel</button><button class="btn btn-primary" type="submit">Save supplier</button></footer>`;
    f.hidden = false;
    f.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  function setupSuppliers() {
    $("#suppliers-add").addEventListener("click", () => supplierForm(null));
    $("#suppliers-table").addEventListener("click", (e) => { const b = e.target.closest("[data-supplier-edit]"); if (b) supplierForm(inv.suppliers.find((s) => s.id === b.dataset.supplierEdit)); });
    $("#supplier-form").addEventListener("click", (e) => {
      if (e.target.closest("[data-supplier-cancel]")) $("#supplier-form").hidden = true;
      if (e.target.closest("[data-supplier-delete]") && window.confirm("Delete this supplier? Past stock changes stay, without the supplier's name.")) {
        withBusy(e.target, async () => { await run(db.from("suppliers").delete().eq("id", inv.editingSupplier.id)); $("#supplier-form").hidden = true; toast("Supplier deleted"); await loadSuppliers(); });
      }
    });
    $("#supplier-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const values = { name: f.name.value.trim(), contact_name: f.contact_name.value.trim(), phone: f.phone.value.trim(), email: f.email.value.trim(), notes: f.notes.value.trim() };
      if (!values.name) { toast("Give the supplier a name.", true); return; }
      withBusy($("button[type=submit]", f), async () => {
        if (inv.editingSupplier) await run(db.from("suppliers").update(values).eq("id", inv.editingSupplier.id));
        else await run(db.from("suppliers").insert(values));
        f.hidden = true;
        toast("Supplier saved");
        await loadSuppliers();
      });
    });
  }

  // ── Inventory Reports ──
  async function loadInventoryReports() {
    const days = Number($("#invrep-days").value);
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const [orders, adjustments] = await Promise.all([
      run(db.from("orders").select("items,status,payment_status,created_at").gte("created_at", since).in("status", ["confirmed", "paid", "shipped", "delivered"])),
      run(db.from("stock_adjustments").select("product_id,change,reason,created_at").gte("created_at", since)),
      loadProductsData(), loadThreshold()
    ]);
    const sold = new Map();
    let revenue = 0;
    (orders || []).forEach((o) => (o.items || []).forEach((l) => {
      const s = sold.get(l.product_id) || { units: 0, value: 0 };
      s.units += Number(l.quantity) || 0; s.value += Number(l.line_total) || 0; revenue += Number(l.line_total) || 0;
      sold.set(l.product_id, s);
    }));
    const tracked = inv.products.filter((p) => p.stock != null);
    const value = tracked.reduce((n, p) => n + Math.max(0, p.stock) * (Number(p.price) || 0), 0);
    const units = [...sold.values()].reduce((n, s) => n + s.units, 0);
    $("#invrep-stats").innerHTML = [["Plants sold", units], ["Sales from plants", money(revenue)], ["Stock value now", money(value)], ["Low or out of stock", inv.products.filter((p) => ["low", "out"].includes(level(p))).length]]
      .map(([label, v]) => `<div class="kpi"><div><strong>${esc(v)}</strong><span>${esc(label)}</span></div></div>`).join("");
    const top = [...sold.entries()].sort((a, b) => b[1].units - a[1].units).slice(0, 10);
    $("#invrep-top").innerHTML = `<thead><tr><th>Plant</th><th class="num">Sold</th><th class="num">Sales</th><th class="num">Stock left</th></tr></thead><tbody>${top.length ? top.map(([id, s]) => { const p = inv.products.find((x) => x.id === id); return `<tr><td>${esc(p?.name || id)}</td><td class="num">${s.units}</td><td class="num">${money(s.value)}</td><td class="num">${p?.stock ?? "—"}</td></tr>`; }).join("") : emptyRow(4, "No sales in this period.")}</tbody>`;
    const slow = inv.products.filter((p) => p.is_active !== false && !sold.has(p.id));
    $("#invrep-slow").innerHTML = `<thead><tr><th>Plant</th><th class="num">Stock</th></tr></thead><tbody>${slow.length ? slow.slice(0, 50).map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${p.stock ?? "—"}</td></tr>`).join("") : emptyRow(2, "Every plant sold at least once.")}</tbody>`;
    const byReason = new Map();
    (adjustments || []).forEach((a) => { const r = byReason.get(a.reason) || { count: 0, units: 0 }; r.count += 1; r.units += a.change; byReason.set(a.reason, r); });
    $("#invrep-reasons").innerHTML = `<thead><tr><th>Reason</th><th class="num">Changes</th><th class="num">Plants (+ in, − out)</th></tr></thead><tbody>${byReason.size ? [...byReason.entries()].map(([k, r]) => `<tr><td>${esc(REASONS[k] || k)}</td><td class="num">${r.count}</td><td class="num">${r.units > 0 ? "+" : ""}${r.units}</td></tr>`).join("") : emptyRow(3, "No stock changes in this period.")}</tbody>`;
  }

  Object.assign(sections, { variants: loadVariants, inventory: loadInventory, adjustments: loadAdjustments, suppliers: loadSuppliers, "inventory-reports": loadInventoryReports });
  setupVariants();
  setupInventory();
  setupAdjustments();
  setupSuppliers();
  $("#invrep-days").addEventListener("change", () => loadInventoryReports().catch((error) => toast(error.message, true)));
})();
