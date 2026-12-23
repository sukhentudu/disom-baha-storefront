"use strict";

// Disom Baha admin panel. Every read and write goes through Supabase, where the
// rules in supabase/schema.sql allow it only for accounts listed in admin_users.

const config = window.DISOM_BAHA_CONFIG || {};
const SUPABASE_URL = String(config.supabaseUrl || "").trim().replace(/\/+$/, "");
const SUPABASE_KEY = String(config.supabaseAnonKey || "").trim();
const SITE_URL = String(config.siteUrl || new URL("../", window.location.href).href).replace(/\/?$/, "/");
const IMAGE_BUCKET = "site-images";
const ORDER_STATUSES = ["new", "confirmed", "paid", "shipped", "delivered", "cancelled"];
const SALE_STATUSES = new Set(["confirmed", "paid", "shipped", "delivered"]);
const PAYMENT_LABELS = { unpaid: ["Pay later", ""], pending: ["Not paid yet", "badge-warn"], paid: ["Paid online", "badge-ok"], failed: ["Payment failed", "badge-bad"], refunded: ["Refunded", ""] };

// Online checkouts that were started but never paid are hidden unless asked for.
const isUnfinishedCheckout = (order) => order.payment_status === "pending" || order.payment_status === "failed";
// Money actually received (online) or confirmed by the admin (WhatsApp orders).
const isSale = (order) => order.payment_status === "paid" || (order.payment_status === "unpaid" && SALE_STATUSES.has(order.status));
// Orders that need the admin to do something: new WhatsApp requests, and paid orders not yet shipped.
const needsAction = (order) => (order.payment_status === "unpaid" && order.status === "new")
  || (order.payment_status === "paid" && ["new", "confirmed", "paid"].includes(order.status));

function paymentBadge(status) {
  const [label, tone] = PAYMENT_LABELS[status] || [status, ""];
  return `<span class="badge ${tone}">${esc(label)}</span>`;
}
const KNOWN_CATEGORIES = ["indoor", "pet-friendly", "low-maintenance", "air-purifying", "pots-planters", "low-light", "medium-light", "bright-light"];
const SEO_PAGES = [
  { path: "index.html", label: "Home page" },
  { path: "product.html", label: "Product pages" },
  { path: "policies.html", label: "Delivery & promise" },
  { path: "journal.html", label: "Journal" }
];

let db = null;
let currentUser = null;
let bootedApp = false;
// A password-reset link opens this page signed in; show the new-password form
// instead of the dashboard until a new password is saved.
let recoveryMode = /type=recovery/.test(window.location.hash);
const state = { orders: [], products: [], customers: [], messages: [], posts: [], seo: [], settings: {} };

// ─── Helpers ────────────────────────────────────────────────────────────────

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
const money = (amount) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(amount) || 0);
const number = (value) => new Intl.NumberFormat("en-IN").format(Number(value) || 0);
const dateTime = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—");
const dateOnly = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { dateStyle: "medium" }) : "—");
const digits = (value) => String(value || "").replace(/\D/g, "");
// Page views are counted by India date, so day ranges use the same calendar.
const istDay = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(date);

function whatsappLink(phone, text = "") {
  let d = digits(phone);
  if (d.length === 10) d = `91${d}`;
  return `https://wa.me/${d}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

let toastTimer;
function toast(message, isError = false) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.toggle("is-error", isError);
  node.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("is-visible"), isError ? 6000 : 3000);
}

// Runs a Supabase call and turns its { data, error } result into a value or a thrown error.
async function run(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message || "Something went wrong");
  return data;
}

async function withBusy(button, task) {
  if (button) button.disabled = true;
  try { return await task(); }
  catch (error) { toast(error.message, true); return undefined; }
  finally { if (button) button.disabled = false; }
}

function showOnly(viewId) {
  ["setup-view", "login-view", "reset-view", "mfa-view", "denied-view", "app-view"].forEach((id) => { $(`#${id}`).hidden = id !== viewId; });
}

function badge(status) {
  return `<span class="badge badge-${esc(status)}">${esc(status)}</span>`;
}

function emptyRow(columns, text) {
  return `<tr><td class="empty" colspan="${columns}">${esc(text)}</td></tr>`;
}

function downloadFile(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function toCsv(rows) {
  return rows.map((row) => row.map((cell) => {
    let text = String(cell ?? "");
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // keep spreadsheets from running formulas
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(",")).join("\n");
}

// ─── Sign in ────────────────────────────────────────────────────────────────

async function handleSession(session) {
  currentUser = session?.user || null;
  if (!currentUser) { bootedApp = false; showOnly("login-view"); return; }
  // Two-step login: an account with a verified authenticator factor must enter
  // its code before the database treats it as an admin (see is_admin()).
  if (await needsMfaCode()) {
    showOnly("mfa-view");
    $("#mfa-form input[name=code]").focus();
    return;
  }
  let role = null;
  try { role = await run(db.rpc("my_admin_role")); }
  catch {
    // Before the staff-roles upgrade only owners exist.
    try { role = (await run(db.rpc("is_admin"))) ? "owner" : null; } catch (error) { toast(`Could not check admin access: ${error.message}`, true); }
  }
  state.role = role;
  window.staffRoles?.apply(role);
  if (!role) {
    $("#denied-email").textContent = currentUser.email || "this account";
    showOnly("denied-view");
    return;
  }
  $("#signed-in-as").textContent = currentUser.email || "";
  showUser();
  showOnly("app-view");
  db.rpc("record_admin_login", { p_user_agent: navigator.userAgent.slice(0, 300) }).then(() => {}, () => {});
  if (!bootedApp) { bootedApp = true; route(); refreshBadges(); subscribeToChat(); }
}

async function needsMfaCode() {
  const { data, error } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) return false;
  return data.nextLevel === "aal2" && data.currentLevel !== "aal2";
}

async function verifiedTotpFactor() {
  const { data, error } = await db.auth.mfa.listFactors();
  if (error) throw new Error(error.message);
  return (data?.totp || []).find((factor) => factor.status === "verified") || null;
}

const sixDigits = (value) => String(value || "").replace(/\s/g, "");

function setupAuthForms() {
  $("#mfa-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const status = $(".form-status", form);
    status.textContent = "";
    await withBusy($("button[type=submit]", form), async () => {
      const factor = await verifiedTotpFactor();
      if (!factor) { status.textContent = "No authenticator is set up for this account. Sign in again."; return; }
      const { error } = await db.auth.mfa.challengeAndVerify({ factorId: factor.id, code: sixDigits(form.code.value) });
      if (error) { status.textContent = /invalid|expired/i.test(error.message) ? "That code didn't work. Check the time on your phone and try the newest code." : error.message; return; }
      form.reset();
      const { data } = await db.auth.getSession();
      handleSession(data.session);
    });
  });

  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const status = $(".form-status", form);
    status.textContent = "";
    await withBusy($("button[type=submit]", form), async () => {
      const { error } = await db.auth.signInWithPassword({ email: form.email.value.trim(), password: form.password.value });
      if (error) status.textContent = error.message === "Invalid login credentials" ? "That email and password don't match." : error.message;
      else form.reset();
    });
  });

  $("#forgot-password").addEventListener("click", async () => {
    const form = $("#login-form");
    const status = $(".form-status", form);
    const email = form.email.value.trim();
    if (!email) { status.textContent = "Type your email first, then click “Forgot password?” again."; form.email.focus(); return; }
    const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: window.location.href.split("#")[0] });
    status.textContent = error ? error.message : "If that email has an account, a reset link is on its way.";
  });

  $("#reset-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const status = $(".form-status", form);
    await withBusy($("button[type=submit]", form), async () => {
      const { error } = await db.auth.updateUser({ password: form.password.value });
      if (error) { status.textContent = error.message; return; }
      form.reset();
      recoveryMode = false;
      toast("Password saved");
      const { data } = await db.auth.getSession();
      handleSession(data.session);
    });
  });

  document.addEventListener("click", async (event) => {
    if (!event.target.closest('[data-action="sign-out"]')) return;
    await db.auth.signOut();
    window.location.hash = "";
  });
}

// ─── Navigation ─────────────────────────────────────────────────────────────

const sections = {
  dashboard: loadDashboard, orders: loadOrders, products: loadProducts, customers: loadCustomers,
  messages: loadMessages, chat: loadChat, reviews: loadReviews, pages: loadPages, content: loadContent, seo: loadSeo, analytics: loadAnalytics, uptime: loadUptime, team: loadTeam,
  security: loadSecurity, api: loadApi, roadmap: loadRoadmap, returns: loadReturns, payments: loadPayments
};
// Sales & Orders → Pending / Processing / Shipped / Delivered: the Orders
// screen with its status filter set.
const ORDER_VIEWS = {
  "orders-pending": ["new", "Pending orders"],
  "orders-processing": ["processing", "Processing orders"],
  "orders-shipped": ["shipped", "Shipped orders"],
  "orders-delivered": ["delivered", "Delivered orders"]
};

function route() {
  if ($("#app-view").hidden) return;
  const name = window.location.hash.replace("#", "") || "dashboard";
  const view = ORDER_VIEWS[name];
  const alias = VIEW_ALIASES[name];
  let section = view ? "orders" : alias ? alias.section : sections[name] ? name : "dashboard";
  // Staff (packer / support) only open their own screens (staff-roles.js).
  const allowed = window.staffRoles?.allowed(state.role);
  if (allowed && !allowed.includes(section)) { window.location.hash = allowed[0]; return; }
  // A menu item that opens another screen under its own name (e.g. Contact
  // Form Submissions → Messages) shows that name as the screen's heading.
  $$("[data-section] .panel-head h1[data-alias-title]").forEach((h) => { h.textContent = h.dataset.aliasTitle; delete h.dataset.aliasTitle; });
  if (alias) { const h = $(`[data-section="${alias.section}"] .panel-head h1`); if (h) { h.dataset.aliasTitle = h.textContent; h.textContent = alias.title; } }
  if (section === "orders") {
    if (view) { $("#orders-status").value = view[0]; $("#orders-payment").value = ""; }
    else if (state.orderView) $("#orders-status").value = "";
    state.orderView = view ? name : null;
    $("#orders-title").textContent = view ? view[1] : "Orders";
  }
  $$("[data-section]").forEach((panel) => { panel.hidden = panel.dataset.section !== section; });
  // The menu link for this address, or the screen's own link when the address
  // has none (old links such as #orders-pending or #support-tickets).
  const navKey = view || alias ? name : section;
  const activeNav = $(`[data-nav="${navKey}"]`) ? navKey : section;
  $$("[data-nav]").forEach((link) => link.classList.toggle("is-active", link.dataset.nav === activeNav));
  updateShell(view || alias ? name : section);
  $("#content").focus({ preventScroll: true });
  sections[section]().then(() => alias?.after?.()).catch((error) => toast(error.message, true));
}
// Filled in by the screens that add aliases (platform-admin.js).
const VIEW_ALIASES = {};

async function refreshBadges() {
  try {
    const [orders, messages, chats, reviews] = await Promise.all([
      db.from("orders").select("id", { count: "exact", head: true })
        .or("and(payment_status.eq.unpaid,status.eq.new),and(payment_status.eq.paid,status.in.(new,confirmed,paid))"),
      db.from("contact_messages").select("id", { count: "exact", head: true }).eq("status", "new"),
      db.from("chat_threads").select("id", { count: "exact", head: true }).eq("admin_unread", true),
      db.from("reviews").select("id", { count: "exact", head: true }).eq("status", "pending")
    ]);
    const set = (id, count) => { const node = $(id); node.textContent = count || ""; node.hidden = !count; };
    set("#badge-orders", orders.count);
    set("#badge-messages", messages.count);
    set("#badge-chat", chats.count);
    set("#badge-reviews", reviews.count);
    const slides = await db.from("hero_slides").select("draft,published");
    const pendingSlides = (slides.data || []).filter((r) => JSON.stringify(r.draft) !== JSON.stringify(r.published)).length;
    set("#badge-slider", pendingSlides);
    updateNotices({ orders: orders.count || 0, messages: messages.count || 0, chats: chats.count || 0, reviews: reviews.count || 0, slides: pendingSlides });
  } catch { /* Badges are optional. */ }
}

// Bell, Publish button and the group badges in the sidebar follow the counts.
function updateNotices(counts) {
  const items = [
    [counts.orders, "order", "orders", "need action", "#orders"],
    [counts.messages, "new message", "new messages", "", "#messages"],
    [counts.chats, "unread chat", "unread chats", "", "#chat"],
    [counts.reviews, "review", "reviews", "to approve", "#reviews"],
    [counts.slides, "slide", "slides", "with unpublished changes", "#slider"]
  ].filter(([n]) => n > 0);
  $(".bell-dot").hidden = !items.length;
  $("#bell-list").innerHTML = items.length
    ? items.map(([n, one, many, tail, href]) => `<a href="${href}"><strong>${n}</strong> ${n === 1 ? one : many} ${tail}</a>`).join("")
    : '<p class="muted">You\'re all caught up.</p>';
  $("#publish-count").textContent = counts.slides || "";
  $("#publish-count").hidden = !counts.slides;
  $("#publish-btn").title = counts.slides ? `${counts.slides} homepage slide${counts.slides === 1 ? " has" : "s have"} unpublished changes` : "Publish homepage changes";
  $$(".nav-grp").forEach((grp) => {
    const sum = $$(".nav-badge", grp).reduce((total, b) => total + (Number(b.textContent) || 0), 0);
    const badge = $(".grp-badge", grp);
    badge.textContent = sum || "";
    badge.hidden = !sum || grp.open;
  });
}

// ─── Dashboard ──────────────────────────────────────────────────────────────

// Dashboard: real numbers only. Revenue counts paid online orders and
// confirmed WhatsApp orders (isSale); unfinished online checkouts are ignored.
// Trends compare the last 30 days with the 30 days before.
const dashData = { sales: [], views: [] };

function displayName() {
  const meta = currentUser?.user_metadata || {};
  if (meta.full_name) return String(meta.full_name);
  const base = (currentUser?.email || "").split("@")[0].replace(/[._\d]+/g, " ").trim();
  return base ? base.replace(/\b\w/g, (c) => c.toUpperCase()) : "Admin";
}

function trend(current, previous, kind = "pct") {
  if (!current && !previous) return '<small class="trend flat">— vs last 30 days</small>';
  if (!previous) return `<small class="trend up">${icon("arrowUp")}New in the last 30 days</small>`;
  const change = ((current - previous) / previous) * 100;
  const dir = change > 0 ? "up" : change < 0 ? "down" : "flat";
  const text = kind === "count" ? `${current - previous > 0 ? "+" : ""}${number(current - previous)}` : `${change > 0 ? "+" : ""}${change.toFixed(1)}%`;
  return `<small class="trend ${dir}">${dir === "up" ? icon("arrowUp") : dir === "down" ? icon("arrowDown") : ""}${text} vs last 30 days</small>`;
}

