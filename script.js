const WHATSAPP_NUMBER = "918348938263";
const CART_STORAGE_KEY = "disom-baha-cart-v1";
const DEFAULT_POT_COLORS = ["Sage green", "Warm white", "Terracotta"];
const SITE_CONFIG = window.DISOM_BAHA_CONFIG || {};
const SUPABASE_URL = String(SITE_CONFIG.supabaseUrl || "").trim().replace(/\/+$/, "");
const SUPABASE_KEY = String(SITE_CONFIG.supabaseAnonKey || "").trim();
const supabaseReady = Boolean(SUPABASE_URL && SUPABASE_KEY);
let catalog = window.DISOM_BAHA_CATALOG || {};
let siteSettings = {};
// Admin → Homepage Management → Preview opens index.html?preview=1. The draft
// lives only in the admin's own browser (localStorage), never on the server.
const HOMEPAGE_PREVIEW = (() => {
  if (new URLSearchParams(window.location.search).get("preview") !== "1") return null;
  try {
    const draft = JSON.parse(localStorage.getItem("disom-baha-homepage-preview") || "null");
    return draft && typeof draft === "object" ? draft : null;
  } catch { return null; }
})();
let whatsappNumber = WHATSAPP_NUMBER;
const CONTENT_CACHE_KEY = "disom-baha-content-v1";
// "whatsapp": order requests are sent to the concierge on WhatsApp.
// "razorpay": customers pay online (chosen in the admin panel under Content).
let checkoutMode = "whatsapp";
const LAST_ORDER_KEY = "disom-baha-last-order";
let selectedCategory = "";
// A collection made in the admin (shop.html?collection=slug): its name, text and plant ids in order.
let selectedCollection = null;
let pendingOrder = null;

const cart = new Map();
try {
  const saved = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) || "[]");
  if (Array.isArray(saved)) {
    saved.forEach(([key, line]) => {
      if (typeof line?.id === "string" && Number.isInteger(line.quantity) && line.quantity > 0) cart.set(key, line);
    });
  }
} catch { /* A fresh bag is fine when local storage is unavailable. */ }

// Public, read-only Supabase requests. The anon key can only do what the
// database rules in supabase/schema.sql allow.
async function supabaseRequest(path, options = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json", ...(options.headers || {}) }
  });
  if (!response.ok) {
    let message = "";
    try { message = (await response.json()).message || ""; } catch { /* No JSON body. */ }
    throw new Error(message || `Request failed (${response.status})`);
  }
  return response.status === 204 ? null : response.json();
}

function supabaseRpc(name, body) {
  return supabaseRequest(`rpc/${name}`, { method: "POST", body: JSON.stringify(body), keepalive: true });
}

// Calls the "shop" server function (payments, contact form emails).
async function callShop(route, body) {
  const response = await fetch(`${SUPABASE_URL}/functions/v1/shop/${route}`, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return data;
}

// Pages without the bag drawer get one, so the Bag tab opens the bag in place.
if (!document.querySelector(".cart-drawer") && document.querySelector(".site-header") && !/[?&](visual-edit|builder)=1/.test(location.search)) {
  document.body.insertAdjacentHTML("beforeend", `<div class="drawer-scrim" hidden></div>
  <aside class="cart-drawer" aria-label="Shopping bag" aria-modal="true" role="dialog" aria-hidden="true">
    <div class="drawer-header"><div><span class="eyebrow">Your leafy picks</span><h2>Your bag <span class="drawer-count">(0)</span></h2></div><button class="icon-button drawer-close" type="button" aria-label="Close shopping bag">×</button></div>
    <div class="cart-items"><p class="empty-cart">Your bag is waiting for a little green.</p></div>
    <div class="drawer-footer cart-stage"><div class="cart-subtotal"><span>Subtotal</span><strong>₹0</strong></div><p class="delivery-note">Free delivery across India. PIN-code serviceability is confirmed by our concierge.</p><button class="button button-dark checkout-button" type="button" disabled>Continue to delivery details <span aria-hidden="true">→</span></button><span class="secure-note">Orders and payments coordinated by our WhatsApp concierge</span></div>
    <section class="address-stage" hidden aria-labelledby="address-title"><button class="back-to-bag" type="button">← Back to your bag</button><span class="eyebrow">Free delivery across India</span><h3 id="address-title">Where should we send it?</h3><p class="delivery-note">Share your delivery details. Our official WhatsApp concierge will confirm the order and coordinate payment.</p>
      <form class="checkout-form">
        <label>Full name<input name="name" autocomplete="name" required></label><label>WhatsApp / phone<input name="phone" type="tel" autocomplete="tel" inputmode="tel" required></label><label class="form-wide">Email <small>for your receipt</small><input name="email" type="email" autocomplete="email" maxlength="254"></label>
        <label class="form-wide">Delivery address<input name="address" autocomplete="street-address" required></label><label>City<input name="city" autocomplete="address-level2" required></label><label>State<input name="state" autocomplete="address-level1" required></label><label>PIN code<input name="pincode" inputmode="numeric" autocomplete="postal-code" pattern="[0-9]{6}" maxlength="6" required></label>
        <label class="form-wide checkout-coupon">Coupon or gift card <small>optional</small><input name="coupon" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
        <fieldset class="payment-options form-wide"><legend>Payment preference</legend><label><input type="radio" name="payment" value="UPI (GPay / PhonePe / Paytm)" checked> UPI <small>GPay / PhonePe / Paytm</small></label><label><input type="radio" name="payment" value="Bank transfer"> Bank transfer</label><label><input type="radio" name="payment" value="QR payment"> QR payment</label></fieldset>
        <p class="checkout-error form-wide" role="alert" aria-live="polite"></p><button class="button button-dark whatsapp-order-button form-wide" type="submit">Review order <span aria-hidden="true">→</span></button><small class="form-wide payment-footnote">You’ll review the full order and estimated total before opening WhatsApp.</small>
      </form>
    </section>
    <section class="order-review-stage" hidden aria-labelledby="order-review-title"><button class="back-to-address" type="button">← Edit delivery details</button><span class="eyebrow">One last look</span><h3 id="order-review-title">Review your order request</h3><div class="order-reference">Request reference <strong id="order-reference"></strong></div><div class="order-review-items" id="order-review-items"></div><div class="order-review-address" id="order-review-address"></div><div class="order-review-totals"><div><span>Subtotal</span><strong id="review-subtotal"></strong></div><div><span>Delivery</span><strong id="review-delivery">Free</strong></div><div id="review-discount-row" hidden><span id="review-discount-label">Discount</span><strong id="review-discount"></strong></div><div class="review-total"><span>Estimated total</span><strong id="review-total"></strong></div></div><p class="review-confirmation-note" id="review-confirmation-note">This order request is not accepted until the concierge confirms it. Clicking opens WhatsApp with your items, address, phone, and payment preference prefilled; review and send the message there.</p><button class="button button-dark whatsapp-order-button" id="send-order-whatsapp" type="button">Proceed via WhatsApp <span aria-hidden="true">↗</span></button><small class="payment-footnote">UPI (GPay / PhonePe / Paytm) · Bank transfer · QR</small></section>
    <section class="order-success-stage" hidden aria-labelledby="order-success-title"><span class="eyebrow">Order placed</span><h3 id="order-success-title">Thank you! Your order is confirmed.</h3><div class="order-reference">Order number <strong id="order-success-reference"></strong></div><p class="delivery-note" id="order-success-text"></p><a class="button button-dark" id="order-success-track" href="track.html">Track your order <span aria-hidden="true">→</span></a><button class="back-to-shop" type="button">Continue shopping</button></section>
  </aside>`);
  if (!document.querySelector(".toast")) document.body.insertAdjacentHTML("beforeend", '<div class="toast" role="status" aria-live="polite"></div>');
}
const cartDrawer = document.querySelector(".cart-drawer");
const cartScrim = document.querySelector(".drawer-scrim");
const toast = document.querySelector(".toast");
let toastTimer;

const formatPrice = (amount) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 0
}).format(amount);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function announce(message) {
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2600);
}

function persistCart() {
  try { localStorage.setItem(CART_STORAGE_KEY, JSON.stringify([...cart.entries()])); }
  catch { announce("Your bag is available for this visit but could not be saved on this device."); }
}

function cartTotals() {
  const count = [...cart.values()].reduce((sum, line) => sum + line.quantity, 0);
  const subtotal = [...cart.values()].reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
  return { count, subtotal };
}

function updateCart() {
  const { count, subtotal } = cartTotals();
  const badge = document.querySelector(".site-header .cart-trigger .cart-count") || document.querySelector(".cart-count:not(.favourites-count)");
  document.querySelectorAll(".app-tab-count").forEach((node) => { node.textContent = count; node.hidden = !count; });
  const drawerCount = document.querySelector(".drawer-count");
  const subtotalNode = document.querySelector(".cart-subtotal strong");
  const continueButton = document.querySelector(".checkout-button");
  const container = document.querySelector(".cart-items");
  if (badge) badge.textContent = count;
  if (drawerCount) drawerCount.textContent = `(${count})`;
  if (subtotalNode) subtotalNode.textContent = formatPrice(subtotal);
  if (continueButton) continueButton.disabled = count === 0;
  if (!container) return;

  if (count === 0) {
    container.innerHTML = '<p class="empty-cart">Your bag is waiting for a little green.</p>';
    persistCart();
    return;
  }

  container.innerHTML = [...cart.entries()].map(([key, line]) => {
    const product = catalog[line.id];
    return `<article class="cart-line">
      <img src="${escapeHtml(product.image)}" alt="${product.isDemo ? "Demo image of" : "Image of"} ${escapeHtml(product.name)}">
      <div class="cart-line-copy"><h3>${escapeHtml(product.name)}</h3><small>${escapeHtml(product.botanical)}</small>
        <small class="cart-variant">${escapeHtml(line.size)} · ${escapeHtml(line.color)}</small>
        <div class="quantity-control" aria-label="Quantity for ${escapeHtml(product.name)}">
          <button type="button" data-change="${encodeURIComponent(key)}" data-delta="-1" aria-label="Remove one ${escapeHtml(product.name)}">−</button>
          <span>${line.quantity}</span>
          <button type="button" data-change="${encodeURIComponent(key)}" data-delta="1" aria-label="Add one ${escapeHtml(product.name)}">+</button>
        </div>
      </div>
      <span class="cart-line-price">${formatPrice(line.unitPrice * line.quantity)}</span>
    </article>`;
  }).join("") + cartSuggestionsMarkup();
  persistCart();
}

function showCartStage(stage) {
  const stages = {
    bag: [".cart-items", ".cart-stage"],
    address: [".address-stage"],
    review: [".order-review-stage"],
    success: [".order-success-stage"]
  };
  [".cart-items", ".cart-stage", ".address-stage", ".order-review-stage", ".order-success-stage"].forEach((selector) => {
    const element = document.querySelector(selector);
    if (element) element.hidden = !stages[stage]?.includes(selector);
  });
  document.querySelector(".cart-drawer")?.scrollTo(0, 0);
}

function openCart() {
  if (!cartDrawer || !cartScrim) return;
  showCartStage("bag");
  cartScrim.hidden = false;
  requestAnimationFrame(() => cartDrawer.classList.add("is-open"));
  cartDrawer.setAttribute("aria-hidden", "false");
  document.body.classList.add("drawer-open");
  document.querySelector(".drawer-close")?.focus();
}

function closeCart() {
  if (!cartDrawer || !cartScrim) return;
  cartDrawer.classList.remove("is-open");
  cartDrawer.setAttribute("aria-hidden", "true");
  document.body.classList.remove("drawer-open");
  setTimeout(() => { if (!cartDrawer.classList.contains("is-open")) cartScrim.hidden = true; }, 300);
}

function addProductToCart(id, size, sizeExtra, color) {
  const product = catalog[id];
  if (!product) return;
  const currentCount = [...cart.values()].filter((line) => line.id === id).reduce((sum, line) => sum + line.quantity, 0);
  if (product.stock !== null && product.stock !== "" && Number.isFinite(Number(product.stock)) && currentCount >= Number(product.stock)) {
    announce("Stock limit reached. Ask the concierge about availability.");
    return;
  }
  const unitPrice = Number(product.price) + sizeExtra;
  const key = `${id}|${size}|${color}`;
  const existing = cart.get(key);
  cart.set(key, { id, quantity: (existing?.quantity || 0) + 1, size, color, unitPrice });
  updateCart();
  announce(`${product.name} added to your bag`);
  if (window.DisomMotion?.fly()) setTimeout(openCart, 700); else openCart();
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted && character === '"' && text[index + 1] === '"') { cell += '"'; index += 1; }
    else if (character === '"') quoted = !quoted;
    else if (character === "," && !quoted) { row.push(cell); cell = ""; }
    else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell); cell = "";
      if (row.some((part) => part.trim() !== "")) rows.push(row);
      row = [];
    } else cell += character;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function catalogFromCsv(text) {
  const rows = parseCsv(text.replace(/^\uFEFF/, ""));
  if (rows.length < 2) return null;
  const headers = rows.shift().map((name) => name.trim().toLowerCase());
  const index = (name) => headers.indexOf(name);
  const value = (row, name) => row[index(name)]?.trim() || "";
  const parsed = {};
  rows.forEach((row) => {
    const id = value(row, "id");
    const name = value(row, "name");
    if (!id || !name) return;
    const sizeOptions = value(row, "sizeoptions").split("|").filter(Boolean).map((option) => {
      const split = option.lastIndexOf(":");
      return { label: split < 0 ? option : option.slice(0, split), extra: split < 0 ? 0 : Number(option.slice(split + 1)) || 0 };
    });
    parsed[id] = {
      name, botanical: value(row, "botanical"), price: Number(value(row, "price")) || 0,
      image: value(row, "image"), tag: value(row, "tag"),
      light: value(row, "light"), lightFilter: value(row, "lightfilter"), water: value(row, "water"), waterFilter: value(row, "waterfilter"), humidity: value(row, "humidity"),
      sizeOptions, height: value(row, "height"), potDiameter: value(row, "potdiameter"), includes: value(row, "includes"), stock: value(row, "stock") === "" ? null : Number(value(row, "stock")),
      categories: value(row, "categories").split(/[|;]/).map((item) => item.trim()).filter(Boolean),
      description: value(row, "description"), review: value(row, "review"), reviewBy: value(row, "reviewby"), isDemo: value(row, "isdemo").toLowerCase() === "true"
    };
  });
  return Object.keys(parsed).length ? parsed : null;
}

// The demo photos also exist as much smaller WebP files. Saved products may
// still point at the original PNGs.
function lightImage(src) {
  return (window.disomImage || String)(src || "").replace(/^((?:\.?\/)?assets\/products\/[a-z-]+-demo)\.png$/, "$1.webp");
}

function catalogFromRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return Object.fromEntries(rows.map((row) => [row.id, {
    name: row.name, botanical: row.botanical, price: Number(row.price) || 0, image: lightImage(row.image), tag: row.tag, isDemo: Boolean(row.is_demo),
    light: row.light, lightFilter: row.light_filter, water: row.water, waterFilter: row.water_filter, humidity: row.humidity,
    sizeOptions: Array.isArray(row.size_options) ? row.size_options.map((option) => ({ label: String(option?.label ?? ""), extra: Number(option?.extra) || 0 })) : [],
    potColors: Array.isArray(row.pot_colors) ? row.pot_colors : [],
    height: row.height, potDiameter: row.pot_diameter, includes: row.includes, stock: row.stock,
    categories: Array.isArray(row.categories) ? row.categories : [],
    description: row.description, review: row.review, reviewBy: row.review_by, sku: row.sku || "",
    isFeatured: Boolean(row.is_featured), featuredOrder: Number(row.featured_order) || 0, bestsellerHidden: Boolean(row.bestseller_hidden),
    pairsWith: Array.isArray(row.pairs_with) ? row.pairs_with : []
  }]));
}

// Drop bag lines whose product no longer exists and refresh prices from the
// catalog that actually loaded.
function reconcileCart() {
  for (const [key, line] of cart.entries()) {
    const product = catalog[line.id];
    if (!product) { cart.delete(key); continue; }
    const sizeExtra = (product.sizeOptions || []).find((option) => option.label === line.size)?.extra || 0;
    cart.set(key, { ...line, unitPrice: Number(product.price) + Number(sizeExtra) });
  }
}

function setCatalogNote(text) {
  const note = document.querySelector(".catalog-note");
  if (!note) return;
  note.textContent = text;
  note.hidden = !text;
}

async function loadCatalogSource() {
  if (supabaseReady) {
    try {
      const liveCatalog = catalogFromRows(await supabaseRequest("products?select=*&is_active=eq.true&order=sort_order.asc,name.asc"));
      if (liveCatalog) {
        catalog = liveCatalog;
        const hasDemo = Object.values(catalog).some((product) => product.isDemo);
        setCatalogNote(siteSettings.catalog_note || "");
        return;
      }
    } catch { /* Fall back to the repo copy, sheet or demo catalog below. */ }
  }
  // Supabase can be blocked on some networks: use the product copy in the repo.
  try {
    const repoCatalog = catalogFromRows(await (await fetch("assets/data/products.json")).json());
    if (repoCatalog) { catalog = repoCatalog; setCatalogNote(""); return; }
  } catch { /* Fall back to the sheet or demo catalog below. */ }
  const sheetUrl = window.DISOM_BAHA_SHEET_CSV_URL;
  if (!sheetUrl) return;
  try {
    const response = await fetch(sheetUrl, { cache: "no-store" });
    if (!response.ok) throw new Error("Catalog sheet could not be loaded");
    const sheetCatalog = catalogFromCsv(await response.text());
    if (!sheetCatalog) throw new Error("Catalog sheet has no product rows");
    catalog = sheetCatalog;
    setCatalogNote("Live catalog loaded from the Disom Baha product sheet.");
  } catch {
    setCatalogNote("Showing the demo catalog. The product sheet could not be loaded.");
  }
}

