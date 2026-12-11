// Disom Baha home page: the hero carousel, its preview cards and the order of
// the home page sections.
//
// Slides are managed in Admin → Homepage Management → Hero Slider and read
// from Supabase (published, active slides only, through get_hero_slides()).
// Slider settings and section order are site_settings, which script.js loads.
// Nothing about the slides is hard-coded here: with no active slides the page
// shows the original banner (.hero-fallback) instead.
(() => {
  const root = document.querySelector(".hero-carousel");
  if (!root) return;

  const config = window.DISOM_BAHA_CONFIG || {};
  const SB_URL = String(config.supabaseUrl || "").trim().replace(/\/+$/, "");
  const SB_KEY = String(config.supabaseAnonKey || "").trim();
  const SLIDES_CACHE = "disom-baha-hero-v1";
  const SETTINGS_CACHE = "disom-baha-content-v1";
  const DEFAULTS = {
    autoplay: true, duration: 7, transition: "fade", speed: 900, loop: true,
    pause_hover: true, pause_interaction: true, arrows: true, dots: true, previews: true
  };
  // Home page sections, top to bottom. "on: false" sections start hidden.
  const DEFAULT_SECTIONS = ["hero", "promises", "categories", "promo", "shop", "reviews", "care", "journal", "help", "contact"]
    .map((key) => ({ key, on: key !== "promo" }));

  const params = new URLSearchParams(window.location.search);
  const preview = typeof HOMEPAGE_PREVIEW !== "undefined" ? HOMEPAGE_PREVIEW : null; // set by script.js
  const embedded = params.get("embed") === "1";

  const track = root.querySelector(".hc-track");
  const stage = root.querySelector(".hc-stage");
  const prevButton = root.querySelector(".hc-prev");
  const nextButton = root.querySelector(".hc-next");
  const controls = root.querySelector(".hc-controls");
  const dotsWrap = root.querySelector(".hc-dots");
  const pauseButton = root.querySelector(".hc-pause");
  const status = root.querySelector("#hero-status");
  const fallback = root.querySelector(".hero-fallback");
  const previewSection = document.querySelector("#slide-previews");
  const previewGrid = document.querySelector("#slide-preview-grid");

  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const markup = (text) => esc(text).replace(/\*([^*\n]+)\*/g, "<em>$1</em>").replace(/\r?\n/g, "<br>");
  const imageUrl = (value) => {
    const url = (window.disomImage || String)(value || "").trim();
    return /^https:\/\/[^\s"'()<>]+$/i.test(url) || /^assets\/[\w./-]+$/.test(url) ? url : "";
  };
  const linkUrl = (value) => {
    const url = String(value || "").trim();
    return /^(https:\/\/[^\s"'<>]+|#[A-Za-z0-9_-]*|[a-z0-9-]+\.html([?#][^\s"'<>]*)?|\?[^\s"'<>]*)$/.test(url) ? url : "";
  };
  const num = (value, low, high, fallbackValue) => {
    const n = Number(value);
    return Number.isFinite(n) && value !== null && value !== "" ? Math.min(high, Math.max(low, n)) : fallbackValue;
  };
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let settings = { ...DEFAULTS };
  let slides = [];
  let index = 0;
  let timer = null;
  let holdTimer = null;
  let held = false;          // paused for a moment after the visitor used the controls
  let hovering = false;
  let userPaused = reduceMotion; // the pause button (starts paused for reduced motion)
  let elements = [];

  // ─── Settings and sections ────────────────────────────────────────────────

  function parseJson(value) {
    if (value && typeof value === "object") return value;
    try { return JSON.parse(value || "null"); } catch { return null; }
  }

  function readSettings(all) {
    const saved = (preview && preview.slider) || parseJson(all?.hero_slider_settings) || {};
    return {
      autoplay: saved.autoplay !== false,
      duration: num(saved.duration, 3, 30, DEFAULTS.duration),
      transition: saved.transition === "slide" ? "slide" : "fade",
      speed: num(saved.speed, 200, 2000, DEFAULTS.speed),
      loop: saved.loop !== false,
      pause_hover: saved.pause_hover !== false,
      pause_interaction: saved.pause_interaction !== false,
      arrows: saved.arrows !== false,
      dots: saved.dots !== false,
      previews: saved.previews !== false
    };
  }

  function readSections(all) {
    const saved = (preview && preview.sections) || parseJson(all?.homepage_sections);
    if (!Array.isArray(saved)) return DEFAULT_SECTIONS;
    const known = new Set(DEFAULT_SECTIONS.map((s) => s.key));
    const list = saved.filter((s) => s && known.has(s.key)).map((s) => ({ key: s.key, on: s.on !== false }));
    // Sections added to the site later keep their default place at the end.
    DEFAULT_SECTIONS.forEach((s) => { if (!list.some((item) => item.key === s.key)) list.push(s); });
    return list;
  }

  function applySections(list) {
    const main = root.closest("main");
    if (!main) return;
    const byKey = new Map([...main.querySelectorAll(":scope > [data-home-section]")].map((el) => [el.dataset.homeSection, el]));
    list.forEach(({ key, on }) => {
      const el = byKey.get(key);
      if (!el) return;
      main.append(el);
      el.classList.toggle("is-section-off", !on);
    });
  }

  function applySettings(all) {
    settings = readSettings(all);
    root.dataset.transition = settings.transition;
    root.style.setProperty("--hc-speed", `${reduceMotion ? 0 : settings.speed}ms`);
    applySections(readSections(all));
    updateChrome();
    renderPreviews();
    schedule();
  }

  // ─── Slides ───────────────────────────────────────────────────────────────

  function clean(list) {
    return (Array.isArray(list) ? list : [])
      .filter((s) => s && typeof s === "object" && String(s.plant_name || "").trim() && s.active !== false && imageUrl(s.image))
      .sort((a, b) => num(a.order, 0, 999, 0) - num(b.order, 0, 999, 0));
  }

  function labelFor(slide) {
    const name = String(slide.plant_name || "").trim();
    const botanical = String(slide.botanical_name || "").trim();
    const common = String(slide.common_name || "").trim();
    if (botanical && botanical !== name) return { name, sub: botanical, italic: true };
    if (common && common !== name) return { name, sub: common, italic: false };
    return { name, sub: "", italic: false };
  }

  function buttonsMarkup(slide, size) {
    const shop = linkUrl(slide.shop_url);
    const explore = linkUrl(slide.explore_url);
    const parts = [];
    if (slide.shop_text && shop) parts.push(`<a class="${size}-btn ${size}-btn-solid" href="${esc(shop)}">${esc(slide.shop_text)} <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13m-5-5 5 5-5 5"/></svg></a>`);
    if (slide.explore_text && explore) parts.push(`<a class="${size}-btn ${size}-btn-outline" href="${esc(explore)}">${esc(slide.explore_text)}</a>`);
    return parts.join("");
  }

  function pictureMarkup(slide, eager, sizes) {
    const desktop = imageUrl(slide.image);
    const mobile = imageUrl(slide.image_mobile);
    const alt = String(slide.image_alt || "").trim() || `${slide.plant_name}`;
    return `<picture>${mobile ? `<source media="(max-width: 760px)" srcset="${esc(mobile)}">` : ""}<img src="${esc(desktop)}" alt="${esc(alt)}" sizes="${sizes}" decoding="async" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'}></picture>`;
  }

  function slideMarkup(slide, i, all) {
    const label = labelFor(slide);
    const tag = i === 0 ? "h1" : "h2";
    const emphasis = ["green", "italic"].includes(slide.emphasis) ? slide.emphasis : "green-italic";
    const vars = [
      `--x:${num(slide.x, 0, 100, 68)}`, `--y:${num(slide.y, 0, 100, 50)}`, `--w:${num(slide.width, 20, 100, 52)}`,
      `--s:${num(slide.scale, 50, 200, 100) / 100}`, `--r:${num(slide.rotation, -45, 45, 0)}deg`,
      `--mx:${num(slide.m_x, 0, 100, 50)}`, `--my:${num(slide.m_y, 0, 100, 50)}`, `--mw:${num(slide.m_width, 30, 140, 100)}`,
      `--ms:${num(slide.m_scale, 50, 200, 100) / 100}`
    ].join(";");
    return `<article class="hc-slide hc-em-${emphasis}" role="group" aria-roledescription="slide" aria-label="${i + 1} of ${all.length}: ${esc(label.name)}">
      <div class="hc-copy">
        ${slide.headline ? `<${tag} class="hc-title">${markup(slide.headline)}</${tag}>` : `<${tag} class="sr-only">${esc(label.name)}</${tag}>`}
        ${slide.description ? `<p class="hc-text">${markup(slide.description)}</p>` : ""}
        <div class="hc-actions">${buttonsMarkup(slide, "hc")}</div>
      </div>
      <figure class="hc-visual${slide.foreground === false ? "" : " is-front"}${slide.fade ? " is-fade" : ""}" style="${vars}">${pictureMarkup(slide, i === 0, "(max-width: 760px) 100vw, 60vw")}</figure>
      <p class="hc-label"><strong>${esc(label.name)}</strong>${label.sub ? `<span class="${label.italic ? "is-botanical" : ""}">${esc(label.sub)}</span>` : ""}</p>
    </article>`;
  }

  function render(list, startId) {
    slides = clean(list);
    root.classList.remove("is-loading");
    const hasSlides = slides.length > 0;
    stage.hidden = !hasSlides;
    fallback.hidden = hasSlides;
    root.classList.toggle("has-slides", hasSlides);
    track.innerHTML = slides.map(slideMarkup).join("");
    elements = [...track.children];
    dotsWrap.innerHTML = slides.map((slide, i) => `<button class="hc-dot" type="button" aria-label="Show ${esc(labelFor(slide).name)} (${i + 1} of ${slides.length})"></button>`).join("");
    [...dotsWrap.children].forEach((dot, i) => dot.addEventListener("click", () => go(i, { user: true })));
    const start = startId != null ? Math.max(0, slides.findIndex((s) => String(s.id) === String(startId))) : 0;
    updateChrome();
    renderPreviews();
    go(start, { instant: true });
  }

  function updateChrome() {
    const many = slides.length > 1;
    prevButton.hidden = !(many && settings.arrows);
    nextButton.hidden = !(many && settings.arrows);
    controls.hidden = !many || (!settings.dots && !settings.autoplay);
    dotsWrap.hidden = !settings.dots;
    pauseButton.hidden = !settings.autoplay;
    pauseButton.setAttribute("aria-pressed", String(userPaused));
    pauseButton.setAttribute("aria-label", userPaused ? "Play the slideshow" : "Pause the slideshow");
  }

  // Banner analytics: a slide counts as seen once per visit when it is shown
  // while the slider is on screen; a click on its buttons counts as a click.
  // Counts only (no personal data). Not in previews or the admin's editors.
  const tracked = new Set();
  let onScreen = false;
  const canTrack = () => SB_URL && SB_KEY && !preview && window.parent === window;
  function trackBanner(slide, kind) {
    if (!canTrack() || !slide?.id || !/^[0-9a-f-]{36}$/.test(String(slide.id))) return;
    const key = `${kind}:${slide.id}`;
    if (kind === "view" && tracked.has(key)) return;
    tracked.add(key);
    fetch(`${SB_URL}/rest/v1/rpc/track_banner`, { method: "POST", keepalive: true, headers: { apikey: SB_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ p_banner: `slide:${slide.id}`, p_kind: kind }) }).catch(() => {});
  }
  if ("IntersectionObserver" in window) new IntersectionObserver((entries) => {
    onScreen = entries.some((e) => e.isIntersecting);
    if (onScreen) trackBanner(slides[index], "view");
  }, { threshold: 0.5 }).observe(root);
  root.addEventListener("click", (event) => { if (event.target.closest(".hc-slide a[href]")) trackBanner(slides[index], "click"); });

  function go(target, { user = false, instant = false } = {}) {
    const count = slides.length;
    if (!count) return;
    let next = target;
    if (settings.loop) next = ((target % count) + count) % count;
    else next = Math.min(count - 1, Math.max(0, target));
    const previous = index;
    index = next;
    if (instant) root.classList.add("is-instant");
    elements.forEach((el, i) => {
      const active = i === index;
      el.classList.toggle("is-active", active);
      el.classList.toggle("is-before", !active && (i < index));
      el.setAttribute("aria-hidden", String(!active));
      el.inert = !active;
    });
    if (instant) requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("is-instant")));
    [...dotsWrap.children].forEach((dot, i) => dot.setAttribute("aria-current", String(i === index)));
    if (!settings.loop) {
      prevButton.disabled = index === 0;
      nextButton.disabled = index === count - 1;
    } else {
      prevButton.disabled = false;
      nextButton.disabled = false;
    }
    if (user && previous !== index) status.textContent = `${labelFor(slides[index]).name}, ${index + 1} of ${count}`;
    preload(index + 1);
    if (onScreen) trackBanner(slides[index], "view");
    if (user) hold();
    schedule();
  }

  // Loads the next plant's image before it is shown, so slides never flash blank.
  function preload(i) {
    const count = slides.length;
    if (count < 2) return;
    const slide = slides[((i % count) + count) % count];
    const mobile = window.matchMedia("(max-width: 760px)").matches && imageUrl(slide.image_mobile);
    const src = mobile || imageUrl(slide.image);
    if (src) { const image = new Image(); image.decoding = "async"; image.src = src; }
  }

  // ─── Autoplay ─────────────────────────────────────────────────────────────

  function schedule() {
    clearTimeout(timer);
    if (embedded || !settings.autoplay || slides.length < 2 || userPaused || held || document.hidden) return;
    if (hovering && settings.pause_hover) return;
    if (!settings.loop && index === slides.length - 1) return;
    const seconds = num(slides[index]?.duration, 3, 30, settings.duration);
    timer = setTimeout(() => go(index + 1), seconds * 1000);
  }

  // After the visitor uses the arrows, dots or swipes, wait before moving on.
  function hold() {
    if (!settings.pause_interaction) return;
    held = true;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => { held = false; schedule(); }, 10000);
  }

  prevButton.addEventListener("click", () => go(index - 1, { user: true }));
  nextButton.addEventListener("click", () => go(index + 1, { user: true }));
  pauseButton.addEventListener("click", () => {
    userPaused = !userPaused;
    updateChrome();
    schedule();
  });
  root.addEventListener("mouseenter", () => { hovering = true; schedule(); });
  root.addEventListener("mouseleave", () => { hovering = false; schedule(); });
  root.addEventListener("focusin", () => { if (settings.pause_interaction) { held = true; clearTimeout(holdTimer); schedule(); } });
  root.addEventListener("focusout", (event) => { if (!root.contains(event.relatedTarget)) hold(); });
  root.addEventListener("keydown", (event) => {
    if (event.target.closest("a, input, textarea, select")) return;
    if (event.key === "ArrowLeft") { go(index - 1, { user: true }); event.preventDefault(); }
    if (event.key === "ArrowRight") { go(index + 1, { user: true }); event.preventDefault(); }
  });
  document.addEventListener("visibilitychange", schedule);

  // Swipe on touch screens (and drag with a mouse).
  let startX = null;
  let startY = 0;
  track.addEventListener("pointerdown", (event) => { startX = event.clientX; startY = event.clientY; });
  track.addEventListener("pointerup", (event) => {
    if (startX === null) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    startX = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) go(index + (dx < 0 ? 1 : -1), { user: true });
  });
  track.addEventListener("pointercancel", () => { startX = null; });

  // ─── Preview cards under the carousel ─────────────────────────────────────

  function renderPreviews() {
    if (!previewSection || !previewGrid) return;
    const show = settings.previews && slides.length > 0;
    previewSection.hidden = !show;
    if (!show) { previewGrid.innerHTML = ""; return; }
    previewGrid.innerHTML = slides.map((slide, i) => {
      const label = labelFor(slide);
      return `<article class="sp-card" data-slide="${i}">
        <span class="sp-chip">Slide ${i + 1}</span>
        <div class="sp-copy">
          ${slide.headline ? `<h3 class="sp-title">${markup(slide.headline)}</h3>` : ""}
          ${slide.description ? `<p class="sp-text">${markup(slide.description)}</p>` : ""}
          <div class="sp-actions">${buttonsMarkup(slide, "sp")}</div>
        </div>
        <figure class="sp-visual">${pictureMarkup(slide, false, "(max-width: 760px) 70vw, 22vw")}</figure>
        <p class="sp-label"><strong>${esc(label.name)}</strong>${label.sub ? `<span class="${label.italic ? "is-botanical" : ""}">${esc(label.sub)}</span>` : ""}</p>
        <button class="sp-show" type="button" aria-label="Show ${esc(label.name)} in the banner"></button>
      </article>`;
    }).join("");
  }

  previewGrid?.addEventListener("click", (event) => {
    if (event.target.closest("a")) return; // the card's own buttons
    const card = event.target.closest(".sp-card");
    if (!card) return;
    go(Number(card.dataset.slide), { user: true });
    root.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  });

  // ─── Loading ──────────────────────────────────────────────────────────────

  function cachedSettings() {
    try { return JSON.parse(localStorage.getItem(SETTINGS_CACHE) || "null") || {}; } catch { return {}; }
  }

  async function fetchSlides() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(`${SB_URL}/rest/v1/rpc/get_hero_slides`, {
        method: "POST", signal: controller.signal,
        headers: { apikey: SB_KEY, "Content-Type": "application/json" }, body: "{}"
      });
      if (!response.ok) throw new Error(`Slides request failed (${response.status})`);
      return await response.json();
    } finally { clearTimeout(timeout); }
  }

  async function start() {
    applySettings({ ...cachedSettings(), ...(window.DISOM_BAHA_SETTINGS || {}) });
    document.addEventListener("disombaha:settings", (event) => applySettings(event.detail || {}));

    if (preview && Array.isArray(preview.slides)) {
      if (!embedded) document.body.insertAdjacentHTML("afterbegin", '<p class="preview-ribbon" role="status">Preview: only you can see this. Nothing here is live until you publish.</p>');
      render(preview.slides, params.get("slide"));
      // The admin editor sends changes as they are typed (same site only).
      if (embedded) window.addEventListener("message", (event) => {
        if (event.origin !== window.location.origin || event.data?.type !== "disombaha-preview") return;
        const next = event.data.payload || {};
        Object.assign(preview, next);
        if (next.content && typeof applyPageContent === "function") {
          siteSettings = { ...next.content };
          applyPageContent(siteSettings);
          if (typeof renderAnnouncement === "function") renderAnnouncement();
        }
        applySettings(next.content || {});
        render(Array.isArray(next.slides) ? next.slides : [], event.data.slideId ?? slides[index]?.id);
      });
      return;
    }

    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(SLIDES_CACHE) || "null"); } catch { cached = null; }
    if (Array.isArray(cached) && clean(cached).length) render(cached);

    if (!SB_URL || !SB_KEY) { if (!slides.length) render([]); return; }
    try {
      const live = await fetchSlides();
      const changed = JSON.stringify(live) !== JSON.stringify(cached);
      try { localStorage.setItem(SLIDES_CACHE, JSON.stringify(live)); } catch { /* Not available. */ }
      if (changed || !elements.length) render(live, slides[index]?.id);
    } catch {
      if (!elements.length) render([]); // the original banner
    }
  }

  start();
})();