function relTime(iso) {
  const mins = Math.round((Date.now() - new Date(iso)) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days} day${days === 1 ? "" : "s"} ago` : dateOnly(iso);
}

const initials = (name) => String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

async function loadDashboard() {
  const name = displayName();
  $("#dash-greeting").textContent = `Welcome back, ${name} 👋`;
  const preview = $("#dash-preview");
  if (!preview.src) { preview.addEventListener("load", measurePreview, { once: true }); preview.src = "../index.html"; }

  const day = 86400000;
  const since90 = istDay(new Date(Date.now() - 89 * day));
  const [orders, products, views, slides, cmsPages, posts, versions, audit, seo] = await Promise.all([
    run(db.from("orders").select("id,reference,status,payment_status,subtotal,customer_name,city,created_at,admin_note,items").order("created_at", { ascending: false }).limit(1000)),
    run(db.from("products").select("id,name,stock,is_active,is_demo,image,created_at,price")),
    run(db.from("page_views_daily").select("day,views").gte("day", since90)),
    db.from("hero_slides").select("id,draft,published"),
    db.from("cms_pages").select("id,status"),
    db.from("posts").select("id,is_published"),
    db.from("homepage_versions").select("id,created_at,created_by,reason").order("id", { ascending: false }).limit(8),
    db.from("cms_audit_log").select("at,actor_email,action,entity,entity_id").order("at", { ascending: false }).limit(8),
    db.from("page_seo").select("path,title,description")
  ]);
  const real = orders.filter((order) => !isUnfinishedCheckout(order));
  const sales = real.filter(isSale);
  const inWindow = (iso, from, to) => { const t = new Date(iso).getTime(); return t >= Date.now() - from * day && t < Date.now() - to * day; };
  const sum = (list) => list.reduce((total, o) => total + o.subtotal, 0);
  const viewsBetween = (from, to) => views.filter((v) => v.day >= istDay(new Date(Date.now() - (from - 1) * day)) && v.day <= istDay(new Date(Date.now() - to * day))).reduce((t, v) => t + v.views, 0);
  const active = products.filter((p) => p.is_active);
  dashData.sales = sales;
  dashData.views = views;

  const cur = { sales: sum(sales.filter((o) => inWindow(o.created_at, 30, 0))), orders: real.filter((o) => inWindow(o.created_at, 30, 0)).length, visits: viewsBetween(30, 0), products: active.filter((p) => inWindow(p.created_at, 30, 0)).length };
  const prev = { sales: sum(sales.filter((o) => inWindow(o.created_at, 60, 30))), orders: real.filter((o) => inWindow(o.created_at, 60, 30)).length, visits: viewsBetween(60, 30) };
  const kpi = (tone, ic, value, label, trendHtml, href) => `<a class="kpi kpi-${tone}" href="${href}"><span class="kpi-icon">${icon(ic)}</span><span class="kpi-body"><strong>${value}</strong><span class="kpi-label">${label}</span>${trendHtml}</span></a>`;
  $("#dashboard-kpis").innerHTML = [
    kpi("green", "cart", money(sum(sales)), "Total Sales", trend(cur.sales, prev.sales), "#orders"),
    kpi("peach", "bag", number(real.length), "Orders", trend(cur.orders, prev.orders), "#orders"),
    kpi("lilac", "users", number(cur.visits), "Visitors", trend(cur.visits, prev.visits), "#analytics"),
    kpi("sand", "box", number(active.length), "Products", cur.products ? `<small class="trend up">${icon("arrowUp")}${cur.products} added in 30 days</small>` : `<small class="trend flat">${products.filter((p) => p.is_demo).length} demo · ${products.length - active.length} hidden</small>`, "#products")
  ].join("");

  drawChart();

  // Inventory alerts: tracked stock at 20 or below, lowest first.
  const low = active.filter((p) => p.stock !== null && p.stock <= 20).sort((a, b) => a.stock - b.stock).slice(0, 5);
  const tracked = active.filter((p) => p.stock !== null).length;
  $("#dash-inventory").innerHTML = low.length
    ? `<div class="inv-list">${low.map((p) => {
      const [label, tone] = p.stock === 0 ? ["Out of stock", "bad"] : p.stock <= 5 ? ["Low stock", "bad"] : ["Running low", "warn"];
      return `<a class="inv-row" href="#products">${p.image ? `<img src="${esc(resolveImage(p.image))}" alt="" loading="lazy">` : `<span class="thumb-ph">${icon("box")}</span>`}<strong>${esc(p.name)}</strong><span class="pill pill-${tone}">${label}</span><span class="inv-left">${number(p.stock)} left</span></a>`;
    }).join("")}</div>`
    : `<p class="empty">${icon("checkCircle")}${tracked ? "All products are well stocked." : "Stock isn't tracked for any product yet. Add stock numbers in Products to get alerts."}</p>`;

  // Recent orders table.
  const statusTone = { new: "warn", confirmed: "info", paid: "info", shipped: "info", delivered: "ok", cancelled: "bad" };
  $("#dashboard-orders").innerHTML = real.length
    ? `<div class="table-wrap"><table class="data-table orders-mini"><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Amount</th><th>Status</th></tr></thead><tbody>${real.slice(0, 6).map((o) => {
      const count = Array.isArray(o.items) ? o.items.reduce((t, i) => t + (Number(i.qty || i.quantity) || 1), 0) : 0;
      return `<tr data-open-order="${esc(o.id)}"><td><a href="#orders" data-open-order="${esc(o.id)}">${esc(o.reference)}</a></td><td><span class="who"><span class="avatar sm">${esc(initials(o.customer_name))}</span>${esc(o.customer_name)}</span></td><td>${count} item${count === 1 ? "" : "s"}</td><td>${money(o.subtotal)}</td><td><span class="pill pill-${statusTone[o.status] || "info"}">${esc(o.status)}</span></td></tr>`;
    }).join("")}</tbody></table></div>`
    : `<p class="empty">${icon("cart")}No orders yet. They appear here when customers check out on the website.</p>`;

  // Content status.
  const slideRows = slides.data || [];
  const liveSlides = slideRows.filter((r) => r.published && r.published.active !== false).length;
  const pendingSlides = slideRows.filter((r) => JSON.stringify(r.draft) !== JSON.stringify(r.published)).length;
  const pages = cmsPages.data || [];
  const postRows = posts.data || [];
  const row = (ic, title, sub, ok, href) => `<a class="cs-row" href="${href}"><span class="cs-icon">${icon(ic)}</span><span class="grow"><strong>${title}</strong><small>${sub}</small></span><span class="cs-state ${ok ? "ok" : "warn"}">${icon(ok ? "check" : "alert")}</span></a>`;
  $("#dash-content").innerHTML = [
    row("file", "Pages", `12 built-in · ${pages.filter((p) => p.status === "published").length} CMS published · ${pages.filter((p) => p.status === "draft").length} drafts`, true, "#pages"),
    row("pen", "Blog posts", `${postRows.filter((p) => p.is_published).length} published · ${postRows.filter((p) => !p.is_published).length} drafts`, true, "#content"),
    row("image", "Banners & Sliders", `${liveSlides} live · ${pendingSlides} with unpublished changes`, !pendingSlides, "#slider"),
    row("layers", "Collections", "4 built-in collections plus your visible ones are live on the Collections page", true, "#collections")
  ].join("");

  // Needs attention (unchanged rules).
  const alerts = [];
  products.filter((p) => p.is_active && p.stock !== null && p.stock <= 3).forEach((p) => alerts.push([p.stock === 0 ? "bad" : "warn", `${p.name}: ${p.stock === 0 ? "out of stock" : `only ${p.stock} left`}`, "#products"]));
  const demoCount = products.filter((p) => p.is_active && p.is_demo).length;
  if (demoCount) alerts.push(["warn", `${demoCount} live product${demoCount > 1 ? "s are" : " is"} still marked as demo content`, "#products"]);
  if (!products.length) alerts.push(["warn", "No products in the database yet. Import the demo catalog or add your first product.", "#products"]);
  products.filter((p) => p.is_active && !p.image).forEach((p) => alerts.push(["warn", `${p.name} has no image`, "#products"]));
  const oldNew = real.filter((o) => needsAction(o) && Date.now() - new Date(o.created_at) > 2 * day).length;
  if (oldNew) alerts.push(["bad", `${oldNew} order${oldNew > 1 ? "s have" : " has"} been waiting more than 2 days`, "#orders"]);
  real.filter((o) => o.payment_status === "paid" && /stock was short/i.test(o.admin_note || "") && o.status !== "cancelled")
    .forEach((o) => alerts.push(["bad", `${o.reference} was paid but stock was short. Restock or refund it`, "#orders"]));
  $("#dashboard-alerts").innerHTML = alerts.length
    ? `<div class="mini-list">${alerts.map(([level, text, href]) => `<a class="mini-row" href="${href}"><span class="grow">${esc(text)}</span><span class="pill pill-${level}">${level === "bad" ? "urgent" : "check"}</span></a>`).join("")}</div>`
    : `<p class="empty">${icon("checkCircle")}All clear. Nothing needs attention right now.</p>`;

  // SEO readiness feeds the performance card.
  const seoRows = seo.data || [];
  dashData.seoReady = SEO_PAGES.filter((pg) => seoRows.some((r) => r.path === pg.path && r.title && r.description)).length / SEO_PAGES.length;
  renderPerf();

  // Recent activity.
  const activity = [
    ...(versions.data || []).map((v) => ({ at: v.created_at, text: v.reason || "Homepage updated", who: v.created_by, ic: "history" })),
    ...(audit.data || []).map((a) => ({ at: a.at, text: `${a.action.charAt(0).toUpperCase()}${a.action.slice(1)} · ${a.entity.replace(/^cms_/, "").replace(/_/g, " ")}`, who: a.actor_email, ic: a.action === "publish" ? "send" : "pen" }))
  ].sort((x, y) => new Date(y.at) - new Date(x.at)).slice(0, 6);
  $("#dash-activity").innerHTML = activity.length
    ? `<div class="act-list">${activity.map((item) => `<div class="act-row"><span class="act-icon">${icon(item.ic)}</span><span class="grow">${esc(item.text)}${item.who ? `<small>${esc(item.who)}</small>` : ""}</span><time datetime="${esc(item.at)}">${esc(relTime(item.at))}</time></div>`).join("")}</div>`
    : `<p class="empty">${icon("clock")}No website changes recorded yet.</p>`;
}

// Sales (area, left axis) and visitors (line, right axis), drawn as SVG.
function drawChart() {
  const range = Number($("#chart-range").value) || 30;
  const day = 86400000;
  const days = Array.from({ length: range }, (_, i) => istDay(new Date(Date.now() - (range - 1 - i) * day)));
  const salesBy = Object.fromEntries(days.map((d) => [d, 0]));
  const visitsBy = Object.fromEntries(days.map((d) => [d, 0]));
  dashData.sales.forEach((o) => { const d = istDay(new Date(o.created_at)); if (d in salesBy) salesBy[d] += o.subtotal; });
  dashData.views.forEach((v) => { if (v.day in visitsBy) visitsBy[v.day] += v.views; });
  const sales = days.map((d) => salesBy[d]);
  const visits = days.map((d) => visitsBy[d]);
  const W = 640, H = 230, L = 56, R = 44, T = 12, B = 28;
  const niceMax = (v) => { if (v <= 0) return 4; const p = 10 ** Math.floor(Math.log10(v)); return Math.ceil(v / p) * p; };
  const sMax = niceMax(Math.max(...sales)), vMax = niceMax(Math.max(...visits));
  const x = (i) => L + (range === 1 ? 0 : (i / (range - 1)) * (W - L - R));
  const ys = (v) => T + (1 - v / sMax) * (H - T - B);
  const yv = (v) => T + (1 - v / vMax) * (H - T - B);
  const path = (vals, y) => vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const grid = [0, 1, 2, 3, 4].map((k) => {
    const y = T + (k / 4) * (H - T - B);
    const sl = sMax * (1 - k / 4), vl = vMax * (1 - k / 4);
    return `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" class="gl"/><text x="${L - 8}" y="${y + 4}" text-anchor="end" class="ax">${esc(sl >= 1000 ? `₹${Math.round(sl / 1000)}k` : `₹${Math.round(sl)}`)}</text><text x="${W - R + 8}" y="${y + 4}" class="ax">${esc(String(Math.round(vl)))}</text>`;
  }).join("");
  const step = Math.max(1, Math.round(range / 6));
  const labels = days.map((d, i) => (i % step === 0 || i === range - 1) ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" class="ax">${esc(new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" }))}</text>` : "").join("");
  const area = `${path(sales, ys)} L${x(range - 1)} ${H - B} L${x(0)} ${H - B} Z`;
  const last = range - 1;
  const totalSales = sales.reduce((a, b) => a + b, 0), totalVisits = visits.reduce((a, b) => a + b, 0);
  $("#dash-chart").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sales ${esc(money(totalSales))} and ${totalVisits} visitors in the last ${range} days">
    <defs><linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4f9a56" stop-opacity=".35"/><stop offset="1" stop-color="#4f9a56" stop-opacity=".02"/></linearGradient></defs>
    ${grid}${labels}
    <path d="${area}" fill="url(#salesFill)"/>
    <path d="${path(sales, ys)}" class="ln-sales"/>
    <path d="${path(visits, yv)}" class="ln-visits"/>
    <circle cx="${x(last)}" cy="${ys(sales[last])}" r="4.5" class="pt-sales"/>
  </svg>
  <p class="chart-sum">${esc(money(totalSales))} in sales · ${number(totalVisits)} page views in ${range} days${totalSales ? "" : " (no sales yet)"}</p>`;
}

// Quick checks of the live homepage: load time (from the preview frame),
// mobile layout (viewport tag), SEO (titles and descriptions filled in).
function measurePreview() {
  try {
    const nav = $("#dash-preview").contentWindow.performance.getEntriesByType("navigation")[0];
    const doc = $("#dash-preview").contentDocument;
    dashData.loadMs = nav && nav.loadEventEnd > 0 ? nav.loadEventEnd : null;
    dashData.mobile = Boolean(doc.querySelector('meta[name="viewport"][content*="width=device-width"]'));
  } catch { dashData.loadMs = null; }
  renderPerf();
}

function renderPerf() {
  if (!$("#dash-perf")) return;
  const load = dashData.loadMs;
  const loadScore = load == null ? null : load < 2500 ? 100 : load < 4000 ? 75 : 45;
  const seoPct = dashData.seoReady == null ? null : Math.round(dashData.seoReady * 100);
  const mobile = dashData.mobile;
  const parts = [loadScore, mobile == null ? null : (mobile ? 100 : 0), seoPct].filter((v) => v != null);
  const score = parts.length ? Math.round(parts.reduce((a, b) => a + b, 0) / parts.length) : null;
  const word = score == null ? "Checking…" : score >= 90 ? "Excellent" : score >= 70 ? "Good" : "Needs work";
  const C = 2 * Math.PI * 34;
  $("#dash-perf").innerHTML = `<div class="perf">
    <div class="perf-score"><svg viewBox="0 0 80 80" class="ring" aria-hidden="true"><circle cx="40" cy="40" r="34" class="ring-bg"/><circle cx="40" cy="40" r="34" class="ring-fg" stroke-dasharray="${((score || 0) / 100 * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 40 40)"/></svg><strong>${score ?? "–"}</strong><span><b>Site health</b><em class="${score >= 90 ? "ok" : score >= 70 ? "warn" : ""}">${word}</em></span></div>
    <div class="perf-item">${icon("monitor")}<span><strong>${load == null ? "–" : `${(load / 1000).toFixed(1)}s`}</strong><small>Homepage load time</small></span></div>
    <div class="perf-item">${icon("phone")}<span><strong>${mobile == null ? "–" : mobile ? "Yes" : "No"}</strong><small>Mobile friendly</small></span></div>
    <div class="perf-item">${icon("shield")}<span><strong>${seoPct == null ? "–" : `${seoPct}%`}</strong><small>SEO ready pages</small></span></div>
  </div>`;
}

document.addEventListener("click", (event) => {
  const opener = event.target.closest("[data-open-order]");
  if (!opener) return;
  event.preventDefault();
  window.location.hash = "orders";
  openOrder(opener.dataset.openOrder);
});

// ─── Orders ─────────────────────────────────────────────────────────────────

// Orders and Customers load one page at a time; filters and search run in
// the database, so the screens stay fast however many orders there are.
const PAGE_SIZE = 50;