// ─── Content managed in the admin panel ─────────────────────────────────────

function currentPageFile() {
  const file = window.location.pathname.split("/").pop() || "index.html";
  return /^[a-z0-9-]+\.html$/.test(file) ? file : "index.html";
}

function setMetaDescription(text) {
  if (!text) return;
  let meta = document.querySelector('meta[name="description"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "description";
    document.head.append(meta);
  }
  meta.content = text;
}

async function loadSiteContent() {
  if (!supabaseReady) return;
  const page = currentPageFile();
  try {
    const [settings, seo] = await Promise.all([
      supabaseRequest("site_settings?select=key,value"),
      supabaseRequest(`page_seo?select=title,description&path=eq.${encodeURIComponent(page)}`)
    ]);
    siteSettings = Object.fromEntries((settings || []).map((row) => [row.key, row.value]));
    try { localStorage.setItem(CONTENT_CACHE_KEY, JSON.stringify(siteSettings)); } catch { /* Not available. */ }
    // A preview carries the complete intended settings (including removed ones).
    if (HOMEPAGE_PREVIEW?.content) siteSettings = { ...HOMEPAGE_PREVIEW.content };
    applyPageContent(siteSettings);
    renderPageBanners();
    renderHelpExtras();
    renderJournalList();
    if (seo?.[0]?.title) document.title = seo[0].title;
    setMetaDescription(seo?.[0]?.description);
  } catch { return; }

  renderAnnouncement();
}

// The green strip at the top. Saved with no messages (Admin → Promotional
// Banners), it is hidden; never saved, it keeps the page's own text.
function renderAnnouncement() {
  const parts = String(siteSettings.announcement || "").split("|").map((part) => part.trim()).filter(Boolean);
  const bar = document.querySelector(".announcement");
  if (bar) bar.hidden = !parts.length && Object.prototype.hasOwnProperty.call(siteSettings, "announcement");
  if (bar && parts.length) {
    bar.replaceChildren(...parts.flatMap((part, index) => {
      const span = document.createElement("span");
      span.textContent = part;
      if (index === 0) return [span];
      const dot = document.createElement("span");
      dot.className = "announcement-dot";
      dot.textContent = "✳";
      return [dot, span];
    }));
  }
  applyAnnouncementTicker();
}

// Scrolling ticker for the strip (Admin → Promotional Banners → Scrolling).
// Saved as site_settings.announcement_scroll: off | slow | normal (default) | fast.
function applyAnnouncementTicker() {
  const bar = document.querySelector(".announcement:not(.cms-preview-bar)");
  if (!bar) return;
  const wrapped = bar.querySelector(":scope > .announcement-track > .announcement-set");
  const original = wrapped ? wrapped.innerHTML.replace(/<span class="announcement-dot">✳<\/span>$/, "") : bar.innerHTML;
  const speed = { slow: 30, normal: 50, fast: 85 }[String(siteSettings.announcement_scroll || "normal")];
  if (!speed) { if (wrapped) bar.innerHTML = original; bar.classList.remove("is-ticker"); return; }
  const set = `${original}<span class="announcement-dot">✳</span>`;
  bar.innerHTML = `<div class="announcement-track"><div class="announcement-set">${set}</div><div class="announcement-set" aria-hidden="true">${set}</div></div>`;
  bar.classList.add("is-ticker");
  const width = bar.querySelector(".announcement-set").scrollWidth || 600;
  bar.style.setProperty("--ann-duration", `${Math.max(8, width / speed).toFixed(1)}s`);
}
window.disomAnnouncementTicker = applyAnnouncementTicker;

function postCardMarkup(post) {
  return `<a href="journal.html?post=${encodeURIComponent(post.slug)}" class="journal-card">
    ${post.image ? `<img src="${escapeHtml(post.image)}" alt="" loading="lazy">` : ""}
    <span class="journal-meta">${escapeHtml(post.meta_line || "Plant care")}</span><h3>${escapeHtml(post.title)}</h3>
    <span class="journal-arrow">Read the guide ↗</span></a>`;
}

// Turns a post's plain-text body into paragraphs. Lines starting with "## "
// become headings. Text is never parsed as HTML.
function renderPostBody(container, body) {
  container.replaceChildren(...String(body || "").split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean).map((block) => {
    const heading = block.startsWith("## ");
    const element = document.createElement(heading ? "h2" : "p");
    element.textContent = heading ? block.slice(3) : block;
    return element;
  }));
}

async function loadJournal() {
  const homeGrid = document.querySelector(".journal-section .journal-grid");
  const journalRoot = document.querySelector("#journal-page");
  if (!homeGrid && !journalRoot) return;
  let posts = [];
  if (supabaseReady) {
    try { posts = await supabaseRequest("posts?select=slug,title,meta_line,image,excerpt,body,published_at,category&is_published=eq.true&order=sort_order.asc,published_at.desc.nullslast") || []; }
    catch { posts = []; }
  }
  // Supabase can be blocked on some networks: fall back to the copy in the repo.
  if (!posts.length) {
    try { posts = await (await fetch("assets/data/posts.json")).json() || []; }
    catch { posts = []; }
  }
  if (homeGrid && posts.length) {
    homeGrid.closest(".journal-section").hidden = false;
    homeGrid.innerHTML = posts.slice(0, 3).map(postCardMarkup).join("");
  }
  if (!journalRoot) return;
  const slug = new URLSearchParams(window.location.search).get("post");
  const post = slug && posts.find((item) => item.slug === slug);
  const list = document.querySelector("#journal-list");
  const article = document.querySelector("#journal-article");
  if (post) {
    article.hidden = false;
    list.hidden = true;
    const heading = document.querySelector("#journal-list-wrap");
    if (heading) heading.hidden = true;
    document.title = `${post.title} — Disom Baha`;
    setMetaDescription(post.excerpt);
    document.querySelector("#journal-article-meta").textContent = post.meta_line || "Plant care";
    document.querySelector("#journal-article-title").textContent = post.title;
    breadcrumbPageTitle = post.title;
    renderBreadcrumbs();
    const image = document.querySelector("#journal-article-image");
    image.hidden = !post.image;
    if (post.image) image.src = post.image;
    renderPostBody(document.querySelector("#journal-article-body"), post.body);
    return;
  }
  journalPosts = posts;
  renderJournalList();
}

// Plant care journal: category chips (Admin → Content → Blog Categories) and
// the list for the chosen category (journal.html?category=…).
let journalPosts = null;
function blogCategories() {
  try { const list = JSON.parse(siteSettings.blog_categories || "[]"); return Array.isArray(list) ? list.filter((c) => c && /^[a-z0-9-]{1,40}$/.test(c.slug) && c.name) : []; }
  catch { return []; }
}
function renderJournalList() {
  const list = document.querySelector("#journal-list");
  if (!list || !journalPosts || list.hidden) return;
  const cats = blogCategories().filter((c) => journalPosts.some((p) => p.category === c.slug));
  const chosen = new URLSearchParams(location.search).get("category") || "";
  const active = cats.some((c) => c.slug === chosen) ? chosen : "";
  let chips = document.querySelector(".journal-categories");
  if (cats.length) {
    if (!chips) { chips = document.createElement("div"); chips.className = "shop-categories journal-categories"; chips.setAttribute("role", "group"); chips.setAttribute("aria-label", "Guide categories"); list.before(chips); }
    chips.innerHTML = [["", "All guides"], ...cats.map((c) => [c.slug, c.name])].map(([slug, name]) => `<a class="shop-chip${slug === active ? " is-active" : ""}" href="journal.html${slug ? `?category=${encodeURIComponent(slug)}` : ""}">${escapeHtml(name)}</a>`).join("");
  } else chips?.remove();
  const shown = active ? journalPosts.filter((p) => p.category === active) : journalPosts;
  list.innerHTML = shown.length
    ? shown.map(postCardMarkup).join("")
    : '<p class="empty-results">New plant care guides are on their way. Meanwhile, ask our concierge anything.</p>';
}

// Help page: questions from Admin → Content → FAQs and the shop's details
// from Admin → System Settings → Store Information (plain text only).
function renderHelpExtras() {
  const faqList = document.querySelector("#help-page .faq-list");
  if (faqList && Object.prototype.hasOwnProperty.call(siteSettings, "faq_items")) {
    let items = [];
    try { items = JSON.parse(siteSettings.faq_items || "[]"); } catch { items = []; }
    if (Array.isArray(items)) {
      items = items.filter((f) => f && f.q && f.a).slice(0, 60);
      faqList.innerHTML = items.map((f) => `<details class="faq-item"><summary>${escapeHtml(f.q)}</summary><p>${escapeHtml(f.a)}</p></details>`).join("");
      faqList.hidden = !items.length;
    }
  }
  const help = document.querySelector("#help-page .faq-section");
  if (!help) return;
  const rows = [["Shop", siteSettings.store_name], ["Address", siteSettings.store_address], ["Opening hours", siteSettings.store_hours], ["Phone", siteSettings.store_phone], ["Email", siteSettings.store_email], ["GSTIN", siteSettings.store_gstin]]
    .map(([k, v]) => [k, String(v || "").trim()]).filter(([, v]) => v);
  document.querySelector(".store-details")?.remove();
  if (!rows.length) return;
  help.insertAdjacentHTML("beforeend", `<div class="store-details"><h2>Store details</h2><dl>${rows.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${k === "Email" && /^[^\s@<>"]+@[^\s@<>"]+$/.test(v) ? `<a href="mailto:${escapeHtml(v)}">${escapeHtml(v)}</a>` : k === "Phone" ? `<a href="tel:${escapeHtml(v.replace(/[^\d+]/g, ""))}">${escapeHtml(v)}</a>` : escapeHtml(v)}</dd></div>`).join("")}</dl></div>`);
}

function setupContactForm() {
  const form = document.querySelector("#contact-form");
  if (!form) return;
  const section = form.closest("section");
  if (!supabaseReady) { if (section) section.hidden = true; return; }
  if (section) section.hidden = false;
  const status = form.querySelector(".contact-status");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    status.textContent = "Sending…";
    try {
      const message = { name: data.get("name"), contact: data.get("contact"), message: data.get("message") };
      try {
        await callShop("contact", message);
      } catch (error) {
        if (error.status && error.status !== 404 && error.status < 500) throw error;
        // Server function unreachable: save the message directly instead.
        await supabaseRpc("submit_contact_message", { p_name: message.name, p_contact: message.contact, p_message: message.message });
      }
      form.reset();
      status.textContent = "Thank you! We’ll get back to you soon.";
    } catch (error) {
      status.textContent = error.message || "Your message could not be sent. Please message us on WhatsApp.";
    } finally {
      button.disabled = false;
    }
  });
}

// Counts page views per day. Nothing personal is sent: only the page and the
// website the visitor came from.
function trackPageView() {
  if (!supabaseReady || navigator.doNotTrack === "1") return;
  const page = currentPageFile().replace(".html", "");
  const productId = page === "product" ? new URLSearchParams(window.location.search).get("product") : "";
  let referrer = "";
  try {
    const host = document.referrer ? new URL(document.referrer).hostname : "";
    if (host && host !== window.location.hostname) referrer = host;
  } catch { /* Ignore malformed referrers. */ }
  supabaseRpc("track_page_view", { p_path: productId && /^[a-z0-9-]{1,80}$/.test(productId) ? `product/${productId}` : page, p_referrer: referrer }).catch(() => {});
}

// Saves the order request so it appears in the admin panel. Prices are
// recalculated by the database, so the totals here cannot be tampered with.
// It must finish BEFORE WhatsApp opens: phones freeze the page as soon as the
// WhatsApp app takes over, which would drop a request still in flight.
function saveOrderRequest(order) {
  const request = supabaseRpc("place_order", {
    p_reference: order.reference,
    p_customer: { name: order.name, phone: order.phone, address: order.address, city: order.city, state: order.state, pincode: order.pincode, payment: order.payment, coupon: order.coupon || "" },
    p_items: [...cart.values()].map((line) => ({ id: line.id, size: line.size, color: line.color, quantity: line.quantity }))
  });
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("the connection timed out")), 10000));
  return Promise.race([request, timeout]);
}

// Opens WhatsApp in a new tab while the click still counts as a user action;
// otherwise (or if the browser blocks the new tab) opens it in this tab.
function openWhatsApp(url) {
  const win = navigator.userActivation?.isActive === false ? null : window.open(url, "_blank");
  if (win) {
    try { win.opener = null; } catch { /* Cross-origin already. */ }
    return;
  }
  window.location.href = url;
}

function productImageMarkup(product, productId) {
  return `<a class="product-image photo-frame" href="product.html?product=${encodeURIComponent(productId)}" aria-label="View ${escapeHtml(product.name)}">
    <img src="${escapeHtml(product.image)}" alt="${product.isDemo ? "Illustrative demo photo of" : "Photo of"} ${escapeHtml(product.name)}" loading="lazy">
    <span class="photo-needed">${product.isDemo ? "Demo photo · illustrative only" : "Product photo unavailable"}</span><span class="product-tag">${escapeHtml(product.tag || "Plant")}</span>
  </a>`;
}

// Favourites: hearts are saved in this browser (localStorage) and listed on
// favourites.html. The header heart and the phone tab show the count.
const FAVOURITES_KEY = "disom-favourites";
function readFavourites() {
  try { const list = JSON.parse(localStorage.getItem(FAVOURITES_KEY) || "[]"); return new Set(Array.isArray(list) ? list.filter((id) => typeof id === "string") : []); }
  catch { return new Set(); }
}
function writeFavourites(set) {
  try { localStorage.setItem(FAVOURITES_KEY, JSON.stringify([...set])); } catch { /* Not available. */ }
  renderFavouriteCount();
}
function renderFavouriteCount() {
  const count = [...readFavourites()].filter((id) => catalog[id]).length;
  document.querySelectorAll(".favourites-count").forEach((node) => { node.textContent = count; node.hidden = !count; });
}

// Collections made in Admin → Products → Collections. Visitors only get
// visible collections and active plants (the database checks both).
async function loadLinkedCollection() {
  const slug = new URLSearchParams(location.search).get("collection");
  if (!slug || !/^[a-z0-9-]{1,60}$/.test(slug) || !supabaseReady || !document.querySelector("#shop-page")) return;
  try {
    const [rows, ids] = await Promise.all([
      supabaseRequest(`collections?select=slug,name,description&slug=eq.${encodeURIComponent(slug)}&is_visible=eq.true`),
      supabaseRequest("rpc/collection_product_ids", { method: "POST", body: JSON.stringify({ p_slug: slug }) })
    ]);
    const row = rows?.[0];
    if (!row) return;
    const order = new Map((ids || []).map((item, index) => [item.product_id, index]));
    selectedCollection = { slug, name: row.name, description: row.description || "", order };
    const title = document.querySelector("#shop-title");
    if (title) title.textContent = row.name;
    document.title = `${row.name} — Disom Baha`;
    if (row.description) setMetaDescription(row.description);
    const heading = title?.closest(".section-heading");
    if (heading && row.description && !document.querySelector(".collection-intro")) heading.insertAdjacentHTML("afterend", `<p class="collection-intro">${escapeHtml(row.description)}</p>`);
  } catch { selectedCollection = null; }
}

async function renderCollectionCards() {
  const grid = document.querySelector("#collections-page .collection-grid");
  if (!grid || !supabaseReady) return;
  let rows = [];
  try { rows = await supabaseRequest("collections?select=slug,name,description,image,banner&is_visible=eq.true&order=sort_order.asc,name.asc") || []; } catch { return; }
  grid.querySelectorAll("[data-collection-slug]").forEach((card) => card.remove());
  const total = grid.querySelectorAll(".collection-card").length + rows.length;
  rows.filter((row) => /^[a-z0-9-]{1,60}$/.test(row.slug)).forEach((row) => {
    const card = document.createElement("a");
    card.className = "category-card collection-card";
    card.href = `shop.html?collection=${encodeURIComponent(row.slug)}#shop`;
    card.dataset.collectionSlug = row.slug;
    const image = safeImageUrl(row.image || row.banner);
    if (image) card.style.setProperty("--category-image", `url("${image}")`);
    const number = grid.querySelectorAll(".collection-card").length + 1;
    card.innerHTML = `<span class="category-number">${String(number).padStart(2, "0")} / ${String(total).padStart(2, "0")}</span><span class="category-title">${escapeHtml(row.name)}</span>${row.description ? `<span class="collection-blurb">${escapeHtml(String(row.description).slice(0, 110))}</span>` : ""}<span class="category-arrow">↗</span>`;
    grid.append(card);
  });
  grid.querySelectorAll(".collection-card .category-number").forEach((node, index) => { node.textContent = `${String(index + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`; });
}

// Sales-ranked plant ids for the homepage bestsellers ([{ product_id, trending }]).
// Null until loaded, or if the database function is not installed yet.
let bestsellerRanks = null;
async function loadBestsellers() {
  if (!supabaseReady || !document.querySelector("[data-home-section] #product-grid")) return;
  try { bestsellerRanks = await supabaseRequest("rpc/bestseller_ids", { method: "POST", body: JSON.stringify({ p_limit: 10 }) }); } catch { bestsellerRanks = null; }
}

