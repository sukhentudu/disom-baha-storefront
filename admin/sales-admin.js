// Admin: Shipping & Delivery (zones), Discounts & Coupons, Gift Cards,
// Referral Programme and Abandoned Carts. Prices are worked out in the
// database (quote_order / place_order, supabase/upgrade-2026-12-checkout-extras.sql);
// these screens only manage the rules. Uses admin.js helpers.
(() => {
  const st = { zones: [], coupons: [], redemptions: [], customers: [], orders: [] };
  const inr = (n) => money(n);
  const csvList = (text) => String(text || "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

  // ─── Shipping & Delivery ───────────────────────────────────────────────────
  async function loadZones() {
    st.zones = await run(db.from("shipping_zones").select("*").order("sort_order").order("created_at")) || [];
    $("#zones-table").innerHTML = `<thead><tr><th>Zone</th><th>Where</th><th class="num">Charge</th><th class="hide-sm">Free over</th><th class="hide-sm">Delivery time</th><th>Status</th><th></th></tr></thead><tbody>${st.zones.length ? st.zones.map((z) => `<tr><td><strong>${esc(z.name)}</strong></td><td>${z.pin_prefixes?.length ? `PIN ${esc(z.pin_prefixes.join(", "))}` : ""}${z.pin_prefixes?.length && z.states?.length ? "<br>" : ""}${z.states?.length ? esc(z.states.join(", ")) : ""}${!z.pin_prefixes?.length && !z.states?.length ? "Rest of India" : ""}</td><td class="num">${z.fee ? inr(z.fee) : "Free"}</td><td class="hide-sm">${z.free_over != null ? inr(z.free_over) : "—"}</td><td class="hide-sm">${esc(z.days || "—")}</td><td>${z.is_active ? '<span class="badge badge-ok">On</span>' : '<span class="badge">Off</span>'}</td><td><button class="btn btn-small" type="button" data-zone-edit="${esc(z.id)}">Edit</button></td></tr>`).join("") : emptyRow(7, "No zones: delivery is free everywhere.")}</tbody>`;
  }
  function zoneForm(z) {
    const f = $("#zone-form");
    const v = z || { name: "", states: [], pin_prefixes: [], fee: 0, free_over: null, days: "", is_active: true, sort_order: st.zones.length + 1 };
    f.dataset.id = z?.id || "";
    f.innerHTML = `<h2 class="form-wide">${z ? "Edit zone" : "New zone"}</h2>
      <label>Name<input name="name" required maxlength="80" value="${esc(v.name)}" placeholder="e.g. Jharkhand"></label>
      <label>Delivery charge (₹)<input name="fee" type="number" min="0" max="100000" step="1" value="${v.fee}"></label>
      <label>Free delivery over (₹)<input name="free_over" type="number" min="0" step="1" value="${v.free_over ?? ""}" placeholder="Leave empty for never"></label>
      <label>Delivery time<input name="days" maxlength="60" value="${esc(v.days)}" placeholder="e.g. 3–5 days"></label>
      <label class="form-wide">States (comma separated)<input name="states" maxlength="1200" value="${esc((v.states || []).join(", "))}" placeholder="e.g. Jharkhand, Bihar"></label>
      <label class="form-wide">PIN code starts with (comma separated)<input name="pins" maxlength="1500" value="${esc((v.pin_prefixes || []).join(", "))}" placeholder="e.g. 834, 8340"></label>
      <p class="hint form-wide">Leave both empty for “rest of India”. A PIN match beats a state match.</p>
      <label>Order in list<input name="sort_order" type="number" min="0" max="1000" value="${v.sort_order}"></label>
      <label class="check"><input type="checkbox" name="is_active"${v.is_active ? " checked" : ""}> Zone is on</label>
      <footer class="modal-foot form-wide">${z ? '<button class="btn btn-danger" type="button" data-zone-delete>Delete</button>' : ""}<span></span><button class="btn" type="button" data-zone-cancel>Cancel</button><button class="btn btn-primary" type="submit">Save zone</button></footer>`;
    f.hidden = false;
    f.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  function setupZones() {
    $("#zone-add").addEventListener("click", () => zoneForm(null));
    $("#zones-table").addEventListener("click", (e) => { const b = e.target.closest("[data-zone-edit]"); if (b) zoneForm(st.zones.find((z) => z.id === b.dataset.zoneEdit)); });
    $("#zone-form").addEventListener("click", (e) => {
      if (e.target.closest("[data-zone-cancel]")) $("#zone-form").hidden = true;
      if (e.target.closest("[data-zone-delete]") && window.confirm("Delete this zone?")) withBusy(e.target, async () => { await run(db.from("shipping_zones").delete().eq("id", $("#zone-form").dataset.id)); $("#zone-form").hidden = true; toast("Zone deleted"); await loadZones(); });
    });
    $("#zone-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const pins = csvList(f.pins.value);
      if (pins.some((p) => !/^[0-9]{1,6}$/.test(p))) { toast("PIN prefixes are 1 to 6 digits, e.g. 834.", true); return; }
      const values = { name: f.name.value.trim(), fee: Math.max(0, Math.round(Number(f.fee.value) || 0)), free_over: f.free_over.value === "" ? null : Math.max(0, Math.round(Number(f.free_over.value))), days: f.days.value.trim(), states: csvList(f.states.value).slice(0, 40), pin_prefixes: pins.slice(0, 200), sort_order: Math.round(Number(f.sort_order.value) || 0), is_active: f.is_active.checked };
      withBusy($("button[type=submit]", f), async () => {
        if (f.dataset.id) await run(db.from("shipping_zones").update(values).eq("id", f.dataset.id));
        else await run(db.from("shipping_zones").insert(values));
        f.hidden = true;
        toast("Zone saved. Checkout uses it now.");
        await loadZones();
      });
    });
    $("#zone-test").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
      const total = Math.max(0, Math.round(Number($("#zone-test-total").value) || 500));
      const product = (await run(db.from("products").select("id,price,size_options").eq("is_active", true).limit(1)))?.[0];
      if (!product) { $("#zone-test-result").textContent = "Add a plant first."; return; }
      const label = product.size_options?.[0]?.label || "";
      const unit = product.price + (Number(product.size_options?.[0]?.extra) || 0);
      const q = await run(db.rpc("quote_order", { p_items: [{ id: product.id, size: label, quantity: Math.max(1, Math.round(total / Math.max(1, unit))) }], p_state: $("#zone-test-state").value, p_pincode: $("#zone-test-pin").value, p_coupon: "" }));
      $("#zone-test-result").textContent = `${q.zone ? `Zone: ${q.zone}. ` : "No zone matches. "}Delivery: ${q.shipping ? inr(q.shipping) : "free"}${q.days ? `, ${q.days}` : ""} (for plants worth ${inr(q.items_total)}).`;
    }));
  }

  // ─── Coupons, gift cards, referrals (one table, three screens) ─────────────
  const KIND_LABEL = { percent: "% off", fixed: "₹ off", free_shipping: "Free delivery", gift_card: "Gift card" };
  const screenOf = (c) => (c.kind === "gift_card" ? "gift" : c.owner_phone ? "referral" : "coupon");
  async function loadCoupons() {
    const [coupons, redemptions] = await Promise.all([
      run(db.from("coupons").select("*").order("created_at", { ascending: false })),
      run(db.from("coupon_redemptions").select("code,amount,created_at").order("created_at", { ascending: false }).limit(5000)).catch(() => [])
    ]);
    st.coupons = coupons || [];
    st.redemptions = redemptions || [];
    renderCouponTables();
  }
  const status = (c) => {
    const now = Date.now();
    if (!c.is_active) return '<span class="badge">Off</span>';
    if (c.ends_at && new Date(c.ends_at) < now) return '<span class="badge">Expired</span>';
    if (c.starts_at && new Date(c.starts_at) > now) return '<span class="badge badge-confirmed">Starts later</span>';
    if (c.max_uses && c.uses >= c.max_uses) return '<span class="badge">Used up</span>';
    if (c.kind === "gift_card" && c.value <= 0) return '<span class="badge">Spent</span>';
    return '<span class="badge badge-ok">Active</span>';
  };
  const given = (code) => st.redemptions.filter((r) => r.code === code).reduce((n, r) => n + r.amount, 0);
  function renderCouponTables() {
    const rows = (list, cols) => list.length ? list.map(cols).join("") : "";
    const coupons = st.coupons.filter((c) => screenOf(c) === "coupon");
    $("#coupons-table").innerHTML = `<thead><tr><th>Code</th><th>Discount</th><th class="hide-sm">Rules</th><th class="num">Used</th><th class="num">Given</th><th>Status</th><th></th></tr></thead><tbody>${rows(coupons, (c) => `<tr><td><code>${esc(c.code)}</code>${c.note ? `<span class="cell-sub">${esc(c.note)}</span>` : ""}</td><td>${c.kind === "percent" ? `${c.value}% off` : c.kind === "fixed" ? `${inr(c.value)} off` : "Free delivery"}</td><td class="hide-sm">${[c.min_order ? `over ${inr(c.min_order)}` : "", c.max_uses ? `${c.max_uses} uses` : "", c.ends_at ? `until ${dateTime(c.ends_at)}` : ""].filter(Boolean).join(" · ") || "—"}</td><td class="num">${c.uses}</td><td class="num">${inr(given(c.code))}</td><td>${status(c)}</td><td><button class="btn btn-small" type="button" data-coupon-edit="${esc(c.code)}">Edit</button></td></tr>`) || emptyRow(7, "No coupons yet.")}</tbody>`;
    const gifts = st.coupons.filter((c) => screenOf(c) === "gift");
    $("#gifts-table").innerHTML = `<thead><tr><th>Code</th><th>For</th><th class="num">Balance</th><th class="num">Spent</th><th>Status</th><th></th></tr></thead><tbody>${rows(gifts, (c) => `<tr><td><code>${esc(c.code)}</code></td><td>${esc(c.note || "—")}</td><td class="num">${inr(c.value)}</td><td class="num">${inr(given(c.code))}</td><td>${status(c)}</td><td><button class="btn btn-small" type="button" data-coupon-edit="${esc(c.code)}">Edit</button></td></tr>`) || emptyRow(6, "No gift cards yet.")}</tbody>`;
    const refs = st.coupons.filter((c) => screenOf(c) === "referral");
    $("#referrals-table").innerHTML = `<thead><tr><th>Code</th><th>Customer</th><th>Friends get</th><th class="num">Orders brought</th><th class="num">Discount given</th><th>Status</th><th></th></tr></thead><tbody>${rows(refs, (c) => `<tr><td><code>${esc(c.code)}</code></td><td>${esc(c.owner_name)}<span class="cell-sub">${esc(c.owner_phone)}</span></td><td>${c.kind === "percent" ? `${c.value}% off` : c.kind === "fixed" ? `${inr(c.value)} off` : "Free delivery"}</td><td class="num">${c.uses}</td><td class="num">${inr(given(c.code))}</td><td>${status(c)}</td><td><button class="btn btn-small" type="button" data-coupon-edit="${esc(c.code)}">Edit</button></td></tr>`) || emptyRow(7, "No referral codes yet.")}</tbody>`;
  }
  const FORM = { coupon: "#coupon-form", gift_card: "#gift-form", referral: "#referral-form" };
  const randomCode = (prefix) => `${prefix}-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("").replace(/(.{4})(.{4})/, "$1-$2")}`;
  const localInput = (iso) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "");
  async function couponForm(type, c) {
    if (type === "referral" && !st.customers.length) st.customers = await run(db.from("customer_summary").select("name,phone").order("total_spent", { ascending: false }).limit(500)).catch(() => []) || [];
    const f = $(FORM[type]);
    const v = c || { code: type === "gift_card" ? randomCode("GIFT") : "", kind: type === "gift_card" ? "gift_card" : "percent", value: type === "gift_card" ? 500 : 10, min_order: 0, max_uses: null, is_active: true, note: "", owner_name: "", owner_phone: "" };
    f.dataset.code = c?.code || "";
    f.dataset.type = type;
    const kindSelect = type === "gift_card" ? "" : `<label>Discount<select name="kind">${["percent", "fixed", "free_shipping"].map((k) => `<option value="${k}"${v.kind === k ? " selected" : ""}>${KIND_LABEL[k]}</option>`).join("")}</select></label>`;
    f.innerHTML = `<h2 class="form-wide">${c ? `Edit ${esc(c.code)}` : type === "gift_card" ? "New gift card" : type === "referral" ? "New referral code" : "New coupon"}</h2>
      <label>Code<input name="code" required maxlength="30" value="${esc(v.code)}"${c ? " readonly" : ""} pattern="[A-Za-z0-9-]{3,30}" placeholder="e.g. MONSOON10"></label>
      ${kindSelect}
      <label>${type === "gift_card" ? "Balance (₹)" : "Amount (% or ₹)"}<input name="value" type="number" min="0" step="1" value="${v.value}"></label>
      ${type === "gift_card" ? "" : `<label>Minimum order (₹)<input name="min_order" type="number" min="0" step="1" value="${v.min_order}"></label><label>Use limit<input name="max_uses" type="number" min="1" step="1" value="${v.max_uses ?? ""}" placeholder="No limit"></label>`}
      <label>Starts<input name="starts_at" type="datetime-local" value="${localInput(v.starts_at)}"></label>
      <label>Ends<input name="ends_at" type="datetime-local" value="${localInput(v.ends_at)}"></label>
      ${type === "referral" ? `<label>Customer<input name="owner_name" list="ref-customers" required maxlength="120" value="${esc(v.owner_name)}"></label><label>Customer's phone<input name="owner_phone" required maxlength="30" value="${esc(v.owner_phone)}"></label><datalist id="ref-customers">${st.customers.map((x) => `<option value="${esc(x.name)}">${esc(x.phone)}</option>`).join("")}</datalist>` : ""}
      <label class="form-wide">${type === "gift_card" ? "Who it's for / note" : "Note"}<input name="note" maxlength="300" value="${esc(v.note)}"></label>
      <label class="check"><input type="checkbox" name="is_active"${v.is_active ? " checked" : ""}> On</label>
      <footer class="modal-foot form-wide">${c ? '<button class="btn btn-danger" type="button" data-coupon-delete>Delete</button>' : ""}<span></span><button class="btn" type="button" data-coupon-cancel>Cancel</button><button class="btn btn-primary" type="submit">Save</button></footer>`;
    f.hidden = false;
    if (type === "referral") f.owner_name.addEventListener("change", () => { const m = st.customers.find((x) => x.name === f.owner_name.value); if (m && !f.owner_phone.value) f.owner_phone.value = m.phone; if (!f.code.value && f.owner_name.value) f.code.value = `${f.owner_name.value.toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 10)}-FRIEND`; });
    f.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  function setupCoupons() {
    document.addEventListener("click", (e) => {
      const add = e.target.closest("[data-coupon-add]");
      if (add) couponForm(add.dataset.couponAdd, null).catch((error) => toast(error.message, true));
      const edit = e.target.closest("[data-coupon-edit]");
      if (edit) { const c = st.coupons.find((x) => x.code === edit.dataset.couponEdit); couponForm(screenOf(c) === "gift" ? "gift_card" : screenOf(c), c).catch((error) => toast(error.message, true)); }
      const form = e.target.closest("#coupon-form, #gift-form, #referral-form");
      if (form && e.target.closest("[data-coupon-cancel]")) form.hidden = true;
      if (form && e.target.closest("[data-coupon-delete]") && window.confirm("Delete this code? Orders that used it keep their discount.")) withBusy(e.target, async () => { await run(db.from("coupons").delete().eq("code", form.dataset.code)); form.hidden = true; toast("Code deleted"); await loadCoupons(); });
    });
    ["#coupon-form", "#gift-form", "#referral-form"].forEach((sel) => $(sel).addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const type = f.dataset.type;
      const code = f.code.value.trim().toUpperCase();
      if (!/^[A-Z0-9-]{3,30}$/.test(code)) { toast("A code is 3–30 letters, numbers or dashes.", true); return; }
      const kind = type === "gift_card" ? "gift_card" : f.kind.value;
      const value = Math.max(0, Math.round(Number(f.value.value) || 0));
      if (kind === "percent" && (value < 1 || value > 90)) { toast("A percent discount is between 1 and 90.", true); return; }
      if ((kind === "fixed" || kind === "gift_card") && value < 1) { toast("Enter an amount in ₹.", true); return; }
      const when = (v) => (v ? new Date(v).toISOString() : null);
      const values = { kind, value: kind === "free_shipping" ? 0 : value, min_order: f.min_order ? Math.max(0, Math.round(Number(f.min_order.value) || 0)) : 0, max_uses: f.max_uses?.value ? Math.max(1, Math.round(Number(f.max_uses.value))) : null, starts_at: when(f.starts_at.value), ends_at: when(f.ends_at.value), is_active: f.is_active.checked, note: f.note.value.trim(), owner_name: f.owner_name?.value.trim() || "", owner_phone: f.owner_phone?.value.trim() || "" };
      if (values.starts_at && values.ends_at && values.ends_at <= values.starts_at) { toast("The end must be after the start.", true); return; }
      withBusy($("button[type=submit]", f), async () => {
        if (f.dataset.code) await run(db.from("coupons").update(values).eq("code", f.dataset.code));
        else await run(db.from("coupons").insert({ code, ...values }));
        f.hidden = true;
        toast(`${code} saved. It works at checkout now.`);
        await loadCoupons();
      });
    }));
  }

  // ─── Abandoned Carts ───────────────────────────────────────────────────────
  async function loadAbandoned() {
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const orders = await run(db.from("orders").select("id,reference,customer_name,phone,email,items,subtotal,status,payment_status,payment_preference,created_at,reserved_until,admin_note").gte("created_at", since).order("created_at", { ascending: false }).limit(2000)) || [];
    const now = Date.now();
    const list = orders.filter((o) => (["pending", "failed"].includes(o.payment_status) && now - new Date(o.created_at) > 30 * 60000)
      || (o.payment_status === "unpaid" && o.status === "new" && o.reserved_until && new Date(o.reserved_until) < now));
    const value = list.reduce((n, o) => n + o.subtotal, 0);
    $("#abandoned-stats").innerHTML = [["Abandoned in 30 days", list.length], ["Value", inr(value)], ["Unpaid online checkouts", list.filter((o) => o.payment_status !== "unpaid").length], ["Unconfirmed WhatsApp requests", list.filter((o) => o.payment_status === "unpaid").length]]
      .map(([l, v]) => `<div class="kpi"><div><strong>${esc(v)}</strong><span>${esc(l)}</span></div></div>`).join("");
    $("#abandoned-table").innerHTML = `<thead><tr><th>When</th><th>Customer</th><th>Plants</th><th class="num">Value</th><th>Type</th><th>Follow up</th></tr></thead><tbody>${list.length ? list.map((o) => {
      const plants = (o.items || []).map((l) => `${l.quantity} × ${l.name}`).join(", ");
      const msg = `Hi ${o.customer_name}, this is Disom Baha. We noticed your order ${o.reference} (${plants}) wasn't completed. Would you like us to keep these plants for you?`;
      return `<tr><td>${dateTime(o.created_at)}</td><td>${esc(o.customer_name)}<span class="cell-sub">${esc(o.phone)}</span></td><td>${esc(plants)}</td><td class="num">${inr(o.subtotal)}</td><td>${o.payment_status === "unpaid" ? "WhatsApp request" : o.payment_status === "failed" ? "Payment failed" : "Checkout not finished"}</td><td class="row-actions"><a class="btn btn-small" href="${esc(whatsappLink(o.phone, msg))}" target="_blank" rel="noopener noreferrer">WhatsApp</a>${o.email ? `<button class="btn btn-small" type="button" data-abandoned-email="${esc(o.id)}">${/Reminder emailed/.test(o.admin_note || "") ? "Email again" : "Email reminder"}</button>` : ""}</td></tr>`;
    }).join("") : emptyRow(6, "No abandoned carts in the last 30 days.")}</tbody>`;
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-abandoned-email]");
    if (b) withBusy(b, async () => { await window.disomShop("abandoned-email", { order_id: b.dataset.abandonedEmail }); toast("Reminder emailed from your Gmail."); await loadAbandoned(); });
  });
  Object.assign(sections, { shipping: loadZones, coupons: loadCoupons, "gift-cards": loadCoupons, referrals: loadCoupons, "abandoned-carts": loadAbandoned });
  setupZones();
  setupCoupons();
})();