// Search text as a PostgREST "or" filter: each column ilike the term, plus
// the phone digits when the term has 4 or more of them.
function searchFilter(input, columns) {
  const term = input.value.trim().replace(/[%_,()*\\"]/g, " ").replace(/\s+/g, " ").trim();
  if (!term) return "";
  const like = `%${term}%`;
  const phone = digits(term);
  return [...columns.map((c) => `${c}.ilike.${like}`), ...(phone.length >= 4 ? [`phone_digits.ilike.%${phone}%`] : [])].join(",");
}

// Fetch one page; ignores answers to requests that a newer one replaced.
// A page past the end (the last order on it was deleted) moves back to the
// last page that has rows.
async function fetchPage(key, makeQuery, page) {
  const token = (state[`${key}Req`] = (state[`${key}Req`] || 0) + 1);
  for (let attempt = 0; ; attempt += 1) {
    const from = page * PAGE_SIZE;
    const { data, error, count } = await makeQuery().range(from, from + PAGE_SIZE - 1);
    if (token !== state[`${key}Req`]) return null;
    if (error) throw new Error(error.message || "Something went wrong");
    const rows = data || [];
    const total = count ?? rows.length;
    if (!rows.length && page > 0 && total > 0 && attempt === 0) { page = Math.ceil(total / PAGE_SIZE) - 1; continue; }
    return { rows, total, page };
  }
}

function pagerMarkup(key, list) {
  if (!list || list.total <= PAGE_SIZE) return "";
  const first = list.page * PAGE_SIZE + 1;
  const last = Math.min(list.total, first + list.rows.length - 1);
  return `<span class="muted">${number(first)}–${number(last)} of ${number(list.total)}</span>
    <button class="btn btn-small" type="button" data-pager="${key}" data-to="${list.page - 1}"${list.page ? "" : " disabled"}>Previous</button>
    <button class="btn btn-small" type="button" data-pager="${key}" data-to="${list.page + 1}"${last < list.total ? "" : " disabled"}>Next</button>`;
}

function orderQuery(columns = "*", options) {
  const status = $("#orders-status").value;
  const payment = $("#orders-payment").value;
  let query = db.from("orders").select(columns, options).order("created_at", { ascending: false });
  if (status === "processing") query = query.in("status", ["confirmed", "paid"]);
  else if (status) query = query.eq("status", status);
  // Unfinished checkouts (pending / failed online payments) only show when asked for.
  if (payment === "unfinished") query = query.in("payment_status", ["pending", "failed"]);
  else if (payment) query = query.eq("payment_status", payment);
  else query = query.in("payment_status", ["unpaid", "paid", "refunded"]);
  const search = searchFilter($("#orders-search"), ["reference", "customer_name", "email", "city", "state", "pincode"]);
  return search ? query.or(search) : query;
}

// keepPage: stay on the current page (after saving an order); page: go to
// that page (Previous / Next). Otherwise start from the first page.
async function loadOrders({ keepPage = false, page } = {}) {
  const want = page ?? (keepPage ? state.orderList?.page || 0 : 0);
  const list = await fetchPage("orders", () => orderQuery("*", { count: "exact" }), want);
  if (!list) return;
  state.orderList = list;
  state.orderSeen = state.orderSeen || new Map();
  list.rows.forEach((o) => state.orderSeen.set(o.id, o));
  renderOrders();
  refreshBadges();
}

// Orders shown on the current page.
function filteredOrders() {
  return state.orderList?.rows || [];
}

// Any order this admin has loaded: the Orders pages, Returns or Payments.
function knownOrder(id) {
  return state.orderSeen?.get(id) || (state.orders || []).find((o) => o.id === id);
}

function renderOrders() {
  const orders = filteredOrders();
  const filtered = $("#orders-search").value.trim() || $("#orders-status").value || $("#orders-payment").value;
  $("#orders-table").innerHTML = `<thead><tr><th class="pick-col"><input type="checkbox" id="orders-pick-all" aria-label="Tick all orders shown"></th><th>Order</th><th class="hide-sm">Date</th><th>Customer</th><th class="hide-sm">Items</th><th class="num">Total</th><th>Status</th><th class="hide-sm">Payment</th></tr></thead><tbody>${
    orders.length ? orders.map((order) => `<tr class="clickable" data-order="${esc(order.id)}" tabindex="0">
      <td class="pick-col"><input type="checkbox" data-pick="${esc(order.id)}" aria-label="Tick ${esc(order.reference)}"${state.picked?.has(order.id) ? " checked" : ""}></td>
      <td><strong>${esc(order.reference)}</strong></td>
      <td class="hide-sm">${dateTime(order.created_at)}</td>
      <td>${esc(order.customer_name)}<span class="cell-sub">${esc(order.city)}, ${esc(order.state)}</span></td>
      <td class="hide-sm">${order.items.reduce((sum, line) => sum + line.quantity, 0)}</td>
      <td class="num">${money(order.subtotal)}</td><td>${badge(order.status)}</td><td class="hide-sm">${paymentBadge(order.payment_status)}</td></tr>`).join("")
    : emptyRow(8, filtered ? "No orders match these filters." : "No orders yet.")}</tbody>`;
  $("#orders-pager").innerHTML = pagerMarkup("orders", state.orderList);
}

function stockHint(order) {
  if (order.stock_deducted && order.status === "new" && order.reserved_until) {
    return `Stock is on hold for this order until ${dateTime(order.reserved_until)}. Confirm it to keep the plants; otherwise they go back on sale automatically.`;
  }
  if (order.stock_deducted) return "Stock has been taken off for this order.";
  if (order.payment_status === "paid") return "Stock was short when this was paid. Restock, then set the status to Confirmed or Shipped.";
  if (order.status === "new") return "The stock hold for this order ran out, so its plants went back on sale. Confirming takes them off again if they're still in stock.";
  return "No stock is held for this order.";
}

function openOrder(id) {
  const order = knownOrder(id);
  if (!order) {
    run(db.from("orders").select("*").eq("id", id).single()).then((row) => { (state.orderSeen = state.orderSeen || new Map()).set(row.id, row); openOrder(id); }).catch((error) => toast(error.message, true));
    return;
  }
  const items = order.items.map((line) => `<tr><td>${line.quantity} × ${esc(line.name)}<span class="cell-sub">${esc(line.size)}${line.color ? ` · ${esc(line.color)}` : ""}</span></td><td class="num">${money(line.line_total)}</td></tr>`).join("");
  const greeting = `Hi ${order.customer_name}, this is Disom Baha about your order ${order.reference}.`;
  const trackUrl = `${SITE_URL}track.html?ref=${encodeURIComponent(order.reference)}`;
  const emailLink = order.email ? `mailto:${encodeURIComponent(order.email)}?subject=${encodeURIComponent(`Your Disom Baha order ${order.reference}`)}&body=${encodeURIComponent(`Hi ${order.customer_name},\n\n\n\nTrack your order: ${trackUrl}\n\nDisom Baha`)}` : "";
  const paymentInfo = order.payment_status === "unpaid"
    ? `Payment: ${esc(order.payment_preference || "—")} (arranged with the customer)`
    : `${paymentBadge(order.payment_status)}${order.paid_at ? ` on ${dateTime(order.paid_at)}` : ""}${order.razorpay_payment_id ? `<br><a href="https://dashboard.razorpay.com/app/payments/${encodeURIComponent(order.razorpay_payment_id)}" target="_blank" rel="noopener noreferrer">Open in Razorpay ↗</a> <span class="cell-sub">Refund from Razorpay; the order then updates itself.</span>` : ""}`;
  $("#order-detail").innerHTML = `
    <header class="modal-head"><h2>Order ${esc(order.reference)}</h2><button class="icon-btn" type="button" data-close aria-label="Close">×</button></header>
    <p class="muted">Placed ${dateTime(order.created_at)} · ${badge(order.status)} ${paymentBadge(order.payment_status)}</p>
    <table class="line-items"><tbody>${items}</tbody><tfoot>${order.shipping_fee || order.discount ? `<tr><td>Delivery</td><td class="num">${order.shipping_fee ? money(order.shipping_fee) : "Free"}</td></tr>${order.discount ? `<tr><td>Discount${order.coupon_code ? ` (${esc(order.coupon_code)})` : ""}</td><td class="num">−${money(order.discount)}</td></tr>` : ""}<tr><td>Total</td><td class="num">${money(order.subtotal)}</td></tr>` : `<tr><td>Total (free delivery)</td><td class="num">${money(order.subtotal)}</td></tr>`}</tfoot></table>
    <div class="detail-grid">
      <div><h3>Customer</h3><p>${esc(order.customer_name)}<br>${esc(order.phone)}${order.email ? `<br>${esc(order.email)}` : ""}</p>
        <div class="contact-actions"><a class="btn btn-small" href="${esc(whatsappLink(order.phone, greeting))}" target="_blank" rel="noopener noreferrer">WhatsApp</a><a class="btn btn-small" href="tel:${esc(digits(order.phone))}">Call</a>${emailLink ? `<a class="btn btn-small" href="${esc(emailLink)}">Email</a>` : ""}</div></div>
      <div><h3>Deliver to</h3><p>${esc(order.address)}<br>${esc(order.city)}, ${esc(order.state)} ${esc(order.pincode)}</p><h3>Payment</h3><p>${paymentInfo}</p></div>
    </div>
    <div class="wa-updates"><h3>Send an update on WhatsApp</h3><p class="hint">Opens WhatsApp with a ready message and the tracking link. Save the tracking number first for "Dispatched".</p>
      <div class="contact-actions"><button class="btn btn-small" type="button" data-wa-update="confirmed">Order confirmed</button><button class="btn btn-small" type="button" data-wa-update="shipped">Dispatched</button><button class="btn btn-small" type="button" data-wa-update="delivered">Delivered</button></div></div>
    <form class="form-grid" id="order-form">
      <label>Status<select name="status">${ORDER_STATUSES.map((s) => `<option value="${s}"${s === order.status ? " selected" : ""}>${s[0].toUpperCase()}${s.slice(1)}</option>`).join("")}</select></label>
      <label>Tracking / courier <small>e.g. Delhivery: 1234567890 (Delhivery, Shiprocket and Blue Dart get a direct tracking link)</small><input name="tracking" maxlength="200" value="${esc(order.tracking)}"></label>
      <label class="form-wide">Private note<textarea name="admin_note" rows="3" maxlength="2000">${esc(order.admin_note)}</textarea></label>
      <p class="hint form-wide">${stockHint(order)}${order.email ? " When you change the status to Confirmed, Shipped, Delivered or Cancelled, the customer is emailed about a minute later, with the tracking number if you've added it." : ""} Customers see the status and tracking on the <a href="${esc(trackUrl)}" target="_blank" rel="noopener">tracking page</a>.</p>
      <footer class="modal-foot form-wide"><button class="btn btn-danger" type="button" id="order-delete">Delete</button><span></span><button class="btn" type="button" data-close>Close</button><button class="btn btn-primary" type="submit">Save changes</button></footer>
    </form>`;
  const dialog = $("#order-dialog");
  dialog.showModal();
  $$("[data-wa-update]", $("#order-detail")).forEach((button) => button.addEventListener("click", () => {
    const tracking = $("#order-form").tracking.value.trim();
    window.open(whatsappLink(order.phone, orderUpdateMessage(order, button.dataset.waUpdate, tracking, trackUrl)), "_blank", "noopener");
  }));

  $("#order-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    withBusy($("button[type=submit]", form), async () => {
      if (form.status.value !== order.status) await run(db.rpc("set_order_status", { p_order_id: order.id, p_status: form.status.value }));
      if (form.tracking.value !== order.tracking || form.admin_note.value !== order.admin_note) {
        await run(db.from("orders").update({ tracking: form.tracking.value, admin_note: form.admin_note.value }).eq("id", order.id));
      }
      dialog.close();
      toast(`Order ${order.reference} saved`);
      await loadOrders({ keepPage: true });
    });
  });
  $("#order-delete").addEventListener("click", (event) => {
    if (!window.confirm(`Delete order ${order.reference}? This cannot be undone. Cancel it instead if you want to keep a record.`)) return;
    withBusy(event.currentTarget, async () => {
      if (order.stock_deducted) await run(db.rpc("set_order_status", { p_order_id: order.id, p_status: "cancelled" }));
      await run(db.from("orders").delete().eq("id", order.id));
      state.picked?.delete(order.id);
      state.orderSeen?.delete(order.id);
      dialog.close();
      toast("Order deleted");
      await loadOrders({ keepPage: true });
    });
  });
}

// Ready-made WhatsApp messages for order updates (sent by the admin from WhatsApp).
function orderUpdateMessage(order, kind, tracking, trackUrl) {
  const hi = `Hi ${order.customer_name}, this is Disom Baha 🌿`;
  if (kind === "confirmed") return `${hi}\n\nYour order ${order.reference} is confirmed. We'll pack your plants with care and let you know when they're on the way.\n\nTrack your order: ${trackUrl}`;
  if (kind === "shipped") return `${hi}\n\nGood news: your order ${order.reference} has been dispatched!${tracking ? `\nCourier / tracking: ${tracking}` : ""}${window.courierLink?.(tracking) ? `\nTrack the parcel: ${window.courierLink(tracking).url}` : ""}\n\nTrack your order: ${trackUrl}\nPlease open the box as soon as it arrives.`;
  return `${hi}\n\nYour order ${order.reference} has been delivered. We hope your plants love their new home! Reply here any time for care tips. If anything arrived damaged, send us photos within 7 days.`;
}

function setupOrders() {
  const reload = () => loadOrders().catch((error) => toast(error.message, true));
  let typing;
  $("#orders-search").addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(reload, 300); });
  $("#orders-status").addEventListener("change", reload);
  $("#orders-payment").addEventListener("change", reload);
  const table = $("#orders-table");
  table.addEventListener("click", (event) => { if (event.target.closest(".pick-col")) return; const row = event.target.closest("[data-order]"); if (row) openOrder(row.dataset.order); });
  table.addEventListener("keydown", (event) => { if (event.target.closest(".pick-col")) return; const row = event.target.closest("[data-order]"); if (row && event.key === "Enter") openOrder(row.dataset.order); });
  $("#orders-export").addEventListener("click", (event) => withBusy(event.currentTarget, async () => {
    // Every order matching the filters, not only the page on screen.
    const matching = await run(orderQuery("*").limit(5000));
    const rows = [["Reference", "Date", "Status", "Payment status", "Razorpay payment", "Name", "Phone", "Email", "Address", "City", "State", "PIN", "Payment", "Items", "Total", "Tracking", "Note"]];
    matching.forEach((o) => rows.push([o.reference, o.created_at, o.status, o.payment_status, o.razorpay_payment_id || "", o.customer_name, o.phone, o.email || "", o.address, o.city, o.state, o.pincode, o.payment_preference,
      o.items.map((l) => `${l.quantity} x ${l.name} (${l.size}${l.color ? `, ${l.color}` : ""})`).join("; "), o.subtotal, o.tracking, o.admin_note]));
    downloadFile(`disom-baha-orders-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows), "text/csv");
  }));
}

// ─── Returns & Refunds ──────────────────────────────────────────────────────
// Cases in order_returns (admins only). A refund recorded here moves no money.

const RETURN_STATUSES = ["requested", "approved", "completed", "rejected"];
const RETURN_KINDS = { replacement: "Replacement", refund: "Refund" };

async function loadReturns() {
  const [cases, orders] = await Promise.all([
    run(db.from("order_returns").select("*").order("created_at", { ascending: false }).limit(2000)),
    run(db.from("orders").select("*").order("created_at", { ascending: false }).limit(2000))
  ]);
  state.returns = cases || [];
  state.orders = orders || [];
  renderReturns();
}

function renderReturns() {
  const list = state.returns || [];
  const orderOf = (id) => state.orders.find((o) => o.id === id);
  const open = list.filter((c) => c.status === "requested" || c.status === "approved");
  const refunded = list.filter((c) => c.kind === "refund" && c.status === "completed").reduce((sum, c) => sum + (Number(c.refund_amount) || 0), 0);
  $("#returns-stats").innerHTML = [["Open cases", open.length], ["Replacements", list.filter((c) => c.kind === "replacement").length], ["Refunds", list.filter((c) => c.kind === "refund").length], ["Refunded (completed)", money(refunded)]]
    .map(([label, value]) => `<div class="kpi"><div><strong>${esc(value)}</strong><span>${esc(label)}</span></div></div>`).join("");
  const term = $("#returns-search").value.trim().toLowerCase();
  const status = $("#returns-status").value;
  const shown = list.filter((c) => (status === "open" ? open.includes(c) : !status || c.status === status) && (!term || `${orderOf(c.order_id)?.reference || ""} ${orderOf(c.order_id)?.customer_name || ""} ${c.reason}`.toLowerCase().includes(term)));
  $("#returns-table").innerHTML = `<thead><tr><th>Order</th><th>Customer</th><th>Type</th><th>Reason</th><th class="num">Refund</th><th>Status</th><th class="hide-sm">Opened</th><th></th></tr></thead><tbody>${shown.length ? shown.map((c) => {
    const order = orderOf(c.order_id);
    return `<tr><td><button class="btn-link" type="button" data-return-order="${esc(c.order_id)}">${esc(order?.reference || "Order")}</button></td><td>${esc(order?.customer_name || "—")}</td><td>${esc(RETURN_KINDS[c.kind] || c.kind)}</td><td>${esc(c.reason || "—")}${c.note ? `<span class="cell-sub">${esc(c.note)}</span>` : ""}</td><td class="num">${c.kind === "refund" && c.refund_amount != null ? money(c.refund_amount) : "—"}</td><td>${badge(c.status)}</td><td class="hide-sm">${dateTime(c.created_at)}</td><td><button class="btn btn-small" type="button" data-return-edit="${esc(c.id)}">Edit</button></td></tr>`;
  }).join("") : emptyRow(8, list.length ? "No cases match these filters." : "No return or refund cases yet. Click New case when a customer asks for one.")}</tbody>`;
  const badgeNode = $("#badge-returns");
  if (badgeNode) { badgeNode.textContent = open.length || ""; badgeNode.hidden = !open.length; }
}

function returnForm(item) {
  const form = $("#returns-form");
  const c = item || { kind: "replacement", status: "requested", reason: "", note: "", refund_amount: null };
  const order = c.order_id && state.orders.find((o) => o.id === c.order_id);
  form.innerHTML = `<h2 class="form-wide">${item ? `Case for ${esc(order?.reference || "order")}` : "New return or refund case"}</h2>
    <label>Order reference<input name="reference" list="returns-orders" required maxlength="40" value="${esc(order?.reference || "")}"${item ? " readonly" : ""} placeholder="DBH-…"></label>
    <datalist id="returns-orders">${state.orders.filter((o) => !isUnfinishedCheckout(o)).slice(0, 300).map((o) => `<option value="${esc(o.reference)}">${esc(o.customer_name)} · ${money(o.subtotal)}</option>`).join("")}</datalist>
    <label>Type<select name="kind">${Object.entries(RETURN_KINDS).map(([k, l]) => `<option value="${k}"${k === c.kind ? " selected" : ""}>${l}</option>`).join("")}</select></label>
    <label>Status<select name="status">${RETURN_STATUSES.map((st) => `<option value="${st}"${st === c.status ? " selected" : ""}>${st[0].toUpperCase()}${st.slice(1)}</option>`).join("")}</select></label>
    <label>Refund amount (₹)<input name="refund_amount" type="number" min="0" step="1" value="${c.refund_amount ?? ""}" placeholder="Refunds only"></label>
    <label class="form-wide">Customer's reason<textarea name="reason" rows="2" maxlength="1000">${esc(c.reason)}</textarea></label>
    <label class="form-wide">Private note<textarea name="note" rows="2" maxlength="2000" placeholder="e.g. Photos received on WhatsApp; replacement sent with tracking …">${esc(c.note)}</textarea></label>
    <footer class="modal-foot form-wide">${item ? '<button class="btn btn-danger" type="button" id="returns-delete">Delete</button>' : ""}<span></span><button class="btn" type="button" id="returns-cancel">Cancel</button><button class="btn btn-primary" type="submit">Save case</button></footer>`;
  form.dataset.id = item?.id || "";
  form.hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function setupReturns() {
  $("#returns-add").addEventListener("click", () => returnForm(null));
  $("#returns-search").addEventListener("input", renderReturns);
  $("#returns-status").addEventListener("change", renderReturns);
  $("#returns-table").addEventListener("click", (event) => {
    const edit = event.target.closest("[data-return-edit]");
    if (edit) returnForm(state.returns.find((c) => c.id === edit.dataset.returnEdit));
    const order = event.target.closest("[data-return-order]");
    if (order) openOrder(order.dataset.returnOrder);
  });
  $("#returns-form").addEventListener("click", (event) => {
    if (event.target.id === "returns-cancel") { $("#returns-form").hidden = true; return; }
    if (event.target.id === "returns-delete" && window.confirm("Delete this case? Its record is removed; the order stays.")) {
      withBusy(event.target, async () => { await run(db.from("order_returns").delete().eq("id", $("#returns-form").dataset.id)); $("#returns-form").hidden = true; toast("Case deleted"); await loadReturns(); });
    }
  });
  $("#returns-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const order = state.orders.find((o) => o.reference.toLowerCase() === form.reference.value.trim().toLowerCase());
    if (!order) { toast("No order has that reference. Pick one from the list.", true); return; }
    const amount = form.refund_amount.value === "" ? null : Math.round(Number(form.refund_amount.value));
    if (amount != null && (!(amount >= 0) || amount > order.subtotal)) { toast(`The refund must be between ₹0 and the order total (${money(order.subtotal)}).`, true); return; }
    const values = { kind: form.kind.value, status: form.status.value, reason: form.reason.value.trim(), note: form.note.value.trim(), refund_amount: form.kind.value === "refund" ? amount : null };
    withBusy($("button[type=submit]", form), async () => {
      if (form.dataset.id) await run(db.from("order_returns").update(values).eq("id", form.dataset.id));
      else await run(db.from("order_returns").insert({ ...values, order_id: order.id }));
      form.hidden = true;
      toast(values.kind === "refund" && values.status === "completed" ? "Case saved. Make sure the money was refunded in Razorpay or by UPI." : "Case saved");
      await loadReturns();
    });
  });
}

// ─── Payments ───────────────────────────────────────────────────────────────
// Read from orders: paid online (Razorpay), pay later (WhatsApp), failed
// attempts and refunds.

async function loadPayments() {
  state.orders = await run(db.from("orders").select("*").order("created_at", { ascending: false }).limit(2000));
  renderPayments();
}

function paymentRows() {
  const days = Number($("#payments-period").value);
  const since = days ? Date.now() - days * 86400000 : 0;
  const filter = $("#payments-filter").value;
  return (state.orders || []).filter((o) => new Date(o.created_at).getTime() >= since && (filter ? o.payment_status === filter : o.payment_status !== "pending"));
}

function renderPayments() {
  const rows = paymentRows();
  const days = Number($("#payments-period").value);
  const since = days ? Date.now() - days * 86400000 : 0;
  const inPeriod = (state.orders || []).filter((o) => new Date(o.created_at).getTime() >= since);
  const sum = (list) => list.reduce((total, o) => total + (Number(o.subtotal) || 0), 0);
  const online = inPeriod.filter((o) => o.payment_status === "paid");
  const later = inPeriod.filter((o) => o.payment_status === "unpaid" && ["confirmed", "paid", "shipped", "delivered"].includes(o.status));
  const waiting = inPeriod.filter((o) => o.payment_status === "unpaid" && o.status === "new");
  const failed = inPeriod.filter((o) => o.payment_status === "failed");
  const refunded = inPeriod.filter((o) => o.payment_status === "refunded");
  $("#payments-stats").innerHTML = [["Paid online", money(sum(online)), `${online.length} orders`], ["Pay later, confirmed", money(sum(later)), `${later.length} orders`], ["Awaiting confirmation", money(sum(waiting)), `${waiting.length} orders`], ["Failed attempts", failed.length, "online checkouts"], ["Refunded online", money(sum(refunded)), `${refunded.length} orders`]]
    .map(([label, value, sub]) => `<div class="kpi"><div><strong>${esc(value)}</strong><span>${esc(label)}</span><small class="cell-sub">${esc(sub)}</small></div></div>`).join("");
  $("#payments-table").innerHTML = `<thead><tr><th>Order</th><th class="hide-sm">Date</th><th>Customer</th><th class="num">Amount</th><th>Payment</th><th class="hide-sm">Method / Razorpay ID</th><th class="hide-sm">Paid on</th></tr></thead><tbody>${rows.length ? rows.map((o) => `<tr class="clickable" data-order="${esc(o.id)}" tabindex="0"><td><strong>${esc(o.reference)}</strong></td><td class="hide-sm">${dateTime(o.created_at)}</td><td>${esc(o.customer_name)}</td><td class="num">${money(o.subtotal)}</td><td>${paymentBadge(o.payment_status)}</td><td class="hide-sm">${esc(o.razorpay_payment_id || o.payment_preference || "—")}</td><td class="hide-sm">${o.paid_at ? dateTime(o.paid_at) : "—"}</td></tr>`).join("") : emptyRow(7, "No payments in this period.")}</tbody>`;
}

function setupPayments() {
  $("#payments-period").addEventListener("change", renderPayments);
  $("#payments-filter").addEventListener("change", renderPayments);
  $("#payments-table").addEventListener("click", (event) => { const row = event.target.closest("[data-order]"); if (row) openOrder(row.dataset.order); });
  $("#payments-export").addEventListener("click", () => {
    const rows = [["Reference", "Date", "Name", "Amount", "Payment status", "Method", "Razorpay payment", "Paid at"]];
    paymentRows().forEach((o) => rows.push([o.reference, o.created_at, o.customer_name, o.subtotal, o.payment_status, o.payment_preference, o.razorpay_payment_id || "", o.paid_at || ""]));
    downloadFile(`disom-baha-payments-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows), "text/csv");
  });
}