// More than five bestsellers: a sideways row that scrolls on its own in an
// endless loop (the cards are repeated once), pauses while a visitor hovers,
// touches or focuses it, and can always be scrolled by hand. Visitors who
// prefer reduced motion get a plain swipeable row.
let bestsellerScroller = null;
function setupBestsellerScroller(grid, on) {
  bestsellerScroller?.stop();
  bestsellerScroller = null;
  grid.classList.toggle("is-scroller", on);
  if (!on) return;
  const originals = [...grid.children];
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (still) return;
  originals.forEach((card) => {
    const copy = card.cloneNode(true);
    copy.setAttribute("aria-hidden", "true");
    copy.querySelectorAll("a, button").forEach((node) => node.setAttribute("tabindex", "-1"));
    grid.append(copy);
  });
  const loopWidth = () => grid.children[originals.length].offsetLeft - grid.children[0].offsetLeft;
  let paused = false, resumeTimer = 0, frame = 0, last = 0, position = 0;
  const pause = () => { paused = true; clearTimeout(resumeTimer); };
  const resume = (delay = 2500) => { clearTimeout(resumeTimer); resumeTimer = setTimeout(() => { paused = false; position = grid.scrollLeft; }, delay); };
  const wrap = () => {
    const width = loopWidth();
    if (width <= 0) return;
    if (grid.scrollLeft >= width) grid.scrollLeft -= width;
    else if (grid.scrollLeft <= 0 && paused) grid.scrollLeft += width;
  };
  const step = (time) => {
    const dt = last ? Math.min(time - last, 64) : 0;
    last = time;
    if (!paused && !document.hidden) {
      position += dt * 0.04;
      const width = loopWidth();
      if (width > 0 && position >= width) position -= width;
      grid.scrollLeft = position;
    }
    frame = requestAnimationFrame(step);
  };
  const events = [["pointerenter", pause], ["pointerleave", () => resume(800)], ["touchstart", pause], ["touchend", () => resume()], ["focusin", pause], ["focusout", () => resume()], ["wheel", () => { pause(); resume(); }], ["scroll", wrap]];
  events.forEach(([name, fn]) => grid.addEventListener(name, fn, { passive: true }));
  frame = requestAnimationFrame(step);
  bestsellerScroller = { stop() { cancelAnimationFrame(frame); clearTimeout(resumeTimer); events.forEach(([name, fn]) => grid.removeEventListener(name, fn)); } };
}

function renderCatalog() {
  const grid = document.querySelector("#product-grid");
  if (!grid) return;
  const search = document.querySelector("#filter-search")?.value.trim().toLowerCase() || "";
  const light = document.querySelector("#filter-light")?.value || "";
  const water = document.querySelector("#filter-water")?.value || "";
  const size = document.querySelector("#filter-size")?.value || "";
  const price = document.querySelector("#filter-price")?.value || "";
  const products = Object.entries(catalog).filter(([id, product]) => {
    const searchMatch = !search || `${product.name} ${product.botanical}`.toLowerCase().includes(search);
    const categoryMatch = !selectedCategory || (product.categories || []).includes(selectedCategory);
    const lightMatch = !light || product.lightFilter === light || (light === "medium" && product.lightFilter === "bright");
    const waterMatch = !water || product.waterFilter === water;
    const sizeMatch = !size || (product.sizeOptions || []).some((option) => option.label.includes(`${size} inch`));
    const priceMatch = !price || (price === "under-500" && product.price < 500) || (price === "500-749" && product.price >= 500 && product.price < 750) || (price === "750-999" && product.price >= 750 && product.price < 1000) || (price === "1000-up" && product.price >= 1000);
    return searchMatch && categoryMatch && lightMatch && waterMatch && sizeMatch && priceMatch;
  });
  // Home page bestsellers (5 to 10 plants): pinned (featured) plants first,
  // then plants ranked by real sales (bestseller_ids in the database), topped
  // up with other in-stock plants. Plants hidden from bestsellers never show.
  const homeBestsellers = !document.querySelector("#shop-page") && grid.closest("[data-home-section]");
  const badges = new Map();
  if (homeBestsellers) {
    const shown = products.filter(([, product]) => !product.bestsellerHidden);
    const byId = new Map(shown);
    const pinned = shown.filter(([, product]) => product.isFeatured).sort(([, a], [, b]) => a.featuredOrder - b.featuredOrder);
    const ranked = (bestsellerRanks || []).filter((row) => byId.has(row.product_id) && !byId.get(row.product_id).isFeatured)
      .map((row) => [row.product_id, byId.get(row.product_id), row.trending]);
    ranked.forEach(([id, , trending], index) => { if (index === 0) badges.set(id, "#1 Bestseller"); else if (trending) badges.set(id, "Trending"); });
    const used = new Set([...pinned, ...ranked].map(([id]) => id));
    const fill = shown.filter(([id, product]) => !used.has(id) && product.stock !== 0);
    const picks = [...pinned, ...ranked.map(([id, product]) => [id, product])];
    picks.push(...fill.slice(0, Math.max(0, 5 - picks.length)));
    products.splice(0, products.length, ...picks.slice(0, 10));
  }
  if (selectedCollection) {
    products.splice(0, products.length, ...products.filter(([id]) => selectedCollection.order.has(id)));
    products.sort(([a], [b]) => selectedCollection.order.get(a) - selectedCollection.order.get(b));
  }
  const favourites = readFavourites();
  if (document.querySelector("#favourites-page")) products.splice(0, products.length, ...products.filter(([id]) => favourites.has(id)));
  // Featured plants (Admin → Homepage Management → Featured Plants) come first.
  if (!selectedCollection) products.sort(([, a], [, b]) => (Number(b.isFeatured) - Number(a.isFeatured)) || (a.isFeatured && b.isFeatured ? a.featuredOrder - b.featuredOrder : 0));
  const sortBy = document.querySelector("#filter-sort")?.value || "";
  if (sortBy === "price-asc") products.sort(([, a], [, b]) => a.price - b.price);
  if (sortBy === "price-desc") products.sort(([, a], [, b]) => b.price - a.price);
  if (sortBy === "name") products.sort(([, a], [, b]) => String(a.name).localeCompare(String(b.name)));
  window.filterSheet?.update(products.length);
  grid.innerHTML = products.map(([id, product]) => `<article class="product-card" data-product="${escapeHtml(id)}">
    ${productImageMarkup(product, id)}${badges.has(id) ? `<span class="bestseller-badge">${escapeHtml(badges.get(id))}</span>` : ""}
    <button class="favorite-button" type="button" aria-label="Save ${escapeHtml(product.name)} to favourites" aria-pressed="${favourites.has(id)}">${favourites.has(id) ? "♥" : "♡"}</button>
    <div class="product-info"><div><span class="product-category">${escapeHtml(product.botanical)}</span><h3><a href="product.html?product=${encodeURIComponent(id)}">${escapeHtml(product.name)}</a></h3></div><span class="product-price">${formatPrice(product.price)}</span></div>
    <p class="product-stock">In stock: ${escapeHtml(product.stock ?? "confirm with concierge")}</p>
    <div class="product-bottom"><span class="care-note"><span aria-hidden="true">☼</span> ${escapeHtml(product.light)}</span><a class="add-button" href="product.html?product=${encodeURIComponent(id)}">View plant <span aria-hidden="true">↗</span></a></div>
  </article>`).join("");
  grid.querySelectorAll(".product-image img").forEach((image) => image.addEventListener("error", () => {
    image.hidden = true;
    image.closest(".photo-frame")?.classList.add("photo-missing");
  }, { once: true }));
  setupBestsellerScroller(grid, Boolean(homeBestsellers) && products.length > 5);
  const demoWord = "";
  document.querySelector("#filter-result").textContent = `${products.length} ${demoWord}${products.length === 1 ? "plant" : "plants"}${selectedCategory ? ` in ${selectedCategory.replaceAll("-", " ")}` : selectedCollection ? ` in ${selectedCollection.name}` : ""}`;
  document.querySelector("#empty-results").hidden = products.length > 0;
  document.querySelectorAll(".shop-chip").forEach((chip) => chip.classList.toggle("is-active", chip.dataset.categoryFilter === selectedCategory));
  renderPageBanners();
}

// Puts the chosen category in the address (shareable, survives a reload) and
// shows Home / Shop / Category above the plant list.
function syncCategoryAddress() {
  const url = new URL(window.location.href);
  if (!selectedCollection) url.searchParams.delete("collection");
  if (selectedCategory) url.searchParams.set("category", selectedCategory);
  else url.searchParams.delete("category");
  Object.entries(FILTER_PARAMS).forEach(([name, selector]) => {
    const value = document.querySelector(selector)?.value || "";
    if (value) url.searchParams.set(name, value); else url.searchParams.delete(name);
  });
  url.hash = "shop";
  try { history.replaceState(null, "", url); } catch { /* Not allowed here. */ }
  renderBreadcrumbs();
}

const COLLECTIONS = [["light", "low", "Low-light corners"], ["light", "bright", "Bright windowsills"], ["water", "infrequent", "Easy-water plants"], ["price", "under-500", "Gifts under ₹500"]];
const FILTER_PARAMS = { light: "#filter-light", water: "#filter-water", price: "#filter-price", size: "#filter-size" };
// Sets the shop filters from a collection link such as ?light=low or ?price=under-500.
function applyFilterParams(params) {
  Object.entries(FILTER_PARAMS).forEach(([name, selector]) => {
    const select = document.querySelector(selector);
    const value = params.get(name);
    if (select && value && [...select.options].some((option) => option.value === value)) select.value = value;
  });
}

// Shop filters like other shopping sites: a bar with search, a "Filters"
// button (with a count of chosen filters) and Sort; the filters open in a
// panel (side panel on computers, bottom sheet on phones) with Clear all and
// "Show N plants". Everything stays inside the same form, so filtering works
// as before.
function buildFilterSheet(form) {
  if (form.querySelector(".filter-bar")) return;
  const search = form.querySelector(".search-filter");
  const fields = [...form.querySelectorAll(":scope > label:not(.search-filter)")];
  const clear = form.querySelector(".clear-filters");
  const bar = document.createElement("div");
  bar.className = "filter-bar";
  bar.innerHTML = `<button type="button" class="filter-open" aria-haspopup="dialog" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg><span>Filters</span><b class="filter-count" hidden>0</b></button>
    <label class="sort-filter"><span>Sort</span><select id="filter-sort" aria-label="Sort plants"><option value="">Recommended</option><option value="price-asc">Price: low to high</option><option value="price-desc">Price: high to low</option><option value="name">Name: A to Z</option></select></label>`;
  if (search) { search.childNodes[0].textContent = ""; search.setAttribute("aria-label", "Search plants"); bar.prepend(search); }
  const sheet = document.createElement("div");
  sheet.className = "filter-sheet";
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-label", "Filters");
  sheet.innerHTML = '<div class="filter-sheet-head"><strong>Filters</strong><button type="button" class="filter-close" aria-label="Close filters">×</button></div><div class="filter-sheet-body"></div><div class="filter-sheet-foot"></div>';
  fields.forEach((f) => sheet.querySelector(".filter-sheet-body").append(f));
  const show = document.createElement("button");
  show.type = "button";
  show.className = "filter-apply";
  show.textContent = "Show plants";
  if (clear) { clear.textContent = "Clear all"; sheet.querySelector(".filter-sheet-foot").append(clear); }
  sheet.querySelector(".filter-sheet-foot").append(show);
  const scrim = document.createElement("div");
  scrim.className = "filter-scrim";
  form.prepend(bar);
  form.append(scrim, sheet);
  const openBtn = bar.querySelector(".filter-open");
  const setOpen = (open) => {
    form.classList.toggle("sheet-open", open);
    document.body.classList.toggle("filter-sheet-open", open);
    openBtn.setAttribute("aria-expanded", String(open));
    if (open) setTimeout(() => sheet.querySelector("select")?.focus(), 50); else openBtn.focus({ preventScroll: true });
  };
  openBtn.addEventListener("click", () => setOpen(true));
  sheet.querySelector(".filter-close").addEventListener("click", () => setOpen(false));
  scrim.addEventListener("click", () => setOpen(false));
  show.addEventListener("click", () => setOpen(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && form.classList.contains("sheet-open")) setOpen(false); });
  window.filterSheet = {
    update(count) {
      const chosen = fields.filter((f) => f.querySelector("select")?.value).length;
      const badge = bar.querySelector(".filter-count");
      badge.textContent = chosen;
      badge.hidden = !chosen;
      show.textContent = `Show ${count} plant${count === 1 ? "" : "s"}`;
    },
  };
}

function setupCatalogFilters() {
  const form = document.querySelector("#catalog-filters");
  if (!form) return;
  const linkParams = new URLSearchParams(window.location.search);
  const linkedCategory = linkParams.get("category");
  applyFilterParams(linkParams);
  // shop.html?q=… (the search box Google can show) fills in the search.
  const linkedSearch = String(linkParams.get("q") || "").slice(0, 80);
  if (linkedSearch && document.querySelector("#filter-search")) document.querySelector("#filter-search").value = linkedSearch;
  // A collection link (shop.html?light=low) titles the shop page after the collection.
  const collection = COLLECTIONS.find(([key, value]) => linkParams.get(key) === value);
  const shopTitle = document.querySelector("#shop-title");
  if (collection && shopTitle) {
    shopTitle.textContent = collection[2];
    document.title = `${collection[2]} — Disom Baha`;
  }
  if (linkedCategory && /^[a-z0-9-]{1,40}$/.test(linkedCategory)) selectedCategory = linkedCategory;
  buildFilterSheet(form);
  form.addEventListener("input", renderCatalog);
  form.addEventListener("change", renderCatalog);
  form.addEventListener("reset", () => { selectedCategory = ""; setTimeout(() => { renderCatalog(); syncCategoryAddress(); }, 0); });
  document.querySelectorAll("[data-category-filter]").forEach((link) => link.addEventListener("click", (event) => {
    event.preventDefault();
    form.reset();
    selectedCollection = null;
    document.querySelector(".collection-intro")?.remove();
    selectedCategory = link.dataset.categoryFilter;
    renderCatalog();
    syncCategoryAddress();
    document.querySelector("#shop")?.scrollIntoView({ behavior: "smooth" });
  }));
  // Collection links in the menu: filter in place on the home page.
  document.querySelectorAll("[data-collection]").forEach((link) => link.addEventListener("click", (event) => {
    event.preventDefault();
    form.reset();
    selectedCategory = "";
    setTimeout(() => {
      applyFilterParams(new URLSearchParams(link.dataset.collection));
      renderCatalog();
      syncCategoryAddress();
      document.querySelector("#shop")?.scrollIntoView({ behavior: "smooth" });
    }, 0);
  }));
  document.querySelector("#product-grid")?.addEventListener("click", (event) => {
    const favorite = event.target.closest(".favorite-button");
    if (!favorite) return;
    const saved = favorite.getAttribute("aria-pressed") === "true";
    const id = favorite.closest("[data-product]")?.dataset.product;
    const list = readFavourites();
    if (id) { if (saved) list.delete(id); else list.add(id); writeFavourites(list); }
    favorite.setAttribute("aria-pressed", String(!saved));
    favorite.textContent = saved ? "♡" : "♥";
    announce(saved ? "Removed from your favourites" : "Saved to your favourites");
    if (saved && document.querySelector("#favourites-page")) renderCatalog();
  });
}

function markPhotoFallback(image) {
  image.addEventListener("error", () => {
    image.hidden = true;
    image.closest(".detail-image-wrap")?.classList.add("photo-missing");
  }, { once: true });
}

