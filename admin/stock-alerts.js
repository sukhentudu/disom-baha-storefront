// Inventory → "Customers waiting for a plant": back-in-stock requests from the
// product page (table stock_alerts). Email ones are sent by the shop function's
// notify route once the plant has stock; WhatsApp ones are messaged from here.
(() => {
  async function loadAlerts() {
    const [alerts, products] = await Promise.all([
      run(db.from("stock_alerts").select("*").is("notified_at", null).order("created_at", { ascending: true }).limit(1000)),
      state.products?.length ? Promise.resolve(state.products) : run(db.from("products").select("id, name, stock"))
    ]);
    const product = (id) => products.find((p) => p.id === id) || { name: id, stock: null };
    $("#stock-alerts-table").innerHTML = `<thead><tr><th>Plant</th><th>Stock now</th><th>Customer</th><th class="hide-sm">Asked</th><th></th></tr></thead><tbody>${
      (alerts || []).length ? alerts.map((a) => {
        const p = product(a.product_id);
        const back = p.stock === null || Number(p.stock) > 0;
        const msg = `Hi! Good news from Disom Baha 🌿 ${p.name} is back in stock. Order it here: ${SITE_URL}product.html?product=${encodeURIComponent(a.product_id)}`;
        return `<tr><td><strong>${esc(p.name)}</strong></td><td>${back ? `<span class="badge badge-paid">${p.stock === null ? "Available" : esc(p.stock)}</span>` : '<span class="badge badge-cancelled">Sold out</span>'}</td>
          <td>${a.kind === "email" ? `${esc(a.contact)}<span class="cell-sub">Email · sent automatically</span>` : `+${esc(a.contact)}<span class="cell-sub">WhatsApp</span>`}</td>
          <td class="hide-sm">${dateTime(a.created_at)}</td>
          <td class="row-actions">${a.kind === "whatsapp" && back ? `<a class="btn btn-small" href="${esc(whatsappLink(a.contact, msg))}" target="_blank" rel="noopener noreferrer">WhatsApp</a>` : ""}<button class="btn btn-small" type="button" data-alert-done="${esc(a.id)}">Done</button></td></tr>`;
      }).join("") : emptyRow(5, "Nobody is waiting. A \"Tell me when it's back\" box shows on sold-out plants.")}</tbody>`;
  }

  $("#stock-alerts-table")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-alert-done]");
    if (!button) return;
    withBusy(button, async () => {
      await run(db.from("stock_alerts").update({ notified_at: new Date().toISOString() }).eq("id", button.dataset.alertDone));
      toast("Marked as done");
      await loadAlerts();
    });
  });

  const original = sections.inventory;
  sections.inventory = async (...args) => {
    const result = await original(...args);
    loadAlerts().catch((error) => toast(error.message, true));
    return result;
  };
  window.stockAlerts = { load: loadAlerts };
})();
