// Shopping animations (window.DisomMotion): add-to-bag fly, reveal on scroll,
// heart pop, photo shimmer while loading, leaf confetti after an order.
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
      if (node.dataset.dmSeen || node.closest(".cart-drawer, .is-scroller, header, footer, dialog")) return;
      node.dataset.dmSeen = "1";
      if (node.getBoundingClientRect().top < innerHeight) return;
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

  function scan(root) { prepareReveal(root); prepareShimmer(root); }
  scan(document);
  new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach((node) => { if (node.nodeType === 1) scan(node); })))
    .observe(document.body, { childList: true, subtree: true });

  window.DisomMotion = { fly, confetti, pop };
})();