// Category, product and video banners (Admin → Banners & Sliders), stored as
// JSON in site_settings.page_banners. Text is escaped; images, videos and
// links must be safe addresses.
function pageBanners() {
  try { const list = JSON.parse(siteSettings.page_banners || "[]"); return Array.isArray(list) ? list.filter((b) => b && b.active !== false) : []; }
  catch { return []; }
}
function safeVideoUrl(value) {
  const url = safeImageUrl(value);
  return /\.(mp4|webm)(\?[^\s"'<>]*)?$/i.test(url) ? url : "";
}
function pageBannerMarkup(banner, kind) {
  const image = safeImageUrl(banner.image);
  const link = safeLinkUrl(banner.link);
  const video = kind === "video" ? safeVideoUrl(banner.video) : "";
  if (kind === "video" && !video) return "";
  const media = video
    ? `<video class="page-banner-media" src="${escapeHtml(video)}"${image ? ` poster="${escapeHtml(image)}"` : ""} autoplay muted loop playsinline preload="metadata" aria-hidden="true"></video>`
    : image ? `<img class="page-banner-media" src="${escapeHtml(image)}" alt="" loading="lazy">` : "";
  const trackId = /^[A-Za-z0-9_-]{1,64}$/.test(String(banner.id || "")) ? ` data-banner-id="${escapeHtml(banner.id)}"` : "";
  return `<aside class="page-banner page-banner-${kind}${media ? "" : " no-media"}" data-page-banner="${kind}"${trackId} aria-label="${escapeHtml(banner.title || "Offer")}">${media}<div class="page-banner-copy"><h2>${escapeHtml(banner.title || "")}</h2>${banner.text ? `<p>${escapeHtml(banner.text)}</p>` : ""}${banner.button && link ? `<a class="button button-dark" href="${escapeHtml(link)}">${escapeHtml(banner.button)} <span aria-hidden="true">→</span></a>` : ""}</div></aside>`;
}
// Banner analytics: one "view" per banner per visit once half of it is on
// screen, and a "click" on its button. Counts only; not in previews or editors.
const trackedBanners = new Set();
function trackPageBanner(id, kind) {
  if (!supabaseReady || window.parent !== window || HOMEPAGE_PREVIEW || !/^[A-Za-z0-9_-]{1,64}$/.test(id || "")) return;
  if (kind === "view" && trackedBanners.has(id)) return;
  trackedBanners.add(id);
  supabaseRpc("track_banner", { p_banner: `banner:${id}`, p_kind: kind }).catch(() => {});
}
const bannerWatcher = "IntersectionObserver" in window ? new IntersectionObserver((entries) => entries.forEach((entry) => {
  if (entry.isIntersecting) { trackPageBanner(entry.target.dataset.bannerId, "view"); bannerWatcher.unobserve(entry.target); }
}), { threshold: 0.5 }) : null;
document.addEventListener("click", (event) => {
  const link = event.target.closest("[data-banner-id] a[href]");
  if (link) trackPageBanner(link.closest("[data-banner-id]").dataset.bannerId, "click");
});

function renderPageBanners() {
  const list = pageBanners();
  const page = currentPageFile();
  const place = (kind, banner, anchor, where) => {
    document.querySelectorAll(`[data-page-banner="${kind}"]`).forEach((el) => el.remove());
    if (!banner || !anchor) return;
    const html = pageBannerMarkup(banner, kind);
    if (!html) return;
    anchor.insertAdjacentHTML(where, html);
    document.querySelectorAll(`[data-page-banner="${kind}"][data-banner-id]`).forEach((el) => bannerWatcher?.observe(el));
  };
  if (page === "shop.html") place("category", selectedCategory && list.find((b) => b.type === "category" && b.target === selectedCategory), document.querySelector("#shop .shop-categories"), "afterend");
  if (page === "product.html") {
    const id = new URLSearchParams(location.search).get("product");
    place("product", list.find((b) => b.type === "product" && b.target === id) || list.find((b) => b.type === "product" && b.target === "*"), document.querySelector("main > section:first-of-type") || document.querySelector("main"), "afterend");
  }
  if (page === "index.html") place("video", list.find((b) => b.type === "video"), document.querySelector("#home"), "afterend");
}

// Structured data for search engines (Admin → SEO → Structured Data):
// Organization and WebSite (with the shop search) on the home page, Product
// with price and availability on plant pages. Values are JSON-encoded with
// "<" escaped, so text can never close the script tag.
function putJsonLd(id, data) {
  let node = document.getElementById(id);
  if (!data) { node?.remove(); return; }
  if (!node) { node = document.createElement("script"); node.type = "application/ld+json"; node.id = id; document.head.append(node); }
  node.textContent = JSON.stringify(data).replace(/</g, "\\u003c");
}
function renderStructuredData() {
  const page = currentPageFile();
  const origin = "https://disombaha.com/";
  if (page === "index.html") {
    putJsonLd("site-data", [
      { "@context": "https://schema.org", "@type": "Organization", name: siteSettings.store_name || "Disom Baha", url: origin, logo: `${origin}assets/brand/disom-baha-logo.png`, ...(siteSettings.store_email ? { email: siteSettings.store_email } : {}), ...(siteSettings.store_phone ? { telephone: siteSettings.store_phone } : {}) },
      { "@context": "https://schema.org", "@type": "WebSite", name: "Disom Baha", url: origin, potentialAction: { "@type": "SearchAction", target: `${origin}shop.html?q={search_term_string}`, "query-input": "required name=search_term_string" } }
    ]);
  }
  if (page === "product.html") {
    const id = new URLSearchParams(location.search).get("product") || "";
    const product = catalog[id];
    if (!product || !/^[a-z0-9-]{1,80}$/.test(id)) { putJsonLd("product-data", null); return; }
    const image = product.image ? new URL(product.image, origin).href : undefined;
    putJsonLd("product-data", {
      "@context": "https://schema.org", "@type": "Product", name: product.name, ...(image ? { image } : {}),
      description: String(product.description || product.botanical || "").slice(0, 500), ...(product.sku ? { sku: product.sku } : {}),
      brand: { "@type": "Brand", name: "Disom Baha" },
      offers: { "@type": "Offer", url: `${origin}product.html?product=${id}`, priceCurrency: "INR", price: String(product.price), availability: product.stock === 0 ? "https://schema.org/OutOfStock" : "https://schema.org/InStock" }
    });
  }
}

// Offline support and "Install app" (Android shows the prompt; iPhone uses
// Share → Add to Home Screen). Not inside the admin's editors or previews.
function setupAppInstall() {
  if (window.parent !== window || /[?&](visual-edit|builder|cms-preview|globals-preview)=1/.test(location.search)) return;
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  let prompt = null;
  const dismissed = () => { try { return localStorage.getItem("disom-install-dismissed") === "1"; } catch { return false; } };
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    prompt = event;
    if (dismissed() || document.querySelector(".install-banner") || !window.matchMedia("(max-width: 720px)").matches) return;
    const bar = document.createElement("div");
    bar.className = "install-banner";
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Install the Disom Baha app");
    bar.innerHTML = '<img src="assets/brand/apple-touch-icon.png" alt="" width="36" height="36"><span><strong>Get the Disom Baha app</strong><small>Faster, full screen, works offline</small></span><button type="button" class="button button-dark" data-install>Install</button><button type="button" class="install-close" data-install-close aria-label="Not now">×</button>';
    document.body.append(bar);
    bar.querySelector("[data-install]").addEventListener("click", async () => { bar.remove(); await prompt?.prompt(); prompt = null; });
    bar.querySelector("[data-install-close]").addEventListener("click", () => { bar.remove(); try { localStorage.setItem("disom-install-dismissed", "1"); } catch { /* Not available. */ } });
  });
  window.addEventListener("appinstalled", () => document.querySelector(".install-banner")?.remove());
}
setupAppInstall();

// unsubscribe.html?t=<token>: the link at the bottom of every newsletter.
async function handleUnsubscribe() {
  const text = document.querySelector("#unsubscribe-text");
  if (!text) return;
  const token = new URLSearchParams(location.search).get("t") || "";
  if (!/^[0-9a-f-]{36}$/i.test(token) || !supabaseReady) { text.textContent = "This unsubscribe link is not complete. Please use the link from the email, or message us on WhatsApp."; return; }
  try {
    const ok = await supabaseRequest("rpc/newsletter_unsubscribe", { method: "POST", body: JSON.stringify({ p_token: token }) });
    text.textContent = ok ? "You're unsubscribed. You won't get any more newsletters from us. Order emails still arrive as usual." : "We couldn't find that subscription. You may already be unsubscribed.";
  } catch { text.textContent = "Something went wrong. Please try the link again in a minute, or message us on WhatsApp."; }
}

// Page not found (404.html): send old addresses on to their new place
// (Admin → SEO → Redirects). Only addresses on this site are followed.
async function followRedirect() {
  if (!document.querySelector("#not-found-page") || !supabaseReady) return;
  const path = location.pathname;
  const candidates = [...new Set([path, path.endsWith("/") ? path.slice(0, -1) : `${path}/`])].filter((p) => /^\/[\w./%-]{0,200}$/.test(p));
  if (!candidates.length) return;
  try {
    const rows = await supabaseRequest(`cms_redirects?select=from_path,to_path&from_path=in.(${candidates.map((c) => `"${encodeURIComponent(c)}"`).join(",")})`);
    const to = String(rows?.[0]?.to_path || "");
    const safe = /^\/(?![/\\])[^\s"'<>\\]*$/.test(to) ? to : /^https:\/\/disombaha\.com\/[^\s"'<>]*$/.test(to) ? to : "";
    if (safe && safe !== path) { document.querySelector("#not-found-text").textContent = "This page has moved. Taking you there…"; location.replace(safe); }
  } catch { /* Stay on the not-found page. */ }
}

function renderProductDetail() {
  const root = document.querySelector("#product-detail");
  if (!root) return;
  const productId = new URLSearchParams(window.location.search).get("product") || "snake";
  const product = catalog[productId];
  if (!product) {
    root.innerHTML = '<div class="product-not-found"><span class="eyebrow">A little mix-up</span><h1>We could not find that plant.</h1><a class="button button-dark" href="index.html#shop">Back to the plants</a></div>';
    return;
  }
  document.title = `${product.name} — Disom Baha`;
  setMetaDescription(String(product.description || "").slice(0, 160));
  document.querySelector("#product-name").textContent = product.name;
  document.querySelector("#product-botanical").textContent = product.botanical;
  document.querySelector("#product-description").textContent = product.description;
  document.querySelector("#product-rating").textContent = product.review && !product.isDemo ? "Customer review" : "No verified reviews yet";
  document.querySelector("#product-tag").textContent = product.tag || "Plant";
  const image = document.querySelector("#product-main-image");
  markPhotoFallback(image);
  image.src = product.image;
  image.alt = `${product.isDemo ? "Illustrative demo photo of" : "Photo of"} ${product.name}`;
  document.querySelector(".detail-image-note").textContent = product.isDemo ? "Demo product image" : "Disom Baha product photo";
  document.querySelector("#care-light").textContent = product.light;
  document.querySelector("#care-water").textContent = product.water;
  document.querySelector("#care-humidity").textContent = product.humidity;
  document.querySelector("#product-height").textContent = product.height || "Confirm with concierge";
  document.querySelector("#product-pot-diameter").textContent = product.potDiameter || "Confirm with concierge";
  document.querySelector("#product-includes").textContent = product.includes || "Confirm with concierge";
  const soldOut = Number(product.stock) === 0 && product.stock !== null && product.stock !== "";
  document.querySelector("#product-stock").textContent = product.stock === null || product.stock === undefined ? "Confirm with concierge" : soldOut ? "Sold out for now" : `In stock: ${product.stock}`;
  if (soldOut) {
    const addButton = document.querySelector("#product-add");
    addButton.disabled = true;
    addButton.textContent = "Sold out";
  }
  const showReview = Boolean(product.review) && !product.isDemo; // a sheet or database row marked demo may still carry a placeholder review
  document.querySelector("#review-title").textContent = showReview ? "Customer review" : "Customer reviews";
  document.querySelector("#review-quote").textContent = showReview ? product.review : "No verified reviews have been added yet.";
  document.querySelector("#review-by").textContent = showReview ? product.reviewBy || "" : "Verified reviews will appear here.";
  const sizePicker = document.querySelector("#plant-size");
  const sizeOptions = product.sizeOptions?.length ? product.sizeOptions : [{ label: "Standard", extra: 0 }];
  sizePicker.innerHTML = sizeOptions.map((option) => `<option value="${escapeHtml(option.label)}" data-extra="${Number(option.extra) || 0}">${escapeHtml(option.label)}${option.extra ? ` · + ${formatPrice(option.extra)}` : ""}</option>`).join("");
  const potColors = Array.isArray(product.potColors) ? (product.potColors.length ? product.potColors : ["As shown"]) : DEFAULT_POT_COLORS;
  document.querySelector("#pot-color").innerHTML = potColors.map((color) => `<option>${escapeHtml(color)}</option>`).join("");
  const priceNode = document.querySelector("#detail-price");
  const updateDetailPrice = () => {
    const extra = Number(sizePicker.selectedOptions[0]?.dataset.extra || 0);
    if (!window.DisomMotion?.count(priceNode, product.price + extra, formatPrice)) priceNode.textContent = formatPrice(product.price + extra);
  };
  sizePicker.addEventListener("change", updateDetailPrice);
  updateDetailPrice();
  document.querySelector("#detail-price-note").textContent = "Final amount confirmed in WhatsApp";
  loadProductReviews(productId);
  renderPairs(productId);
  setupProductGallery(productId, product);
  setupPhotoZoom();
  if (soldOut) setupStockAlert(productId);
  document.querySelector("#product-add").addEventListener("click", () => {
    const selected = sizePicker.selectedOptions[0];
    if (!selected) return;
    addProductToCart(productId, selected.value, Number(selected.dataset.extra || 0), document.querySelector("#pot-color").value);
  });
}

const stars = (rating) => "★".repeat(Math.round(rating)) + "☆".repeat(5 - Math.round(rating));

// Verified reviews (from customers whose order shipped) replace the sample
// review once there is at least one approved review.
async function loadProductReviews(productId) {
  if (!supabaseReady) return;
  let reviews = [];
  let summary = null;
  try {
    const id = encodeURIComponent(productId);
    [reviews, [summary]] = await Promise.all([
      supabaseRequest(`reviews?select=author_name,city,rating,body,photos,created_at&product_id=eq.${id}&status=eq.approved&order=created_at.desc&limit=20`),
      supabaseRequest(`product_ratings?select=average_rating,review_count&product_id=eq.${id}`)
    ]);
  } catch { return; /* Keep the page as it is. */ }
  if (!reviews?.length || !summary) return;
  const average = Number(summary.average_rating);
  const count = Number(summary.review_count);
  document.querySelector("#product-rating").textContent = `${average.toFixed(1)} · ${count} verified review${count === 1 ? "" : "s"}`;
  const snippet = document.querySelector(".review-snippet");
  snippet.innerHTML = `<div><span class="review-stars" aria-label="${average.toFixed(1)} out of 5">${stars(average)}</span><h2>Verified reviews</h2></div>
    <ul class="review-list">${reviews.map((review) => `<li>
      <span class="review-stars" aria-label="${Number(review.rating)} out of 5">${stars(Number(review.rating))}</span>
      <p>${escapeHtml(review.body)}</p>${reviewPhotosMarkup(review.photos)}
      <small>${escapeHtml(review.author_name)}${review.city ? `, ${escapeHtml(review.city)}` : ""} · ${escapeHtml(new Date(review.created_at).toLocaleDateString("en-IN", { month: "short", year: "numeric" }))} · Verified buyer</small>
    </li>`).join("")}</ul>`;
}

function createRequestReference() {
  const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const random = new Uint32Array(1);
  if (window.crypto?.getRandomValues) window.crypto.getRandomValues(random);
  else random[0] = Math.floor(Math.random() * 0xffffffff);
  return `DBH-${day}-${random[0].toString(36).slice(-5).toUpperCase()}`;
}

function renderOrderReview() {
  if (!pendingOrder) return;
  const { count, subtotal } = cartTotals();
  pendingOrder.subtotal = subtotal;
  pendingOrder.count = count;
  const hasDemoItem = [...cart.values()].some((line) => catalog[line.id]?.isDemo);
  const online = checkoutMode === "razorpay";
  document.querySelector("#review-confirmation-note").textContent = online
    ? "Your order is confirmed as soon as your payment goes through. We’ll email your receipt and order number. If we can’t deliver to your PIN code, we’ll refund you in full."
    : `It is not accepted until the concierge confirms it. Clicking opens WhatsApp with your items, address, phone, and payment preference prefilled; review and send the message there.`;
  const payButton = document.querySelector("#send-order-whatsapp");
  if (payButton) payButton.innerHTML = online ? `Pay ${formatPrice(subtotal)} securely <span aria-hidden="true">→</span>` : 'Proceed via WhatsApp <span aria-hidden="true">↗</span>';
  document.querySelector("#order-reference").textContent = pendingOrder.reference;
  document.querySelector("#order-review-items").innerHTML = [...cart.values()].map((line) => {
    const product = catalog[line.id];
    return `<div class="order-review-line"><span>${line.quantity} × ${escapeHtml(product.name)}<small>${escapeHtml(line.size)} · ${escapeHtml(line.color)}</small></span><strong>${formatPrice(line.unitPrice * line.quantity)}</strong></div>`;
  }).join("");
  document.querySelector("#order-review-address").innerHTML = `<strong>Deliver to</strong><span>${escapeHtml(pendingOrder.name)}<br>${escapeHtml(pendingOrder.address)}<br>${escapeHtml(pendingOrder.city)}, ${escapeHtml(pendingOrder.state)} ${escapeHtml(pendingOrder.pincode)}<br>${escapeHtml(pendingOrder.phone)}${pendingOrder.email ? `<br>${escapeHtml(pendingOrder.email)}` : ""}</span><small>${online ? "Payment: online via Razorpay" : `Payment preference: ${escapeHtml(pendingOrder.payment)}`}</small>`;
  document.querySelector("#review-subtotal").textContent = formatPrice(subtotal);
  document.querySelector("#review-total").textContent = formatPrice(subtotal);
  showQuote(null, subtotal);
  quoteOrder(pendingOrder).then((quote) => { if (pendingOrder && quote) { pendingOrder.quote = quote; showQuote(quote, subtotal); } });
}

// Delivery charge and discount, worked out by the database from the shipping
// zones (Admin → Shipping & Delivery) and the coupon or gift card entered.
// The order is charged what the database works out again when it is placed.
async function quoteOrder(order) {
  if (!supabaseReady) return null;
  try {
    return await supabaseRequest("rpc/quote_order", { method: "POST", body: JSON.stringify({
      p_items: [...cart.values()].map((line) => ({ id: line.id, size: line.size, quantity: line.quantity })),
      p_state: order.state || "", p_pincode: order.pincode || "", p_coupon: order.coupon || ""
    }) });
  } catch { return null; }
}
function showQuote(quote, subtotal) {
  const total = quote ? Number(quote.total) : subtotal;
  const shipping = quote ? Number(quote.shipping) || 0 : 0;
  const discount = quote ? Number(quote.discount) || 0 : 0;
  const deliveryNode = document.querySelector("#review-delivery");
  if (deliveryNode) deliveryNode.textContent = shipping ? `${formatPrice(shipping)}${quote.days ? ` · ${quote.days}` : ""}` : quote?.days ? `Free · ${quote.days}` : "Free";
  const row = document.querySelector("#review-discount-row");
  if (row) {
    row.hidden = !discount;
    document.querySelector("#review-discount-label").textContent = quote?.coupon ? `Discount (${quote.coupon})` : "Discount";
    document.querySelector("#review-discount").textContent = `−${formatPrice(discount)}`;
  }
  document.querySelector("#review-total").textContent = formatPrice(total);
  let note = document.querySelector("#review-coupon-note");
  if (pendingOrder?.coupon && quote?.message) {
    if (!note) { note = document.createElement("p"); note.id = "review-coupon-note"; note.className = "review-coupon-note"; document.querySelector(".order-review-totals")?.after(note); }
    note.textContent = quote.message;
    note.classList.toggle("is-error", !quote.coupon);
  } else note?.remove();
  const payButton = document.querySelector("#send-order-whatsapp");
  if (payButton && checkoutMode === "razorpay") payButton.innerHTML = `Pay ${formatPrice(total)} securely <span aria-hidden="true">→</span>`;
}

document.querySelector(".cart-items")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-change]");
  if (!button) return;
  const key = decodeURIComponent(button.dataset.change);
  const line = cart.get(key);
  if (!line) return;
  const nextQuantity = line.quantity + Number(button.dataset.delta);
  if (nextQuantity <= 0) cart.delete(key);
  else cart.set(key, { ...line, quantity: nextQuantity });
  updateCart();
});