// ─── Products ───────────────────────────────────────────────────────────────

async function loadProducts() {
  state.products = await run(db.from("products").select("*").order("sort_order").order("name"));
  renderProducts();
}

function renderProducts() {
  const query = $("#products-search").value.trim().toLowerCase();
  const products = state.products.filter((p) => !query || `${p.name} ${p.botanical} ${p.id}`.toLowerCase().includes(query));
  $("#products-table").innerHTML = `<thead><tr><th></th><th>Product</th><th class="num">Price</th><th class="num">Stock</th><th>Status</th></tr></thead><tbody>${
    products.length ? products.map((p) => `<tr class="clickable" data-product="${esc(p.id)}" tabindex="0">
      <td>${p.image ? `<img class="thumb" src="${esc(resolveImage(p.image))}" alt="" loading="lazy">` : '<span class="thumb"></span>'}</td>
      <td><strong>${esc(p.name)}</strong><span class="cell-sub">${esc(p.botanical || p.id)}</span></td>
      <td class="num">${money(p.price)}</td>
      <td class="num">${p.stock === null ? '<span class="muted">ask</span>' : number(p.stock)}</td>
      <td>${p.is_active ? '<span class="badge badge-ok">live</span>' : '<span class="badge">hidden</span>'} ${p.is_demo ? '<span class="badge badge-warn">demo</span>' : ""}</td></tr>`).join("")
    : emptyRow(5, state.products.length ? "No products match." : "No products yet. Click “Import demo catalog” to copy the current website products, or “Add product”.")}</tbody>`;
}

// Images saved as site paths (assets/…) are relative to the website root.
function resolveImage(src) {
  if (!src) return "";
  if (/^https?:\/\//i.test(src)) return src;
  return new URL(src.replace(/^\/+/, ""), new URL("../", window.location.href)).href;
}

function sizesToText(options) {
  return (options || []).map((o) => `${o.label} : ${Number(o.extra) || 0}`).join("\n");
}
function textToSizes(text) {
  return text.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const split = line.lastIndexOf(":");
    const extra = split < 0 ? 0 : Number(line.slice(split + 1).trim());
    if (split >= 0 && !Number.isFinite(extra)) throw new Error(`The size “${line}” needs a number after the colon.`);
    return { label: (split < 0 ? line : line.slice(0, split)).trim(), extra: Math.round(extra) || 0 };
  });
}

function setPreview(form) {
  const preview = $(".image-preview", form);
  const src = form.image.value.trim();
  preview.hidden = !src;
  if (src) preview.src = resolveImage(src);
}

let editingProduct = null;
function openProduct(id) {
  editingProduct = id ? state.products.find((p) => p.id === id) : null;
  const p = editingProduct || { is_active: true, price: "", stock: null, size_options: [], pot_colors: ["Sage green", "Warm white", "Terracotta"], categories: [], sort_order: state.products.length };
  const form = $("#product-form");
  form.reset();
  $("#product-form-title").textContent = editingProduct ? `Edit ${p.name}` : "Add product";
  ["name", "id", "botanical", "tag", "price", "image", "light", "light_filter", "water", "water_filter", "humidity", "height", "pot_diameter", "includes", "description", "review", "review_by", "sort_order"]
    .forEach((field) => { form[field].value = p[field] ?? ""; });
  form.stock.value = p.stock ?? "";
  form.id.readOnly = Boolean(editingProduct);
  form.size_options.value = sizesToText(p.size_options);
  form.pot_colors.value = (p.pot_colors || []).join(", ");
  form.status.value = p.status || (p.is_active ? "active" : "draft");
  form.is_demo.checked = Boolean(p.is_demo);
  ["sku", "dimensions", "shipping_note", "care"].forEach((field) => { form[field].value = p[field] ?? ""; });
  form.compare_at_price.value = p.compare_at_price ?? "";
  form.weight_g.value = p.weight_g ?? "";
  form.tags.value = (p.tags || []).join(", ");
  form.seo_title.value = p.seo?.title || "";
  form.seo_description.value = p.seo?.description || "";
  // Categories come from Admin → Categories (nested names); older slugs stay selectable.
  const known = window.catalogAdmin?.categoryChoices() || KNOWN_CATEGORIES.map((slug) => ({ slug, label: slug.replaceAll("-", " ") }));
  const extra = (p.categories || []).filter((c) => !known.some((k) => k.slug === c)).map((slug) => ({ slug, label: slug.replaceAll("-", " ") }));
  $("#product-categories").innerHTML = `<legend>Categories <small><a href="#categories" data-close>Manage categories</a></small></legend>${[...known, ...extra].map((c) => `<label class="check"><input type="checkbox" name="category" value="${esc(c.slug)}"${(p.categories || []).includes(c.slug) ? " checked" : ""}> ${esc(c.label)}</label>`).join("")}`;
  $("#product-pairs").innerHTML = `<legend>Goes well with <small>Shown on this plant's page and in the bag, e.g. pots, soil. Leave empty to suggest plants from the same category.</small></legend>${state.products.filter((o) => o.id !== p.id).map((o) => `<label class="check"><input type="checkbox" name="pair" value="${esc(o.id)}"${(p.pairs_with || []).includes(o.id) ? " checked" : ""}> ${esc(o.name)}</label>`).join("") || '<p class="hint">Add more products to pair them.</p>'}`;
  window.catalogAdmin?.loadPhotos(editingProduct ? editingProduct.id : null);
  $("#product-delete").hidden = !editingProduct;
  $(".form-status", form).textContent = "";
  setPreview(form);
  $("#product-dialog").showModal();
}

function slugify(text) {
  return String(text).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

async function uploadImage(file, folder) {
  if (!file) return "";
  // Resized, converted to WebP and listed in the Media Library (admin/media.js).
  if (window.DisomMedia) return window.DisomMedia.upload(file, folder);
  if (file.size > 5 * 1024 * 1024) throw new Error("Please choose an image under 5 MB.");
  const extension = ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" })[file.type];
  if (!extension) throw new Error("Please choose a PNG, JPG or WebP image.");
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
  await run(db.storage.from(IMAGE_BUCKET).upload(path, file, { contentType: file.type, cacheControl: "31536000", upsert: false }));
  return db.storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
}

function setupImageFields() {
  $$("[data-upload]").forEach((input) => input.addEventListener("change", async () => {
    const form = input.closest("form");
    const button = input.closest(".file-btn");
    button.classList.add("is-busy");
    try {
      form.image.value = await uploadImage(input.files[0], input.dataset.upload === "product" ? "products" : "journal");
      setPreview(form);
      toast("Image uploaded. Save to keep it.");
    } catch (error) { toast(error.message, true); }
    finally { input.value = ""; button.classList.remove("is-busy"); }
  }));
  $$("form").forEach((form) => form.image?.addEventListener("change", () => setPreview(form)));
}

function setupProducts() {
  $("#products-search").addEventListener("input", renderProducts);
  $("#products-add").addEventListener("click", () => openProduct(null));
  const table = $("#products-table");
  table.addEventListener("click", (event) => { const row = event.target.closest("[data-product]"); if (row) openProduct(row.dataset.product); });
  table.addEventListener("keydown", (event) => { const row = event.target.closest("[data-product]"); if (row && event.key === "Enter") openProduct(row.dataset.product); });

  const form = $("#product-form");
  form.name.addEventListener("input", () => { if (!editingProduct && !form.id.dataset.touched) form.id.value = slugify(form.name.value); });
  form.id.addEventListener("input", () => { form.id.dataset.touched = "1"; });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const status = $(".form-status", form);
    status.textContent = "";
    withBusy($("button[type=submit]", form), async () => {
      let sizeOptions;
      try { sizeOptions = textToSizes(form.size_options.value); } catch (error) { status.textContent = error.message; return; }
      const record = {
        name: form.name.value.trim(), botanical: form.botanical.value.trim(), tag: form.tag.value.trim(),
        price: Math.round(Number(form.price.value)), stock: form.stock.value === "" ? null : Math.round(Number(form.stock.value)),
        image: form.image.value.trim(), light: form.light.value.trim(), light_filter: form.light_filter.value,
        water: form.water.value.trim(), water_filter: form.water_filter.value, humidity: form.humidity.value.trim(),
        height: form.height.value.trim(), pot_diameter: form.pot_diameter.value.trim(), includes: form.includes.value.trim(),
        size_options: sizeOptions, pot_colors: form.pot_colors.value.split(",").map((c) => c.trim()).filter(Boolean),
        categories: $$('input[name="category"]:checked', form).map((input) => input.value),
        pairs_with: $$('input[name="pair"]:checked', form).map((input) => input.value),
        description: form.description.value.trim(), review: form.review.value.trim(), review_by: form.review_by.value.trim(),
        sort_order: Math.round(Number(form.sort_order.value)) || 0, status: form.status.value, is_active: form.status.value === "active", is_demo: form.is_demo.checked,
        sku: form.sku.value.trim() || null, compare_at_price: form.compare_at_price.value === "" ? null : Math.round(Number(form.compare_at_price.value)),
        tags: form.tags.value.split(",").map((t) => slugify(t)).filter(Boolean), weight_g: form.weight_g.value === "" ? null : Math.round(Number(form.weight_g.value)),
        dimensions: form.dimensions.value.trim(), shipping_note: form.shipping_note.value.trim(), care: form.care.value.trim(),
        seo: Object.fromEntries([["title", form.seo_title.value.trim()], ["description", form.seo_description.value.trim()]].filter(([, v]) => v))
      };
      if (record.compare_at_price !== null && record.compare_at_price <= record.price) { status.textContent = "The “was” price must be higher than the price, or left empty."; return; }
      if (editingProduct) await run(db.from("products").update(record).eq("id", editingProduct.id));
      else await run(db.from("products").insert({ id: form.id.value.trim(), ...record }));
      await window.catalogAdmin?.savePhotos(editingProduct ? editingProduct.id : form.id.value.trim());
      delete form.id.dataset.touched;
      $("#product-dialog").close();
      toast(`${record.name} saved`);
      await loadProducts();
    });
  });

  $("#product-delete").addEventListener("click", (event) => {
    if (!editingProduct || !window.confirm(`Delete ${editingProduct.name}? Past orders keep their copy of the item. To take it off the website instead, set its Status to Draft or Archived.`)) return;
    withBusy(event.currentTarget, async () => {
      await run(db.from("products").delete().eq("id", editingProduct.id));
      $("#product-dialog").close();
      toast("Product deleted");
      await loadProducts();
    });
  });

  $("#products-import").addEventListener("click", (event) => {
    const demo = window.DISOM_BAHA_CATALOG || {};
    const rows = Object.entries(demo).map(([id, p], index) => ({
      id, name: p.name, botanical: p.botanical || "", price: Number(p.price) || 0, image: p.image || "", tag: p.tag || "", is_demo: Boolean(p.isDemo),
      light: p.light || "", light_filter: p.lightFilter || "", water: p.water || "", water_filter: p.waterFilter || "", humidity: p.humidity || "",
      size_options: p.sizeOptions || [], height: p.height || "", pot_diameter: p.potDiameter || "", includes: p.includes || "",
      stock: p.stock ?? null, categories: p.categories || [], description: p.description || "", review: p.review || "", review_by: p.reviewBy || "",
      is_active: true, sort_order: index
    }));
    if (!rows.length) { toast("No demo catalog found.", true); return; }
    if (!window.confirm(`Copy ${rows.length} products from catalog.js into the database? Products that already exist are left unchanged.`)) return;
    withBusy(event.currentTarget, async () => {
      await run(db.from("products").upsert(rows, { onConflict: "id", ignoreDuplicates: true }));
      toast("Demo catalog imported");
      await loadProducts();
    });
  });
}

// ─── Customers ──────────────────────────────────────────────────────────────

function customerQuery(options) {
  const query = db.from("customer_summary").select("*", options).order("last_order_at", { ascending: false });
  const search = searchFilter($("#customers-search"), ["name", "email", "city", "state"]);
  return search ? query.or(search) : query;
}

async function loadCustomers({ keepPage = false, page } = {}) {
  const want = page ?? (keepPage ? state.customerList?.page || 0 : 0);
  const list = await fetchPage("customers", () => customerQuery({ count: "exact" }), want);
  if (!list) return;
  state.customerList = list;
  renderCustomers();
}

function filteredCustomers() {
  return state.customerList?.rows || [];
}

function renderCustomers() {
  const customers = filteredCustomers();
  $("#customers-table").innerHTML = `<thead><tr><th>Customer</th><th class="hide-sm">Location</th><th class="num">Orders</th><th class="num">Spent</th><th class="hide-sm">Last order</th><th></th></tr></thead><tbody>${
    customers.length ? customers.map((c) => `<tr>
      <td><strong>${esc(c.name)}</strong><span class="cell-sub">${esc(c.phone)}${c.email ? ` · ${esc(c.email)}` : ""}</span></td>
      <td class="hide-sm">${esc(c.city)}, ${esc(c.state)}</td>
      <td class="num">${number(c.order_count)}</td><td class="num">${money(c.total_spent)}</td>
      <td class="hide-sm">${dateOnly(c.last_order_at)}</td>
      <td><div class="contact-actions"><a class="btn btn-small" href="${esc(whatsappLink(c.phone))}" target="_blank" rel="noopener noreferrer">WhatsApp</a><button class="btn btn-small" type="button" data-customer-orders="${esc(c.phone_digits)}">Orders</button></div></td></tr>`).join("")
    : emptyRow(6, $("#customers-search").value.trim() ? "No customers match." : "No customers yet. They appear after their first order.")}</tbody>`;
  $("#customers-pager").innerHTML = pagerMarkup("customers", state.customerList);
}

