// Shopping animations (window.DisomMotion): add-to-bag fly, reveal on scroll,
// heart pop, photo shimmer while loading, leaf confetti after an order,
// second photo on hover, price count-up, bag count jiggle, card shuffle on
// filter, hero parallax, review stars, swipe to remove, pull to refresh.
// Pure CSS ones (card press, button press, bag spring, page fade, leaf sway)
// live in the "Shopping animations" block of styles.css.
// Everything is skipped when the visitor asks for reduced motion.
(() => {
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const editing = /[?&](visual-edit|builder|cms-preview)=1/.test(location.search);
  let lastClick = null;
  document.addEventListener("click", (event) => { lastClick = event.target; }, true);

  function visible(node) { return node && node.getClientRects().length && getComputedStyle(node).visibility !== "hidden"; }
  function bagTarget() {
    return [...document.querySelectorAll(".site-header .cart-trigger, .app-tab[href*='bag'], .app-tab[data-tab='bag'], .cart-trigger")].find(visible);
  }
  function pop(node) {
    if (!node) return;
    node.classList.remove("dm-pop");
    void node.offsetWidth;
    node.classList.add("dm-pop");
  }

  // 1. The plant photo flies into the bag; returns true when it animated.
  function fly() {
    if (still() || !Element.prototype.animate) return false;
    const card = lastClick?.closest?.("[data-product], .product-detail, main");
    const image = [card?.querySelector("img"), document.querySelector("#product-main-image")].find((img) => img && visible(img) && img.currentSrc);
    const target = bagTarget();
    if (!image || !target) return false;
    const from = image.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    const size = Math.min(from.width, from.height, 160);
    const ghost = image.cloneNode();
    ghost.removeAttribute("id");
    ghost.className = "dm-fly";
    ghost.alt = "";
    Object.assign(ghost.style, { width: `${size}px`, height: `${size}px`, left: `${from.left + (from.width - size) / 2}px`, top: `${from.top + (from.height - size) / 2}px` });
    document.body.append(ghost);
    const dx = to.left + to.width / 2 - (from.left + from.width / 2);
    const dy = to.top + to.height / 2 - (from.top + from.height / 2);
    ghost.animate([
      { transform: "translate(0, 0) scale(1)", opacity: 1 },
      { transform: `translate(${dx * 0.55}px, ${dy * 0.25 - 60}px) scale(.55)`, opacity: 1, offset: 0.55 },
      { transform: `translate(${dx}px, ${dy}px) scale(.12)`, opacity: 0.4 }
    ], { duration: 650, easing: "cubic-bezier(.5,0,.6,1)" }).finished.then(() => {
      ghost.remove();
      pop(target);
      pop(target.querySelector(".cart-count, .app-tab-count"));
    });
    return true;
  }

  // 2. Sections and cards below the fold fade up as they scroll in.
  const revealSelector = "main > section, main section:not(:has(section)), .product-card, .category-card, .journal-card, .collection-card, .review-card, .promise";
  const watcher = "IntersectionObserver" in window ? new IntersectionObserver((entries) => entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    const node = entry.target;
    const siblings = node.parentElement ? [...node.parentElement.children].filter((child) => child.classList.contains("dm-reveal") && !child.classList.contains("is-in")) : [];
    node.style.transitionDelay = `${Math.min(siblings.indexOf(node), 5) * 60}ms`;
    node.classList.add("is-in");
    watcher.unobserve(node);
  }), { rootMargin: "0px 0px -6% 0px" }) : null;
  function prepareReveal(root) {
    if (!watcher || still() || editing) return;
    const nodes = root.matches?.(revealSelector) ? [root] : [...(root.querySelectorAll?.(revealSelector) || [])];
    nodes.forEach((node) => {
      if (!node.isConnected || node.dataset.dmSeen || node.closest(".cart-drawer, .is-scroller, header, footer, dialog")) return;
      node.dataset.dmSeen = "1";
      if (node.getBoundingClientRect().top < innerHeight) {
        // 5. Cards that appear in view (first load, filters) settle in one by one.
        if (node.classList.contains("product-card") && node.parentElement) {
          node.style.animationDelay = `${Math.min([...node.parentElement.children].indexOf(node), 8) * 45}ms`;
          node.classList.add("dm-enter");
        }
        return;
      }
      node.classList.add("dm-reveal");
      watcher.observe(node);
    });
  }

  // 8. Soft shimmer on product photos until they load.
  function prepareShimmer(root) {
    (root.querySelectorAll ? root.querySelectorAll(".photo-frame img, .detail-image-wrap img") : []).forEach((img) => {
      if (img.dataset.dmShimmer) return;
      img.dataset.dmShimmer = "1";
      const frame = img.parentElement;
      if (img.complete && img.naturalWidth) return;
      frame.classList.add("dm-loading");
      const done = () => frame.classList.remove("dm-loading");
      img.addEventListener("load", done, { once: true });
      img.addEventListener("error", done, { once: true });
    });
  }

  // 3. The heart bounces when tapped (after script.js has updated it).
  document.addEventListener("click", (event) => {
    const heart = event.target.closest(".favorite-button, .favourites-toggle, [data-favourite]");
    if (heart && !still()) setTimeout(() => pop(heart), 0);
  });

  // 10. A small shower of leaves after an order.
  function confetti(host) {
    if (still() || !Element.prototype.animate) return;
    const box = (host && visible(host) ? host : document.body).getBoundingClientRect();
    for (let index = 0; index < 26; index += 1) {
      const leaf = document.createElement("span");
      leaf.className = `dm-leaf dm-leaf-${index % 3}`;
      leaf.style.left = `${box.left + Math.random() * box.width}px`;
      leaf.style.top = `${Math.max(box.top, 0) - 20}px`;
      document.body.append(leaf);
      const drift = (Math.random() - 0.5) * 160;
      const turn = (Math.random() - 0.5) * 720;
      leaf.animate([
        { transform: "translate(0, 0) rotate(0deg)", opacity: 1 },
        { transform: `translate(${drift}px, ${Math.min(innerHeight, 520) * (0.6 + Math.random() * 0.4)}px) rotate(${turn}deg)`, opacity: 0 }
      ], { duration: 1400 + Math.random() * 900, delay: Math.random() * 250, easing: "cubic-bezier(.2,.6,.4,1)" }).finished.then(() => leaf.remove());
    }
  }

  // Count-up for prices (used by script.js); returns true when it animated.
  function count(node, value, format) {
    const from = Number(node.dataset.dmValue);
    node.dataset.dmValue = value;
    if (still() || !Number.isFinite(from) || from === value) return false;
    const start = performance.now();
    const step = (now) => {
      const t = Math.min((now - start) / 450, 1);
      const eased = 1 - (1 - t) ** 3;
      node.textContent = format(Math.round(from + (value - from) * eased));
      if (t < 1 && node.dataset.dmValue === String(value)) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return true;
  }

  // 1. A second photo (Admin → product extra photos) fades in on hover.
  const altCache = new Map();
  document.addEventListener("pointerover", (event) => {
    if (event.pointerType !== "mouse" || editing) return;
    const card = event.target.closest?.(".product-card[data-product]");
    const frame = card?.querySelector(".product-image");
    const id = card?.dataset.product;
    if (!frame || frame.dataset.dmAlt || typeof supabaseRequest !== "function" || typeof supabaseReady === "undefined" || !supabaseReady) return;
    frame.dataset.dmAlt = "1";
    if (!altCache.has(id)) altCache.set(id, supabaseRequest(`product_images?select=url&product_id=eq.${encodeURIComponent(id)}&order=position.asc&limit=1`).then((rows) => rows?.[0]?.url || "").catch(() => ""));
    altCache.get(id).then((url) => {
      if (!url || !/^https?:\/\/|^assets\//.test(url)) return;
      const img = document.createElement("img");
      img.className = "dm-alt";
      img.alt = "";
      img.src = url;
      img.addEventListener("load", () => frame.classList.add("has-alt"), { once: true });
      frame.querySelector("img")?.after(img);
    });
  });

  // 3. The bag number jiggles whenever it goes up.
  const counts = new WeakMap();
  new MutationObserver((records) => records.forEach((record) => {
    const node = record.target.nodeType === 1 ? record.target : record.target.parentElement;
    if (!node?.matches?.(".cart-count:not(.favourites-count), .app-tab-count")) return;
    const value = Number(node.textContent) || 0;
    if (value > (counts.get(node) ?? value) && !still()) pop(node);
    counts.set(node, value);
  })).observe(document.body, { childList: true, characterData: true, subtree: true });

  // 6. The hero photo drifts a little slower than the page.
  const hero = document.querySelector(".hero-carousel, .hero");
  if (hero && !editing) {
    let ticking = false;
    addEventListener("scroll", () => {
      if (ticking || still()) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const y = Math.min(scrollY, innerHeight);
        hero.style.setProperty("--dm-par", `${(y * 0.12).toFixed(1)}px`);
      });
    }, { passive: true });
  }

  // 10. Review stars fill one by one when they come into view.
  const starWatcher = "IntersectionObserver" in window ? new IntersectionObserver((entries) => entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    starWatcher.unobserve(entry.target);
    const text = entry.target.textContent;
    if (!entry.target.getAttribute("aria-label")) entry.target.setAttribute("aria-label", `${(text.match(/★/g) || []).length} out of 5`);
    entry.target.innerHTML = [...text].map((star, index) => `<span class="dm-star" aria-hidden="true" style="animation-delay:${index * 90}ms">${star === "★" ? "★" : "☆"}</span>`).join("");
  }), { threshold: 0.6 }) : null;
  function prepareStars(root) {
    if (!starWatcher || still()) return;
    const nodes = root.matches?.(".review-stars") ? [root] : [...(root.querySelectorAll?.(".review-stars") || [])];
    nodes.forEach((node) => { if (!node.dataset.dmStars && /^[★☆]+$/.test(node.textContent.trim())) { node.dataset.dmStars = "1"; starWatcher.observe(node); } });
  }

  // 11. Phones: swipe a bag item left to remove it.
  let swipe = null;
  document.addEventListener("touchstart", (event) => {
    const line = event.target.closest(".cart-drawer .cart-line");
    if (!line || event.target.closest("button, select, input")) return;
    swipe = { line, x: event.touches[0].clientX, y: event.touches[0].clientY, dx: 0 };
  }, { passive: true });
  document.addEventListener("touchmove", (event) => {
    if (!swipe) return;
    const dx = event.touches[0].clientX - swipe.x;
    if (Math.abs(event.touches[0].clientY - swipe.y) > Math.abs(dx) && !swipe.dx) { swipe = null; return; }
    swipe.dx = Math.min(0, dx);
    swipe.line.style.transform = `translateX(${swipe.dx}px)`;
    swipe.line.style.opacity = String(1 + swipe.dx / 300);
  }, { passive: true });
  document.addEventListener("touchend", () => {
    if (!swipe) return;
    const { line, dx } = swipe;
    swipe = null;
    if (dx > -90) { line.style.transform = ""; line.style.opacity = ""; return; }
    const key = line.querySelector("[data-delta='-1']")?.dataset.change;
    const qty = Number(line.querySelector(".quantity-control span")?.textContent) || 1;
    line.style.transform = "translateX(-110%)";
    line.style.opacity = "0";
    setTimeout(() => {
      for (let index = 0; index < qty; index += 1) document.querySelector(`.cart-drawer [data-change="${CSS.escape(key)}"][data-delta="-1"]`)?.click();
    }, still() ? 0 : 220);
  });

  // 8. Phones without a built-in pull-to-refresh (iPhone, installed app):
  // pull down at the top and a leaf spins; let go far enough to refresh.
  const nativePull = /Android/.test(navigator.userAgent) && !matchMedia("(display-mode: standalone)").matches;
  if (matchMedia("(pointer: coarse)").matches && !nativePull && !editing) {
    const leaf = document.createElement("div");
    leaf.className = "dm-pull";
    leaf.setAttribute("aria-hidden", "true");
    document.body.append(leaf);
    let pull = null;
    document.addEventListener("touchstart", (event) => {
      pull = scrollY <= 0 && !document.body.classList.contains("drawer-open") && !event.target.closest(".is-scroller, .hero-carousel, dialog") ? { y: event.touches[0].clientY, d: 0 } : null;
    }, { passive: true });
    document.addEventListener("touchmove", (event) => {
      if (!pull) return;
      pull.d = Math.max(0, Math.min(140, event.touches[0].clientY - pull.y));
      leaf.style.setProperty("--pull", pull.d);
      leaf.classList.toggle("is-ready", pull.d > 100);
    }, { passive: true });
    document.addEventListener("touchend", () => {
      if (pull?.d > 100) { leaf.classList.add("is-spinning"); setTimeout(() => location.reload(), 350); }
      else leaf.style.setProperty("--pull", 0);
      pull = null;
    });
  }

  function scan(root) { prepareReveal(root); prepareShimmer(root); prepareStars(root); }
  scan(document);
  new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach((node) => { if (node.nodeType === 1) scan(node); })))
    .observe(document.body, { childList: true, subtree: true });

  window.DisomMotion = { fly, confetti, pop, count };
})();