// Phone app bar: a bottom tab bar like shopping apps (shown by CSS on small
// screens only). Not inside the admin's editors.
(function setupAppBar() {
  if (document.querySelector(".app-tabbar") || /[?&](visual-edit|builder)=1/.test(location.search) || !document.querySelector(".site-header")) return;
  const page = currentPageFile();
  const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const tabs = [
    ["index.html", "Home", icon('<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/>'), ["index.html", ""]],
    ["shop.html", "Shop All", icon('<path d="M4 9h16l-1.2 10.2a1 1 0 0 1-1 .8H6.2a1 1 0 0 1-1-.8L4 9Z"/><path d="M8.5 9V7.5a3.5 3.5 0 0 1 7 0V9"/><path d="M9 13h6"/>'), ["shop.html", "categories.html", "collections.html", "product.html"]],
    ["#search", "Search", icon('<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>'), []],
    ["#cart", "Bag", icon('<path d="M5 8h14l-1 12H6L5 8Z"/><path d="M9 8a3 3 0 0 1 6 0"/>'), []],
    ["help.html", "Help", icon('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7"/><path d="M12 17h.01"/>'), ["help.html", "about.html", "track.html", "policies.html"]]
  ];
  const bar = document.createElement("nav");
  bar.className = "app-tabbar";
  bar.setAttribute("aria-label", "App navigation");
  // Pages without the bag drawer send the Bag tab to the home page, which opens it.
  const hasDrawer = Boolean(cartDrawer);
  bar.innerHTML = tabs.map(([href, label, svg, pages]) => href === "#cart"
    ? (hasDrawer
      ? `<button type="button" class="app-tab cart-trigger" aria-label="Open shopping bag">${svg}<span>${label}</span><b class="app-tab-count" hidden>0</b></button>`
      : `<a class="app-tab" href="index.html#bag" aria-label="Open shopping bag">${svg}<span>${label}</span><b class="app-tab-count" hidden>0</b></a>`)
    : `<a class="app-tab${pages.includes(page) ? " is-active" : ""}" href="${href}"${pages.includes(page) ? ' aria-current="page"' : ""}>${svg}<span>${label}</span>${href === "favourites.html" ? '<b class="app-tab-count favourites-count" hidden>0</b>' : ""}</a>`).join("");
  document.body.append(bar);
  document.body.classList.add("has-app-tabbar");
  try { const { count } = cartTotals(); bar.querySelectorAll(".app-tab-count").forEach((node) => { node.textContent = count; node.hidden = !count; }); } catch { /* Bag not ready. */ }
  if (location.hash === "#bag" && hasDrawer) setTimeout(openCart, 300);
  setupTabBubble(bar);
})();

// Liquid bubble that slides between tabs. Tabs load new pages, so the bubble
// slides first and the next page opens once it has nearly landed.
function setupTabBubble(bar) {
  const tabs = [...bar.querySelectorAll(".app-tab")];
  const bubble = document.createElement("span");
  bubble.className = "app-tab-bubble";
  bubble.setAttribute("aria-hidden", "true");
  bar.prepend(bubble);
  bar.classList.add("has-bubble");
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const place = (tab, animate) => {
    if (!tab || !tab.offsetWidth) return;
    bubble.classList.toggle("no-anim", !animate);
    bubble.style.width = `${tab.offsetWidth}px`;
    bubble.style.transform = `translateX(${tab.offsetLeft}px)`;
    bubble.classList.add("is-shown");
  };
  const pageTab = bar.querySelector(".app-tab.is-active");
  requestAnimationFrame(() => place(pageTab, false));
  addEventListener("resize", () => place(bar.querySelector(".app-tab.is-active") || pageTab, false));
  // Bag and Search open panels: the bubble visits them and comes back on close.
  const bagTab = bar.querySelector(".cart-trigger, a[href$='#bag']");
  const searchTab = bar.querySelector("a[href='#search']");
  const searchOpen = () => Boolean(document.querySelector(".site-search[open]"));
  const settle = () => setTimeout(() => {
    const target = cartDrawer?.classList.contains("is-open") ? bagTab : searchOpen() ? searchTab : pageTab;
    if (target) place(target, bubble.classList.contains("is-shown")); else bubble.classList.remove("is-shown");
  }, 30);
  if (cartDrawer) new MutationObserver(settle).observe(cartDrawer, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener("close", settle, true);
  tabs.forEach((tab) => tab.addEventListener("click", (event) => {
    if (tab === bagTab || tab === searchTab) { place(tab, bubble.classList.contains("is-shown")); settle(); return; }
    if (tab.tagName !== "A" || tab.classList.contains("is-active") || event.metaKey || event.ctrlKey || event.shiftKey) return;
    if (calm) return;
    event.preventDefault();
    bar.querySelector(".app-tab.is-active")?.classList.remove("is-active");
    tab.classList.add("is-active");
    place(tab, bubble.classList.contains("is-shown"));
    setTimeout(() => { location.href = tab.href; }, 320);
  }));
}

document.querySelectorAll(".cart-trigger").forEach((button) => button.addEventListener("click", openCart));
document.querySelectorAll(".drawer-close").forEach((button) => button.addEventListener("click", closeCart));
cartScrim?.addEventListener("click", closeCart);
document.addEventListener("keydown", (event) => { if (event.key === "Escape" && cartDrawer?.classList.contains("is-open")) closeCart(); });
document.querySelector(".checkout-button")?.addEventListener("click", () => { if (cart.size) showCartStage("address"); });
document.querySelector(".back-to-bag")?.addEventListener("click", () => showCartStage("bag"));
document.querySelector(".back-to-address")?.addEventListener("click", () => showCartStage("address"));

document.querySelector(".checkout-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity() || cart.size === 0) return;
  const data = new FormData(form);
  pendingOrder = {
    reference: createRequestReference(),
    name: data.get("name"), phone: data.get("phone"), address: data.get("address"),
    city: data.get("city"), state: data.get("state"), pincode: data.get("pincode"),
    email: String(data.get("email") || "").trim(),
    coupon: String(data.get("coupon") || "").trim().toUpperCase().slice(0, 40),
    payment: checkoutMode === "razorpay" ? "Online (Razorpay)" : data.get("payment")
  };
  renderOrderReview();
  showCartStage("review");
});

document.querySelector("#send-order-whatsapp")?.addEventListener("click", async (event) => {
  if (!pendingOrder || cart.size === 0) return;
  const button = event.currentTarget;
  if (button.disabled) return;
  if (checkoutMode === "razorpay") { payOnline(button); return; }
  const { subtotal } = cartTotals();
  const itemLines = [...cart.values()].map((line) => {
    const product = catalog[line.id];
    return `• ${line.quantity} × ${product.name} (${line.size}, ${line.color}) — ${formatPrice(line.unitPrice * line.quantity)}`;
  }).join("\n");
  const hasDemoItem = [...cart.values()].some((line) => catalog[line.id]?.isDemo);
  const message = [
    `Disom Baha order request ${pendingOrder.reference}`, "", itemLines, "",
    `Subtotal: ${formatPrice(subtotal)}`,
    `Delivery: ${pendingOrder.quote?.shipping ? formatPrice(pendingOrder.quote.shipping) : "Free"}${pendingOrder.quote?.days ? ` (${pendingOrder.quote.days})` : ""}`,
    ...(pendingOrder.quote?.discount ? [`Discount (${pendingOrder.quote.coupon}): −${formatPrice(pendingOrder.quote.discount)}`] : []),
    `Estimated total: ${formatPrice(pendingOrder.quote ? Number(pendingOrder.quote.total) : subtotal)}`,
    `Payment preference: ${pendingOrder.payment}`, "", "Delivery details:",
    `Name: ${pendingOrder.name}`, `Phone / WhatsApp: ${pendingOrder.phone}`,
    `Address: ${pendingOrder.address}, ${pendingOrder.city}, ${pendingOrder.state} ${pendingOrder.pincode}`,
    "", "Please confirm stock, PIN-code serviceability, final amount, insurance coverage, and official payment instructions. Please use this request reference in your confirmation."
  ].join("\n");
  const url = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`;

  if (supabaseReady && !pendingOrder.recorded && !pendingOrder.sendWithoutSaving) {
    const label = button.innerHTML;
    const note = document.querySelector("#review-confirmation-note");
    button.disabled = true;
    button.textContent = "Saving your order…";
    try {
      await saveOrderRequest(pendingOrder);
      pendingOrder.recorded = true;
    } catch (error) {
      // Let the customer still reach the concierge with a second tap.
      pendingOrder.sendWithoutSaving = true;
      if (note) note.textContent = `We couldn’t save this order on our website (${error.message || "network error"}). Tap the button again to send it to our concierge on WhatsApp instead.`;
      announce("Your order could not be saved online. You can still send it on WhatsApp.");
      return;
    } finally {
      button.disabled = false;
      button.innerHTML = label;
    }
  }
  announce(`Request ${pendingOrder.reference} is ready. Send the message in WhatsApp to submit it.`);
  openWhatsApp(url);
});

// ─── Editable page content (Admin → Pages) ──────────────────────────────────
// Elements marked data-c / data-c-src / data-c-bg / data-c-sections show the
// text written in the HTML until the owner saves their own version, which is
// stored in site_settings under the same key. An empty saved text hides the
// element; an empty saved image keeps the original photo.

const originalContent = new Map();

// *word* → italic accent, a new line → line break. Everything else is text.
function contentMarkup(text) {
  return escapeHtml(text).replace(/\*([^*\n]+)\*/g, "<em>$1</em>").replace(/\r?\n/g, "<br>");
}

function safeImageUrl(value) {
  const url = (window.disomImage || String)(value || "").trim();
  if (/^https:\/\/[^\s"'()<>]+$/i.test(url) || /^assets\/[\w./-]+$/.test(url)) return url;
  return "";
}

// Links set in the admin panel: https://…, #section, a page like index.html#shop, or ?filters.
function safeLinkUrl(value) {
  const url = String(value || "").trim();
  return /^(https:\/\/[^\s"'<>]+|#[A-Za-z0-9_-]*|[a-z0-9-]+\.html([?#][^\s"'<>]*)?|\?[^\s"'<>]*)$/.test(url) ? url : "";
}

function remember(element, value) {
  if (!originalContent.has(element)) originalContent.set(element, value);
  return originalContent.get(element);
}

function formatWhatsapp(digits) {
  return digits.length === 12 && digits.startsWith("91") ? `+91 ${digits.slice(2, 7)} ${digits.slice(7)}` : `+${digits}`;
}

function applyWhatsappLinks() {
  const saved = String(siteSettings.whatsapp_number || "").replace(/\D/g, "");
  whatsappNumber = saved.length >= 10 && saved.length <= 15 ? saved : WHATSAPP_NUMBER;
  document.querySelectorAll('[data-whatsapp="concierge"]').forEach((link) => {
    link.href = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent("Hi Disom Baha, I would like help with a plant order.")}`;
  });
  document.querySelectorAll("[data-whatsapp-label]").forEach((label) => { label.textContent = `WhatsApp ${formatWhatsapp(whatsappNumber)}`; });
}

function renderPolicySections(container, sections) {
  container.innerHTML = sections.map((section, index) => {
    const paragraphs = String(section.body || "").split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean)
      .map((part) => `<p>${contentMarkup(part)}</p>`).join("");
    return `<section class="policy-card"><span class="policy-number">${String(index + 1).padStart(2, "0")}</span><div><h2>${escapeHtml(section.title || "")}</h2>${paragraphs}</div></section>`;
  }).join("");
}

function applyPageContent(settings) {
  const has = (key) => Object.prototype.hasOwnProperty.call(settings, key);
  document.querySelectorAll("[data-c]").forEach((element) => {
    const original = remember(element, element.innerHTML);
    const key = element.dataset.c;
    if (has(key)) {
      element.innerHTML = contentMarkup(settings[key]);
      element.hidden = String(settings[key]).trim() === "";
    } else {
      element.innerHTML = original;
      element.hidden = false;
    }
  });
  document.querySelectorAll("[data-c-plain]").forEach((element) => {
    const original = remember(element, element.textContent);
    const value = String(settings[element.dataset.cPlain] ?? "").replace(/\*/g, "").replace(/\s+/g, " ").trim();
    element.textContent = value || original;
  });
  document.querySelectorAll("[data-c-href]").forEach((link) => {
    const original = remember(link, link.getAttribute("href"));
    link.setAttribute("href", safeLinkUrl(settings[link.dataset.cHref]) || original);
  });
  document.querySelectorAll("[data-c-src]").forEach((image) => {
    const original = remember(image, image.getAttribute("src"));
    image.setAttribute("src", safeImageUrl(settings[image.dataset.cSrc]) || original);
  });
  document.querySelectorAll("[data-c-bg]").forEach((card) => {
    const original = remember(card, card.style.getPropertyValue("--category-image"));
    const url = safeImageUrl(settings[card.dataset.cBg]);
    card.style.setProperty("--category-image", url ? `url("${url}")` : original);
  });
  document.querySelectorAll("[data-c-sections]").forEach((container) => {
    const original = remember(container, container.innerHTML);
    let sections = null;
    try { sections = JSON.parse(settings[container.dataset.cSections] || "null"); } catch { sections = null; }
    if (Array.isArray(sections) && sections.length) renderPolicySections(container, sections);
    else container.innerHTML = original;
  });
  applyWhatsappLinks();
  // The page-editor overlay (shared/site-overlay.js) re-applies a draft preview on top.
  document.dispatchEvent(new CustomEvent("disom:content-applied"));
}

// Show the owner's last-known content straight away, then refresh it.
try {
  const cached = JSON.parse(localStorage.getItem(CONTENT_CACHE_KEY) || "null");
  if (cached && typeof cached === "object") { siteSettings = HOMEPAGE_PREVIEW?.content ? { ...HOMEPAGE_PREVIEW.content } : cached; applyPageContent(siteSettings); }
} catch { /* No cached content. */ }
applyAnnouncementTicker();
applyWhatsappLinks();

const menuToggle = document.querySelector(".mobile-menu-toggle");
const primaryNav = document.querySelector(".primary-nav");
if (menuToggle && primaryNav) {
  menuToggle.addEventListener("click", () => {
    const isOpen = menuToggle.getAttribute("aria-expanded") === "true";
    menuToggle.setAttribute("aria-expanded", String(!isOpen));
    menuToggle.setAttribute("aria-label", isOpen ? "Open menu" : "Close menu");
    primaryNav.classList.toggle("is-open", !isOpen);
  });
  primaryNav.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => {
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-label", "Open menu");
    primaryNav.classList.remove("is-open");
  }));
}

