// Admin → Customer Care → Newsletter: sign-ups from the Website Builder's
// Newsletter section (newsletter_subscribers; visitors add themselves through
// subscribe_newsletter()). Export as CSV for any email service, unsubscribe,
// or remove someone on request.
//
// Loaded after admin.js; uses its helpers (db, run, esc, toast, withBusy,
// sections, $, dateTime).
(() => {
  const n = { rows: [] };

  async function loadNewsletter() {
    n.rows = await run(db.from("newsletter_subscribers").select("id,email,status,source_page,consented_at,created_at").order("created_at", { ascending: false }));
    const active = n.rows.filter((r) => r.status === "subscribed").length;
    $("#newsletter-count").textContent = `${active} subscribed${n.rows.length > active ? ` · ${n.rows.length - active} unsubscribed` : ""}`;
    $("#newsletter-list").innerHTML = n.rows.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Email</th><th>Status</th><th class="hide-sm">Signed up on</th><th>Agreed</th><th></th></tr></thead><tbody>${n.rows.map((r) => `
        <tr data-sub="${esc(r.id)}"><td>${esc(r.email)}</td><td><span class="pill pill-${r.status === "subscribed" ? "ok" : "warn"}">${esc(r.status)}</span></td><td class="hide-sm">${esc(r.source_page || "—")}</td><td>${esc(dateTime(r.consented_at))}</td>
        <td class="row-actions">${r.status === "subscribed" ? '<button class="btn btn-small" type="button" data-sub-act="unsubscribe">Unsubscribe</button>' : ""}<button class="btn btn-small btn-danger" type="button" data-sub-act="delete">Remove</button></td></tr>`).join("")}</tbody></table></div>`
      : '<p class="empty">No sign-ups yet. Add a Newsletter section to a page in the Website Builder.</p>';
  }

  function exportCsv() {
    const rows = n.rows.filter((r) => r.status === "subscribed");
    if (!rows.length) { toast("No subscribers to export yet.", true); return; }
    const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = ["email,signed_up_on,agreed_at", ...rows.map((r) => [r.email, r.source_page, r.consented_at].map(cell).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `disom-baha-newsletter-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function setup() {
    $("#newsletter-export").addEventListener("click", exportCsv);
    $("#newsletter-list").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-sub-act]");
      if (!btn) return;
      const row = n.rows.find((r) => r.id === btn.closest("[data-sub]").dataset.sub);
      if (btn.dataset.subAct === "unsubscribe") withBusy(btn, async () => { await run(db.from("newsletter_subscribers").update({ status: "unsubscribed" }).eq("id", row.id)); toast("Unsubscribed"); await loadNewsletter(); });
      if (btn.dataset.subAct === "delete" && window.confirm(`Remove ${row.email} completely? Use this when someone asks for their data to be deleted.`)) withBusy(btn, async () => { await run(db.from("newsletter_subscribers").delete().eq("id", row.id)); toast("Removed"); await loadNewsletter(); });
    });
  }

  Object.assign(sections, { newsletter: loadNewsletter });
  setup();
  if (window.location.hash === "#newsletter" && !$("#app-view").hidden) route();
})();
