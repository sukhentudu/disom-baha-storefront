// Orders → print packing slips and address labels for the ticked orders (or,
// with none ticked, every order shown that is ready to pack). Printing uses a
// hidden #print-area in this page, so no new window or inline styles (CSP).
(() => {
  state.picked = new Set();
  const READY = ["confirmed", "paid"];

  document.addEventListener("change", (event) => {
    const box = event.target;
    if (box.matches?.("#orders-table [data-pick]")) {
      if (box.checked) state.picked.add(box.dataset.pick); else state.picked.delete(box.dataset.pick);
    } else if (box.id === "orders-pick-all") {
      $$("#orders-table [data-pick]").forEach((b) => { b.checked = box.checked; if (box.checked) state.picked.add(b.dataset.pick); else state.picked.delete(b.dataset.pick); });
    }
  });

  function chosenOrders() {
    // In table order: ticked orders on this page first, then ones ticked on other pages.
    const shown = filteredOrders();
    const elsewhere = [...state.picked].filter((id) => !shown.some((o) => o.id === id)).map((id) => knownOrder(id)).filter(Boolean);
    const picked = [...shown.filter((o) => state.picked.has(o.id)), ...elsewhere];
    if (picked.length) return picked;
    return filteredOrders().filter((o) => READY.includes(o.status));
  }

  async function shopFrom() {
    let rows = [];
    try { rows = await run(db.from("site_settings").select("key,value").in("key", ["contact_address", "contact_phone", "whatsapp_number"])); } catch { /* Print without it. */ }
    const s = Object.fromEntries((rows || []).map((r) => [r.key, r.value]));
    const wa = String(s.whatsapp_number || "").replace(/\D/g, "");
    return { address: String(s.contact_address || "").trim(), phone: String(s.contact_phone || "").trim() || (wa ? `+${wa}` : "") };
  }

  const addressBlock = (o) => `<strong>${esc(o.customer_name)}</strong><br>${esc(o.address)}<br>${esc(o.city)}, ${esc(o.state)} ${esc(o.pincode)}<br>Phone: ${esc(o.phone)}`;
  const paidLine = (o) => (o.payment_status === "paid" ? "Paid online" : o.payment_status === "refunded" ? "Refunded" : `Payment: ${esc(o.payment_preference || "arranged on WhatsApp")}`);

  function slip(o, from) {
    const lines = o.items.map((l) => `<tr><td class="tick">☐</td><td>${l.quantity}</td><td>${esc(l.name)}<span>${esc(l.size || "")}${l.color ? ` · ${esc(l.color)}` : ""}</span></td><td class="num">${money(l.line_total)}</td></tr>`).join("");
    return `<section class="print-slip">
      <header><div><h1>Disom Baha</h1><p>${esc(from.address)}${from.phone ? `<br>${esc(from.phone)}` : ""}</p></div><div class="ref"><strong>${esc(o.reference)}</strong><br>${dateTime(o.created_at)}<br>${paidLine(o)}</div></header>
      <h2>Packing slip</h2>
      <div class="ship"><h3>Deliver to</h3><p>${addressBlock(o)}</p></div>
      <table><thead><tr><th>Packed</th><th>Qty</th><th>Plant</th><th class="num">Amount</th></tr></thead><tbody>${lines}</tbody>
      <tfoot>${o.shipping_fee ? `<tr><td colspan="3">Delivery</td><td class="num">${money(o.shipping_fee)}</td></tr>` : ""}${o.discount ? `<tr><td colspan="3">Discount${o.coupon_code ? ` (${esc(o.coupon_code)})` : ""}</td><td class="num">−${money(o.discount)}</td></tr>` : ""}<tr><td colspan="3"><strong>Total</strong></td><td class="num"><strong>${money(o.subtotal)}</strong></td></tr></tfoot></table>
      ${o.tracking ? `<p>Courier / tracking: ${esc(o.tracking)}</p>` : ""}
      <p class="thanks">Thank you for growing with us! Track your order at ${esc(SITE_URL)}track.html. If a plant arrives damaged, WhatsApp us photos within 7 days.</p>
    </section>`;
  }

  function label(o, from) {
    return `<div class="print-label"><p class="to"><small>TO</small><br>${addressBlock(o)}</p><p class="ref">${esc(o.reference)} · ${o.items.reduce((n, l) => n + l.quantity, 0)} item(s)</p><p class="from"><small>FROM</small> Disom Baha${from.address ? `, ${esc(from.address)}` : ""}${from.phone ? ` · ${esc(from.phone)}` : ""}</p></div>`;
  }

  async function print(kind) {
    const orders = chosenOrders();
    if (!orders.length) { toast("Tick the orders to print, or show orders that are confirmed or paid.", true); return; }
    const from = await shopFrom();
    let area = $("#print-area");
    if (!area) { area = document.createElement("div"); area.id = "print-area"; document.body.append(area); }
    area.className = kind === "labels" ? "print-labels" : "print-slips";
    area.innerHTML = kind === "labels" ? orders.map((o) => label(o, from)).join("") : orders.map((o) => slip(o, from)).join("");
    document.body.classList.add("printing");
    const done = () => { document.body.classList.remove("printing"); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    toast(`Printing ${orders.length} ${kind === "labels" ? "label" : "packing slip"}${orders.length === 1 ? "" : "s"}`);
    window.print();
  }

  $("#orders-print-slips")?.addEventListener("click", () => print("slips"));
  $("#orders-print-labels")?.addEventListener("click", () => print("labels"));
  window.orderPrint = { chosenOrders };
})();