function setupCustomers() {
  let typing;
  $("#customers-search").addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(() => loadCustomers().catch((error) => toast(error.message, true)), 300); });
  $("#customers-table").addEventListener("click", (event) => {
    const button = event.target.closest("[data-customer-orders]");
    if (!button) return;
    $("#orders-search").value = button.dataset.customerOrders;
    $("#orders-status").value = "";
    window.location.hash = "orders";
  });
  $("#customers-export").addEventListener("click", (event) => withBusy(event.currentTarget, async () => {
    const rows = [["Name", "Phone", "Email", "City", "State", "Orders", "Spent", "First order", "Last order"]];
    (await run(customerQuery().limit(5000))).forEach((c) => rows.push([c.name, c.phone, c.email || "", c.city, c.state, c.order_count, c.total_spent, c.first_order_at, c.last_order_at]));
    downloadFile(`disom-baha-customers-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows), "text/csv");
  }));
  // Previous / Next on the Orders and Customers screens.
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-pager]");
    if (!button || button.disabled) return;
    // The stored page changes only once the new page has loaded.
    (button.dataset.pager === "orders" ? loadOrders : loadCustomers)({ page: Number(button.dataset.to) }).catch((error) => toast(error.message, true));
  });
}

// ─── Messages ───────────────────────────────────────────────────────────────

async function loadMessages() {
  const filter = $("#messages-status").value;
  let query = db.from("contact_messages").select("*").order("created_at", { ascending: false }).limit(500);
  if (filter === "open") query = query.neq("status", "archived");
  else if (filter) query = query.eq("status", filter);
  state.messages = await run(query);
  $("#messages-list").innerHTML = state.messages.length ? state.messages.map((m) => {
    const isEmail = /\S+@\S+\.\S+/.test(m.contact);
    const reply = isEmail ? `mailto:${encodeURIComponent(m.contact)}?subject=${encodeURIComponent("Your message to Disom Baha")}` : whatsappLink(m.contact, `Hi ${m.name}, thanks for your message to Disom Baha.`);
    return `<article class="message${m.status === "new" ? " is-new" : ""}">
      <div class="message-head"><span><strong>${esc(m.name)}</strong> · ${esc(m.contact)}</span><span class="muted">${dateTime(m.created_at)} ${badge(m.status)}</span></div>
      <p>${esc(m.message)}</p>
      <div class="message-actions">
        <a class="btn btn-small btn-primary" href="${esc(reply)}" target="_blank" rel="noopener noreferrer">${isEmail ? "Reply by email" : "Reply on WhatsApp"}</a>
        ${m.status === "new" ? `<button class="btn btn-small" type="button" data-message="${esc(m.id)}" data-set="read">Mark read</button>` : ""}
        ${m.status !== "archived" ? `<button class="btn btn-small" type="button" data-message="${esc(m.id)}" data-set="archived">Archive</button>` : `<button class="btn btn-small" type="button" data-message="${esc(m.id)}" data-set="read">Restore</button>`}
        <button class="btn btn-small btn-danger" type="button" data-message="${esc(m.id)}" data-set="delete">Delete</button>
      </div></article>`;
  }).join("") : '<div class="card muted">No messages here. Messages sent from the website contact form appear here.</div>';
  refreshBadges();
}

function setupMessages() {
  $("#messages-status").addEventListener("change", () => loadMessages().catch((error) => toast(error.message, true)));
  $("#messages-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-message]");
    if (!button) return;
    const { message: id, set } = button.dataset;
    if (set === "delete" && !window.confirm("Delete this message?")) return;
    withBusy(button, async () => {
      if (set === "delete") await run(db.from("contact_messages").delete().eq("id", id));
      else await run(db.from("contact_messages").update({ status: set }).eq("id", id));
      await loadMessages();
    });
  });
}


// ─── Reviews ────────────────────────────────────────────────────────────────

async function loadReviews() {
  const filter = $("#reviews-status").value;
  let query = db.from("reviews").select("id, product_id, author_name, city, rating, body, photos, status, created_at, orders(reference)")
    .order("created_at", { ascending: false }).limit(500);
  if (filter) query = query.eq("status", filter);
  const reviews = await run(query);
  if (!state.products.length) state.products = await run(db.from("products").select("id, name"));
  const productName = (id) => state.products.find((p) => p.id === id)?.name || id;
  $("#reviews-list").innerHTML = reviews.length ? reviews.map((r) => `<article class="message${r.status === "pending" ? " is-new" : ""}">
      <div class="message-head"><span><strong>${esc(productName(r.product_id))}</strong> · <span aria-label="${r.rating} out of 5">${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)}</span></span><span class="muted">${dateTime(r.created_at)} ${badge(r.status)}</span></div>
      <p>${esc(r.body)}</p>${(r.photos || []).length ? `<div class="review-thumbs">${r.photos.map((path) => { const url = db.storage.from("review-photos").getPublicUrl(path).data.publicUrl; return `<a href="${esc(url)}" target="_blank" rel="noopener"><img src="${esc(url)}" alt="Customer photo" loading="lazy"></a>`; }).join("")}</div>` : ""}
      <p class="muted">${esc(r.author_name)}${r.city ? `, ${esc(r.city)}` : ""} · order ${esc(r.orders?.reference || "")}</p>
      <div class="message-actions">
        ${r.status !== "approved" ? `<button class="btn btn-small btn-primary" type="button" data-review="${esc(r.id)}" data-set="approved">Approve</button>` : ""}
        ${r.status !== "rejected" ? `<button class="btn btn-small" type="button" data-review="${esc(r.id)}" data-set="rejected">${r.status === "approved" ? "Hide" : "Reject"}</button>` : ""}
        <button class="btn btn-small btn-danger" type="button" data-review="${esc(r.id)}" data-set="delete">Delete</button>
      </div></article>`).join("")
    : `<div class="card muted">${filter === "pending" ? "No reviews are waiting. Customers can review their plants from the tracking page once an order has shipped." : "No reviews here yet."}</div>`;
  refreshBadges();
}

function setupReviews() {
  $("#reviews-status").addEventListener("change", () => loadReviews().catch((error) => toast(error.message, true)));
  $("#reviews-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-review]");
    if (!button) return;
    const { review: id, set } = button.dataset;
    if (set === "delete" && !window.confirm("Delete this review? This can't be undone.")) return;
    withBusy(button, async () => {
      if (set === "delete") {
        const { data } = await db.from("reviews").select("photos").eq("id", id).maybeSingle();
        if (data?.photos?.length) await db.storage.from("review-photos").remove(data.photos);
        await run(db.from("reviews").delete().eq("id", id));
      }
      else await run(db.from("reviews").update({ status: set }).eq("id", id));
      await loadReviews();
    });
  });
}

// ─── Pages (editable website text and photos) ──────────────────────────────
// The website's own HTML holds the original text. A saved setting with the
// same key replaces it; fields left at the original are not stored at all.

const DEFAULT_WHATSAPP = "918348938263";
const T = (key, label, hint = "") => ({ key, label, hint, type: "text" });
const L = (key, label, hint = "") => ({ key, label, hint, type: "long" });
const I = (key, label, hint = "") => ({ key, label, hint, type: "image" });
// Homepage text, by section. Edited in Homepage Management → Homepage Sections.
const HOMEPAGE_TEXT = {
  hero: [
    T("hero_eyebrow", "Small line above the headline"), L("hero_title", "Headline"), L("hero_text", "Text under the headline"),
    T("hero_button", "Main button"), T("hero_link", "Second link"), T("hero_note", "Note"), T("hero_note_strong", "Note, bold line"),
    I("hero_image", "Banner photo", "A tall or square photo works best."), T("hero_caption_small", "Photo caption, small"), T("hero_caption_big", "Photo caption, large"),
    T("hero_stamp_top", "Round stamp, top word"), T("hero_stamp_bottom", "Round stamp, bottom words")],
  promises: [1, 2, 3].flatMap((n) => [T(`promise_${n}_title`, `Promise ${n}`), T(`promise_${n}_text`, `Promise ${n}, small text`)]),
  categories: [
    T("categories_eyebrow", "Small line above the heading"), L("categories_title", "Heading"),
    ...[1, 2, 3, 4, 5].flatMap((n) => [L(`category_${n}_title`, `Tile ${n} name`, n === 1 ? "Also used in the Categories menu." : ""), I(`category_${n}_image`, `Tile ${n} photo`)])],
  shop: [T("bestsellers_eyebrow", "Small line above the heading"), L("bestsellers_title", "Heading")],
  reviews: [T("reviews_eyebrow", "Small line above the heading"), L("reviews_title", "Heading", "Shown once you approve a 4 or 5 star review.")],
  care: [T("care_eyebrow", "Small line above the heading"), L("care_title", "Heading"), L("care_text", "Text"), T("care_button", "Button"), I("care_image", "Photo"), ...[2, 3, 4, 5, 6].map((n) => I(`care_image_${n}`, `Slider photo ${n}`, n === 2 ? "Optional. Add 2 or more photos and they slide on their own. Leave empty to skip." : ""))],
  journal: [T("journal_eyebrow", "Small line above the heading"), L("journal_title", "Heading")],
  help: [T("help_eyebrow", "Small line above the heading"), L("help_title", "Heading"), L("help_text", "Text"), T("help_button", "Button")],
  contact: [T("contact_eyebrow", "Small line above the heading"), L("contact_title", "Heading"), L("contact_text", "Text")],
  promo: [T("promo_eyebrow", "Small line above the heading"), L("promo_title", "Heading"), L("promo_text", "Text"), T("promo_button", "Button"),
    T("promo_link", "Button link", "For example #shop, index.html?category=indoor#shop or https://…")]
};

const PAGE_GROUPS = [
  { title: "Every page: logo, header, footer and WhatsApp", page: "index.html", fields: [
    I("logo_image", "Logo at the top", "Use a PNG with a transparent background."), I("logo_footer_image", "Logo in the dark footer", "A light-coloured version reads best on the dark green."),
    T("header_tagline", "Line next to the logo"), T("footer_tagline", "Footer line"),
    { key: "whatsapp_number", label: "WhatsApp number", hint: "With country code, digits only, for example 918348938263. Used by every WhatsApp button.", type: "phone" }] },
  { title: "Delivery & plant promise page", page: "policies.html", fields: [
    T("policy_eyebrow", "Small line above the heading"), L("policy_title", "Heading"), L("policy_intro", "Introduction"),
    T("policy_badge", "Label under the introduction", "Clear it to hide the label."),
    { key: "policy_sections", label: "Sections", hint: "Leave an empty line between paragraphs.", type: "sections" },
    T("policy_help", "Line next to the WhatsApp button")] }
];

const pages = { defaults: {}, saved: {}, ready: false };

// Storefront pages read for their default text. Their inline handlers (the
// font link's onload="this.media='all'") are removed first: Chrome checks
// them against the admin's stricter CSP and logs a blocked-script error.
function parseStorePage(html) {
  const clean = String(html).replace(/<[^>]+>/g, (tag) => tag.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ""));
  return new DOMParser().parseFromString(clean, "text/html");
}

function elementToMarkup(element) {
  let text = "";
  element.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent.replace(/\s+/g, " ");
    else if (node.nodeName === "BR") text += "\n";
    else if (node.nodeName === "EM") text += `*${node.textContent.trim()}*`;
    else text += node.textContent.replace(/\s+/g, " ");
  });
  return text.split("\n").map((line) => line.trim()).join("\n").trim();
}

async function loadPageDefaults() {
  const defaults = { whatsapp_number: DEFAULT_WHATSAPP };
  for (const file of ["index.html", "policies.html"]) {
    const html = await fetch(new URL(`../${file}`, window.location.href), { cache: "no-store" }).then((r) => r.text());
    const doc = parseStorePage(html);
    doc.querySelectorAll("[data-c]").forEach((el) => { defaults[el.dataset.c] ??= elementToMarkup(el); });
    doc.querySelectorAll("[data-c-src]").forEach((el) => { defaults[el.dataset.cSrc] ??= el.getAttribute("src") || ""; });
    doc.querySelectorAll("[data-c-href]").forEach((el) => { defaults[el.dataset.cHref] ??= el.getAttribute("href") || ""; });
    doc.querySelectorAll("[data-c-bg]").forEach((el) => {
      defaults[el.dataset.cBg] ??= ((el.getAttribute("style") || "").match(/url\(['"]?([^'")]+)['"]?\)/) || [])[1] || "";
    });
    doc.querySelectorAll("[data-c-sections]").forEach((el) => {
      defaults[el.dataset.cSections] ??= JSON.stringify([...el.querySelectorAll(".policy-card")].map((card) => ({
        title: card.querySelector("h2")?.textContent.trim() || "",
        body: [...card.querySelectorAll("p")].map((p) => elementToMarkup(p)).join("\n\n")
      })));
    });
  }
  return defaults;
}

const pageValue = (key) => (Object.prototype.hasOwnProperty.call(pages.saved, key) ? pages.saved[key] : pages.defaults[key] ?? "");

function sectionItemMarkup(item = { title: "", body: "" }) {
  return `<div class="policy-item">
    <label>Section heading<input type="text" data-policy="title" maxlength="120" value="${esc(item.title)}"></label>
    <label>Text<textarea data-policy="body" rows="5" maxlength="4000">${esc(item.body)}</textarea></label>
    <div class="policy-item-actions"><button class="btn btn-small" type="button" data-policy-move="-1">Move up</button><button class="btn btn-small" type="button" data-policy-move="1">Move down</button><button class="btn btn-small btn-danger" type="button" data-policy-remove>Remove section</button></div>
  </div>`;
}

function pageFieldMarkup(field) {
  const value = pageValue(field.key);
  const head = `<div class="page-field-head"><span>${esc(field.label)}${field.hint ? ` <small>${esc(field.hint)}</small>` : ""}</span><button class="restore" type="button" data-restore="${esc(field.key)}">Original</button></div>`;
  if (field.type === "image") {
    return `<div class="page-field" data-field="${esc(field.key)}" data-type="image">${head}
      <div class="page-image${field.key.startsWith("logo") ? " is-logo" : ""}${field.key === "logo_footer_image" ? " is-dark" : ""}"><img alt="" src="${esc(resolveImage(value))}"><div class="page-image-actions">
        <input type="text" name="${esc(field.key)}" value="${esc(value)}" maxlength="500" aria-label="${esc(field.label)} address">
        <label class="btn btn-small file-btn">Upload photo<input type="file" accept="image/png,image/jpeg,image/webp" data-page-upload="${esc(field.key)}"></label>
      </div></div></div>`;
  }
  if (field.type === "sections") {
    let items = [];
    try { items = JSON.parse(value || "[]"); } catch { items = []; }
    return `<div class="page-field" data-field="${esc(field.key)}" data-type="sections">${head}
      <div class="policy-editor">${items.map((item) => sectionItemMarkup(item)).join("")}</div>
      <div><button class="btn btn-small" type="button" data-policy-add>Add section</button></div></div>`;
  }
  const control = field.type === "long"
    ? `<textarea name="${esc(field.key)}" rows="${Math.min(6, Math.max(2, String(value).split("\n").length + 1))}" maxlength="1000">${esc(value)}</textarea>`
    : `<input type="text" name="${esc(field.key)}" value="${esc(value)}" maxlength="${field.type === "phone" ? 20 : 300}"${field.type === "phone" ? ' inputmode="numeric"' : ""}>`;
  return `<div class="page-field" data-field="${esc(field.key)}" data-type="${esc(field.type)}">${head}${control}</div>`;
}

function readPageField(wrapper) {
  if (wrapper.dataset.type === "sections") {
    return JSON.stringify($$(".policy-item", wrapper).map((item) => ({
      title: $('[data-policy="title"]', item).value.trim(),
      body: $('[data-policy="body"]', item).value.trim()
    })).filter((item) => item.title || item.body));
  }
  const input = $("input[type=text], textarea", wrapper);
  return wrapper.dataset.type === "phone" ? input.value.replace(/\D/g, "") : input.value.trim();
}

function refreshPageField(wrapper) {
  const key = wrapper.dataset.field;
  const changed = readPageField(wrapper) !== String(pages.defaults[key] ?? "").trim();
  wrapper.classList.toggle("is-changed", changed);
  $(".restore", wrapper).hidden = !changed;
  if (wrapper.dataset.type === "image") $("img", wrapper).src = resolveImage(readPageField(wrapper));
}

async function loadPages() {
  const [defaults, rows] = await Promise.all([loadPageDefaults(), run(db.from("site_settings").select("key,value"))]);
  pages.defaults = defaults;
  pages.saved = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  $("#pages-groups").innerHTML = PAGE_GROUPS.map((group, index) => `<details class="card page-group"${index === 0 ? " open" : ""}>
    <summary>${esc(group.title)}</summary>${group.fields.map(pageFieldMarkup).join("")}
    <p class="hint"><a href="../${group.page}" target="_blank" rel="noopener">Open this page ↗</a></p></details>`).join("");
  $$("#pages-groups [data-field]").forEach(refreshPageField);
  $("#pages-status").textContent = "";
  pages.ready = true;
}

// The Pages screen saves through the same versioned page drafts as the Visual
// Editor (cms_pages overlays): each change becomes a node in that page's draft,
// which is then published. Publishing writes site_settings (database trigger),
// so the website reads the same keys as before, and every save is in History.
async function publishPageEdits(upserts, removals) {
  const fields = PAGE_GROUPS.flatMap((group) => group.fields.map((field) => ({ ...field, page: group.page })));
  const byPage = {};
  for (const { key, value } of [...upserts, ...removals.map((key) => ({ key, reset: true }))]) {
    const field = fields.find((f) => f.key === key);
    const page = field?.page || "index.html";
    const target = `${field?.type === "image" ? "src" : "c"}:${key}`;
    (byPage[page] = byPage[page] || []).push(value === undefined ? { target, reset: true } : { target, value });
  }
  for (const [path, edits] of Object.entries(byPage)) {
    let [row] = await run(db.from("cms_pages").select("*").eq("kind", "overlay").eq("target_path", path));
    if (!row) {
      const { data, error } = await db.from("cms_pages").insert({ kind: "overlay", target_path: path, slug: `overlay-${path.replace(/\.html$/, "")}`, title: `${path} (page edits)`, draft: { v: 1, sections: [] } }).select("*");
      if (error) throw new Error(error.message.replace(/^CMS: /, ""));
      row = data[0];
    }
    const pending = row.status === "published" ? JSON.stringify(row.draft) !== JSON.stringify(row.published) : (row.draft?.sections || []).length > 0;
    if (pending && !window.confirm(`${path} also has unpublished changes from the Visual Editor. Saving here publishes them too. Continue?`)) return false;
    const draft = JSON.parse(JSON.stringify(row.draft || { v: 1, sections: [] }));
    draft.sections = draft.sections || [];
    for (const edit of edits) {
      const id = edit.target.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 40);
      let node = draft.sections.find((n) => n.id === id);
      if (!node) { node = { type: edit.target.startsWith("src:") ? "bind-image" : "bind-text", id, props: {} }; draft.sections.push(node); }
      node.props = edit.reset ? { target: edit.target, reset: true } : { target: edit.target, value: edit.value };
    }
    await run(db.from("cms_pages").update({ draft }).eq("id", row.id));
    await run(db.rpc("cms_publish_page", { p_id: row.id, p_note: "Saved from Pages → Page text & photos" }));
  }
  return true;
}

function setupPages() {
  const form = $("#pages-form");
  form.addEventListener("input", (event) => {
    const wrapper = event.target.closest("[data-field]");
    if (wrapper) refreshPageField(wrapper);
    $("#pages-status").textContent = "Unsaved changes";
  });
  form.addEventListener("click", (event) => {
    const restore = event.target.closest("[data-restore]");
    const add = event.target.closest("[data-policy-add]");
    const remove = event.target.closest("[data-policy-remove]");
    const move = event.target.closest("[data-policy-move]");
    const wrapper = event.target.closest("[data-field]");
    if (restore) {
      const field = PAGE_GROUPS.flatMap((g) => g.fields).find((f) => f.key === restore.dataset.restore);
      const saved = pages.saved;
      pages.saved = { ...saved };
      delete pages.saved[field.key];
      wrapper.outerHTML = pageFieldMarkup(field);
      pages.saved = saved;
      refreshPageField($(`[data-field="${field.key}"]`, form));
    } else if (add) {
      $(".policy-editor", wrapper).insertAdjacentHTML("beforeend", sectionItemMarkup());
    } else if (remove) {
      remove.closest(".policy-item").remove();
    } else if (move) {
      const item = move.closest(".policy-item");
      const sibling = move.dataset.policyMove === "-1" ? item.previousElementSibling : item.nextElementSibling;
      if (sibling) move.dataset.policyMove === "-1" ? sibling.before(item) : sibling.after(item);
    } else return;
    if (wrapper?.isConnected) refreshPageField(wrapper);
    $("#pages-status").textContent = "Unsaved changes";
  });
  form.addEventListener("change", async (event) => {
    const input = event.target.closest("[data-page-upload]");
    if (!input) return;
    const wrapper = input.closest("[data-field]");
    const button = input.closest(".file-btn");
    button.classList.add("is-busy");
    try {
      $("input[type=text]", wrapper).value = await uploadImage(input.files[0], "pages");
      refreshPageField(wrapper);
      $("#pages-status").textContent = "Photo uploaded. Save to put it on the website.";
    } catch (error) { toast(error.message, true); }
    finally { input.value = ""; button.classList.remove("is-busy"); }
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!pages.ready) return;
    const upserts = [];
    const removals = [];
    for (const wrapper of $$("[data-field]", form)) {
      const key = wrapper.dataset.field;
      const value = readPageField(wrapper);
      if (wrapper.dataset.type === "image" && value && !/^(https:\/\/[^\s"'()<>]+|assets\/[\w./-]+)$/i.test(value)) {
        toast("Photos must be uploaded, or be an https:// address.", true); wrapper.closest("details").open = true; return;
      }
      if (wrapper.dataset.type === "phone" && value && (value.length < 10 || value.length > 15)) {
        toast("The WhatsApp number needs the country code, for example 918348938263.", true); wrapper.closest("details").open = true; return;
      }
      if (value === String(pages.defaults[key] ?? "").trim()) { if (key in pages.saved) removals.push(key); }
      else if (pages.saved[key] !== value) upserts.push({ key, value });
    }
    withBusy($("button[type=submit]", form), async () => {
      if (upserts.length || removals.length) {
        const done = await publishPageEdits(upserts, removals);
        if (!done) return;
      }
      upserts.forEach(({ key, value }) => { pages.saved[key] = value; });
      removals.forEach((key) => { delete pages.saved[key]; });
      $("#pages-status").textContent = upserts.length || removals.length ? "Saved. The website shows the new version now." : "Nothing to save.";
      toast(upserts.length || removals.length ? "Pages saved" : "Nothing changed");
    });
  });
}

// ─── Chat ───────────────────────────────────────────────────────────────────

const chat = { threads: [], current: null, messages: [], channel: null };

async function loadChat() {
  const [threads, settings] = await Promise.all([
    run(db.from("chat_threads").select("*").order("last_message_at", { ascending: false }).limit(500)),
    run(db.from("site_settings").select("value").eq("key", "chat_enabled"))
  ]);
  chat.threads = threads;
  $("#chat-off-hint").hidden = settings?.[0]?.value === "true";
  renderThreads();
  if (chat.current) await openThread(chat.current, { keepScroll: true });
}

function renderThreads() {
  const filter = $("#chat-filter").value;
  const threads = chat.threads.filter((t) => filter === "unread" ? t.admin_unread : filter ? t.status === filter : true);
  $("#chat-threads").innerHTML = threads.length ? threads.map((t) => `
    <button class="chat-thread${t.id === chat.current ? " is-active" : ""}${t.admin_unread ? " is-unread" : ""}" type="button" data-thread="${esc(t.id)}">
      <span class="grow"><strong>${esc(t.customer_name || t.customer_email || "Customer")}</strong><span class="cell-sub">${esc(t.customer_email)}</span></span>
      <span class="chat-thread-meta">${t.admin_unread ? '<span class="badge badge-new">new</span>' : t.last_sender === "admin" ? '<span class="cell-sub">replied</span>' : ""}<span class="cell-sub">${dateTime(t.last_message_at)}</span>${t.blocked ? '<span class="badge badge-bad">blocked</span>' : ""}</span>
    </button>`).join("")
    : `<p class="muted chat-none">${chat.threads.length ? "No conversations match." : "No conversations yet. Customers start one from the chat box on the website."}</p>`;
}

async function openThread(id, { keepScroll = false } = {}) {
  const thread = chat.threads.find((t) => t.id === id);
  if (!thread) return;
  chat.current = id;
  $(".chat-admin").classList.add("has-current");
  renderThreads();
  chat.messages = await run(db.from("chat_messages").select("*").eq("thread_id", id).order("created_at").limit(500));
  const box = $("#chat-conversation");
  box.innerHTML = `
    <header class="chat-conv-head">
      <button class="btn btn-small chat-back" type="button">← All</button>
      <div class="grow"><strong>${esc(thread.customer_name || "Customer")}</strong><span class="cell-sub">${esc(thread.customer_email)} · started ${dateOnly(thread.created_at)}</span></div>
      <div class="contact-actions">
        ${thread.customer_email ? `<button class="btn btn-small" type="button" data-chat-orders="${esc(thread.customer_email)}">Orders</button>` : ""}
        <button class="btn btn-small" type="button" data-chat-status="${thread.status === "open" ? "closed" : "open"}">${thread.status === "open" ? "Close" : "Reopen"}</button>
        <button class="btn btn-small" type="button" data-chat-block="${thread.blocked ? "false" : "true"}">${thread.blocked ? "Unblock" : "Block"}</button>
        <button class="btn btn-small btn-danger" type="button" data-chat-delete>Delete</button>
      </div>
    </header>
    <ol class="admin-chat-messages"></ol>
    <form class="admin-chat-form" id="chat-reply-form">
      <textarea name="reply" rows="3" maxlength="2000" placeholder="Write a reply… (Ctrl+Enter to send)" required aria-label="Reply"></textarea>
      <div class="admin-chat-actions"><span class="cell-sub">The customer sees your reply in the chat box${thread.customer_email ? " and gets an email" : ""}.</span><button class="btn btn-primary" type="submit">Send reply</button></div>
    </form>`;
  renderChatMessages(keepScroll);
  if (thread.admin_unread) {
    thread.admin_unread = false;
    db.from("chat_threads").update({ admin_unread: false }).eq("id", id).then(() => { renderThreads(); refreshBadges(); });
  }
}

function renderChatMessages() {
  const list = $(".admin-chat-messages");
  if (!list) return;
  list.replaceChildren(...chat.messages.map((m) => {
    const item = document.createElement("li");
    item.className = `admin-chat-message from-${m.sender}`;
    const text = document.createElement("p");
    text.textContent = m.body;
    const stamp = document.createElement("small");
    stamp.textContent = `${m.sender === "admin" ? "You" : "Customer"} · ${dateTime(m.created_at)}`;
    item.append(text, stamp);
    return item;
  }));
  list.scrollTop = list.scrollHeight;
}

async function sendChatReply(form) {
  const body = form.reply.value.trim();
  if (!body) return;
  const { data } = await db.auth.getSession();
  let result;
  const response = await fetch(`${SUPABASE_URL}/functions/v1/shop/chat-reply`, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${data.session?.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ thread_id: chat.current, body })
  }).catch(() => null);
  if (response?.ok) {
    result = await response.json();
  } else if (response && response.status < 500 && response.status !== 404) {
    throw new Error((await response.json().catch(() => ({}))).error || `Reply failed (${response.status})`);
  } else {
    // Server function unreachable: save the reply directly (no email to the customer).
    result = await run(db.rpc("admin_chat_reply", { p_thread_id: chat.current, p_body: body }));
    result.emailed = false;
  }
  form.reply.value = "";
  if (!chat.messages.some((m) => m.id === result.message.id)) chat.messages.push(result.message);
  renderChatMessages();
  const thread = chat.threads.find((t) => t.id === chat.current);
  if (thread) Object.assign(thread, { last_sender: "admin", last_message_at: result.message.created_at || new Date().toISOString(), admin_unread: false });
  renderThreads();
  toast(result.emailed ? "Reply sent and emailed" : "Reply sent");
}

function subscribeToChat() {
  if (chat.channel) return;
  chat.channel = db.channel("admin-chat")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages" }, async (payload) => {
      const message = payload.new;
      if (message.sender === "customer") refreshBadges();
      if ($("[data-section=chat]").hidden) return;
      if (message.thread_id === chat.current && !chat.messages.some((m) => m.id === message.id)) {
        chat.messages.push(message);
        renderChatMessages();
      }
      chat.threads = await run(db.from("chat_threads").select("*").order("last_message_at", { ascending: false }).limit(500)).catch(() => chat.threads);
      if (message.thread_id === chat.current && message.sender === "customer") {
        db.from("chat_threads").update({ admin_unread: false }).eq("id", chat.current).then(() => refreshBadges());
        const current = chat.threads.find((t) => t.id === chat.current);
        if (current) current.admin_unread = false;
      }
      renderThreads();
    })
    .subscribe();
}

function setupChat() {
  $("#chat-filter").addEventListener("change", renderThreads);
  $("#chat-threads").addEventListener("click", (event) => {
    const button = event.target.closest("[data-thread]");
    if (button) openThread(button.dataset.thread).catch((error) => toast(error.message, true));
  });
  const box = $("#chat-conversation");
  box.addEventListener("submit", (event) => {
    if (event.target.id !== "chat-reply-form") return;
    event.preventDefault();
    withBusy($("button[type=submit]", event.target), () => sendChatReply(event.target));
  });
  box.addEventListener("keydown", (event) => {
    if (event.target.name === "reply" && event.key === "Enter" && (event.ctrlKey || event.metaKey)) event.target.form.requestSubmit();
  });
  box.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || !chat.current) return;
    if (button.classList.contains("chat-back")) { chat.current = null; $(".chat-admin").classList.remove("has-current"); renderThreads(); return; }
    if (button.dataset.chatOrders) { $("#orders-search").value = button.dataset.chatOrders; $("#orders-status").value = ""; $("#orders-payment").value = ""; window.location.hash = "orders"; return; }
    const update = button.dataset.chatStatus ? { status: button.dataset.chatStatus } : button.dataset.chatBlock ? { blocked: button.dataset.chatBlock === "true" } : null;
    if (update) {
      if (update.blocked && !window.confirm("Block this customer from sending more chat messages?")) return;
      withBusy(button, async () => { await run(db.from("chat_threads").update(update).eq("id", chat.current)); await loadChat(); });
      return;
    }
    if (button.hasAttribute("data-chat-delete")) {
      if (!window.confirm("Delete this whole conversation? This cannot be undone.")) return;
      withBusy(button, async () => {
        await run(db.from("chat_threads").delete().eq("id", chat.current));
        chat.current = null;
        $(".chat-admin").classList.remove("has-current");
        $("#chat-conversation").innerHTML = '<p class="muted">Choose a conversation.</p>';
        await loadChat();
        refreshBadges();
      });
    }
  });
}

// ─── Content ────────────────────────────────────────────────────────────────

async function loadContent() {
  const [settings, posts] = await Promise.all([
    run(db.from("site_settings").select("key,value")),
    run(db.from("posts").select("*").order("sort_order").order("created_at", { ascending: false }))
  ]);
  state.settings = Object.fromEntries(settings.map((row) => [row.key, row.value]));
  state.posts = posts;
  const form = $("#settings-form");
  form.catalog_note.value = state.settings.catalog_note || "";
  form.checkout_mode.value = state.settings.checkout_mode === "razorpay" ? "razorpay" : "whatsapp";
  form.chat_enabled.value = state.settings.chat_enabled === "true" ? "true" : "false";
  ["contact_email", "contact_city", "instagram_url", "contact_address", "contact_phone", "google_rating", "google_review_count", "google_reviews_url"].forEach((key) => { form[key].value = state.settings[key] || ""; });
  form.daily_summary.value = state.settings.daily_summary === "off" ? "off" : "on";
  $("#posts-table").innerHTML = `<thead><tr><th>Guide</th><th class="hide-sm">Updated</th><th>Status</th></tr></thead><tbody>${
    posts.length ? posts.map((p) => `<tr class="clickable" data-post="${esc(p.id)}" tabindex="0"><td><strong>${esc(p.title)}</strong><span class="cell-sub">${esc(p.meta_line || p.slug)}</span></td><td class="hide-sm">${dateOnly(p.updated_at)}</td><td>${p.is_published ? '<span class="badge badge-ok">published</span>' : '<span class="badge">draft</span>'}</td></tr>`).join("")
    : emptyRow(3, "No guides yet. The home page keeps showing its built-in guide cards until you publish one.")}</tbody>`;
}

let editingPost = null;
function openPost(id) {
  editingPost = id ? state.posts.find((p) => p.id === id) : null;
  const p = editingPost || { sort_order: 0, is_published: false };
  const form = $("#post-form");
  form.reset();
  ["title", "slug", "meta_line", "image", "excerpt", "body", "sort_order"].forEach((field) => { form[field].value = p[field] ?? ""; });
  form.is_published.checked = Boolean(p.is_published);
  delete form.slug.dataset.touched;
  $("#post-delete").hidden = !editingPost;
  $(".form-status", form).textContent = "";
  setPreview(form);
  $("#post-dialog").showModal();
}

function setupContent() {
  $("#settings-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    withBusy($("button[type=submit]", form), async () => {
      await run(db.from("site_settings").upsert([
        { key: "catalog_note", value: form.catalog_note.value.trim() },
        { key: "checkout_mode", value: form.checkout_mode.value },
        { key: "chat_enabled", value: form.chat_enabled.value },
        { key: "contact_email", value: form.contact_email.value.trim() },
        { key: "contact_city", value: form.contact_city.value.trim() },
        { key: "instagram_url", value: form.instagram_url.value.trim() },
        ...["contact_address", "contact_phone", "google_rating", "google_review_count", "google_reviews_url"].map((key) => ({ key, value: form[key].value.trim() })),
        { key: "daily_summary", value: form.daily_summary.value }
      ]));
      toast("Site text saved");
    });
  });

  $("#posts-add").addEventListener("click", () => openPost(null));
  const table = $("#posts-table");
  table.addEventListener("click", (event) => { const row = event.target.closest("[data-post]"); if (row) openPost(row.dataset.post); });
  table.addEventListener("keydown", (event) => { const row = event.target.closest("[data-post]"); if (row && event.key === "Enter") openPost(row.dataset.post); });

  const form = $("#post-form");
  form.title.addEventListener("input", () => { if (!editingPost && !form.slug.dataset.touched) form.slug.value = slugify(form.title.value).slice(0, 80); });
  form.slug.addEventListener("input", () => { form.slug.dataset.touched = "1"; });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    withBusy($("button[type=submit]", form), async () => {
      const record = {
        title: form.title.value.trim(), slug: form.slug.value.trim(), meta_line: form.meta_line.value.trim(), image: form.image.value.trim(),
        excerpt: form.excerpt.value.trim(), body: form.body.value, sort_order: Math.round(Number(form.sort_order.value)) || 0, is_published: form.is_published.checked
      };
      if (record.is_published && !editingPost?.published_at) record.published_at = new Date().toISOString();
      if (editingPost) await run(db.from("posts").update(record).eq("id", editingPost.id));
      else await run(db.from("posts").insert(record));
      $("#post-dialog").close();
      toast("Guide saved");
      await loadContent();
    });
  });
  $("#post-delete").addEventListener("click", (event) => {
    if (!editingPost || !window.confirm(`Delete “${editingPost.title}”?`)) return;
    withBusy(event.currentTarget, async () => {
      await run(db.from("posts").delete().eq("id", editingPost.id));
      $("#post-dialog").close();
      toast("Guide deleted");
      await loadContent();
    });
  });
}

// ─── SEO ────────────────────────────────────────────────────────────────────

async function loadSeo() {
  state.seo = await run(db.from("page_seo").select("*"));
  $("#seo-pages").innerHTML = SEO_PAGES.map(({ path, label }) => {
    const row = state.seo.find((r) => r.path === path) || { title: "", description: "" };
    return `<form class="seo-row" data-seo="${path}">
      <strong>${esc(label)}<span class="cell-sub">${esc(path)}</span></strong>
      <label>Title <span class="count" data-count="60"></span><input name="title" maxlength="120" value="${esc(row.title)}"></label>
      <label>Description <span class="count" data-count="160"></span><textarea name="description" rows="2" maxlength="320">${esc(row.description)}</textarea></label>
      <button class="btn" type="submit">Save</button></form>`;
  }).join("") + '<p class="hint">Product pages use each product’s own name and description automatically. Journal guides use their summary.</p>';
  $$("#seo-pages .seo-row").forEach(updateCounts);
}

function updateCounts(form) {
  $$("[data-count]", form).forEach((counter) => {
    const field = counter.parentElement.querySelector("input, textarea");
    const limit = Number(counter.dataset.count);
    counter.textContent = `${field.value.length}/${limit}`;
    counter.classList.toggle("over", field.value.length > limit || field.value.length === 0);
  });
}

function pageUrl(path) {
  return new URL(path, new URL("../", window.location.href)).href;
}

function checkImage(src) {
  return new Promise((resolve) => {
    const image = new Image();
    const timer = setTimeout(() => resolve(false), 15000);
    image.onload = () => { clearTimeout(timer); resolve(true); };
    image.onerror = () => { clearTimeout(timer); resolve(false); };
    image.src = src;
  });
}

async function runSeoAudit(button) {
  const report = $("#seo-report");
  report.innerHTML = '<p class="muted">Checking pages…</p>';
  const issues = [];
  const passes = [];
  const add = (level, text) => (level === "ok" ? passes : issues).push([level, text]);
  const [products, posts, seoRows] = await Promise.all([
    run(db.from("products").select("id,name,image,description,is_active").eq("is_active", true)),
    run(db.from("posts").select("slug,title,image,excerpt").eq("is_published", true)),
    run(db.from("page_seo").select("*"))
  ]);
  const seoFor = (path) => seoRows.find((r) => r.path === path) || {};
  const linkTargets = new Set();
  const images = new Set();

  for (const { path, label } of SEO_PAGES) {
    let doc;
    try {
      const response = await fetch(pageUrl(path), { cache: "no-store" });
      if (!response.ok) { add("bad", `${label}: page returned HTTP ${response.status}`); continue; }
      doc = parseStorePage(await response.text());
    } catch { add("bad", `${label}: page could not be loaded`); continue; }
    const title = seoFor(path).title || doc.title;
    const description = seoFor(path).description || doc.querySelector('meta[name="description"]')?.content || "";
    if (!title) add("bad", `${label}: missing page title`);
    else if (title.length > 60) add("warn", `${label}: title is ${title.length} characters (aim for 60 or fewer)`);
    else add("ok", `${label}: title looks good`);
    if (!description) add("bad", `${label}: missing search description`);
    else if (description.length > 160) add("warn", `${label}: description is ${description.length} characters (aim for 160 or fewer)`);
    else if (description.length < 50) add("warn", `${label}: description is short (${description.length} characters)`);
    else add("ok", `${label}: description looks good`);
    const h1Count = doc.querySelectorAll("h1").length;
    if (h1Count !== 1 && path !== "journal.html") add("warn", `${label}: has ${h1Count} main headings (h1); one is best`);
    const noAlt = [...doc.querySelectorAll("img")].filter((img) => !img.hasAttribute("alt")).length;
    if (noAlt) add("warn", `${label}: ${noAlt} image${noAlt > 1 ? "s" : ""} missing alt text`);
    doc.querySelectorAll("a[href]").forEach((link) => {
      const href = link.getAttribute("href");
      if (!href || /^(#|mailto:|tel:|javascript:|https?:)/i.test(href)) return;
      linkTargets.add(new URL(href, pageUrl(path)).href.split("#")[0]);
    });
    doc.querySelectorAll("img[src]").forEach((img) => { if (img.getAttribute("src")) images.add(new URL(img.getAttribute("src"), pageUrl(path)).href); });
  }

  products.forEach((p) => {
    if (!p.description || p.description.length < 50) add("warn", `Product “${p.name}”: description is missing or very short`);
    if (!p.image) add("warn", `Product “${p.name}”: no image`);
    else images.add(resolveImage(p.image));
  });
  posts.forEach((p) => {
    if (!p.excerpt) add("warn", `Guide “${p.title}”: add a short summary (used as its search description)`);
    if (p.image) images.add(resolveImage(p.image));
  });

  const linkResults = await Promise.all([...linkTargets].map(async (url) => {
    try { const r = await fetch(url, { method: "HEAD", cache: "no-store" }); return [url, r.ok]; } catch { return [url, false]; }
  }));
  const brokenLinks = linkResults.filter(([, ok]) => !ok);
  brokenLinks.forEach(([url]) => add("bad", `Broken link: ${url}`));
  if (!brokenLinks.length) add("ok", `All ${linkResults.length} internal links work`);

  const imageResults = await Promise.all([...images].map(async (src) => [src, await checkImage(src)]));
  const brokenImages = imageResults.filter(([, ok]) => !ok);
  brokenImages.forEach(([src]) => add("bad", `Image does not load: ${src}`));
  if (!brokenImages.length) add("ok", `All ${imageResults.length} images load`);

  const label = { bad: "fix", warn: "improve", ok: "ok" };
  const level = { bad: "bad", warn: "warn", ok: "ok" };
  report.innerHTML = `<p><strong>${issues.filter(([l]) => l === "bad").length}</strong> to fix · <strong>${issues.filter(([l]) => l === "warn").length}</strong> to improve · <strong>${passes.length}</strong> passed</p>`
    + [...issues, ...passes].map(([l, text]) => `<div class="report-item"><span class="badge badge-${level[l]}">${label[l]}</span><span>${esc(text)}</span></div>`).join("");
  button.disabled = false;
}

async function buildSitemap() {
  const [products, posts] = await Promise.all([
    run(db.from("products").select("id,updated_at").eq("is_active", true)),
    run(db.from("posts").select("slug,updated_at").eq("is_published", true))
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const entries = [
    [SITE_URL, today], [`${SITE_URL}policies.html`, today], [`${SITE_URL}journal.html`, today],
    ...products.map((p) => [`${SITE_URL}product.html?product=${encodeURIComponent(p.id)}`, p.updated_at.slice(0, 10)]),
    ...posts.map((p) => [`${SITE_URL}journal.html?post=${encodeURIComponent(p.slug)}`, p.updated_at.slice(0, 10)])
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
    entries.map(([loc, lastmod]) => `  <url><loc>${esc(loc)}</loc><lastmod>${lastmod}</lastmod></url>`).join("\n")}\n</urlset>\n`;
  const output = $("#sitemap-output");
  output.value = xml;
  output.hidden = false;
  $("#sitemap-download").hidden = false;
}

function setupSeo() {
  $("#seo-pages").addEventListener("input", (event) => { const form = event.target.closest(".seo-row"); if (form) updateCounts(form); });
  $("#seo-pages").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.target.closest(".seo-row");
    withBusy($("button", form), async () => {
      await run(db.from("page_seo").upsert({ path: form.dataset.seo, title: form.title.value.trim(), description: form.description.value.trim() }));
      toast("Saved");
    });
  });
  $("#seo-audit").addEventListener("click", (event) => { const button = event.currentTarget; button.disabled = true; runSeoAudit(button).catch((error) => { button.disabled = false; toast(error.message, true); }); });
  $("#sitemap-build").addEventListener("click", (event) => withBusy(event.currentTarget, buildSitemap));
  $("#sitemap-download").addEventListener("click", () => downloadFile("sitemap.xml", $("#sitemap-output").value, "application/xml"));
}