// Categories and Collections drop-downs: open on click (and on hover with a mouse).
// Header drop-down menus, including ones added from Admin → Navigation after
// the page loaded (site-overlay.js calls window.disomBindNavMenus).
const navMenus = () => [...document.querySelectorAll(".nav-menu")];
function setNavMenu(menu, open) {
  menu.classList.toggle("is-open", open);
  menu.querySelector(".nav-menu-toggle")?.setAttribute("aria-expanded", String(open));
}
function bindNavMenu(menu) {
  if (menu.dataset.navBound) return;
  menu.dataset.navBound = "1";
  const toggle = menu.querySelector(".nav-menu-toggle");
  let hoverOpenedAt = 0;
  toggle?.addEventListener("click", () => {
    // A mouse opens the menu on hover; the click that follows should keep it open.
    const justHovered = Date.now() - hoverOpenedAt < 700;
    const open = justHovered || !menu.classList.contains("is-open");
    navMenus().forEach((other) => setNavMenu(other, other === menu && open));
  });
  menu.addEventListener("mouseenter", () => {
    if (!window.matchMedia("(hover: hover) and (min-width: 1001px)").matches || menu.classList.contains("is-open")) return;
    hoverOpenedAt = Date.now();
    setNavMenu(menu, true);
  });
  menu.addEventListener("mouseleave", () => { if (window.matchMedia("(hover: hover) and (min-width: 1001px)").matches) setNavMenu(menu, false); });
  menu.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => setNavMenu(menu, false)));
  menu.addEventListener("focusout", (event) => { if (!menu.contains(event.relatedTarget)) setNavMenu(menu, false); });
}
// Phones: icons on the menu links, plus the footer link groups as icon chips.
const MENU_ICONS = {
  shop: '<path d="M5 8h14l1 12H4L5 8Z"/><path d="M9 9V6a3 3 0 0 1 6 0v3"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  layers: '<path d="m12 4 8 4-8 4-8-4 8-4Z"/><path d="m4 12 8 4 8-4M4 16l8 4 8-4"/>',
  leaf: '<path d="M5 19C5 10 10 5 19 5c0 9-5 14-14 14Z"/><path d="M5 19 13 11"/>',
  help: '<circle cx="12" cy="12" r="8"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4M12 16.6v.2"/>',
  info: '<circle cx="12" cy="12" r="8"/><path d="M12 11v5M12 8v.2"/>',
  book: '<path d="M5 5h5a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H5V5ZM19 5h-5a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h5V5Z"/>',
  mail: '<rect x="4" y="6" width="16" height="12" rx="2"/><path d="m4 8 8 5 8-5"/>',
  camera: '<path d="M4 8h3l2-2h6l2 2h3v11H4V8Z"/><circle cx="12" cy="13" r="3.2"/>',
  truck: '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z"/><circle cx="7" cy="17.5" r="1.6"/><circle cx="17" cy="17.5" r="1.6"/>',
  pin: '<path d="M12 21s6-5.6 6-10.5a6 6 0 0 0-12 0C6 15.4 12 21 12 21Z"/><circle cx="12" cy="10.5" r="2.2"/>',
  ret: '<path d="M9 7 5 11l4 4"/><path d="M5 11h9a5 5 0 0 1 0 10h-2"/>',
  cash: '<rect x="4" y="6" width="16" height="12" rx="2"/><circle cx="12" cy="12" r="2.4"/>',
  shield: '<path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6l-7-3Z"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  doc: '<path d="M7 3h7l4 4v14H7z"/><path d="M10 12h5M10 16h5"/>',
  home: '<path d="M4 20h16M6 20V8l6-4 6 4v12M10 20v-5h4v5"/>',
  chev: '<path d="m9 6 6 6-6 6"/>'
};
const menuIcon = (name, cls = "") => `<svg class="mi ${cls}" viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS[name] || MENU_ICONS.leaf}</svg>`;
const MENU_GROUPS = [
  ["Company", "home", [["about.html", "About Us", "info"], ["shop.html", "Shop", "shop"], ["journal.html", "Plant Care Journal", "book"], ["contact.html", "Contact Us", "mail"], ["credits.html", "Photo Credits", "camera"]]],
  ["Help", "help", [["help.html", "Help &amp; FAQ", "help"], ["track.html", "Track your Order", "pin"]]],
  ["Shipping &amp; Returns", "truck", [["shipping.html", "Shipping Policy", "truck"], ["policies.html#returns", "Return Policy", "ret"], ["refunds.html", "Refund &amp; Cancellation", "cash"]]],
  ["Legal", "shield", [["policies.html", "Store Policies", "doc"], ["privacy.html", "Privacy Policy", "lock"], ["terms.html", "Terms &amp; Conditions", "doc"]]]
];
function addMenuExtras() {
  const nav = document.querySelector(".primary-nav");
  if (!nav) return;
  const pick = (href) => /shop/.test(href) ? "shop" : /categor/.test(href) ? "grid" : /collection/.test(href) ? "layers" : /help/.test(href) ? "help" : /track/.test(href) ? "pin" : /contact/.test(href) ? "mail" : /about/.test(href) ? "info" : "leaf";
  nav.querySelectorAll(":scope > a, :scope > .nav-menu > .nav-menu-toggle").forEach((a) => {
    if (a.querySelector(".mi")) return;
    a.insertAdjacentHTML("afterbegin", menuIcon(pick(a.getAttribute("href") || a.textContent.toLowerCase())));
  });
  if (nav.querySelector(".menu-groups")) return;
  nav.insertAdjacentHTML("beforeend", `<div class="menu-groups">${MENU_GROUPS.map(([title, icon, links]) => `<div class="menu-group"><h2>${menuIcon(icon)}${title}</h2><div class="menu-chips">${links.map(([href, label, i]) => `<a href="${href}">${menuIcon(i)}${label}</a>`).join("")}</div></div>`).join("")}</div>`);
}
addMenuExtras();
window.disomBindNavMenus = () => { navMenus().forEach(bindNavMenu); addMenuExtras(); };
window.disomBindNavMenus();
document.addEventListener("click", (event) => {
  if (!event.target.closest(".nav-menu")) navMenus().forEach((menu) => setNavMenu(menu, false));
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const open = navMenus().find((menu) => menu.classList.contains("is-open"));
  if (open) { setNavMenu(open, false); open.querySelector(".nav-menu-toggle")?.focus(); }
});

// ─── Online payment (Razorpay) ──────────────────────────────────────────────

function applyCheckoutMode() {
  checkoutMode = supabaseReady && siteSettings.checkout_mode === "razorpay" ? "razorpay" : "whatsapp";
  if (checkoutMode !== "razorpay") return;
  document.querySelectorAll(".checkout-form .payment-options").forEach((fieldset) => {
    fieldset.hidden = true;
    fieldset.querySelectorAll("input").forEach((input) => { input.required = false; });
  });
  document.querySelectorAll('.checkout-form input[name="email"]').forEach((input) => { input.required = true; });
  document.querySelectorAll(".checkout-form button[type=submit]").forEach((button) => { button.innerHTML = 'Review order <span aria-hidden="true">→</span>'; });
  const text = (selector, value) => document.querySelectorAll(selector).forEach((node) => { node.textContent = value; });
  text(".cart-stage .secure-note", "Secure online payment by Razorpay · UPI, cards & netbanking");
  text(".cart-stage .delivery-note", "Free delivery across India.");
  text(".address-stage .delivery-note", "Share your delivery details, then pay securely online. Your receipt is sent by email.");
  text(".checkout-form .payment-footnote", "You’ll review your order and total before paying.");
  text(".order-review-stage > .payment-footnote", "UPI · Cards · Netbanking · Wallets, secured by Razorpay");
}

let razorpayScript;
function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve();
  razorpayScript ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = resolve;
    script.onerror = () => { razorpayScript = null; reject(new Error("the payment window could not load. Check your internet connection")); };
    document.head.append(script);
  });
  return razorpayScript;
}

function setPaymentNote(text) {
  const note = document.querySelector("#review-confirmation-note");
  if (note) note.textContent = text;
}

function rememberOrder(reference) {
  try { localStorage.setItem(LAST_ORDER_KEY, reference); } catch { /* Optional convenience only. */ }
}

function showOrderSuccess(reference, confirmed) {
  rememberOrder(reference);
  cart.clear();
  updateCart();
  const stage = document.querySelector(".order-success-stage");
  if (stage) {
    stage.querySelector("#order-success-reference").textContent = reference;
    stage.querySelector("#order-success-title").textContent = confirmed ? "Thank you! Your order is confirmed." : "Thank you! We’re confirming your payment.";
    stage.querySelector("#order-success-text").textContent = confirmed
      ? "We’ve emailed your receipt. Keep your order number to track your delivery."
      : "Your payment went through, and we’re still confirming it with the bank. You’ll get an email shortly. If not, contact us with your order number.";
    stage.querySelector("#order-success-track").href = `track.html?ref=${encodeURIComponent(reference)}`;
  }
  pendingOrder = null;
  showCartStage("success");
  window.DisomMotion?.confetti(stage);
}

async function confirmPayment(response, reference) {
  setPaymentNote("Payment received. Confirming your order…");
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const result = await callShop("verify-payment", response);
      showOrderSuccess(result.reference || reference, true);
      return;
    } catch (error) {
      // A verification failure (as opposed to a network hiccup) won't change on retry.
      if (error.status === 400) { setPaymentNote(`We couldn’t verify this payment (${error.message}). Please contact us with order number ${reference}.`); return; }
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    }
  }
  // Razorpay also tells our server directly, so the order will still be marked paid.
  showOrderSuccess(reference, false);
}

async function payOnline(button) {
  const order = pendingOrder;
  const label = button.innerHTML;
  button.disabled = true;
  button.textContent = "Opening secure payment…";
  try {
    order.checkout ||= await callShop("create-payment", {
      reference: order.reference,
      customer: { name: order.name, phone: order.phone, email: order.email, address: order.address, city: order.city, state: order.state, pincode: order.pincode, coupon: order.coupon || "" },
      items: [...cart.values()].map((line) => ({ id: line.id, size: line.size, color: line.color, quantity: line.quantity }))
    });
    // Fully covered by a gift card: the order is already confirmed.
    if (order.checkout.paid) { showOrderSuccess(order.checkout.reference || order.reference, true); return; }
    await loadRazorpay();
    const checkout = order.checkout;
    const razorpay = new window.Razorpay({
      key: checkout.key,
      amount: checkout.amount,
      currency: checkout.currency,
      order_id: checkout.order_id,
      name: "Disom Baha",
      description: `Order ${checkout.reference}`,
      image: new URL("assets/brand/disom-baha-logo.png", window.location.href).href,
      prefill: { name: order.name, email: order.email, contact: order.phone },
      notes: { reference: checkout.reference },
      theme: { color: "#243b31" },
      handler: (response) => confirmPayment(response, checkout.reference),
      modal: { ondismiss: () => setPaymentNote("Payment not completed. Tap the button to try again. Nothing has been charged.") }
    });
    razorpay.on("payment.failed", (failure) => setPaymentNote(`Payment failed: ${failure?.error?.description || "please try again or use another method"}.`));
    razorpay.open();
  } catch (error) {
    setPaymentNote(error.status === 503
      ? "Online payment isn’t available right now. Please message us on WhatsApp to order."
      : `We couldn’t start the payment: ${error.message}.`);
    if (error.status === 409) {
      // That order number is used up: start this checkout again under a new one.
      order.checkout = null;
      order.reference = createRequestReference();
      renderOrderReview();
      setPaymentNote("Please tap the button again to pay.");
    }
  } finally {
    button.disabled = false;
    button.innerHTML = label;
  }
}

document.querySelector(".back-to-shop")?.addEventListener("click", () => { closeCart(); });

// ─── Order tracking page ────────────────────────────────────────────────────

const ORDER_STEPS = [
  ["placed", "Order placed"],
  ["paid", "Payment received"],
  ["shipped", "Shipped"],
  ["delivered", "Delivered"]
];

function renderTrackedOrder(order) {
  const result = document.querySelector("#track-result");
  if (!order) {
    result.innerHTML = '<p class="track-error">We couldn’t find an order with that number and phone number. Check both and try again, or ask our concierge.</p>';
    return;
  }
  const paid = order.payment_status === "paid" || ["confirmed", "paid", "shipped", "delivered"].includes(order.status);
  const reached = { placed: true, paid, shipped: ["shipped", "delivered"].includes(order.status), delivered: order.status === "delivered" };
  // When each step happened, from the order's status history.
  const events = Array.isArray(order.events) ? order.events : [];
  const firstAt = (...statuses) => events.find((event) => statuses.includes(event.status))?.at;
  const stepAt = { placed: order.created_at, paid: order.paid_at || firstAt("paid", "confirmed"), shipped: firstAt("shipped"), delivered: firstAt("delivered") };
  const shortDate = (iso) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  const stopped = order.status === "cancelled" || order.payment_status === "refunded";
  const items = (order.items || []).map((line) => `<div class="order-review-line"><span>${Number(line.quantity)} × ${escapeHtml(line.name)}<small>${escapeHtml([line.size, line.color].filter(Boolean).join(" · "))}</small></span><strong>${formatPrice(line.line_total)}</strong></div>`).join("");
  result.innerHTML = `
    <div class="track-card">
      <div class="track-head"><span class="eyebrow">Order ${escapeHtml(order.reference)}</span><span>Placed ${escapeHtml(new Date(order.created_at).toLocaleDateString("en-IN", { dateStyle: "medium" }))}</span></div>
      ${stopped
        ? `<p class="track-stopped">${order.payment_status === "refunded" ? "This order was cancelled and refunded." : "This order was cancelled."}</p>`
        : `<ol class="track-steps">${ORDER_STEPS.map(([key, label]) => `<li class="${reached[key] ? "is-done" : ""}">${label}${reached[key] && stepAt[key] ? `<small>${escapeHtml(shortDate(stepAt[key]))}</small>` : ""}</li>`).join("")}</ol>`}
      ${order.tracking ? `<p class="track-courier"><strong>Courier / tracking:</strong> ${escapeHtml(order.tracking)}${window.courierLink?.(order.tracking) ? ` <a class="text-link" href="${escapeHtml(window.courierLink(order.tracking).url)}" target="_blank" rel="noopener noreferrer">Track parcel ↗</a>` : ""}</p>` : ""}
      <div class="order-review-items">${items}</div>
      <div class="order-review-totals"><div><span>Delivery</span><strong>Free</strong></div><div class="review-total"><span>Total</span><strong>${formatPrice(order.subtotal)}</strong></div></div>
    </div>${stopped ? "" : reviewSectionMarkup(order)}`;
  if (window.location.hash === "#review") document.querySelector("#review")?.scrollIntoView({ behavior: "smooth" });
}

