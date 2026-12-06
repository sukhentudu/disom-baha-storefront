// Admin: Email Marketing and Campaigns (newsletters through the shop's Gmail,
// subscribers only, with unsubscribe), Payment Gateways, Webhooks and
// Third-party Apps. Sending happens in the "shop" server function; see
// supabase/upgrade-2026-12-email-webhooks.sql for the tables. Uses admin.js helpers.
(() => {
  async function shop(route, body = {}) {
    const { data } = await db.auth.getSession();
    const response = await fetch(`${SUPABASE_URL}/functions/v1/shop/${route}`, {
      method: "POST", headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${data.session?.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(body)
    }).catch(() => null);
    if (!response) throw new Error("The shop's server function could not be reached. Try again in a minute.");
    const out = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(out.error || `Request failed (${response.status})`);
    return out;
  }
  let health = null;
  const getHealth = async () => (health ||= await shop("admin-health").catch(() => ({ unknown: true })));

  // ─── Email Marketing ───────────────────────────────────────────────────────
  const em = { editing: null };
  async function loadEmail() {
    const [subs, sends, h] = await Promise.all([
      run(db.from("newsletter_subscribers").select("id", { count: "exact", head: true }).eq("status", "subscribed")).catch(() => null),
      run(db.from("email_sends").select("campaign_id").gte("sent_at", new Date(Date.now() - 86400000).toISOString())).catch(() => []),
      getHealth()
    ]);
    const count = (await db.from("newsletter_subscribers").select("id", { count: "exact", head: true }).eq("status", "subscribed")).count ?? 0;
    $("#em-stats").innerHTML = [["Subscribers", count], ["Sent in the last 24 hours", (sends || []).length], ["Daily limit", 450], ["Sending from", h.email ? h.email_from : h.unknown ? "Unknown" : "Not set up"]]
      .map(([l, v]) => `<div class="kpi"><div><strong>${esc(v)}</strong><span>${esc(l)}</span></div></div>`).join("");
    if (em.editing) { const f = $("#campaign-form"); f.subject.value = em.editing.subject; f.body.value = em.editing.body; }
  }
  async function saveCampaign() {
    const f = $("#campaign-form");
    const values = { subject: f.subject.value.trim(), body: f.body.value.trim() };
    if (!values.subject || !values.body) throw new Error("Add a subject and a message.");
    if (em.editing?.id && em.editing.status === "draft") { await run(db.from("email_campaigns").update(values).eq("id", em.editing.id)); em.editing = { ...em.editing, ...values }; }
    else { const [row] = await run(db.from("email_campaigns").insert({ ...values, created_by: state.user?.email || "" }).select()); em.editing = row; }
    return em.editing;
  }
  async function sendLoop(campaign) {
    const note = $("#campaign-progress");
    let total = 0;
    for (let round = 0; round < 40; round += 1) {
      const r = await shop("send-campaign", { campaign_id: campaign.id });
      total += r.sent;
      note.textContent = `Sent ${total} so far${r.remaining ? `, ${r.remaining} to go…` : "."}`;
      if (!r.remaining) { toast(`Campaign sent to ${total} subscribers.`); break; }
      if (r.daily_left <= 0) { toast(`Daily limit reached after ${total}. Press Continue tomorrow in Campaigns to send the rest.`); break; }
      if (!r.sent) { toast("Sending stopped: Gmail didn't accept the emails. Check the email setup.", true); break; }
    }
    em.editing = null;
  }
  function setupEmail() {
    $("#campaign-form").addEventListener("submit", (e) => { e.preventDefault(); withBusy($("[data-campaign-save]"), async () => { await saveCampaign(); toast("Draft saved."); }); });
    $("#campaign-test").addEventListener("click", (e) => withBusy(e.currentTarget, async () => { const c = await saveCampaign(); const r = await shop("send-campaign", { campaign_id: c.id, test: true }); toast(`Test sent to ${r.to}.`); }));
    $("#campaign-send").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
      const c = await saveCampaign();
      const count = (await db.from("newsletter_subscribers").select("id", { count: "exact", head: true }).eq("status", "subscribed")).count ?? 0;
      if (!count) throw new Error("No subscribers yet.");
      if (!window.confirm(`Send “${c.subject}” to ${count} subscriber${count === 1 ? "" : "s"} from your Gmail? This can't be undone.`)) return;
      await sendLoop(c);
      $("#campaign-form").reset();
      await loadEmail();
    }));
  }

  // ─── Campaigns ─────────────────────────────────────────────────────────────
  let campaigns = [];
  async function loadCampaigns() {
    campaigns = await run(db.from("email_campaigns").select("*").order("created_at", { ascending: false })) || [];
    const badgeFor = { draft: '<span class="badge badge-pending">Draft</span>', sending: '<span class="badge badge-warn">Part sent</span>', sent: '<span class="badge badge-ok">Sent</span>' };
    $("#campaigns-table").innerHTML = `<thead><tr><th>Subject</th><th>Status</th><th class="num">Sent to</th><th class="hide-sm">Written</th><th class="hide-sm">Finished</th><th></th></tr></thead><tbody>${campaigns.length ? campaigns.map((c) => `<tr><td><strong>${esc(c.subject)}</strong><span class="cell-sub">${esc(String(c.body).slice(0, 90))}</span></td><td>${badgeFor[c.status] || esc(c.status)}</td><td class="num">${c.sent}</td><td class="hide-sm">${dateTime(c.created_at)}</td><td class="hide-sm">${c.sent_at ? dateTime(c.sent_at) : "—"}</td><td class="row-actions">${c.status === "draft" ? `<button class="btn btn-small" type="button" data-campaign-open="${esc(c.id)}">Open</button>` : ""}${c.status === "sending" ? `<button class="btn btn-small btn-primary" type="button" data-campaign-continue="${esc(c.id)}">Continue</button>` : ""}${c.status !== "sent" ? `<button class="icon-btn sm" type="button" data-campaign-delete="${esc(c.id)}" aria-label="Delete">✕</button>` : ""}</td></tr>`).join("") : emptyRow(6, "No campaigns yet.")}</tbody>`;
  }
  function setupCampaigns() {
    $("#campaigns-table").addEventListener("click", (e) => {
      const open = e.target.closest("[data-campaign-open]");
      if (open) { em.editing = campaigns.find((c) => c.id === open.dataset.campaignOpen); location.hash = "#email-marketing"; }
      const cont = e.target.closest("[data-campaign-continue]");
      if (cont) withBusy(cont, async () => { await sendLoop(campaigns.find((c) => c.id === cont.dataset.campaignContinue)); await loadCampaigns(); });
      const del = e.target.closest("[data-campaign-delete]");
      if (del && window.confirm("Delete this campaign?")) withBusy(del, async () => { await run(db.from("email_campaigns").delete().eq("id", del.dataset.campaignDelete)); await loadCampaigns(); });
    });
  }

  // ─── Payment Gateways ──────────────────────────────────────────────────────
  async function loadGateways() {
    const [h, settings] = await Promise.all([getHealth(), run(db.from("site_settings").select("value").eq("key", "checkout_mode")).catch(() => [])]);
    const mode = settings?.[0]?.value || "whatsapp";
    const yes = (ok, text) => `<span class="badge ${ok ? "badge-ok" : "badge-warn"}">${esc(text)}</span>`;
    $("#pg-cards").innerHTML = `<div class="card"><h2>Razorpay (UPI, cards, netbanking)</h2><div class="mini-list">
        <div class="mini-row"><span>Keys</span>${h.unknown ? yes(false, "Could not check") : yes(h.razorpay, h.razorpay ? `Connected (${h.razorpay_mode} mode)` : "Not set up")}</div>
        <div class="mini-row"><span>Payment confirmations (webhook)</span>${h.unknown ? yes(false, "Could not check") : yes(h.razorpay_webhook, h.razorpay_webhook ? "Connected" : "Not set up")}</div>
        <div class="mini-row"><span>Used at checkout</span>${yes(mode === "razorpay", mode === "razorpay" ? "Yes" : "No: orders go through WhatsApp")}</div></div>
        <p class="hint">${h.razorpay_mode === "test" ? "Test mode: no real money moves. Switch to live keys in Supabase when you are ready. " : ""}Turn online payment on or off in <a href="#general-settings">General Settings → How customers order</a>.</p></div>
      <div class="card"><h2>WhatsApp (pay later)</h2><div class="mini-list"><div class="mini-row"><span>Used at checkout</span>${yes(mode !== "razorpay", mode !== "razorpay" ? "Yes" : "No")}</div><div class="mini-row"><span>Payment methods offered</span><span>UPI, bank transfer, QR</span></div></div><p class="hint">Customers send their order on WhatsApp and pay as you arrange. Confirm the order in Orders once paid.</p></div>`;
  }

  // ─── Webhooks ──────────────────────────────────────────────────────────────
  let hooks = [];
  async function loadWebhooks() {
    const [rows, deliveries] = await Promise.all([run(db.from("webhooks").select("*").order("created_at")), run(db.from("webhook_deliveries").select("*").order("created_at", { ascending: false }).limit(50)).catch(() => [])]);
    hooks = rows || [];
    $("#webhooks-table").innerHTML = `<thead><tr><th>Address</th><th>Events</th><th>Secret</th><th>Status</th><th></th></tr></thead><tbody>${hooks.length ? hooks.map((w) => `<tr><td><code>${esc(w.url)}</code>${w.note ? `<span class="cell-sub">${esc(w.note)}</span>` : ""}</td><td>${w.events.map((x) => esc(x === "order.created" ? "New order" : "Status change")).join(", ")}</td><td><button class="btn btn-small" type="button" data-hook-secret="${esc(w.id)}">Copy secret</button></td><td>${w.is_active ? '<span class="badge badge-ok">On</span>' : '<span class="badge">Off</span>'}</td><td class="row-actions"><button class="btn btn-small" type="button" data-hook-toggle="${esc(w.id)}">${w.is_active ? "Turn off" : "Turn on"}</button><button class="icon-btn sm" type="button" data-hook-delete="${esc(w.id)}" aria-label="Delete webhook">✕</button></td></tr>`).join("") : emptyRow(5, "No webhooks yet.")}</tbody>`;
    $("#deliveries-table").innerHTML = `<thead><tr><th>When</th><th>Event</th><th>Order</th><th>To</th></tr></thead><tbody>${(deliveries || []).length ? deliveries.map((d) => `<tr><td>${dateTime(d.created_at)}</td><td>${esc(d.event)}</td><td>${esc(d.reference)}</td><td>${esc(hooks.find((w) => w.id === d.webhook_id)?.url || "—")}</td></tr>`).join("") : emptyRow(4, "Nothing sent yet.")}</tbody>`;
  }
  function setupWebhooks() {
    $("#webhook-add").addEventListener("click", () => {
      const f = $("#webhook-form");
      f.innerHTML = `<h2 class="form-wide">New webhook</h2><label class="form-wide">Address (https)<input name="url" type="url" required maxlength="500" placeholder="https://hooks.zapier.com/…"></label><label class="check"><input type="checkbox" name="created" checked> New orders</label><label class="check"><input type="checkbox" name="status" checked> Status changes</label><label class="form-wide">Note<input name="note" maxlength="200" placeholder="What it's for"></label><footer class="modal-foot form-wide"><span></span><button class="btn" type="button" data-hook-cancel>Cancel</button><button class="btn btn-primary" type="submit">Add webhook</button></footer>`;
      f.hidden = false;
    });
    $("#webhook-form").addEventListener("click", (e) => { if (e.target.closest("[data-hook-cancel]")) $("#webhook-form").hidden = true; });
    $("#webhook-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const url = f.url.value.trim();
      const events = [f.created.checked && "order.created", f.status.checked && "order.status"].filter(Boolean);
      if (!/^https:\/\/[^\s"'<>]+$/.test(url)) { toast("The address must start with https://", true); return; }
      if (!events.length) { toast("Choose at least one event.", true); return; }
      withBusy($("button[type=submit]", f), async () => { await run(db.from("webhooks").insert({ url, events, note: f.note.value.trim(), is_active: true })); f.hidden = true; toast("Webhook added. Copy its secret to check signatures."); await loadWebhooks(); });
    });
    $("#webhooks-table").addEventListener("click", (e) => {
      const sec = e.target.closest("[data-hook-secret]");
      if (sec) { const w = hooks.find((x) => x.id === sec.dataset.hookSecret); navigator.clipboard?.writeText(w.secret).then(() => toast("Secret copied."), () => window.prompt("Copy the secret:", w.secret)); }
      const tog = e.target.closest("[data-hook-toggle]");
      if (tog) withBusy(tog, async () => { const w = hooks.find((x) => x.id === tog.dataset.hookToggle); await run(db.from("webhooks").update({ is_active: !w.is_active }).eq("id", w.id)); await loadWebhooks(); });
      const del = e.target.closest("[data-hook-delete]");
      if (del && window.confirm("Delete this webhook?")) withBusy(del, async () => { await run(db.from("webhooks").delete().eq("id", del.dataset.hookDelete)); await loadWebhooks(); });
    });
  }

  // ─── Third-party Apps ──────────────────────────────────────────────────────
  async function loadApps() {
    const [h, settings, hookCount] = await Promise.all([getHealth(), run(db.from("site_settings").select("key,value").in("key", ["chat_enabled", "google_site_verification", "checkout_mode"])).catch(() => []), db.from("webhooks").select("id", { count: "exact", head: true }).eq("is_active", true)]);
    const s = Object.fromEntries((settings || []).map((r) => [r.key, r.value]));
    const apps = [
      ["Razorpay", "Online payments", h.razorpay ? `Connected (${h.razorpay_mode})` : "Not set up", h.razorpay, "#payment-gateways"],
      ["Gmail", "Order emails and newsletters", h.email ? `Sending as ${h.email_from}` : "Not set up", h.email, "#email-marketing"],
      ["WhatsApp", "Concierge and pay-later orders", "Connected", true, "#general-settings"],
      ["Google sign-in", "Customer chat", s.chat_enabled === "true" ? "Chat is on" : "Chat is off", s.chat_enabled === "true", "#general-settings"],
      ["Google Search Console", "How people find you on Google", s.google_site_verification ? "Code saved" : "Not connected", Boolean(s.google_site_verification), "#search-console"],
      ["Webhooks", "Zapier, Make, Google Sheets…", hookCount.count ? `${hookCount.count} active` : "None", Boolean(hookCount.count), "#webhooks"],
      ["AI images", "Plant images in the Website Builder", h.ai_images ? "Connected" : "Not set up", h.ai_images, "#builder"]
    ];
    $("#apps-cards").innerHTML = apps.map(([name, what, state, ok, link]) => `<a class="card group-card" href="${link}"><strong class="app-name">${esc(name)}</strong><span>${esc(what)}</span><small><span class="badge ${ok ? "badge-ok" : ""}">${esc(state)}</span></small></a>`).join("");
  }

  // ─── AI Image (Website Builder) ────────────────────────────────────────────
  // The server asks the AI service; the image is saved through the Media
  // Library (resized to WebP, recorded with its description).
  function setupAi() {
    const dialog = $("#ai-dialog");
    $("#bw-ai-open")?.addEventListener("click", async () => {
      const h = await getHealth();
      $("#ai-note").textContent = h.ai_images ? "The image is saved in the Media Library (folder “ai-images”), ready to use in any image field. Each image costs a few rupees on your AI account; up to 30 a day." : "AI images aren't set up yet. In Supabase, open Edge Functions → Secrets and add OPENAI_API_KEY with a key from platform.openai.com (paid). Then come back here.";
      $("#ai-generate").disabled = !h.ai_images;
      $("#ai-result").hidden = true;
      dialog.showModal();
    });
    dialog.addEventListener("click", (e) => { if (e.target.closest("[data-ai-close]")) dialog.close(); });
    $("#ai-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      withBusy($("#ai-generate"), async () => {
        const r = await shop("ai-image", { prompt: f.prompt.value.trim(), shape: f.shape.value });
        const bytes = Uint8Array.from(atob(r.image), (c) => c.charCodeAt(0));
        const name = f.prompt.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60) || "ai-image";
        const url = await window.DisomMedia.upload(new File([bytes], `${name}.png`, { type: r.mime || "image/png" }), "ai-images");
        $("#ai-result").src = url;
        $("#ai-result").hidden = false;
        toast(`Saved to the Media Library${Number.isFinite(r.left_today) ? ` (${r.left_today} left today)` : ""}.`);
      });
    });
  }

  Object.assign(sections, { "email-marketing": loadEmail, campaigns: loadCampaigns, "payment-gateways": loadGateways, webhooks: loadWebhooks, "third-party-apps": loadApps });
  window.disomShop = shop;
  setupEmail();
  setupCampaigns();
  setupWebhooks();
  setupAi();
})();
