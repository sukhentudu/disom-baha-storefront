// Simple mode (the default): a short menu of everyday jobs, a plain home page
// with what needs doing today, and fewer tabs in the editors. "All tools"
// shows everything again; the choice is remembered in this browser.
// Loaded last; only shows and hides existing screens.
(() => {
  const KEY = "disom-admin-mode";
  const app = $("#app-view");
  const read = () => { try { return localStorage.getItem(KEY) === "all" ? "all" : "simple"; } catch { return "simple"; } };
  const ITEMS = [
    ["dashboard", "home", "Home"], ["orders", "cart", "Orders"], ["products", "box", "Plants"], ["inventory", "layers", "Stock"],
    ["visual-editor", "pen", "Edit website"], ["slider", "image", "Banners"], ["inquiries", "chat", "Messages"],
    ["coupons", "tag", "Discounts"], ["general-settings", "sliders", "Settings"]
  ];
  $(".sidebar-nav").insertAdjacentHTML("afterend", `<nav class="sidebar-nav simple-nav" aria-label="Everyday tasks">${ITEMS.map(([nav, ic, label]) => `<a href="#${nav}" data-nav="${nav}"><i data-icon="${ic}"></i><span class="nav-label">${label}</span>${nav === "orders" ? '<span class="nav-badge" id="badge-orders-simple" hidden></span>' : ""}</a>`).join("")}<button type="button" class="mode-switch" data-mode="all">Show all tools</button></nav>`);
  $(".sidebar-nav:not(.simple-nav)").insertAdjacentHTML("afterbegin", '<button type="button" class="mode-switch" data-mode="simple">← Simple menu</button>');

  // Home page in simple mode: today's to-dos and big buttons.
  $('[data-section="dashboard"]').insertAdjacentHTML("afterbegin", `<div class="simple-home">
    <h1 class="simple-hello">Hello! Here's what needs you today.</h1>
    <div class="todo-grid" id="simple-todo"></div>
    <h2 class="simple-sub">What would you like to do?</h2>
    <div class="task-grid">
      <a class="task" href="#products" data-quick="add-product"><i data-icon="plusSquare"></i><strong>Add a plant</strong><small>Name, price, photo, stock</small></a>
      <a class="task" href="#orders"><i data-icon="cart"></i><strong>See orders</strong><small>Confirm, ship, track</small></a>
      <a class="task" href="#visual-editor"><i data-icon="pen"></i><strong>Edit my website</strong><small>Click any text or photo to change it</small></a>
      <a class="task" href="#slider"><i data-icon="image"></i><strong>Change the banner</strong><small>Home page slides and offers</small></a>
      <a class="task" href="#inventory"><i data-icon="layers"></i><strong>Update stock</strong><small>Deliveries, damaged plants, counts</small></a>
      <a class="task" href="#coupons"><i data-icon="tag"></i><strong>Make a discount</strong><small>Coupon codes for customers</small></a>
      <a class="task" href="#inquiries"><i data-icon="chat"></i><strong>Reply to customers</strong><small>Messages, chats, returns</small></a>
      <a class="task" href="../index.html" target="_blank" rel="noopener"><i data-icon="external"></i><strong>View my shop</strong><small>Opens the website</small></a>
    </div>
    <p class="simple-more">Need charts and reports? <button type="button" class="btn-link" data-mode="all">Show all tools</button></p>
  </div>`);
  $$(".simple-home [data-icon]").forEach((i) => { i.outerHTML = icon(i.dataset.icon); });
  $$(".simple-nav [data-icon]").forEach((i) => { i.outerHTML = icon(i.dataset.icon); });

  async function loadTodo() {
    if (read() !== "simple") return;
    const count = async (q) => { try { return (await q).count ?? 0; } catch { return 0; } };
    const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
    const threshold = await run(db.from("site_settings").select("value").eq("key", "low_stock_threshold")).then((r) => Number(r?.[0]?.value ?? 5)).catch(() => 5);
    const [toHandle, messages, chats, low, views] = await Promise.all([
      count(db.from("orders").select("id", { count: "exact", head: true }).in("status", ["new", "confirmed", "paid"]).neq("payment_status", "pending").neq("payment_status", "failed")),
      count(db.from("contact_messages").select("id", { count: "exact", head: true }).eq("status", "new")),
      count(db.from("chat_threads").select("id", { count: "exact", head: true }).eq("admin_unread", true)),
      count(db.from("products").select("id", { count: "exact", head: true }).eq("is_active", true).lte("stock", Number.isFinite(threshold) ? threshold : 5)),
      run(db.from("page_views_daily").select("views").eq("day", today)).then((rows) => (rows || []).reduce((n, r) => n + r.views, 0)).catch(() => 0)
    ]);
    const tile = (n, label, href, good) => `<a class="todo${n ? "" : " is-done"}" href="${href}"><strong>${n}</strong><span>${n ? label : good}</span></a>`;
    $("#simple-todo").innerHTML = tile(toHandle, toHandle === 1 ? "order to pack or ship" : "orders to pack or ship", "#orders", "No orders waiting")
      + tile(messages + chats, messages + chats === 1 ? "customer waiting for a reply" : "customers waiting for a reply", "#inquiries", "No messages waiting")
      + tile(low, low === 1 ? "plant running low" : "plants running low", "#inventory", "Stock looks fine")
      + `<a class="todo is-info" href="#analytics"><strong>${views}</strong><span>${views === 1 ? "visit to the shop today" : "visits to the shop today"}</span></a>`;
    const badge = $("#badge-orders-simple");
    if (badge) { badge.textContent = toHandle || ""; badge.hidden = !toHandle; }
  }

  function apply(mode) {
    app.classList.toggle("is-simple", mode === "simple");
    try { localStorage.setItem(KEY, mode); } catch { /* Not available. */ }
    if (mode === "simple") loadTodo();
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-mode]");
    if (!b) return;
    apply(b.dataset.mode);
    if (b.dataset.mode === "all") toast("All tools are showing. Use “Simple menu” at the top of the menu to go back.");
  });
  const loadDash = sections.dashboard;
  sections.dashboard = async () => { await Promise.all([loadDash(), loadTodo()]); };
  apply(read());
})();