// ─── Analytics ──────────────────────────────────────────────────────────────

function rankList(entries, emptyText) {
  if (!entries.length) return `<p class="muted">${esc(emptyText)}</p>`;
  const max = entries[0][1];
  return entries.slice(0, 10).map(([name, value]) => `<div class="rank-row"><span>${esc(name)}</span><strong>${number(value)}</strong><span class="meter"><i data-width="${Math.max(2, Math.round((value / max) * 100))}"></i></span></div>`).join("");
}

function applyWidths(root) {
  $$("[data-width]", root).forEach((node) => { node.style.width = `${node.dataset.width}%`; });
  $$("[data-height]", root).forEach((node) => { node.style.height = `${node.dataset.height}%`; });
}

async function loadAnalytics() {
  const days = Number($("#analytics-range").value);
  const start = new Date(Date.now() - (days - 1) * 86400000);
  const startDay = istDay(start);
  const [rows, orders] = await Promise.all([
    run(db.from("page_views_daily").select("*").gte("day", startDay).limit(20000)),
    run(db.from("orders").select("status,payment_status,subtotal,created_at").gte("created_at", start.toISOString()).not("payment_status", "in", "(pending,failed)"))
  ]);
  const sum = (list) => list.reduce((total, row) => total + row.views, 0);
  const group = (list, key) => Object.entries(list.reduce((acc, row) => { const k = key(row); if (k) acc[k] = (acc[k] || 0) + row.views; return acc; }, {})).sort((a, b) => b[1] - a[1]);
  const total = sum(rows);
  const productViews = sum(rows.filter((r) => r.path.startsWith("product")));
  const sales = orders.filter(isSale);
  $("#analytics-stats").innerHTML = [
    ["Page views", number(total)], ["Plant page views", number(productViews)],
    ["Order requests", number(orders.length)], ["Confirmed sales", money(sales.reduce((s, o) => s + o.subtotal, 0))],
    ["Views per order", orders.length ? number(Math.round(total / orders.length)) : "—"]
  ].map(([label, value]) => `<div class="stat"><span>${label}</span><strong>${value}</strong></div>`).join("");

  const byDay = Object.fromEntries(group(rows, (r) => r.day));
  const dayList = Array.from({ length: days }, (_, i) => istDay(new Date(start.getTime() + i * 86400000)));
  const maxDay = Math.max(1, ...dayList.map((d) => byDay[d] || 0));
  $("#analytics-daily").innerHTML = dayList.map((d) => `<span class="bar" data-height="${Math.max(1, Math.round(((byDay[d] || 0) / maxDay) * 100))}" title="${dateOnly(d)}: ${number(byDay[d] || 0)} views"></span>`).join("");
  $("#analytics-axis").innerHTML = `<span>${dateOnly(dayList[0])}</span><span>${dateOnly(dayList[dayList.length - 1])}</span>`;

  const pageNames = { index: "Home page", policies: "Delivery & promise", journal: "Journal" };
  $("#analytics-pages").innerHTML = rankList(group(rows, (r) => pageNames[r.path] || (r.path.startsWith("product") ? "Plant pages" : r.path)), "No views yet.");
  const productNames = Object.fromEntries((state.products.length ? state.products : await run(db.from("products").select("id,name"))).map((p) => [p.id, p.name]));
  $("#analytics-products").innerHTML = rankList(group(rows.filter((r) => r.path.startsWith("product/")), (r) => productNames[r.path.slice(8)] || r.path.slice(8)), "No plant page views yet.");
  $("#analytics-referrers").innerHTML = rankList(group(rows, (r) => r.referrer || "Direct / unknown"), "No visits yet.");
  applyWidths($("[data-section=analytics]"));
}

