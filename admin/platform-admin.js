// Admin screens from the platform roadmap: Customers (groups, activity,
// inquiries), Content (blog categories, FAQs), Reports, Publishing (status,
// drafts, scheduled publishing, rollback) and System settings (store
// information, notifications, backup & restore, activity logs, login history).
// Loaded after admin.js and uses its helpers (db, run, esc, toast, withBusy,
// money, dateTime, emptyRow, sections, state, downloadFile, toCsv, whatsappLink,
// $ and $$). Data comes from the existing tables; see
// supabase/upgrade-2026-12-platform.sql for posts.category, admin_logins and
// scheduled publishing.
(() => {
  const kpis = (list) => list.map(([label, value, sub]) => `<div class="kpi"><div><strong>${esc(value)}</strong><span>${esc(label)}</span>${sub ? `<small class="cell-sub">${esc(sub)}</small>` : ""}</div></div>`).join("");
  const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
  const LIVE = ["confirmed", "paid", "shipped", "delivered"];
  const isLiveOrder = (o) => LIVE.includes(o.status) && o.payment_status !== "refunded";
  const settingsMap = async (keys) => Object.fromEntries((await run(db.from("site_settings").select("key,value").in("key", keys)) || []).map((r) => [r.key, r.value]));
  const saveSettings = (pairs) => run(db.from("site_settings").upsert(Object.entries(pairs).map(([key, value]) => ({ key, value }))));
  const bar = (value, max) => `<progress max="${Math.max(1, max)}" value="${Math.max(0, value)}"></progress>`;
  const slugify = (text) => String(text || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

  // ─── Customers → Customer Groups ───────────────────────────────────────────
  const GROUPS = [
    ["new", "New customers", "One order so far", (c) => c.order_count === 1],
    ["repeat", "Repeat customers", "Two or more orders", (c) => c.order_count >= 2],
    ["top", "Top spenders", "₹2,000 or more in total", (c) => c.total_spent >= 2000],
    ["lapsed", "Not ordered lately", "Last order over 90 days ago", (c) => c.last_order_at && new Date(c.last_order_at) < new Date(Date.now() - 90 * 86400000)]
  ];
  const cg = { customers: [], subscribers: [], open: "" };
  async function loadGroups() {
    const [customers, subscribers] = await Promise.all([
      run(db.from("customer_summary").select("*").order("total_spent", { ascending: false }).limit(5000)),
      run(db.from("newsletter_subscribers").select("email,status,created_at").eq("status", "subscribed").limit(5000)).catch(() => [])
    ]);
    cg.customers = customers || [];
    cg.subscribers = subscribers || [];
    renderGroups();
  }
  const groupMembers = (key) => (key === "newsletter" ? cg.subscribers.map((s) => ({ name: "", email: s.email, phone: "", city: "", order_count: "", total_spent: "", last_order_at: s.created_at })) : cg.customers.filter(GROUPS.find((g) => g[0] === key)[3]));
  function renderGroups() {
    const all = [...GROUPS.map(([key, name, rule]) => [key, name, rule]), ["newsletter", "Newsletter subscribers", "Signed up on the website"]];
    $("#groups-cards").innerHTML = all.map(([key, name, rule]) => `<button type="button" class="card group-card${cg.open === key ? " is-active" : ""}" data-group="${key}"><strong>${groupMembers(key).length}</strong><span>${esc(name)}</span><small>${esc(rule)}</small></button>`).join("");
    const box = $("#groups-detail");
    if (!cg.open) { box.hidden = true; return; }
    const members = groupMembers(cg.open);
    const title = all.find((g) => g[0] === cg.open)[1];
    box.hidden = false;
    box.innerHTML = `<div class="card-head"><h2>${esc(title)} (${members.length})</h2><button class="btn btn-small" type="button" data-group-csv="${cg.open}">Download CSV</button></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Customer</th><th>Contact</th><th class="num">Orders</th><th class="num">Spent</th><th class="hide-sm">Last order</th></tr></thead><tbody>${members.length ? members.slice(0, 500).map((c) => `<tr><td>${esc(c.name || "—")}${c.city ? `<span class="cell-sub">${esc(c.city)}</span>` : ""}</td><td>${c.phone ? `<a href="${esc(whatsappLink(c.phone, `Hi ${c.name || ""}, this is Disom Baha.`))}" target="_blank" rel="noopener noreferrer">${esc(c.phone)}</a>` : ""}${c.email ? `<span class="cell-sub">${esc(c.email)}</span>` : ""}</td><td class="num">${esc(c.order_count)}</td><td class="num">${c.total_spent === "" ? "" : money(c.total_spent)}</td><td class="hide-sm">${c.last_order_at ? dateTime(c.last_order_at) : "—"}</td></tr>`).join("") : emptyRow(5, "Nobody in this group yet.")}</tbody></table></div>`;
  }
  function setupGroups() {
    document.addEventListener("click", (e) => {
      const card = e.target.closest("[data-group]");
      if (card) { cg.open = cg.open === card.dataset.group ? "" : card.dataset.group; renderGroups(); }
      const csv = e.target.closest("[data-group-csv]");
      if (csv) {
        const rows = [["Name", "Phone", "Email", "City", "Orders", "Spent", "Last order"]];
        groupMembers(csv.dataset.groupCsv).forEach((c) => rows.push([c.name, c.phone, c.email || "", c.city, c.order_count, c.total_spent, c.last_order_at || ""]));
        downloadFile(`disom-baha-${csv.dataset.groupCsv}-customers.csv`, toCsv(rows), "text/csv");
      }
    });
  }

  // ─── Customers → Customer Activity ─────────────────────────────────────────
  async function loadActivity() {
    const since = daysAgo(Number($("#activity-days").value));
    const safe = (p) => run(p).catch(() => []);
    const [orders, events, reviews, messages, chats, returns, subs] = await Promise.all([
      safe(db.from("orders").select("id,reference,customer_name,subtotal,created_at,payment_status").gte("created_at", since).order("created_at", { ascending: false }).limit(500)),
      safe(db.from("order_events").select("order_id,status,created_at").gte("created_at", since).order("created_at", { ascending: false }).limit(500)),
      safe(db.from("reviews").select("author_name,rating,product_id,created_at").gte("created_at", since).limit(300)),
      safe(db.from("contact_messages").select("id,name,message,created_at").gte("created_at", since).limit(300)),
      safe(db.from("chat_threads").select("id,customer_name,last_message_at,created_at").gte("last_message_at", since).limit(300)),
      safe(db.from("order_returns").select("order_id,kind,status,created_at").gte("created_at", since).limit(300)),
      safe(db.from("newsletter_subscribers").select("email,created_at").gte("created_at", since).limit(300))
    ]);
    const ref = new Map((orders || []).map((o) => [o.id, o]));
    const items = [
      ...(orders || []).filter((o) => o.payment_status !== "pending").map((o) => ({ type: "order", at: o.created_at, text: `${o.customer_name} placed order ${o.reference} (${money(o.subtotal)})`, link: "#orders" })),
      ...(events || []).filter((ev) => ev.status !== "new" && ref.has(ev.order_id)).map((ev) => ({ type: "order", at: ev.created_at, text: `Order ${ref.get(ev.order_id).reference} is now ${ev.status}`, link: "#orders" })),
      ...(reviews || []).map((r) => ({ type: "review", at: r.created_at, text: `${r.author_name} left a ${r.rating}★ review`, link: "#reviews" })),
      ...(messages || []).map((m) => ({ type: "message", at: m.created_at, text: `${m.name} sent a message: “${String(m.message).slice(0, 80)}”`, link: "#messages" })),
      ...(chats || []).map((c) => ({ type: "chat", at: c.last_message_at || c.created_at, text: `${c.customer_name || "A customer"} chatted with you`, link: "#chat" })),
      ...(returns || []).map((r) => ({ type: "return", at: r.created_at, text: `A ${r.kind} was requested (${r.status})`, link: "#returns" })),
      ...(subs || []).map((x) => ({ type: "newsletter", at: x.created_at, text: `${x.email} joined the newsletter`, link: "#newsletter" }))
    ];
    const type = $("#activity-type").value;
    const shown = items.filter((i) => !type || i.type === type).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 300);
    const ICON = { order: "cart", review: "star", message: "chat", chat: "chat", return: "box", newsletter: "send" };
    $("#activity-feed").innerHTML = shown.length ? shown.map((i) => `<li><span class="activity-icon">${icon(ICON[i.type] || "activity")}</span><span class="grow">${esc(i.text)}<small class="cell-sub">${dateTime(i.at)}</small></span><a class="btn-link" href="${i.link}">Open</a></li>`).join("") : '<li class="muted">Nothing in this period.</li>';
  }

  // ─── Customers → Customer Inquiries (and Support Tickets) ──────────────────
  const inq = { rows: [] };
  async function loadInquiries() {
    const safe = (p) => run(p).catch(() => []);
    const [messages, chats, returns, orders] = await Promise.all([
      safe(db.from("contact_messages").select("id,name,contact,message,status,created_at").order("created_at", { ascending: false }).limit(1000)),
      safe(db.from("chat_threads").select("id,customer_name,customer_email,status,admin_unread,last_message_at,created_at").order("last_message_at", { ascending: false }).limit(1000)),
      safe(db.from("order_returns").select("id,order_id,kind,status,reason,created_at").order("created_at", { ascending: false }).limit(1000)),
      safe(db.from("orders").select("id,reference,customer_name").limit(2000))
    ]);
    const orderOf = new Map((orders || []).map((o) => [o.id, o]));
    inq.rows = [
      ...(messages || []).map((m) => ({ kind: "Contact message", who: m.name, sub: m.contact, text: m.message, at: m.created_at, open: m.status === "new", status: m.status, link: "#messages" })),
      ...(chats || []).map((c) => ({ kind: "Chat", who: c.customer_name || "Customer", sub: c.customer_email || "", text: c.admin_unread ? "New message waiting" : "Conversation", at: c.last_message_at || c.created_at, open: c.status === "open" && c.admin_unread, status: c.admin_unread ? "unread" : c.status, link: "#chat" })),
      ...(returns || []).map((r) => ({ kind: r.kind === "refund" ? "Refund request" : "Replacement request", who: orderOf.get(r.order_id)?.customer_name || "Customer", sub: orderOf.get(r.order_id)?.reference || "", text: r.reason, at: r.created_at, open: ["requested", "approved"].includes(r.status), status: r.status, link: "#returns" }))
    ].sort((a, b) => (a.at < b.at ? 1 : -1));
    renderInquiries();
  }
  function renderInquiries() {
    const open = $("#inquiries-filter").value === "open";
    const term = $("#inquiries-search").value.trim().toLowerCase();
    const shown = inq.rows.filter((r) => (!open || r.open) && (!term || `${r.who} ${r.sub} ${r.text}`.toLowerCase().includes(term)));
    $("#inquiries-table").innerHTML = `<thead><tr><th>Type</th><th>From</th><th>Message</th><th>Status</th><th class="hide-sm">When</th><th></th></tr></thead><tbody>${shown.length ? shown.slice(0, 500).map((r) => `<tr><td>${esc(r.kind)}</td><td>${esc(r.who)}${r.sub ? `<span class="cell-sub">${esc(r.sub)}</span>` : ""}</td><td>${esc(String(r.text || "").slice(0, 140))}</td><td>${badge(r.status)}</td><td class="hide-sm">${dateTime(r.at)}</td><td><a class="btn btn-small" href="${r.link}">Open</a></td></tr>`).join("") : emptyRow(6, open ? "Nothing waiting for a reply." : "No inquiries yet.")}</tbody>`;
  }

  // ─── Content → Blog Categories ─────────────────────────────────────────────
  const bc = { cats: [], posts: [] };
  async function loadBlogCats() {
    const [settings, posts] = await Promise.all([settingsMap(["blog_categories"]), run(db.from("posts").select("id,title,category,is_published").order("sort_order"))]);
    try { const list = JSON.parse(settings.blog_categories || "[]"); bc.cats = Array.isArray(list) ? list.filter((c) => c && /^[a-z0-9-]{1,40}$/.test(c.slug)) : []; } catch { bc.cats = []; }
    bc.posts = posts || [];
    renderBlogCats();
  }
  function renderBlogCats() {
    $("#blogcat-table").innerHTML = `<thead><tr><th>Category</th><th>Address</th><th class="num">Guides</th><th></th></tr></thead><tbody>${bc.cats.length ? bc.cats.map((c, i) => `<tr><td><strong>${esc(c.name)}</strong></td><td><code>journal.html?category=${esc(c.slug)}</code></td><td class="num">${bc.posts.filter((p) => p.category === c.slug).length}</td><td class="row-actions"><button class="icon-btn sm" type="button" data-bc-move="${i}" data-dir="-1" aria-label="Move up"${i === 0 ? " disabled" : ""}>↑</button><button class="icon-btn sm" type="button" data-bc-move="${i}" data-dir="1" aria-label="Move down"${i === bc.cats.length - 1 ? " disabled" : ""}>↓</button><button class="icon-btn sm" type="button" data-bc-del="${i}" aria-label="Delete ${esc(c.name)}">✕</button></td></tr>`).join("") : emptyRow(4, "No categories yet.")}</tbody>`;
    $("#blogcat-posts").innerHTML = `<thead><tr><th>Guide</th><th>Category</th></tr></thead><tbody>${bc.posts.length ? bc.posts.map((p) => `<tr><td>${esc(p.title)}${p.is_published ? "" : ' <span class="badge">draft</span>'}</td><td><select data-post-cat="${esc(p.id)}" aria-label="Category for ${esc(p.title)}"><option value="">None</option>${bc.cats.map((c) => `<option value="${esc(c.slug)}"${c.slug === p.category ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></td></tr>`).join("") : emptyRow(2, "No journal guides yet.")}</tbody>`;
  }
  const saveCats = async (message) => { await saveSettings({ blog_categories: JSON.stringify(bc.cats) }); toast(message); renderBlogCats(); };
  function setupBlogCats() {
    $("#blogcat-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const name = e.currentTarget.name.value.trim().slice(0, 40);
      const slug = slugify(name);
      if (!slug) { toast("Use letters or numbers in the name.", true); return; }
      if (bc.cats.some((c) => c.slug === slug)) { toast("That category already exists.", true); return; }
      bc.cats.push({ slug, name });
      e.currentTarget.reset();
      saveCats(`Category “${name}” added.`).catch((error) => toast(error.message, true));
    });
    $("#blogcat-table").addEventListener("click", (e) => {
      const mv = e.target.closest("[data-bc-move]");
      if (mv) { const i = Number(mv.dataset.bcMove), j = i + Number(mv.dataset.dir); [bc.cats[i], bc.cats[j]] = [bc.cats[j], bc.cats[i]]; saveCats("Order saved.").catch((error) => toast(error.message, true)); }
      const del = e.target.closest("[data-bc-del]");
      if (del && window.confirm("Delete this category? Its guides stay, without a category.")) {
        const [gone] = bc.cats.splice(Number(del.dataset.bcDel), 1);
        withBusy(del, async () => {
          await run(db.from("posts").update({ category: "" }).eq("category", gone.slug));
          bc.posts.forEach((p) => { if (p.category === gone.slug) p.category = ""; });
          await saveCats("Category deleted.");
        });
      }
    });
    $("#blogcat-posts").addEventListener("change", (e) => {
      const sel = e.target.closest("[data-post-cat]");
      if (!sel) return;
      run(db.from("posts").update({ category: sel.value }).eq("id", sel.dataset.postCat)).then(() => { bc.posts.find((p) => String(p.id) === sel.dataset.postCat).category = sel.value; toast("Category saved."); renderBlogCats(); }).catch((error) => toast(error.message, true));
    });
  }

  // ─── Content → FAQs ────────────────────────────────────────────────────────
  // The Help page's questions, stored as site_settings.faq_items (plain text).
  const DEFAULT_FAQS = [
    ["How do I place an order?", "Choose a plant and tap the order button to send your request on WhatsApp. Our concierge confirms availability, the final amount and delivery before the order is accepted."],
    ["Do you deliver to my area?", "Standard delivery is free across India. The concierge confirms PIN-code serviceability and an estimated delivery date on WhatsApp before your order is accepted."],
    ["How can I pay?", "Payments are arranged through the official WhatsApp concierge. Options include UPI (GPay, PhonePe or Paytm), bank transfer and QR. Pay only using the instructions the concierge sends you."],
    ["What if my plant arrives damaged?", "Contact the concierge within 7 days of delivery with your request reference and clear photos of the plant and packaging. The team reviews it and confirms eligibility. If a replacement is approved, the replacement delivery charge is paid by the customer."],
    ["How do I track my order?", "Use the Track your order page with your request reference and phone number, or ask the concierge on WhatsApp."],
    ["How do I look after my new plant?", "Each plant page lists its light and watering needs. Our plant care journal has guides on watering, light, repotting and seasonal care, and the concierge is happy to help."],
    ["Which plant suits my home?", "Browse categories or collections such as Low-light corners and Easy-water plants, or message us with a photo of your space."],
    ["Where can I read the full delivery and replacement terms?", "See the Delivery & plant promise page."]
  ].map(([q, a]) => ({ q, a }));
  const fq = { items: [] };
  async function loadFaqs() {
    const settings = await settingsMap(["faq_items"]);
    try { const list = JSON.parse(settings.faq_items || "null"); fq.items = Array.isArray(list) ? list : DEFAULT_FAQS.map((x) => ({ ...x })); } catch { fq.items = DEFAULT_FAQS.map((x) => ({ ...x })); }
    renderFaqs();
  }
  function renderFaqs() {
    $("#faq-editor").innerHTML = fq.items.map((f, i) => `<div class="card faq-edit" data-faq="${i}"><label>Question<input data-k="q" maxlength="160" value="${esc(f.q)}"></label><label>Answer<textarea data-k="a" rows="3" maxlength="1200">${esc(f.a)}</textarea></label><div class="row-actions"><button class="icon-btn sm" type="button" data-faq-move="-1" aria-label="Move up"${i === 0 ? " disabled" : ""}>↑</button><button class="icon-btn sm" type="button" data-faq-move="1" aria-label="Move down"${i === fq.items.length - 1 ? " disabled" : ""}>↓</button><button class="icon-btn sm" type="button" data-faq-del aria-label="Remove question">✕</button></div></div>`).join("") || '<p class="muted">No questions. The Help page hides its FAQ list until you add one.</p>';
  }
  function setupFaqs() {
    $("#faq-editor").addEventListener("input", (e) => { const box = e.target.closest("[data-faq]"); if (box && e.target.dataset.k) fq.items[Number(box.dataset.faq)][e.target.dataset.k] = e.target.value; });
    $("#faq-editor").addEventListener("click", (e) => {
      const box = e.target.closest("[data-faq]");
      if (!box) return;
      const i = Number(box.dataset.faq);
      const mv = e.target.closest("[data-faq-move]");
      if (mv) { const j = i + Number(mv.dataset.faqMove); [fq.items[i], fq.items[j]] = [fq.items[j], fq.items[i]]; renderFaqs(); }
      if (e.target.closest("[data-faq-del]")) { fq.items.splice(i, 1); renderFaqs(); }
    });
    $("#faq-add").addEventListener("click", () => { fq.items.push({ q: "", a: "" }); renderFaqs(); $$("#faq-editor [data-k=q]").pop()?.focus(); });
    $("#faq-save").addEventListener("click", (e) => {
      const items = fq.items.map((f) => ({ q: String(f.q || "").trim().slice(0, 160), a: String(f.a || "").trim().slice(0, 1200) }));
      if (items.some((f) => !f.q || !f.a)) { toast("Every question needs both a question and an answer.", true); return; }
      withBusy(e.currentTarget, async () => { await saveSettings({ faq_items: JSON.stringify(items) }); toast("FAQs saved. The Help page shows them now."); });
    });
  }

  // ─── Analytics → five reports ──────────────────────────────────────────────
  const REPORTS = {
    "sales-analytics": "Orders by day, average order value and order status, from real orders (unfinished checkouts are left out).",
    "revenue-reports": "Money from confirmed, paid, shipped and delivered orders by month and by how customers paid, with refunds.",
    "product-performance": "For each plant: product page visits, plants sold, sales and how many visits turned into a sale.",
    "customer-analytics": "New and returning customers, where customers are and your best customers.",
    "conversion-reports": "How many visits became orders, how many online checkouts were finished, and banner click rates."
  };
  async function loadReport(key) {
    const panel = $(`[data-section="${key}"]`);
    const days = Number($("[data-report-days]", panel).value);
    const since = daysAgo(days);
    const sinceDay = since.slice(0, 10);
    $("[data-report-hint]", panel).textContent = REPORTS[key];
    const safe = (p) => run(p).catch(() => []);
    const [orders, views, products, banners] = await Promise.all([
      safe(db.from("orders").select("id,status,payment_status,payment_preference,subtotal,items,created_at,phone_digits,customer_name,city,state").gte("created_at", since).limit(5000)),
      key === "product-performance" || key === "conversion-reports" ? safe(db.from("page_views_daily").select("day,path,views").gte("day", sinceDay).limit(20000)) : [],
      key === "product-performance" ? safe(db.from("products").select("id,name").order("name")) : [],
      key === "conversion-reports" ? safe(db.from("banner_stats_daily").select("kind,count").gte("day", sinceDay)) : []
    ]);
    const finished = (orders || []).filter((o) => o.payment_status !== "pending" && o.payment_status !== "failed");
    const live = finished.filter(isLiveOrder);
    const sum = (list) => list.reduce((n, o) => n + (Number(o.subtotal) || 0), 0);
    const stats = $("[data-report-stats]", panel);
    const body = $("[data-report-body]", panel);
    const table = (head, rows, empty) => `<div class="card"><div class="table-wrap"><table class="data-table"><thead><tr>${head.map((h) => `<th${/^(Orders|Sales|Visits|Sold|Rate|Spent|Customers|Amount|Share)/.test(h) ? ' class="num"' : ""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.length ? rows.join("") : emptyRow(head.length, empty)}</tbody></table></div></div>`;
    if (key === "sales-analytics") {
      const byDay = new Map();
      finished.forEach((o) => { const d = o.created_at.slice(0, 10); const x = byDay.get(d) || { n: 0, v: 0 }; x.n += 1; if (isLiveOrder(o)) x.v += o.subtotal; byDay.set(d, x); });
      const maxN = Math.max(...[...byDay.values()].map((x) => x.n), 1);
      const byStatus = new Map(); finished.forEach((o) => byStatus.set(o.status, (byStatus.get(o.status) || 0) + 1));
      stats.innerHTML = kpis([["Orders", finished.length], ["Sales", money(sum(live))], ["Average order", money(live.length ? sum(live) / live.length : 0)], ["Cancelled", byStatus.get("cancelled") || 0]]);
      body.innerHTML = table(["Day", "Orders", "Sales", ""], [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([d, x]) => `<tr><td>${esc(d)}</td><td class="num">${x.n}</td><td class="num">${money(x.v)}</td><td>${bar(x.n, maxN)}</td></tr>`), "No orders in this period.")
        + table(["Status", "Orders", ""], [...byStatus.entries()].map(([st, n]) => `<tr><td>${badge(st)}</td><td class="num">${n}</td><td>${bar(n, finished.length)}</td></tr>`), "No orders in this period.");
    }
    if (key === "revenue-reports") {
      const byMonth = new Map(); live.forEach((o) => { const m = o.created_at.slice(0, 7); byMonth.set(m, (byMonth.get(m) || 0) + o.subtotal); });
      const online = live.filter((o) => o.payment_status === "paid"), later = live.filter((o) => o.payment_status === "unpaid");
      const refunded = finished.filter((o) => o.payment_status === "refunded");
      const max = Math.max(...byMonth.values(), 1);
      stats.innerHTML = kpis([["Revenue", money(sum(live))], ["Paid online", money(sum(online))], ["Pay later (WhatsApp)", money(sum(later))], ["Refunded online", money(sum(refunded))]]);
      const methods = new Map(); later.forEach((o) => methods.set(o.payment_preference || "Not given", (methods.get(o.payment_preference || "Not given") || 0) + o.subtotal));
      body.innerHTML = table(["Month", "Amount", ""], [...byMonth.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([m, v]) => `<tr><td>${esc(m)}</td><td class="num">${money(v)}</td><td>${bar(v, max)}</td></tr>`), "No revenue in this period.")
        + table(["How customers paid", "Amount", "Share"], [["Online (Razorpay)", sum(online)], ...[...methods.entries()].map(([k, v]) => [`Pay later: ${k}`, v])].filter(([, v]) => v).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${money(v)}</td><td class="num">${sum(live) ? `${Math.round((v / sum(live)) * 100)}%` : "—"}</td></tr>`), "No revenue in this period.");
    }
    if (key === "product-performance") {
      const visits = new Map(); (views || []).forEach((v) => { const m = /^product\/([a-z0-9-]+)$/.exec(v.path); if (m) visits.set(m[1], (visits.get(m[1]) || 0) + v.views); });
      const sold = new Map(); live.forEach((o) => (o.items || []).forEach((l) => { const x = sold.get(l.product_id) || { units: 0, value: 0, orders: 0 }; x.units += Number(l.quantity) || 0; x.value += Number(l.line_total) || 0; x.orders += 1; sold.set(l.product_id, x); }));
      const rows = (products || []).map((p) => ({ name: p.name, visits: visits.get(p.id) || 0, ...(sold.get(p.id) || { units: 0, value: 0, orders: 0 }) })).sort((a, b) => b.value - a.value || b.visits - a.visits);
      stats.innerHTML = kpis([["Product page visits", [...visits.values()].reduce((a, b) => a + b, 0)], ["Plants sold", rows.reduce((n, r) => n + r.units, 0)], ["Plants with a sale", rows.filter((r) => r.units).length], ["Visited, not sold", rows.filter((r) => r.visits && !r.units).length]]);
      body.innerHTML = table(["Plant", "Visits", "Sold", "Sales", "Rate"], rows.map((r) => `<tr><td>${esc(r.name)}</td><td class="num">${r.visits}</td><td class="num">${r.units}</td><td class="num">${money(r.value)}</td><td class="num">${r.visits ? `${((r.orders / r.visits) * 100).toFixed(1)}%` : "—"}</td></tr>`), "No plants yet.");
    }
    if (key === "customer-analytics") {
      const all = await run(db.from("customer_summary").select("*").limit(5000)).catch(() => []);
      const inPeriod = new Set(finished.map((o) => o.phone_digits));
      const newOnes = (all || []).filter((c) => c.first_order_at >= since);
      const returning = (all || []).filter((c) => inPeriod.has(c.phone_digits) && c.first_order_at < since);
      const places = new Map(); finished.forEach((o) => { const k = `${o.city}, ${o.state}`; places.set(k, (places.get(k) || 0) + 1); });
      stats.innerHTML = kpis([["Customers who ordered", inPeriod.size], ["New customers", newOnes.length], ["Returning customers", returning.length], ["All customers", (all || []).length]]);
      body.innerHTML = table(["Place", "Orders", ""], [...places.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, n]) => `<tr><td>${esc(k)}</td><td class="num">${n}</td><td>${bar(n, finished.length)}</td></tr>`), "No orders in this period.")
        + table(["Best customers (all time)", "Orders", "Spent"], (all || []).slice().sort((a, b) => b.total_spent - a.total_spent).slice(0, 10).map((c) => `<tr><td>${esc(c.name)}<span class="cell-sub">${esc(c.city || "")}</span></td><td class="num">${c.order_count}</td><td class="num">${money(c.total_spent)}</td></tr>`), "No customers yet.");
    }
    if (key === "conversion-reports") {
      const visitTotal = (views || []).reduce((n, v) => n + v.views, 0);
      const productVisits = (views || []).filter((v) => v.path.startsWith("product/")).reduce((n, v) => n + v.views, 0);
      const started = (orders || []).filter((o) => ["pending", "failed", "paid", "refunded"].includes(o.payment_status) && o.payment_preference === "online").length || (orders || []).filter((o) => o.payment_status !== "unpaid").length;
      const paid = (orders || []).filter((o) => o.payment_status === "paid" || o.payment_status === "refunded").length;
      const bv = (banners || []).filter((b) => b.kind === "view").reduce((n, b) => n + b.count, 0), bk = (banners || []).filter((b) => b.kind === "click").reduce((n, b) => n + b.count, 0);
      const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : "—");
      stats.innerHTML = kpis([["Visits", visitTotal], ["Orders", finished.length], ["Visits → orders", pct(finished.length, visitTotal)], ["Banner click rate", pct(bk, bv)]]);
      body.innerHTML = table(["Step", "Visits", "Rate"], [
        ["All page visits", visitTotal, ""], ["Product page visits", productVisits, pct(productVisits, visitTotal)], ["Orders placed", finished.length, pct(finished.length, productVisits)], ["Orders confirmed or paid", live.length, pct(live.length, finished.length)]
      ].map(([k, n, r]) => `<tr><td>${esc(k)}</td><td class="num">${n}</td><td class="num">${r}</td></tr>`), "")
        + table(["Online checkout", "Orders", "Rate"], [["Started", started, ""], ["Paid", paid, pct(paid, started)], ["Not finished", Math.max(0, started - paid), pct(Math.max(0, started - paid), started)]].map(([k, n, r]) => `<tr><td>${esc(k)}</td><td class="num">${n}</td><td class="num">${r}</td></tr>`), "");
    }
  }

  // ─── Publish Manager → Publishing Status, Drafts, Scheduled, Rollback ──────
  const pub = { pages: [], globals: [], slides: [], posts: [] };
  async function loadPubData() {
    const safe = (p) => run(p).catch(() => []);
    const [pages, globals, slides, posts] = await Promise.all([
      safe(db.from("cms_pages").select("id,slug,title,kind,target_path,status,draft,published,published_version,published_at,publish_at,updated_at").neq("status", "archived").order("updated_at", { ascending: false })),
      safe(db.from("cms_globals").select("key,draft,published,published_version,published_at,updated_at")),
      safe(db.from("hero_slides").select("id,draft,published,updated_at,published_at")),
      safe(db.from("posts").select("id,title,is_published,updated_at"))
    ]);
    Object.assign(pub, { pages: pages || [], globals: globals || [], slides: slides || [], posts: posts || [] });
  }
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  function pubItems() {
    const pageName = (p) => (p.kind === "overlay" ? `Page edit: ${p.target_path || p.title}` : `Builder page: ${p.title}`);
    const items = [
      ...pub.pages.map((p) => ({ what: pageName(p), type: p.kind === "overlay" ? "Page edit" : "Page", state: p.publish_at ? "scheduled" : !p.published ? "draft" : same(p.draft, p.published) ? "live" : "changed", at: p.updated_at, when: p.publish_at, link: p.kind === "overlay" ? "#visual-editor" : "#builder" })),
      ...pub.globals.map((g) => ({ what: { theme: "Theme", header: "Menu & announcement", footer: "Footer" }[g.key] || g.key, type: "Site-wide", state: !g.published ? (same(g.draft, {}) ? "original" : "draft") : same(g.draft, g.published) ? "live" : "changed", at: g.updated_at, link: g.key === "theme" ? "#theme" : "#navigation" })),
      ...pub.slides.map((s, i) => ({ what: `Hero slide: ${s.draft?.plant_name || s.published?.plant_name || i + 1}`, type: "Slide", state: !s.published ? "draft" : same(s.draft, s.published) ? "live" : "changed", at: s.updated_at, link: "#slider" })),
      ...pub.posts.map((p) => ({ what: `Journal: ${p.title}`, type: "Guide", state: p.is_published ? "live" : "draft", at: p.updated_at, link: "#content" }))
    ];
    return items;
  }
  const STATE_BADGE = { live: '<span class="badge badge-ok">Live</span>', changed: '<span class="badge badge-warn">Unpublished changes</span>', draft: '<span class="badge badge-pending">Draft</span>', scheduled: '<span class="badge badge-confirmed">Scheduled</span>', original: '<span class="badge">Original design</span>' };
  async function loadPubStatus() {
    await loadPubData();
    const items = pubItems();
    const count = (s) => items.filter((i) => i.state === s).length;
    $("#pubstat-stats").innerHTML = kpis([["Live", count("live")], ["Unpublished changes", count("changed")], ["Drafts", count("draft")], ["Scheduled", count("scheduled")]]);
    $("#pubstat-table").innerHTML = `<thead><tr><th>Item</th><th>Type</th><th>Status</th><th class="hide-sm">Last change</th><th></th></tr></thead><tbody>${items.length ? items.map((i) => `<tr><td>${esc(i.what)}</td><td>${esc(i.type)}</td><td>${STATE_BADGE[i.state]}${i.when ? `<span class="cell-sub">${dateTime(i.when)}</span>` : ""}</td><td class="hide-sm">${i.at ? dateTime(i.at) : "—"}</td><td><a class="btn btn-small" href="${i.link}">Open</a></td></tr>`).join("") : emptyRow(5, "Nothing to publish yet.")}</tbody>`;
  }
  async function loadDrafts() {
    await loadPubData();
    const items = pubItems().filter((i) => ["draft", "changed", "scheduled"].includes(i.state));
    $("#drafts-table").innerHTML = `<thead><tr><th>Item</th><th>Type</th><th>Status</th><th class="hide-sm">Last change</th><th></th></tr></thead><tbody>${items.length ? items.map((i) => `<tr><td>${esc(i.what)}</td><td>${esc(i.type)}</td><td>${STATE_BADGE[i.state]}</td><td class="hide-sm">${i.at ? dateTime(i.at) : "—"}</td><td><a class="btn btn-small" href="${i.link}">Open</a></td></tr>`).join("") : emptyRow(5, "No drafts: everything saved is live.")}</tbody>`;
  }
  async function loadScheduled() {
    await loadPubData();
    const pages = pub.pages;
    $("#schedule-form [name=page]").innerHTML = pages.length ? pages.map((p) => `<option value="${esc(p.id)}">${esc(p.kind === "overlay" ? `Page edit: ${p.target_path || p.title}` : p.title)}</option>`).join("") : '<option value="">No pages yet</option>';
    const soon = new Date(Date.now() + 3600000);
    const local = new Date(soon.getTime() - soon.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    $("#schedule-form [name=at]").min = local.slice(0, 16);
    if (!$("#schedule-form [name=at]").value) $("#schedule-form [name=at]").value = local;
    const list = pages.filter((p) => p.publish_at).sort((a, b) => (a.publish_at > b.publish_at ? 1 : -1));
    $("#schedule-table").innerHTML = `<thead><tr><th>Page</th><th>Goes live</th><th></th></tr></thead><tbody>${list.length ? list.map((p) => `<tr><td>${esc(p.kind === "overlay" ? `Page edit: ${p.target_path || p.title}` : p.title)}</td><td>${dateTime(p.publish_at)}</td><td><button class="btn btn-small" type="button" data-unschedule="${esc(p.id)}">Cancel</button></td></tr>`).join("") : emptyRow(3, "Nothing scheduled.")}</tbody>`;
  }
  function setupScheduled() {
    $("#schedule-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const at = new Date(f.at.value);
      if (!f.page.value) { toast("Create a page first.", true); return; }
      if (!(at > new Date())) { toast("Choose a time in the future.", true); return; }
      withBusy($("button[type=submit]", f), async () => { await run(db.rpc("cms_schedule_page", { p_id: f.page.value, p_at: at.toISOString() })); toast(`Scheduled for ${dateTime(at.toISOString())}.`); await loadScheduled(); });
    });
    $("#schedule-table").addEventListener("click", (e) => {
      const b = e.target.closest("[data-unschedule]");
      if (b) withBusy(b, async () => { await run(db.rpc("cms_schedule_page", { p_id: b.dataset.unschedule, p_at: null })); toast("Schedule cancelled. The page stays a draft."); await loadScheduled(); });
    });
  }
  const rb = { versions: [] };
  async function loadRollback() {
    await loadPubData();
    rb.versions = await run(db.from("cms_versions").select("entity,entity_id,version,created_at,created_by,note").in("entity", ["page", "global"]).order("created_at", { ascending: false }).limit(500)) || [];
    renderRollback();
  }
  function renderRollback() {
    const filter = $("#rollback-entity").value;
    const nameOf = (v) => (v.entity === "global" ? ({ theme: "Theme", header: "Menu & announcement", footer: "Footer" }[v.entity_id] || v.entity_id) : (() => { const p = pub.pages.find((x) => x.id === v.entity_id); return p ? (p.kind === "overlay" ? `Page edit: ${p.target_path || p.title}` : p.title) : "Deleted page"; })());
    const current = (v) => (v.entity === "global" ? pub.globals.find((g) => g.key === v.entity_id)?.published_version : pub.pages.find((p) => p.id === v.entity_id)?.published_version) === v.version;
    const list = rb.versions.filter((v) => !filter || v.entity === filter);
    $("#rollback-table").innerHTML = `<thead><tr><th>What</th><th class="num">Version</th><th>Published</th><th class="hide-sm">By</th><th></th></tr></thead><tbody>${list.length ? list.map((v) => `<tr><td>${esc(nameOf(v))}${v.note ? `<span class="cell-sub">${esc(v.note)}</span>` : ""}</td><td class="num">${v.version}</td><td>${dateTime(v.created_at)}</td><td class="hide-sm">${esc(v.created_by || "")}</td><td>${current(v) ? '<span class="badge badge-ok">Live now</span>' : `<button class="btn btn-small" type="button" data-rollback="${esc(v.entity)}|${esc(v.entity_id)}|${v.version}">Roll back to this</button>`}</td></tr>`).join("") : emptyRow(5, "No published versions yet.")}</tbody>`;
  }
  function setupRollback() {
    $("#rollback-entity").addEventListener("change", renderRollback);
    $("#rollback-table").addEventListener("click", (e) => {
      const b = e.target.closest("[data-rollback]");
      if (!b) return;
      const [entity, id, version] = b.dataset.rollback.split("|");
      if (!window.confirm(`Roll back to version ${version}? It goes live straight away; the current version stays in this list.`)) return;
      withBusy(b, async () => {
        if (entity === "global") await run(db.rpc("cms_restore_global_version", { p_key: id, p_version: Number(version), p_publish: true }));
        else await run(db.rpc("cms_restore_page_version", { p_id: id, p_version: Number(version), p_publish: true }));
        toast(`Rolled back to version ${version}. It is live now.`);
        await loadRollback();
      });
    });
  }

  // ─── System Settings → Store Information ───────────────────────────────────
  const STORE_KEYS = ["store_name", "store_phone", "store_email", "store_hours", "store_address", "store_gstin"];
  async function loadStore() {
    const s = await settingsMap(STORE_KEYS);
    const f = $("#store-form");
    STORE_KEYS.forEach((k) => { f[k].value = s[k] || ""; });
  }
  function setupStore() {
    $("#store-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const values = Object.fromEntries(STORE_KEYS.map((k) => [k, f[k].value.trim()]));
      values.store_gstin = values.store_gstin.toUpperCase();
      if (values.store_gstin && !/^[0-9A-Z]{15}$/.test(values.store_gstin)) { toast("A GSTIN has 15 letters and numbers.", true); return; }
      withBusy($("button[type=submit]", f), async () => { await saveSettings(values); toast("Store details saved. The Help page shows them now."); });
    });
  }

  // ─── System Settings → Notifications (this browser) ────────────────────────
  const NKEY = "disom-admin-notify";
  const nPrefs = () => { try { return JSON.parse(localStorage.getItem(NKEY) || "{}") || {}; } catch { return {}; } };
  function loadNotifications() {
    const p = nPrefs();
    const f = $("#notify-form");
    ["orders", "messages", "chats", "returns", "lowstock"].forEach((k) => { f[k].checked = Boolean(p[k]); });
    const perm = "Notification" in window ? Notification.permission : "unsupported";
    $("#notify-permission").textContent = perm === "granted" ? "Pop-ups are allowed in this browser." : perm === "denied" ? "This browser blocks pop-ups from the admin. Allow notifications for this site in the browser's settings." : perm === "unsupported" ? "This browser cannot show pop-ups; new items still show in the bell at the top." : "When you save, the browser asks whether to allow pop-ups.";
    return Promise.resolve();
  }
  function notify(text) {
    toast(text);
    try { if ("Notification" in window && Notification.permission === "granted") new Notification("Disom Baha admin", { body: text, icon: "../assets/brand/favicon.png" }); } catch { /* Not available. */ }
  }
  const seen = {};
  async function pollNotifications() {
    const p = nPrefs();
    if (!Object.values(p).some(Boolean) || $("#app-view").hidden || !db) return;
    const count = async (q) => (await q).count || 0;
    const checks = {
      orders: () => count(db.from("orders").select("id", { count: "exact", head: true }).neq("payment_status", "pending")),
      messages: () => count(db.from("contact_messages").select("id", { count: "exact", head: true })),
      chats: () => count(db.from("chat_threads").select("id", { count: "exact", head: true }).eq("admin_unread", true)),
      returns: () => count(db.from("order_returns").select("id", { count: "exact", head: true })),
      lowstock: async () => { const s = await settingsMap(["low_stock_threshold"]); const t = Number(s.low_stock_threshold ?? 5); return count(db.from("products").select("id", { count: "exact", head: true }).eq("is_active", true).lte("stock", Number.isFinite(t) ? t : 5)); }
    };
    const LABEL = { orders: "New order received", messages: "New contact message", chats: "New chat message", returns: "New return or refund case", lowstock: "A plant is running low on stock" };
    for (const [k, fn] of Object.entries(checks)) {
      if (!p[k]) continue;
      try { const n = await fn(); if (seen[k] != null && n > seen[k]) notify(LABEL[k]); seen[k] = n; } catch { /* Try again next time. */ }
    }
  }
  function setupNotifications() {
    $("#notify-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const prefs = Object.fromEntries(["orders", "messages", "chats", "returns", "lowstock"].map((k) => [k, f[k].checked]));
      try { localStorage.setItem(NKEY, JSON.stringify(prefs)); } catch { /* Not available. */ }
      if (Object.values(prefs).some(Boolean) && "Notification" in window && Notification.permission === "default") { try { await Notification.requestPermission(); } catch { /* Ignored. */ } }
      Object.keys(seen).forEach((k) => delete seen[k]);
      pollNotifications();
      toast("Notification choices saved for this browser.");
      loadNotifications();
    });
    $("#notify-test").addEventListener("click", () => notify("Test: notifications are working."));
    setInterval(pollNotifications, 60000);
  }

  // ─── System Settings → Backup & Restore ────────────────────────────────────
  const BACKUP_TABLES = ["products", "categories", "collections", "collection_products", "product_images", "posts", "site_settings", "page_seo", "cms_globals", "cms_pages", "cms_sections", "cms_redirects", "hero_slides", "suppliers"];
  const PERSONAL_TABLES = ["orders", "order_returns", "contact_messages", "reviews", "newsletter_subscribers"];
  // Restore adds or updates rows by their key; nothing is deleted.
  const RESTORE = { products: "id", categories: "slug", posts: "slug", site_settings: "key", page_seo: "path", suppliers: "id", cms_redirects: "from_path" };
  function setupBackup() {
    $("#sitebackup-download").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
      const tables = [...BACKUP_TABLES, ...($("#sitebackup-personal").checked ? PERSONAL_TABLES : [])];
      const data = { app: "disom-baha", version: 1, created_at: new Date().toISOString(), tables: {} };
      for (const t of tables) { try { data.tables[t] = await run(db.from(t).select("*").limit(10000)) || []; } catch { data.tables[t] = { error: "could not be read" }; } }
      downloadFile(`disom-baha-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 1), "application/json");
      toast("Backup downloaded. Keep the file somewhere safe.");
    }));
    $("#siterestore-file").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      const box = $("#siterestore-preview");
      if (!file) { box.innerHTML = ""; return; }
      let data;
      try { data = JSON.parse(await file.text()); } catch { box.innerHTML = '<p class="muted">That file is not a Disom Baha backup.</p>'; return; }
      if (data?.app !== "disom-baha" || typeof data.tables !== "object") { box.innerHTML = '<p class="muted">That file is not a Disom Baha backup.</p>'; return; }
      const usable = Object.keys(RESTORE).filter((t) => Array.isArray(data.tables[t]) && data.tables[t].length);
      box.innerHTML = usable.length ? `<p>Backup from ${dateTime(data.created_at)}. Choose what to restore; existing items with the same key are updated, others are added. Nothing is deleted.</p>${usable.map((t) => `<label class="check"><input type="checkbox" data-restore-table="${t}"> ${esc(t.replace(/_/g, " "))} (${data.tables[t].length})</label>`).join("")}<div class="toolbar"><button class="btn btn-primary" type="button" id="siterestore-run">Restore selected</button></div>` : '<p class="muted">This backup has nothing that can be restored here.</p>';
      $("#siterestore-run")?.addEventListener("click", (ev) => {
        const chosen = $$("[data-restore-table]:checked").map((c) => c.dataset.restoreTable);
        if (!chosen.length) { toast("Tick what to restore.", true); return; }
        if (!window.confirm(`Restore ${chosen.join(", ")}? Matching items are overwritten with the backup's version.`)) return;
        withBusy(ev.currentTarget, async () => {
          for (const t of chosen) {
            const rows = data.tables[t].map((r) => { const copy = { ...r }; if (t === "posts") delete copy.id; delete copy.created_at; delete copy.updated_at; return copy; });
            await run(db.from(t).upsert(rows, { onConflict: RESTORE[t] }));
          }
          toast("Restore finished.");
        });
      });
    });
  }

  // ─── System Settings → Activity Logs; Users → Login History ────────────────
  const lg = { rows: [] };
  async function loadLogs() { lg.rows = await run(db.from("cms_audit_log").select("*").order("at", { ascending: false }).limit(2000)) || []; renderLogs(); }
  const logRows = () => { const term = $("#logs-search").value.trim().toLowerCase(); return lg.rows.filter((r) => !term || `${r.actor_email} ${r.action} ${r.entity} ${r.entity_id}`.toLowerCase().includes(term)); };
  function renderLogs() {
    const rows = logRows();
    $("#logs-table").innerHTML = `<thead><tr><th>When</th><th>Who</th><th>Action</th><th>Item</th></tr></thead><tbody>${rows.length ? rows.slice(0, 1000).map((r) => `<tr><td>${dateTime(r.at)}</td><td>${esc(r.actor_email || (r.action.startsWith("schedule") ? "Scheduler" : "System"))}</td><td>${esc(r.action.replace(/_/g, " "))}</td><td>${esc(r.entity.replace(/^cms_/, ""))}<span class="cell-sub">${esc(r.entity_id)}</span></td></tr>`).join("") : emptyRow(4, "No activity yet.")}</tbody>`;
  }
  async function loadLogins() {
    const rows = await run(db.from("admin_logins").select("*").order("at", { ascending: false }).limit(500)) || [];
    const browser = (ua) => { const b = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser"; const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone / iPad" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : ""; return `${b}${os ? ` on ${os}` : ""}`; };
    $("#logins-table").innerHTML = `<thead><tr><th>When</th><th>Who</th><th>Browser</th></tr></thead><tbody>${rows.length ? rows.map((r) => `<tr><td>${dateTime(r.at)}</td><td>${esc(r.email)}</td><td>${esc(browser(r.user_agent || ""))}</td></tr>`).join("") : emptyRow(3, "No sign-ins recorded yet.")}</tbody>`;
  }
  function setupLogs() {
    $("#logs-search").addEventListener("input", renderLogs);
    $("#logs-export").addEventListener("click", () => {
      const rows = [["When", "Who", "Action", "Item", "Id"]];
      logRows().forEach((r) => rows.push([r.at, r.actor_email, r.action, r.entity, r.entity_id]));
      downloadFile(`disom-baha-activity-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows), "text/csv");
    });
  }

  // ─── Wire up ───────────────────────────────────────────────────────────────
  Object.assign(sections, {
    "customer-groups": loadGroups, "customer-activity": loadActivity, inquiries: loadInquiries,
    "blog-categories": loadBlogCats, faqs: loadFaqs,
    "publishing-status": loadPubStatus, drafts: loadDrafts, "scheduled-publishing": loadScheduled, rollback: loadRollback,
    "store-info": loadStore, notifications: loadNotifications, backup: () => Promise.resolve(), "activity-logs": loadLogs, "login-history": loadLogins
  });
  Object.keys(REPORTS).forEach((key) => { sections[key] = () => loadReport(key); });
  Object.assign(VIEW_ALIASES, {
    "plant-care-guides": { section: "content", title: "Plant Care Guides", after: () => $("#journal-guides")?.scrollIntoView({ block: "start" }) },
    "general-settings": { section: "content", title: "General Settings", after: () => $("#settings-form")?.scrollIntoView({ block: "start" }) },
    "contact-submissions": { section: "messages", title: "Contact Form Submissions" },
    "support-tickets": { section: "inquiries", title: "Support Tickets", after: () => { $("#inquiries-filter").value = "open"; renderInquiries(); } }
  });
  setupGroups();
  setupBlogCats();
  setupFaqs();
  setupScheduled();
  setupRollback();
  setupStore();
  setupNotifications();
  setupBackup();
  setupLogs();
  $("#activity-days").addEventListener("change", () => loadActivity().catch((error) => toast(error.message, true)));
  $("#activity-type").addEventListener("change", () => loadActivity().catch((error) => toast(error.message, true)));
  $("#inquiries-filter").addEventListener("change", renderInquiries);
  $("#inquiries-search").addEventListener("input", renderInquiries);
  $$("[data-report-days]").forEach((sel) => sel.addEventListener("change", () => loadReport(sel.closest("[data-section]").dataset.section).catch((error) => toast(error.message, true))));
})();
