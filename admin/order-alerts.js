// New-order alerts while the admin is open (any screen): every 45 seconds it
// checks for orders newer than the last one seen; a new one plays a chime,
// shows a browser notification (if allowed) and puts the count in the tab
// title. Unfinished online checkouts are ignored. Choice saved per browser.
(() => {
  const KEY = "disom-order-alerts";
  let since = new Date().toISOString();
  let unseen = 0;
  const baseTitle = document.title;
  const on = () => { try { return localStorage.getItem(KEY) === "on"; } catch { return false; } };
  const button = $("#order-alerts-toggle");
  const label = () => { if (button) button.textContent = on() ? "Order alerts: on" : "Turn on order alerts"; };

  function chime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [880, 1320].forEach((freq, i) => {
        const osc = ctx.createOscillator(); const gain = ctx.createGain();
        osc.frequency.value = freq; osc.connect(gain); gain.connect(ctx.destination);
        const t = ctx.currentTime + i * 0.25;
        gain.gain.setValueAtTime(0.2, t); gain.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
        osc.start(t); osc.stop(t + 0.4);
      });
    } catch { /* No sound available. */ }
  }

  async function check() {
    if (!on() || $("#app-view")?.hidden) return;
    const { data } = await db.from("orders").select("id, reference, customer_name, subtotal, payment_status, created_at")
      .gt("created_at", since).order("created_at", { ascending: true }).limit(20);
    const fresh = (data || []).filter((o) => !["pending", "failed"].includes(o.payment_status));
    if (data?.length) since = data[data.length - 1].created_at;
    if (!fresh.length) return;
    unseen += fresh.length;
    document.title = `(${unseen}) New order · ${baseTitle}`;
    chime();
    const last = fresh[fresh.length - 1];
    const text = `${last.reference} · ${last.customer_name} · ${money(last.subtotal)}${fresh.length > 1 ? ` (+${fresh.length - 1} more)` : ""}`;
    toast(`New order: ${text}`);
    if (window.Notification?.permission === "granted") {
      const note = new Notification("New Disom Baha order", { body: text, tag: "disom-order" });
      note.onclick = () => { window.focus(); location.hash = "#orders"; note.close(); };
    }
    if (typeof loadOrders === "function" && location.hash.startsWith("#orders")) loadOrders().catch(() => {});
    if (typeof refreshBadges === "function") refreshBadges();
  }

  button?.addEventListener("click", async () => {
    const next = on() ? "off" : "on";
    try { localStorage.setItem(KEY, next); } catch { /* Not saved. */ }
    if (next === "on") {
      if (window.Notification && Notification.permission === "default") await Notification.requestPermission().catch(() => {});
      chime();
      toast("Order alerts on: keep this tab open and you'll hear a chime for each new order.");
    } else toast("Order alerts off");
    label();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { unseen = 0; document.title = baseTitle; } });
  label();
  setInterval(() => check().catch(() => {}), 45000);
  window.orderAlerts = { check, setSince: (v) => { since = v; } };
})();