// ─── Uptime ─────────────────────────────────────────────────────────────────

async function timed(task) {
  const start = performance.now();
  try { const ok = await task(); return { ok, ms: Math.round(performance.now() - start) }; }
  catch { return { ok: false, ms: Math.round(performance.now() - start) }; }
}

async function loadUptime() {
  await Promise.all([checkLive(), loadUptimeRuns()]);
}

async function checkLive() {
  $("#uptime-live").innerHTML = '<div class="stat"><span>Checking…</span><strong>…</strong></div>';
  const [site, database] = await Promise.all([
    timed(async () => { await fetch(SITE_URL, { mode: "no-cors", cache: "no-store" }); return true; }),
    timed(async () => (await fetch(`${SUPABASE_URL}/auth/v1/health`, { headers: { apikey: SUPABASE_KEY }, cache: "no-store" })).ok)
  ]);
  const card = (label, result, note) => `<div class="stat ${result.ok ? "is-ok" : "is-bad"}"><span>${label}</span><strong>${result.ok ? "Online" : "Down"}</strong><small>${result.ok ? `${result.ms} ms · ` : ""}${esc(note)}</small></div>`;
  $("#uptime-live").innerHTML = card("Website", site, SITE_URL.replace(/^https?:\/\//, "")) + card("Database", database, "Supabase")
    + `<div class="stat"><span>Checked</span><strong>${new Date().toLocaleTimeString("en-IN", { timeStyle: "short" })}</strong><small>from this browser</small></div>`;
}

async function loadUptimeRuns() {
  const target = $("#uptime-runs");
  if (!config.githubRepo) { target.innerHTML = '<p class="muted">Add githubRepo to site-config.js to see scheduled checks.</p>'; return; }
  try {
    const response = await fetch(`https://api.github.com/repos/${config.githubRepo}/actions/workflows/uptime.yml/runs?per_page=12`, { headers: { Accept: "application/vnd.github+json" } });
    if (response.status === 404) { target.innerHTML = '<p class="muted">The hourly check starts once <code>.github/workflows/uptime.yml</code> is on the main branch.</p>'; return; }
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    const runs = (await response.json()).workflow_runs || [];
    if (!runs.length) { target.innerHTML = '<p class="muted">No checks have run yet. The first one starts within the hour.</p>'; return; }
    const pending = (r) => r.status !== "completed";
    target.innerHTML = `<div class="mini-list">${runs.map((r) => {
      const level = pending(r) ? "warn" : r.conclusion === "success" ? "ok" : "bad";
      const text = pending(r) ? "running" : r.conclusion === "success" ? "passed" : r.conclusion || "failed";
      return `<a class="mini-row" href="${esc(r.html_url)}" target="_blank" rel="noopener noreferrer"><span class="grow">${dateTime(r.run_started_at || r.created_at)}</span><span class="badge badge-${level}">${esc(text)}</span></a>`;
    }).join("")}</div>`;
  } catch (error) {
    target.innerHTML = `<p class="muted">Could not load scheduled checks: ${esc(error.message)}</p>`;
  }
}

// ─── Team ───────────────────────────────────────────────────────────────────

async function loadTeam() {
  const admins = await run(db.from("admin_users").select("*").order("created_at"));
  $("#team-list").innerHTML = `<div class="mini-list">${admins.map((a) => `<div class="mini-row"><span class="grow"><strong>${esc(a.email)}</strong>${a.user_id === currentUser.id ? " (you)" : ""}<span class="cell-sub">Added ${dateOnly(a.created_at)}</span></span>${admins.length > 1 ? `<button class="btn btn-small btn-danger" type="button" data-remove-admin="${esc(a.user_id)}">Remove</button>` : ""}</div>`).join("")}</div>`;
}

function setupTeam() {
  $("#team-add").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    withBusy($("button", form), async () => {
      await run(db.rpc("add_admin_by_email", { p_email: form.email.value.trim() }));
      form.reset();
      toast("Admin added");
      await loadTeam();
    });
  });
  $("#team-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-admin]");
    if (!button || !window.confirm("Remove this person's admin access?")) return;
    withBusy(button, async () => {
      await run(db.rpc("remove_admin", { p_user_id: button.dataset.removeAdmin }));
      toast("Admin removed");
      if (button.dataset.removeAdmin === currentUser.id) { await db.auth.signOut(); return; }
      await loadTeam();
    });
  });
  $("#password-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    withBusy($("button", form), async () => {
      const { error } = await db.auth.updateUser({ password: form.password.value });
      if (error) throw new Error(error.message);
      form.reset();
      toast("Password updated");
    });
  });
}

// ─── Admin shell: sidebar groups, top bar, search, notifications ────────────

function updateShell(section) {
  const link = $(`.sidebar-nav [data-nav="${section}"]`);
  const group = link?.closest("details.nav-grp");
  if (group) group.open = true;
  const label = link ? $(".nav-label", link).textContent.trim() : "Dashboard";
  const isDash = section === "dashboard";
  $("#top-welcome").hidden = !isDash;
  $("#top-crumbs").hidden = isDash;
  $("#crumb-ws").textContent = group ? $(":scope > summary .nav-label", group).textContent.trim() : "Admin";
  $("#crumb-page").textContent = label;
  document.title = `${label} · Disom Baha Admin`;
  setNavOpen(false);
  closePopovers();
}

function setNavOpen(open) {
  document.body.classList.toggle("nav-open", open);
  $("#nav-toggle").setAttribute("aria-expanded", String(open));
  $(".sidebar-scrim").hidden = !open;
}

function closePopovers(except) {
  [["#bell", "#bell-pop"], ["#user-chip", "#user-pop"]].forEach(([btn, pop]) => {
    if (pop === except) return;
    $(pop).hidden = true;
    $(btn).setAttribute("aria-expanded", "false");
  });
  if (except !== "#global-results") $("#global-results").hidden = true;
}

function togglePopover(btn, pop) {
  const open = $(pop).hidden;
  closePopovers(pop);
  $(pop).hidden = !open;
  $(btn).setAttribute("aria-expanded", String(open));
}