function reviewSectionMarkup(order) {
  if (!order.can_review) {
    return '<section class="track-reviews" id="review"><h2>Review your plants</h2><p class="muted-note">Once your order has shipped, you can review each plant here.</p></section>';
  }
  const reviewed = new Set(order.reviewed || []);
  const seen = new Set();
  const plants = (order.items || []).filter((line) => line.product_id && !seen.has(line.product_id) && seen.add(line.product_id));
  return `<section class="track-reviews" id="review"><h2>Review your plants</h2>
    <p class="muted-note">Reviews appear on the plant's page after a quick check by our team.</p>
    ${plants.map((line) => reviewed.has(line.product_id)
      ? `<div class="review-form is-done"><strong>${escapeHtml(line.name)}</strong><span>Thank you, you've reviewed this plant.</span></div>`
      : `<form class="review-form" data-product="${escapeHtml(line.product_id)}">
          <strong>${escapeHtml(line.name)}</strong>
          <span class="rating-label" id="rating-label-${escapeHtml(line.product_id)}">Your rating</span>
          <div class="rating-picker" role="radiogroup" aria-labelledby="rating-label-${escapeHtml(line.product_id)}">${[5, 4, 3, 2, 1].map((value) => `<input type="radio" name="rating" value="${value}" id="rate-${escapeHtml(line.product_id)}-${value}" required><label for="rate-${escapeHtml(line.product_id)}-${value}" title="${value} out of 5">★</label>`).join("")}</div>
          <label>Your review<textarea name="body" rows="3" minlength="10" maxlength="1000" required placeholder="How did it arrive? How is it settling in?"></textarea></label>
          <label>Name to show <small>optional, first name is fine</small><input name="name" maxlength="60" autocomplete="given-name"></label>
          <label>Photos <small>optional, up to 3</small><input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple></label>
          <p class="review-form-status" role="status" aria-live="polite"></p>
          <button class="button button-dark" type="submit">Send review</button>
        </form>`).join("")}
  </section>`;
}

// Review photos: shrunk in the browser (max 1600 px, JPEG), uploaded to the
// review-photos bucket under the new review's id, then attached to it.
async function shrinkPhoto(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (blob) return { blob, ext: "jpg", type: "image/jpeg" };
  } catch { /* Fall back to the original file. */ }
  const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" })[file.type];
  return ext && file.size <= 3 * 1024 * 1024 ? { blob: file, ext, type: file.type } : null;
}

async function uploadReviewPhotos(reviewId, files, who) {
  const paths = [];
  for (const file of files) {
    const photo = await shrinkPhoto(file);
    if (!photo) continue;
    const name = `${reviewId}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${photo.ext}`;
    try {
      const response = await fetch(`${SUPABASE_URL}/storage/v1/object/review-photos/${name}`, { method: "POST", headers: { apikey: SUPABASE_KEY, "Content-Type": photo.type, "x-upsert": "false" }, body: photo.blob });
      if (response.ok) paths.push(name);
    } catch { /* Skip this photo. */ }
  }
  if (!paths.length) return 0;
  try { return Number(await supabaseRpc("attach_review_photos", { p_reference: who.reference, p_phone: who.phone, p_product_id: who.product, p_paths: paths })) || 0; } catch { return 0; }
}

const reviewPhotoUrl = (path) => (window.disomImage || String)(`${SUPABASE_URL}/storage/v1/object/public/review-photos/${path.split("/").map(encodeURIComponent).join("/")}`);
function reviewPhotosMarkup(photos) {
  const list = (Array.isArray(photos) ? photos : []).filter((p) => /^[0-9a-f-]{36}\/[a-z0-9-]+\.(jpg|jpeg|png|webp)$/.test(p)).slice(0, 3);
  return list.length ? `<div class="review-photos">${list.map((p) => `<a href="${reviewPhotoUrl(p)}" target="_blank" rel="noopener"><img src="${reviewPhotoUrl(p)}" alt="Customer photo" loading="lazy" width="88" height="88"></a>`).join("")}</div>` : "";
}

// ─── Product photo gallery ─────────────────────────────────────────────────
// The main photo plus the extra photos added in Admin → product → Extra
// photos (table product_images): arrows, thumbnails, swipe and arrow keys.
async function setupProductGallery(productId, product) {
  const main = document.querySelector("#product-main-image");
  const wrap = main?.closest(".detail-gallery");
  if (!wrap || !supabaseReady) return;
  let extra = [];
  try { extra = await supabaseRequest(`product_images?select=url,alt&product_id=eq.${encodeURIComponent(productId)}&order=position.asc`) || []; } catch { return; }
  const photos = [{ url: product.image, alt: main.alt }, ...extra.filter((x) => /^https:\/\//.test(x.url || "")).map((x) => ({ url: (window.disomImage || String)(x.url), alt: x.alt || `Photo of ${product.name}` }))]
    .filter((x, i, all) => x.url && all.findIndex((y) => y.url === x.url) === i);
  if (photos.length < 2) return;
  let at = 0;
  const count = document.querySelector("#gallery-count");
  const thumbs = document.querySelector("#gallery-thumbs");
  thumbs.innerHTML = photos.map((x, i) => `<button type="button" class="gallery-thumb" data-photo="${i}" aria-label="Photo ${i + 1} of ${photos.length}"><img src="${escapeHtml(x.url)}" alt="" loading="lazy"></button>`).join("");
  thumbs.hidden = false;
  wrap.querySelectorAll(".gallery-arrow").forEach((b) => { b.hidden = false; });
  const show = (i) => {
    at = (i + photos.length) % photos.length;
    main.src = photos[at].url;
    main.alt = photos[at].alt;
    count.textContent = `${String(at + 1).padStart(2, "0")} / ${String(photos.length).padStart(2, "0")}`;
    thumbs.querySelectorAll(".gallery-thumb").forEach((t, n) => t.setAttribute("aria-current", n === at ? "true" : "false"));
  };
  thumbs.addEventListener("click", (e) => { const t = e.target.closest("[data-photo]"); if (t) show(Number(t.dataset.photo)); });
  wrap.querySelector(".gallery-prev").addEventListener("click", () => show(at - 1));
  wrap.querySelector(".gallery-next").addEventListener("click", () => show(at + 1));
  let startX = null;
  main.addEventListener("touchstart", (e) => { startX = e.touches[0].clientX; }, { passive: true });
  main.addEventListener("touchend", (e) => { if (startX === null) return; const dx = e.changedTouches[0].clientX - startX; if (Math.abs(dx) > 40) show(at + (dx < 0 ? 1 : -1)); startX = null; });
  document.addEventListener("keydown", (e) => { if (/input|select|textarea/i.test(document.activeElement?.tagName || "")) return; if (e.key === "ArrowRight") show(at + 1); if (e.key === "ArrowLeft") show(at - 1); });
  show(0);
}

// ─── Photo zoom ──────────────────────────────────────────────────────────────
// Desktop: hover the main photo to zoom where the pointer is. Click or tap it
// for a full-screen view: tap / double-click toggles zoom, pinch to zoom, drag
// to move around, Esc or × to close.
function setupPhotoZoom() {
  const main = document.querySelector("#product-main-image");
  const wrap = main?.closest(".detail-image-wrap");
  if (!wrap) return;
  wrap.classList.add("zoomable");
  const canHover = matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (canHover) {
    wrap.addEventListener("mousemove", (e) => {
      if (e.target.closest("button")) { wrap.classList.remove("is-zooming"); return; }
      const r = wrap.getBoundingClientRect();
      main.style.transformOrigin = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`;
      wrap.classList.add("is-zooming");
    });
    wrap.addEventListener("mouseleave", () => wrap.classList.remove("is-zooming"));
  }
  const box = document.createElement("div");
  box.className = "zoom-viewer";
  box.hidden = true;
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "Zoomed photo");
  box.innerHTML = '<img class="zoom-img" alt=""><button type="button" class="zoom-close" aria-label="Close zoom">×</button><button type="button" class="zoom-nav zoom-prev" aria-label="Previous photo">‹</button><button type="button" class="zoom-nav zoom-next" aria-label="Next photo">›</button><span class="zoom-count"></span><div class="zoom-thumbs" hidden></div><span class="zoom-hint">Pinch or tap to zoom</span>';
  document.body.appendChild(box);
  const img = box.querySelector("img");
  let scale = 1, x = 0, y = 0, pinch = null, drag = null, moved = false;
  const apply = () => { img.style.transform = `translate(${x}px, ${y}px) scale(${scale})`; box.classList.toggle("is-zoomed", scale > 1); };
  const reset = () => { scale = 1; x = 0; y = 0; apply(); };
  const zoomAt = (cx, cy, s) => {
    const r = box.getBoundingClientRect();
    const dx = cx - r.width / 2, dy = cy - r.height / 2;
    x = (x - dx) * (s / scale) + dx; y = (y - dy) * (s / scale) + dy; scale = s;
    if (scale <= 1) { x = 0; y = 0; scale = 1; }
    apply();
  };
  const open = () => { img.src = main.currentSrc || main.src; img.alt = main.alt; reset(); box.hidden = false; sync(); document.body.style.overflow = "hidden"; box.querySelector(".zoom-close").focus(); };
  const close = () => { box.hidden = true; document.body.style.overflow = ""; };
  // Next / previous photo inside the zoom view: buttons, swipe, arrow keys.
  const go = (dir) => wrap.querySelector(dir > 0 ? ".gallery-next" : ".gallery-prev")?.click();
  const sync = () => {
    const many = !wrap.querySelector(".gallery-next")?.hidden;
    box.querySelectorAll(".zoom-nav").forEach((b) => { b.hidden = !many; });
    box.querySelector(".zoom-count").textContent = many ? document.querySelector("#gallery-count")?.textContent || "" : "";
    const strip = box.querySelector(".zoom-thumbs"), src = document.querySelector("#gallery-thumbs");
    strip.hidden = !many || !src || box.hidden;
    box.classList.toggle("has-thumbs", !strip.hidden);
    if (!strip.hidden) {
      if (strip.children.length !== src.children.length) strip.innerHTML = src.innerHTML;
      [...strip.children].forEach((t, n) => t.setAttribute("aria-current", src.children[n]?.getAttribute("aria-current") || "false"));
      strip.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
    }
    if (!box.hidden && img.src !== (main.currentSrc || main.src)) { img.src = main.currentSrc || main.src; img.alt = main.alt; reset(); }
  };
  new MutationObserver(sync).observe(main, { attributes: true, attributeFilter: ["src"] });
  box.querySelector(".zoom-thumbs").addEventListener("click", (e) => { const t = e.target.closest("[data-photo]"); if (t) document.querySelector(`#gallery-thumbs [data-photo="${t.dataset.photo}"]`)?.click(); });
  box.querySelector(".zoom-thumbs").addEventListener("touchstart", (e) => e.stopPropagation(), { passive: true });
  box.querySelector(".zoom-thumbs").addEventListener("touchmove", (e) => e.stopPropagation(), { passive: true });
  box.querySelector(".zoom-thumbs").addEventListener("touchend", (e) => e.stopPropagation());
  box.querySelector(".zoom-prev").addEventListener("click", () => go(-1));
  box.querySelector(".zoom-next").addEventListener("click", () => go(1));
  let swipeX = null;
  box.addEventListener("touchstart", (e) => { swipeX = e.touches.length === 1 && scale === 1 ? e.touches[0].clientX : null; }, { passive: true });
  box.addEventListener("touchend", (e) => { if (swipeX === null || scale > 1) return; const dx = e.changedTouches[0].clientX - swipeX; swipeX = null; if (Math.abs(dx) > 50) { moved = true; go(dx < 0 ? 1 : -1); } });
  wrap.addEventListener("click", (e) => { if (!e.target.closest("button") && main.src) open(); });
  box.querySelector(".zoom-close").addEventListener("click", close);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !box.hidden) close(); });
  box.addEventListener("click", (e) => {
    if (e.target.closest("button") || moved) { moved = false; return; }
    zoomAt(e.clientX, e.clientY, scale > 1 ? 1 : 2.5);
  });
  box.addEventListener("wheel", (e) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.min(5, Math.max(1, scale * (e.deltaY < 0 ? 1.15 : 0.87)))); }, { passive: false });
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  box.addEventListener("touchstart", (e) => {
    if (e.touches.length === 2) { pinch = { d: dist(e.touches), s: scale }; drag = null; }
    else if (e.touches.length === 1) { drag = { x: e.touches[0].clientX - x, y: e.touches[0].clientY - y }; moved = false; }
  }, { passive: true });
  box.addEventListener("touchmove", (e) => {
    e.preventDefault();
    if (pinch && e.touches.length === 2) {
      const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2, cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      zoomAt(cx, cy, Math.min(5, Math.max(1, pinch.s * dist(e.touches) / pinch.d))); moved = true;
    } else if (drag && scale > 1) {
      x = e.touches[0].clientX - drag.x; y = e.touches[0].clientY - drag.y; moved = true; apply();
    }
  }, { passive: false });
  box.addEventListener("touchend", (e) => { if (e.touches.length < 2) pinch = null; if (!e.touches.length) drag = null; });
  box.addEventListener("mousedown", (e) => { if (scale > 1 && !e.target.closest("button")) { drag = { x: e.clientX - x, y: e.clientY - y }; moved = false; } });
  box.addEventListener("mousemove", (e) => { if (drag && e.buttons) { x = e.clientX - drag.x; y = e.clientY - drag.y; moved = true; apply(); } });
  box.addEventListener("mouseup", () => { drag = null; });
}

// ─── Goes well with ──────────────────────────────────────────────────────────
// Plants the admin paired with a plant (Admin → product → Goes well with);
// without pairs, other in-stock plants from the same category.
function isSoldOut(product) {
  return product.stock !== null && product.stock !== undefined && product.stock !== "" && Number(product.stock) === 0;
}
function pairedProducts(ids, limit = 4) {
  const own = new Set(ids);
  const ok = (pid) => catalog[pid] && !own.has(pid) && !isSoldOut(catalog[pid]);
  let picks = [...new Set(ids.flatMap((id) => catalog[id]?.pairsWith || []))].filter(ok);
  if (!picks.length) {
    const cats = new Set(ids.flatMap((id) => catalog[id]?.categories || []));
    picks = Object.keys(catalog).filter((pid) => ok(pid) && (catalog[pid].categories || []).some((c) => cats.has(c)));
  }
  return picks.slice(0, limit);
}
function quickAddMarkup(pid) {
  const p = catalog[pid];
  return `<article class="pair-card"><a href="product.html?product=${encodeURIComponent(pid)}"><img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" loading="lazy"></a>
    <div><a href="product.html?product=${encodeURIComponent(pid)}">${escapeHtml(p.name)}</a><span>${formatPrice(p.price)}</span></div>
    <button type="button" class="pair-add" data-quick-add="${escapeHtml(pid)}" aria-label="Add ${escapeHtml(p.name)} to bag">+ Add</button></article>`;
}
function renderPairs(productId) {
  const box = document.querySelector("#pairs");
  if (!box) return;
  const ids = pairedProducts([productId]);
  box.hidden = !ids.length;
  box.querySelector(".pairs-grid").innerHTML = ids.map(quickAddMarkup).join("");
  renderSidePicks(productId, ids);
}
// Wide screens: a sticky "You may also like" column beside the product.
function renderSidePicks(productId, shown) {
  const box = document.querySelector("#side-picks");
  if (!box) return;
  const skip = new Set([productId, ...shown]);
  const more = pairedProducts([productId], 12).filter((pid) => !skip.has(pid));
  const rest = Object.keys(catalog).filter((pid) => !skip.has(pid) && !more.includes(pid) && !isSoldOut(catalog[pid]));
  let ids = [...more, ...rest].slice(0, 3);
  if (!ids.length) ids = shown.slice(0, 3); // small catalogue: reuse "Goes well with"
  box.hidden = !ids.length;
  box.querySelector(".side-picks-list").innerHTML = ids.map(quickAddMarkup).join("");
}
function cartSuggestionsMarkup() {
  const ids = pairedProducts([...new Set([...cart.values()].map((line) => line.id))], 3);
  return ids.length ? `<div class="cart-suggest"><h3>Goes well with your plants</h3>${ids.map(quickAddMarkup).join("")}</div>` : "";
}
document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-quick-add]");
  if (!button) return;
  const p = catalog[button.dataset.quickAdd];
  if (!p) return;
  const size = p.sizeOptions?.[0] || { label: "Standard", extra: 0 };
  const color = Array.isArray(p.potColors) ? (p.potColors[0] || "As shown") : DEFAULT_POT_COLORS[0];
  addProductToCart(button.dataset.quickAdd, size.label, Number(size.extra) || 0, color);
});

// ─── Back in stock ───────────────────────────────────────────────────────────
function setupStockAlert(productId) {
  if (!supabaseReady || document.querySelector("#stock-alert")) return;
  const form = document.createElement("form");
  form.id = "stock-alert";
  form.className = "stock-alert";
  form.innerHTML = `<label for="stock-alert-contact">Tell me when it's back</label>
    <div><input id="stock-alert-contact" name="contact" required maxlength="120" placeholder="Email or WhatsApp number" autocomplete="email"><button class="button button-dark" type="submit">Notify me</button></div>
    <p class="stock-alert-status" role="status" aria-live="polite"></p>`;
  document.querySelector("#product-add").after(form);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = form.querySelector(".stock-alert-status");
    const button = form.querySelector("button");
    button.disabled = true;
    status.textContent = "Saving…";
    try {
      const result = await supabaseRpc("request_stock_alert", { p_product_id: productId, p_contact: form.contact.value });
      status.textContent = result?.kind === "email" ? "Done! We'll email you when it's back." : "Done! We'll message you on WhatsApp when it's back.";
      form.contact.value = "";
    } catch (error) {
      status.textContent = error.message || "Please try again, or message us on WhatsApp.";
    } finally { button.disabled = false; }
  });
}

function setupReviewForms(trackForm) {
  document.querySelector("#track-result").addEventListener("submit", async (event) => {
    const form = event.target.closest(".review-form");
    if (!form) return;
    event.preventDefault();
    if (!form.reportValidity()) return;
    const button = form.querySelector("button[type=submit]");
    const status = form.querySelector(".review-form-status");
    button.disabled = true;
    status.textContent = "Sending…";
    try {
      const result = await supabaseRpc("submit_review", {
        p_reference: trackForm.reference.value.trim(), p_phone: trackForm.phone.value, p_product_id: form.dataset.product,
        p_rating: Number(form.elements.rating.value), p_body: form.elements.body.value, p_name: form.elements.name.value
      });
      const files = [...(form.elements.photos?.files || [])].slice(0, 3);
      let photoNote = "";
      if (files.length && result?.review_id) {
        status.textContent = "Uploading your photos…";
        const added = await uploadReviewPhotos(result.review_id, files, { reference: trackForm.reference.value.trim(), phone: trackForm.phone.value, product: form.dataset.product });
        photoNote = added === files.length ? "" : " Some photos could not be added; please send them on WhatsApp.";
      }
      form.classList.add("is-done");
      form.innerHTML = `<strong>${escapeHtml(form.querySelector("strong").textContent)}</strong><span>Thank you! Your review will appear once it's checked.${photoNote}</span>`;
    } catch (error) {
      status.textContent = error.message || "We couldn't send your review. Please try again.";
      button.disabled = false;
    }
  });
}

function setupTrackPage() {
  const form = document.querySelector("#track-form");
  if (!form) return;
  const params = new URLSearchParams(window.location.search);
  let remembered = "";
  try { remembered = localStorage.getItem(LAST_ORDER_KEY) || ""; } catch { /* Not available. */ }
  form.reference.value = params.get("ref") || remembered;
  if (!supabaseReady) {
    document.querySelector("#track-result").innerHTML = '<p class="track-error">Order tracking isn’t available yet. Please ask our concierge.</p>';
    return;
  }
  setupReviewForms(form);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    document.querySelector("#track-result").innerHTML = '<p class="muted-note">Looking up your order…</p>';
    try {
      renderTrackedOrder(await supabaseRequest("rpc/track_order", { method: "POST", body: JSON.stringify({ p_reference: form.reference.value.trim(), p_phone: form.phone.value }) }));
    } catch {
      document.querySelector("#track-result").innerHTML = '<p class="track-error">We couldn’t look up your order right now. Please try again in a minute.</p>';
    } finally {
      button.disabled = false;
    }
  });
}

// Optional contact details set in Admin → Content (email, city, Instagram).
function renderFooterContact() {
  const email = String(siteSettings.contact_email || "").trim();
  const city = String(siteSettings.contact_city || "").trim();
  const instagram = String(siteSettings.instagram_url || "").trim();
  document.querySelectorAll("[data-footer-contact]").forEach((line) => {
    if (email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      const link = document.createElement("a");
      link.href = `mailto:${email}`;
      link.textContent = email;
      line.append(link);
    }
    if (instagram && /^https:\/\/(www\.)?instagram\.com\/[\w.]+\/?$/.test(instagram)) {
      const link = document.createElement("a");
      link.href = instagram;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = `Instagram @${instagram.replace(/\/$/, "").split("/").pop()}`;
      line.append(link);
    }
    if (city) {
      const place = document.createElement("span");
      place.textContent = city;
      line.append(place);
    }
  });
  renderFooterExtra();
}