// Global search: menu entries, products and orders.
let searchTimer = null;
async function runGlobalSearch(term) {
  const box = $("#global-results");
  if (term.length < 2) { box.hidden = true; return; }
  const q = term.toLowerCase();
  // Menu links, plus the family links (menu-families.js) that group screens.
  const menu = $$(".sidebar-nav a[data-nav], .sidebar-nav a.fam-link:not([hidden])").filter((a) => a.textContent.toLowerCase().includes(q)).slice(0, 5)
    .map((a) => `<a href="${a.getAttribute("href")}">${icon("chevron")}<span>${esc($(".nav-label", a).textContent)}</span><small>Admin page</small></a>`);
  const like = `%${term.replace(/[%_,()]/g, " ")}%`;
  const [prods, ords] = await Promise.all([
    db.from("products").select("id,name").ilike("name", like).limit(5),
    db.from("orders").select("id,reference,customer_name").or(`reference.ilike.${like},customer_name.ilike.${like}`).limit(5)
  ]);
  const products = (prods.data || []).map((p) => `<a href="#products" data-search-product="${esc(p.id)}">${icon("box")}<span>${esc(p.name)}</span><small>Product</small></a>`);
  const orders = (ords.data || []).map((o) => `<a href="#orders" data-open-order="${esc(o.id)}">${icon("cart")}<span>${esc(o.reference)} · ${esc(o.customer_name)}</span><small>Order</small></a>`);
  const all = [...menu, ...products, ...orders];
  box.innerHTML = all.length ? all.join("") : `<p class="muted">Nothing found for “${esc(term)}”.</p>`;
  box.hidden = false;
}

function setupShell() {
  $("#nav-toggle").addEventListener("click", () => setNavOpen(!document.body.classList.contains("nav-open")));
  $(".sidebar-scrim").addEventListener("click", () => setNavOpen(false));
  $("#bell").addEventListener("click", (event) => { event.stopPropagation(); togglePopover("#bell", "#bell-pop"); });
  $("#user-chip").addEventListener("click", (event) => { event.stopPropagation(); togglePopover("#user-chip", "#user-pop"); });
  document.addEventListener("click", (event) => { if (!event.target.closest(".pop-wrap, .global-search")) closePopovers(); });
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); $("#global-search").focus(); }
    if (event.key === "Escape") { closePopovers(); if (document.body.classList.contains("nav-open")) setNavOpen(false); }
  });
  $("#global-search").addEventListener("input", (event) => {
    clearTimeout(searchTimer);
    const term = event.target.value.trim();
    searchTimer = setTimeout(() => runGlobalSearch(term).catch(() => {}), 220);
  });
  $("#global-results").addEventListener("click", (event) => {
    const prod = event.target.closest("[data-search-product]");
    if (prod) setTimeout(() => openProduct(prod.dataset.searchProduct), 0);
    $("#global-results").hidden = true;
    $("#global-search").value = "";
  });
  $$(".nav-grp").forEach((grp) => grp.addEventListener("toggle", () => { const b = $(".grp-badge", grp); b.hidden = !b.textContent || grp.open; }));
  $("#chart-range").addEventListener("change", drawChart);
  document.addEventListener("click", (event) => {
    if (event.target.closest('[data-quick="add-product"]')) setTimeout(() => openProduct(null), 0);
  });
}

function showUser() {
  const name = displayName();
  $("#user-name").textContent = name;
  $("#user-avatar").textContent = initials(name);
}

// ─── Content API (documentation + live public call) ─────────────────────────

const API_ENDPOINTS = [
  ["POST", "/rest/v1/rpc/cms_get_page", '{"p_slug":"about"}', "One published CMS page by address, or null."],
  ["POST", "/rest/v1/rpc/cms_list_published", "{}", "All published CMS pages: address, title, version, SEO."],
  ["POST", "/rest/v1/rpc/cms_get_globals", "{}", "Published header, footer, theme and site settings."],
  ["GET", "/rest/v1/cms_redirects?select=*", "", "Redirects from old addresses to new ones."],
  ["POST", "/rest/v1/rpc/get_hero_slides", "{}", "Published, active homepage slides."],
  ["GET", "/rest/v1/products?select=*&is_active=eq.true", "", "Products on sale (prices, stock, sizes, care)."],
  ["GET", "/rest/v1/site_settings?select=key,value", "", "Website text and settings."],
  ["GET", "/rest/v1/page_seo?select=*", "", "Titles and descriptions of the built-in pages."],
  ["GET", "/rest/v1/posts?select=*&is_published=eq.true", "", "Published journal guides."],
  ["GET", "/rest/v1/product_ratings?select=*", "", "Average rating per product (approved reviews)."]
];

async function loadApi() {
  $("#api-endpoints").innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>Method</th><th>Address</th><th>Body</th><th>Returns</th></tr></thead><tbody>${API_ENDPOINTS.map(([m, path, body, what]) =>
    `<tr><td><span class="badge">${m}</span></td><td><code>${esc(SUPABASE_URL + path)}</code></td><td>${body ? `<code>${esc(body)}</code>` : "—"}</td><td>${esc(what)}</td></tr>`).join("")}</tbody></table></div>
    <p class="hint">Send the public key in the <code>apikey</code> header. Responses are JSON.</p>`;
}

function setupApi() {
  $("#api-try").addEventListener("click", (event) => withBusy(event.currentTarget, async () => {
    // Same request a visitor's browser makes: public key only, no admin session.
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/cms_get_globals`, {
      method: "POST", headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" }, body: "{}"
    });
    $("#api-out").textContent = `HTTP ${response.status}\n${JSON.stringify(await response.json(), null, 2)}`;
  }));
}

// ─── Platform roadmap (what the "Soon" menu items will become) ──────────────

const ROADMAP = [
  // Built
  ["Done", "CMS database core", "Pages, site-wide content, reusable sections, versions, audit log, publish and restore, public content API."],
  ["Done", "Two-step login and Security & Profile", "Authenticator-app codes enforced by the database."],
  ["Done", "Admin redesign", "Green sidebar with icons, global search, notifications, real-data dashboard with charts, inventory, orders, content status and performance."],
  ["Done", "Design tokens, dark mode and glass effect", "Every colour on shared tokens; dark mode for visitors (off, toggle or follow the device); frosted glass at 20/30/50/100% opacity, switched in Theme Settings."],
  ["Done", "Website Builder", "Create pages from drag-and-drop sections and blocks, Content/Design/Layout panel, canvas toolbar (duplicate, hide, lock, move, delete), desktop/tablet/mobile styles, undo/redo, templates, saved sections, preview, publish and version history."],
  ["Done", "Live visual editor", "Open the real storefront, click any text, photo or button link and edit it with instant preview, undo/redo and Publish changes."],
  ["Done", "Media library", "Upload (drag and drop), folders, alt text, sizes, “where it's used” check before delete, automatic resize and WebP before upload, picker in both editors."],
  ["Done", "Navigation, header, footer, theme, breadcrumbs", "Announcement strip, menu and footer links, copyright, colours, fonts and button corners with a readability check; breadcrumbs on/off with six styles; live preview, drafts, publish and history."],
  ["Done", "Banners & sliders", "Hero slider with drafts and scheduling settings, plus category, product and video banners shown on the shop, product and home pages."],
  ["Done", "Plant catalogue and categories on the website", "33 plants in five categories (Indoor, Flowering, Succulents & Cacti, Herbs & Medicinal, Outdoor & Garden) with photos and credits; featured plants on the home page."],
  ["Done", "Storefront pages", "Shop all (search and filters), Categories, Collections, Help & FAQs, About us, Favourites, Photo credits and Plant care journal guides; breadcrumbs on every inner page."],
  ["Done", "Phone app layout", "Bottom tab bar (Home, Categories, Search, Bag, Help), favourites heart in the header, add-to-home-screen app, and fresh files after every update."],
  ["Done", "Admin on phones", "Every admin screen fits a phone; editors open phone-size; changes can be published from the phone."],
  ["Done", "Your collections on the website", "Visible collections made under Products → Collections (hand-picked or by rule) appear on the Collections page and open their own page with their plants in order, name, text and breadcrumb."],
  ["Done", "Banner analytics", "Views and button clicks for every hero slide and category, product and video banner, with click rate, for the last 7, 30 or 90 days. Counts only, no personal data."],
  ["Done", "Orders workflow", "Pending, Processing, Shipped and Delivered order lists; Returns & Refunds cases (replacement or refund, requested → approved → completed or rejected); Payments overview with online, pay-later, failed and refunded totals and CSV export."],
  ["Done", "Catalogue tools", "Product variants overview (sizes with extra price, pot colours); Inventory with low/out-of-stock levels and adjustments (received, damaged, sold offline, returned, stock count); Stock adjustment history; Suppliers; Inventory reports (sold units, best sellers, no sales, stock value, changes by reason)."],
  ["Done", "Customers", "Customer groups (new, repeat, top spenders, not ordered lately, newsletter) with WhatsApp and CSV; Customer activity feed; Customer inquiries inbox (messages, chats, return requests)."],
  ["Done", "Content", "Blog categories with filter chips on the journal; Plant care guides; editable FAQs on the Help page; Support tickets and Contact form submissions."],
  ["Done", "Reports", "Sales analytics, Revenue reports, Product performance, Customer analytics and Conversion reports from real orders, visits and banner clicks."],
  ["Done", "Publishing", "Publishing status across pages, page edits, menu & theme, slides and journal; Drafts; Scheduled publishing (checked every 5 minutes); Rollback to any earlier version."],
  ["Done", "Settings & security", "General settings, Store information on the Help page, browser notifications, Backup & restore (download; restore adds or updates, never deletes), Activity logs and Login history."],
  ["Done", "SEO tools", "Meta titles & descriptions; sitemap rebuilt from the live shop on every update and daily; redirects (with a friendly page-not-found that follows them); structured data for the shop, plants and breadcrumbs; Search Console verification from the admin."],
  ["Done", "Menus & themes", "Dropdown and mega menus in Navigation (items with photos for mega menus); theme library with ready-made colour themes to apply and publish."],
  ["Done", "Shipping, coupons, gift cards, referrals", "Delivery zones and rates by PIN code or state (free over an amount); discount coupons, gift cards with balances and referral codes, all worked out by the database at checkout; abandoned carts with WhatsApp follow-up."],
  ["Done", "Email marketing", "Newsletters from your Gmail to subscribers only, with a test send, a 450-a-day limit, one-click unsubscribe, campaign history, and abandoned-cart reminder emails."],
  ["Done", "Payments, webhooks and apps", "Payment Gateways status (Razorpay keys, test or live, webhook, checkout mode); signed webhooks for new orders and status changes; Third-party Apps overview."],
  ["Done", "AI images and offline app", "AI Image in the Website Builder (saved to the Media Library, 30 a day, needs an OpenAI key in Supabase secrets); the phone app works offline with recently visited pages and offers Install on Android."],
  ["Done", "Newsletter sign-ups", "Newsletter section for builder pages, consent recorded, flood protection, list with CSV export, unsubscribe and remove."],
  // Up next
  // Planned: each is built as a tested update you approve
  // Later: need outside services, payment or tax decisions, or extra cost
  ["Later", "Currency & tax (GST)", "GST on orders and invoices. Waiting for your decision: whether prices include GST, are GST-free, or have GST added at checkout, and the rate."],
  ["Later", "Courier integrations", "Creating shipments and tracking numbers with a courier (for example Shiprocket) from the order screen. Needs a courier account."],
  ["Later", "Roles & permissions", "Staff accounts with limited access (for example orders only). Every admin has full access today; limited roles need changes to every security rule, so they get their own design and approval."],
  // Not planned
  ["Not planned", "API keys", "Separate keys for outside apps. The public content API (Integrations & API → API) already serves the website and a future app; write access stays with the admin."],
  ["Not planned", "GraphQL, per-key rate limits, staging environments", "Not needed for one shop; staging and per-key limits need paid Supabase plans. The REST content API covers the website and a future app."]
];

async function loadRoadmap() {
  const tone = { Done: "ok", Next: "warn", Planned: "", Later: "", "Not planned": "bad" };
  $("#roadmap-list").innerHTML = `<div class="mini-list">${ROADMAP.map(([status, title, text]) =>
    `<div class="mini-row roadmap-row"><span class="badge badge-${tone[status]}">${status}</span><span class="grow"><strong>${esc(title)}</strong><span class="cell-sub">${esc(text)}</span></span></div>`).join("")}</div>`;
}

// ─── Security & Profile ─────────────────────────────────────────────────────

const mfaSetup = { factorId: null };

async function loadSecurity() {
  const user = currentUser || {};
  const factor = await verifiedTotpFactor();
  const { data: level } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
  $("#security-account").innerHTML = [
    ["Email", esc(user.email || "—")],
    ["Last sign-in", esc(dateTime(user.last_sign_in_at))],
    ["Account created", esc(dateOnly(user.created_at))],
    ["This session", level?.currentLevel === "aal2" ? "Password + code" : "Password only"]
  ].map(([label, value]) => `<div class="mini-row"><span class="grow">${label}</span><strong>${value}</strong></div>`).join("");
  $("#name-form").full_name.value = user.user_metadata?.full_name || "";
  $("#mfa-badge").innerHTML = factor ? '<span class="badge badge-ok">On</span>' : '<span class="badge badge-warn">Off</span>';
  $("#mfa-on").hidden = !factor;
  $("#mfa-off").hidden = Boolean(factor) || !$("#mfa-enroll").hidden;
}

async function cancelMfaSetup() {
  const id = mfaSetup.factorId;
  mfaSetup.factorId = null;
  $("#mfa-enroll").hidden = true;
  $("#mfa-enroll").reset();
  $("#mfa-qr").removeAttribute("src");
  $("#mfa-secret").textContent = "";
  if (id) await db.auth.mfa.unenroll({ factorId: id }).catch(() => {});
}

function setupSecurity() {
  $("#name-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    withBusy($("button", form), async () => {
      const { data, error } = await db.auth.updateUser({ data: { full_name: form.full_name.value.trim() } });
      if (error) throw new Error(error.message);
      if (data?.user) currentUser = data.user;
      showUser();
      toast("Name saved");
    });
  });

  $("#mfa-start").addEventListener("click", (event) => withBusy(event.currentTarget, async () => {
    // Remove any earlier setup that was never finished, so a new one can start.
    const { data: list } = await db.auth.mfa.listFactors();
    for (const factor of (list?.all || []).filter((f) => f.factor_type === "totp" && f.status !== "verified")) {
      await db.auth.mfa.unenroll({ factorId: factor.id });
    }
    const { data, error } = await db.auth.mfa.enroll({ factorType: "totp", friendlyName: `Disom Baha admin ${istDay(new Date())}` });
    if (error) throw new Error(error.message);
    mfaSetup.factorId = data.id;
    const qr = String(data.totp?.qr_code || "");
    if (/^data:image\/svg\+xml/.test(qr)) $("#mfa-qr").src = qr;
    $("#mfa-secret").textContent = data.totp?.secret || "";
    $("#mfa-off").hidden = true;
    $("#mfa-enroll").hidden = false;
    $("#mfa-enroll input[name=code]").focus();
  }));

  $("#mfa-cancel").addEventListener("click", async () => { await cancelMfaSetup(); await loadSecurity(); });

  $("#mfa-enroll").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    withBusy($("button[type=submit]", form), async () => {
      const { error } = await db.auth.mfa.challengeAndVerify({ factorId: mfaSetup.factorId, code: sixDigits(form.code.value) });
      if (error) throw new Error(/invalid|expired/i.test(error.message) ? "That code didn't work. Check the time on your phone and try the newest code." : error.message);
      mfaSetup.factorId = null;
      form.reset();
      form.hidden = true;
      toast("Two-step login is on. You'll need a code each time you sign in.");
      await loadSecurity();
    });
  });

  $("#mfa-remove").addEventListener("click", (event) => {
    if (!window.confirm("Turn off two-step login? Signing in will then need only your password.")) return;
    withBusy(event.currentTarget, async () => {
      const factor = await verifiedTotpFactor();
      if (!factor) { await loadSecurity(); return; }
      const { error } = await db.auth.mfa.unenroll({ factorId: factor.id });
      if (error) throw new Error(error.message);
      await db.auth.refreshSession();
      toast("Two-step login is off.");
      await loadSecurity();
    });
  });

  $("#sign-out-everywhere").addEventListener("click", async () => {
    if (!window.confirm("Sign out on every device, including this one?")) return;
    await db.auth.signOut({ scope: "global" });
    window.location.hash = "";
  });
}

// ─── Start ──────────────────────────────────────────────────────────────────

function setupDialogs() {
  document.addEventListener("click", (event) => {
    if (event.target.closest("[data-close]")) event.target.closest("dialog")?.close();
  });
}

function start() {
  if (!SUPABASE_URL || !SUPABASE_KEY) { showOnly("setup-view"); return; }
  if (!window.supabase?.createClient) { showOnly("setup-view"); $("#setup-view p").textContent = "The Supabase library could not be loaded. Check your internet connection and reload the page."; return; }
  db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });

  setupAuthForms();
  setupDialogs();
  setupOrders();
  setupReturns();
  setupPayments();
  setupProducts();
  setupImageFields();
  setupCustomers();
  setupMessages();
  setupChat();
  setupReviews();
  setupPages();
  setupContent();
  setupSeo();
  setupTeam();
  setupSecurity();
  setupShell();
  setupApi();
  $("#analytics-range").addEventListener("change", () => loadAnalytics().catch((error) => toast(error.message, true)));
  $("#uptime-check").addEventListener("click", (event) => withBusy(event.currentTarget, checkLive));
  document.addEventListener("click", (event) => { if (event.target.closest('[data-action="refresh"]')) route(); });
  window.addEventListener("hashchange", route);

  db.auth.onAuthStateChange((event, session) => {
    // Supabase recommends not awaiting other Supabase calls inside this callback.
    setTimeout(() => {
      if (event === "PASSWORD_RECOVERY") recoveryMode = true;
      if (recoveryMode && session) { showOnly("reset-view"); return; }
      if (event === "TOKEN_REFRESHED" || event === "USER_UPDATED") return;
      handleSession(session);
    }, 0);
  });
}

start();