// Footer row: address, "Talk to us" phone, Google rating badge (only when set
// in Admin → Content) and a Help column. Keeps the existing footer as it is.
function renderFooterExtra() {
  const text = (k) => String(siteSettings[k] || "").trim();
  const address = text("contact_address");
  const phone = text("contact_phone");
  const rating = Number(text("google_rating"));
  const count = parseInt(text("google_review_count"), 10);
  const reviewsUrl = text("google_reviews_url");
  const pin = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>';
  const tel = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/></svg>';
  document.querySelectorAll(".site-footer").forEach((footer) => {
    if (footer.querySelector(".footer-extra")) return;
    const box = document.createElement("div");
    box.className = "footer-extra";
    let info = "";
    if (address) info += `<p class="footer-line">${pin}<span>${escapeHtml(address)}</span></p>`;
    if (/^\+?[\d\s-]{8,16}$/.test(phone)) info += `<p class="footer-line">${tel}<span>Talk to us<br><a href="tel:${phone.replace(/[^\d+]/g, "")}">${escapeHtml(phone)}</a></span></p>`;
    if (rating > 0 && rating <= 5 && count > 0) {
      const inner = `<span class="g-word">Google</span><span class="g-stars" aria-hidden="true"></span><small>${rating.toFixed(1)} rating from ${count.toLocaleString("en-IN")} reviews</small>`;
      info += /^https:\/\/(www\.)?(google\.[a-z.]+|g\.page|maps\.app\.goo\.gl|goo\.gl)\//.test(reviewsUrl)
        ? `<a class="google-badge" href="${escapeHtml(reviewsUrl)}" target="_blank" rel="noopener noreferrer" aria-label="${rating.toFixed(1)} out of 5 on Google">${inner}</a>`
        : `<div class="google-badge" aria-label="${rating.toFixed(1)} out of 5 on Google">${inner}</div>`;
    }
    box.innerHTML = `<div class="footer-info">${info}</div><nav class="footer-help" aria-label="Help and policies"><div class="footer-col" data-footer-company><h2>Company</h2><a href="about.html">About Us</a><a href="shop.html">Shop</a><a href="journal.html">Plant Care Journal</a><a href="contact.html">Contact Us</a><a href="credits.html">Photo Credits</a></div><div class="footer-col"><h2>Help</h2><a href="help.html">Help &amp; FAQ</a><a href="track.html">Track your Order</a></div><div class="footer-col"><h2>Shipping &amp; Returns</h2><a href="shipping.html">Shipping Policy</a><a href="policies.html#returns">Return Policy</a><a href="refunds.html">Refund &amp; Cancellation</a></div><div class="footer-col"><h2>Legal</h2><a href="policies.html">Store Policies</a><a href="privacy.html">Privacy Policy</a><a href="terms.html">Terms &amp; Conditions</a></div></nav>`;
    const small = footer.querySelector(":scope > small");
    footer.insertBefore(box, small);
    // One tidy layout: logo, tagline and every contact detail in the first
    // column; the old row of links is folded into the columns (links added in
    // Admin → Site settings that the columns don't have go under Company).
    const brandCol = document.createElement("div");
    brandCol.className = "footer-brand-col";
    [footer.querySelector(":scope > .footer-brand"), footer.querySelector(":scope > p[data-c='footer_tagline']"), footer.querySelector(":scope > .footer-contact")].forEach((el) => { if (el) brandCol.append(el); });
    brandCol.append(box.querySelector(".footer-info"));
    box.prepend(brandCol);
    footer.classList.add("has-footer-columns");
    const merge = () => {
      const company = box.querySelector("[data-footer-company]");
      const have = new Set([...box.querySelectorAll(".footer-help a")].map((a) => a.getAttribute("href")));
      footer.querySelectorAll(":scope > .footer-links a:not([data-whatsapp])").forEach((a) => {
        const href = a.getAttribute("href");
        if (!href || have.has(href) || href === "policies.html") return;
        have.add(href);
        const copy = document.createElement("a");
        copy.href = href;
        copy.textContent = a.textContent;
        if (a.target) { copy.target = a.target; copy.rel = "noopener noreferrer"; }
        company.append(copy);
      });
    };
    merge();
    const links = footer.querySelector(":scope > .footer-links");
    if (links) new MutationObserver(merge).observe(links, { childList: true, subtree: true });
    const details = document.querySelector("[data-contact-details]");
    if (details && !details.dataset.done && (info.includes("footer-line") || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text("contact_email")))) {
      details.dataset.done = "1";
      const email = text("contact_email");
      details.querySelector(".contact-details").innerHTML = box.querySelectorAll(".footer-line").length ? [...box.querySelectorAll(".footer-line")].map((l) => l.outerHTML).join("") : "";
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) details.querySelector(".contact-details").insertAdjacentHTML("beforeend", `<p class="footer-line"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg><span><a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a></span></p>`);
      details.hidden = false;
      const n = document.querySelector("[data-contact-number]");
      if (n) n.textContent = "03";
    }
    box.querySelector(".g-stars")?.style.setProperty("--rating", `${(rating / 5 * 100).toFixed(1)}%`);
  });
}

// Testimonial slideshow: recent approved 4- and 5-star reviews, one at a time,
// with arrows, dots and a gentle autoplay. Stays hidden until reviews exist, so
// new approved reviews appear here on their own.
async function loadHomeReviews() {
  const section = document.querySelector("#reviews");
  if (!section || !supabaseReady) return;
  let reviews = [];
  try {
    reviews = await supabaseRequest("reviews?select=product_id,author_name,city,rating,body,created_at&status=eq.approved&rating=gte.4&order=created_at.desc&limit=12");
  } catch { return; }
  if (!reviews?.length) return;
  document.querySelector("#home-reviews-grid").innerHTML = reviews.map((review) => {
    const product = catalog[review.product_id];
    const plant = product ? `<a href="product.html?product=${encodeURIComponent(review.product_id)}">${escapeHtml(product.name)}</a>` : "";
    return `<figure class="home-review">
      <span class="review-stars" aria-label="${Number(review.rating)} out of 5">${"★".repeat(Number(review.rating))}</span>
      <blockquote>${escapeHtml(review.body)}</blockquote>
      <figcaption>${escapeHtml(review.author_name)}${review.city ? `, ${escapeHtml(review.city)}` : ""}${plant ? ` · ${plant}` : ""}</figcaption>
    </figure>`;
  }).join("");
  document.querySelector("#home-reviews-summary").textContent = "Verified buyers";
  section.hidden = false;
  setupReviewSlides(section, reviews.length);
}

function setupReviewSlides(section, count) {
  const track = section.querySelector("#home-reviews-grid");
  const nav = section.querySelector(".home-reviews-nav");
  if (!track || !nav || count < 2) return;
  const dots = nav.querySelector(".home-reviews-dots");
  dots.innerHTML = Array.from({ length: count }, (_, i) => `<button type="button" aria-label="Show testimonial ${i + 1}"></button>`).join("");
  nav.hidden = false;
  let index = 0;
  const go = (i) => {
    index = (i + count) % count;
    track.scrollTo({ left: track.children[index].offsetLeft - track.offsetLeft, behavior: "smooth" });
  };
  const mark = () => [...dots.children].forEach((d, i) => d.setAttribute("aria-current", String(i === index)));
  track.addEventListener("scroll", () => {
    index = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    mark();
  }, { passive: true });
  nav.querySelector("[data-review-prev]").addEventListener("click", () => go(index - 1));
  nav.querySelector("[data-review-next]").addEventListener("click", () => go(index + 1));
  dots.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) go([...dots.children].indexOf(b)); });
  mark();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let paused = false;
  ["pointerenter", "focusin"].forEach((t) => section.addEventListener(t, () => { paused = true; }));
  ["pointerleave", "focusout"].forEach((t) => section.addEventListener(t, () => { paused = false; }));
  setInterval(() => { if (!paused && !document.hidden) go(index + 1); }, 6000);
}

// ─── Breadcrumbs ────────────────────────────────────────────────────────────
// Built from the current page and its address, e.g. Home / Shop / Indoor
// plants / Snake Plant. Earlier steps are links; the current page is plain text.

const CATEGORY_LABELS = {
  "indoor": "Indoor plants", "pet-friendly": "Pet friendly", "low-maintenance": "Low maintenance",
  "air-purifying": "Air purifying", "pots-planters": "Pots & planters", "low-light": "Low light",
  "medium-light": "Medium light", "bright-light": "Bright light",
  "indoor-plants": "Indoor plants", "flowering-plants": "Flowering plants", "succulents-cacti": "Succulents & cacti",
  "herbs-medicinal": "Herbs & medicinal", "outdoor-garden": "Outdoor & garden"
};
const categoryLabel = (key) => CATEGORY_LABELS[key] || String(key).replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase());
let breadcrumbPageTitle = "";

function breadcrumbTrail() {
  const params = new URLSearchParams(window.location.search);
  const home = { label: "Home", href: "index.html" };
  switch (currentPageFile()) {
    case "product.html": {
      const product = catalog[params.get("product") || "snake"];
      const trail = [home, { label: "Shop all", href: "shop.html" }];
      const category = product?.categories?.[0];
      if (category) trail.push({ label: categoryLabel(category), href: `shop.html?category=${encodeURIComponent(category)}#shop` });
      trail.push({ label: product ? product.name : "Plant not found" });
      return trail;
    }
    case "journal.html":
      return breadcrumbPageTitle
        ? [home, { label: "Plant care journal", href: "journal.html" }, { label: breadcrumbPageTitle }]
        : [home, { label: "Plant care journal" }];
    case "shop.html": {
      const collection = COLLECTIONS.find(([key, value]) => params.get(key) === value);
      if (selectedCategory) return [home, { label: "Shop all", href: "shop.html" }, { label: categoryLabel(selectedCategory) }];
      if (selectedCollection) return [home, { label: "Collections", href: "collections.html" }, { label: selectedCollection.name }];
      if (collection) return [home, { label: "Collections", href: "collections.html" }, { label: collection[2] }];
      return [home, { label: "Shop all" }];
    }
    case "categories.html": return [home, { label: "Categories" }];
    case "collections.html": return [home, { label: "Collections" }];
    case "help.html": return [home, { label: "Help" }];
    case "favourites.html": return [home, { label: "Your favourites" }];
    case "about.html": return [home, { label: "About us" }];
    case "credits.html": return [home, { label: "Photo credits" }];
    case "policies.html": return [home, { label: "Delivery & plant promise" }];
    case "track.html": return [home, { label: "Track your order" }];
    // The shop filtered to one category (a category tile or index.html?category=…).
    case "index.html":
      return selectedCategory ? [home, { label: "Shop", href: "index.html#shop" }, { label: categoryLabel(selectedCategory) }] : null;
    default: return null;
  }
}

function renderBreadcrumbs() {
  const nav = document.querySelector("[data-breadcrumbs]");
  const trail = breadcrumbTrail();
  if (!nav) return;
  if (!trail) {
    // Nothing to show (e.g. the unfiltered shop on the home page).
    nav.hidden = true;
    document.querySelector("#breadcrumb-data")?.remove();
    return;
  }
  nav.hidden = false;
  const list = document.createElement("ol");
  trail.forEach((step, index) => {
    const item = document.createElement("li");
    const last = index === trail.length - 1;
    const node = document.createElement(last || !step.href ? "span" : "a");
    node.textContent = step.label;
    if (last) node.setAttribute("aria-current", "page");
    else if (step.href) node.href = step.href;
    item.append(node);
    list.append(item);
  });
  nav.replaceChildren(list);

  // Lets search engines show the trail in results.
  let data = document.querySelector("#breadcrumb-data");
  if (!data) {
    data = document.createElement("script");
    data.type = "application/ld+json";
    data.id = "breadcrumb-data";
    document.head.append(data);
  }
  data.textContent = JSON.stringify({
    "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: trail.map((step, index) => ({
      "@type": "ListItem", position: index + 1, name: step.label,
      ...(step.href || index === trail.length - 1 ? { item: new URL(step.href || window.location.href, window.location.href).href.split("#")[0] } : {})
    }))
  });
}

async function startStorefront() {
  renderBreadcrumbs();
  setupContactForm();
  trackPageView();
  setupTrackPage();
  await loadSiteContent();
  // Let chat.js know whether chat is switched on.
  window.DISOM_BAHA_SETTINGS = siteSettings;
  document.dispatchEvent(new CustomEvent("disombaha:settings", { detail: siteSettings }));
  applyCheckoutMode();
  renderFooterContact();
  await Promise.all([loadCatalogSource(), loadBestsellers()]);
  renderBreadcrumbs();
  reconcileCart();
  loadJournal();
  loadHomeReviews();
  setupCatalogFilters();
  await loadLinkedCollection();
  renderCollectionCards();
  renderBreadcrumbs(); // a linked category (index.html?category=…) is known only now
  renderCatalog();
  renderFavouriteCount();
  renderProductDetail();
  renderPageBanners();
  renderStructuredData();
  followRedirect();
  handleUnsubscribe();
  updateCart();
}

startStorefront();

// Header: underline the current page in the menu and add a soft shadow once
// the page is scrolled.
(() => {
  const header = document.querySelector(".site-header");
  if (!header) return;
  const here = (location.pathname.split("/").pop() || "index.html").toLowerCase();
  header.querySelectorAll(".primary-nav > a[href]").forEach((a) => {
    const target = (a.getAttribute("href").split(/[?#]/)[0] || "").toLowerCase();
    if (target && target === here && !a.getAttribute("href").includes("#")) a.setAttribute("aria-current", "page");
  });
  const onScroll = () => header.classList.toggle("is-scrolled", window.scrollY > 8);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
})();


// ─── Universal search ───────────────────────────────────────────────────────
// The search icon (header and app tab) opens one search box for everything:
// plants, categories, plant-care guides and the site's pages. Enter goes to
// the first result; "See all plants" opens the shop filtered by the words.
(() => {
  if (!document.querySelector(".site-header") || /[?&](visual-edit|builder)=1/.test(location.search)) return;
  const PAGES = [
    ["Home", "index.html", "home start"], ["Shop all plants", "shop.html", "shop buy plants all products"], ["Categories", "categories.html", "categories types"],
    ["Collections", "collections.html", "collections gifts sets"], ["Plant care journal", "journal.html", "guides blog care tips watering light repot"],
    ["Help & FAQ", "help.html", "help faq questions"], ["About us", "about.html", "about story who we are"], ["Contact us", "contact.html", "contact phone email whatsapp address call"],
    ["Track your order", "track.html", "track order status delivery where is my order reference"], ["Shipping policy", "shipping.html", "shipping delivery charges time courier dispatch"],
    ["Refund & cancellation", "refunds.html", "refund cancel cancellation money back"], ["Return policy", "policies.html#returns", "return replacement damaged 7 day promise"],
    ["Store policies", "policies.html", "policy delivery plant promise payment"], ["Privacy policy", "privacy.html", "privacy data personal information"],
    ["Terms & conditions", "terms.html", "terms conditions rules"], ["Your favourites", "favourites.html", "favourites wishlist saved hearts"],
  ];
  let extra = null; // categories and guides, loaded on first open
  const norm = (t) => String(t || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const dialog = document.createElement("dialog");
  dialog.className = "site-search";
  dialog.setAttribute("aria-label", "Search Disom Baha");
  dialog.innerHTML = `<form class="site-search-bar" method="dialog" role="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></svg>
    <input type="search" name="q" placeholder="Search plants, care guides, orders, policies…" aria-label="Search" autocomplete="off" maxlength="80">
    <button type="button" class="site-search-close" aria-label="Close search">Esc</button></form>
    <div class="site-search-results" aria-live="polite"></div>`;
  document.body.append(dialog);
  const input = dialog.querySelector("input");
  const out = dialog.querySelector(".site-search-results");

  async function loadExtra() {
    if (extra || !supabaseReady) return;
    extra = { categories: [], posts: [] };
    try {
      const [cats, posts] = await Promise.all([
        supabaseRequest("categories?select=slug,name&order=sort_order.asc").catch(() => []),
        supabaseRequest("posts?select=slug,title,excerpt,category&is_published=eq.true&limit=200").catch(() => []),
      ]);
      extra = { categories: cats || [], posts: posts || [] };
      if (input.value.trim()) render();
    } catch { /* Search still covers plants and pages. */ }
  }

  const matches = (hay, words) => words.every((w) => hay.includes(w));
  const rank = (title, q) => (norm(title).startsWith(q) ? 0 : norm(title).includes(q) ? 1 : 2);

  function render() {
    const q = norm(input.value.trim());
    const words = q.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.innerHTML = `<p class="site-search-hint">Try “snake plant”, “low light”, “watering”, “track order” or “refund”.</p><div class="site-search-quick">${PAGES.slice(1, 9).map(([t, h]) => `<a href="${h}">${escapeHtml(t)}</a>`).join("")}</div>`;
      return;
    }
    const plants = Object.entries(catalog).filter(([, p]) => matches(norm(`${p.name} ${p.botanical} ${p.tag} ${(p.categories || []).join(" ")} ${p.light} ${p.water} ${p.description}`), words))
      .sort((a, b) => rank(a[1].name, q) - rank(b[1].name, q)).slice(0, 6);
    const cats = (extra?.categories || []).filter((c) => matches(norm(`${c.name} ${c.slug}`), words)).slice(0, 4);
    const posts = (extra?.posts || []).filter((x) => matches(norm(`${x.title} ${x.excerpt} ${x.category}`), words)).slice(0, 4);
    const pages = PAGES.filter(([t, , k]) => matches(norm(`${t} ${k}`), words)).slice(0, 5);
    const group = (title, items) => (items.length ? `<section><h3>${title}</h3>${items.join("")}</section>` : "");
    const html = group("Plants", plants.map(([id, p]) => `<a class="ss-item ss-plant" href="product.html?product=${encodeURIComponent(id)}"><img src="${escapeHtml(p.image)}" alt="" loading="lazy"><span><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(p.botanical || "")}</small></span><em>${formatPrice(p.price)}</em></a>`))
      + (plants.length ? `<a class="ss-all" href="shop.html?q=${encodeURIComponent(input.value.trim())}#shop">See all plants for “${escapeHtml(input.value.trim())}” →</a>` : "")
      + group("Categories", cats.map((c) => `<a class="ss-item" href="shop.html?category=${encodeURIComponent(c.slug)}"><span><strong>${escapeHtml(c.name)}</strong></span></a>`))
      + group("Plant care guides", posts.map((x) => `<a class="ss-item" href="journal.html?post=${encodeURIComponent(x.slug)}"><span><strong>${escapeHtml(x.title)}</strong><small>${escapeHtml(String(x.excerpt || "").slice(0, 90))}</small></span></a>`))
      + group("Pages & help", pages.map(([t, h]) => `<a class="ss-item" href="${h}"><span><strong>${escapeHtml(t)}</strong></span></a>`));
    out.innerHTML = html || `<p class="site-search-hint">Nothing found for “${escapeHtml(input.value.trim())}”. Try another word, or <a href="contact.html">ask us</a>.</p>`;
  }

  function open(event) {
    event?.preventDefault();
    if (!dialog.open) dialog.showModal();
    document.body.classList.add("search-open");
    render();
    loadExtra();
    setTimeout(() => input.focus(), 30);
  }
  input.addEventListener("input", render);
  dialog.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); const first = out.querySelector("a.ss-item, a.ss-all"); if (first) location.href = first.href; });
  dialog.querySelector(".site-search-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => document.body.classList.remove("search-open"));
  document.addEventListener("click", (e) => {
    const trigger = e.target.closest("[data-search-link], .app-tabbar a[href=\"#search\"]");
    if (trigger) open(e);
  }, true);
  document.addEventListener("keydown", (e) => {
    const typing = /input|textarea|select/i.test(document.activeElement?.tagName || "") || document.activeElement?.isContentEditable;
    if ((e.key === "/" && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")) open(e);
  });
  window.siteSearch = { open };
})();
