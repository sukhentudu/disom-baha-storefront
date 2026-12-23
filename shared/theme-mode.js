// Disom Baha: light / dark mode for visitors. Loaded in <head> without defer so
// the right colours are there before the page first paints.
//
// The owner decides in Admin → Theme Settings → Dark mode (cms_globals.theme.darkMode):
//   "off"     always light (the default), no switch shown
//   "toggle"  a sun/moon button in the header; starts light
//   "system"  the same button; starts from the visitor's device setting
// Glass effect (cms_globals.theme.glass: "20", "30", "50" or "100") sets
// <html data-glass="..."> for the frosted-glass styles; "off" or unset: none.
// A visitor's own choice is remembered in this browser (localStorage).
// Inside the admin's editors the page always shows light, unless the Theme
// Settings preview asks for dark.
// Anti-clickjacking: if another website puts this page in a frame, break out.
// The admin's own editors frame these pages from the same site, which is fine.
(() => {
  if (window.top === window.self) return;
  let sameSite = false;
  try { sameSite = window.top.location.origin === window.location.origin; } catch { /* Another site. */ }
  if (!sameSite) { document.documentElement.style.display = "none"; try { window.top.location = window.location.href; } catch { /* Stay hidden. */ } }
})();
// Page-to-page view transitions (styles.css: @view-transition). If a second
// navigation replaces the first before it finishes (a visitor clicking twice,
// the Website Builder canvas switching pages quickly), Chrome skips the
// transition and rejects its `ready` promise ("Transition was skipped.
// Navigation aborted"). That only means "no animation this time", so handle it
// instead of leaving an uncaught error. Test: tests/browser/view-transitions.test.js.
for (const type of ["pageswap", "pagereveal"]) {
  window.addEventListener(type, (event) => { event.viewTransition?.ready.catch(() => { /* Skipped: no animation. */ }); });
}
(() => {
  const root = document.documentElement;
  // Keep the owner-editable parts (menus, footer, texts, images) out of sight
  // until the deferred scripts have put in the saved content, so the page's
  // older built-in copy does not flash on a (hard) reload. Max 2.5 s.
  if (!/\/admin\//.test(location.pathname)) {
    root.classList.add("cms-wait");
    const show = () => root.classList.remove("cms-wait");
    document.addEventListener("DOMContentLoaded", show);
    setTimeout(show, 2500);
  }
  const CHOICE = "disom-color-mode";
  const search = location.search;
  const inEditor = window.parent !== window && /[?&](visual-edit|builder)=1/.test(search);
  const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const json = (key) => { try { return JSON.parse(read(key) || "null"); } catch { return null; } };
  const preview = /[?&]globals-preview=1/.test(search);
  let theme = preview ? json("disom-cms-globals-preview")?.theme || {} : json("disom-globals")?.theme || {};
  let previewMode = preview ? json("disom-cms-globals-preview")?._previewMode || null : null;

  function glass() {
    if (["20", "30", "50", "100"].includes(String(theme?.glass))) root.dataset.glass = String(theme.glass);
    else delete root.dataset.glass;
  }
  glass();
  const enabled = () => theme?.darkMode === "toggle" || theme?.darkMode === "system";
  function decide() {
    if (previewMode === "dark" || previewMode === "light") return previewMode;
    if (inEditor || !enabled()) return "light";
    const choice = read(CHOICE);
    if (choice === "light" || choice === "dark") return choice;
    if (theme.darkMode === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches) return "dark";
    return "light";
  }

  // The header logo is dark green; on dark backgrounds the footer's light logo is used.
  function swapLogo() {
    const logo = document.querySelector(".site-header .brand-logo");
    const light = document.querySelector(".site-footer .brand-logo");
    if (!logo) return;
    if (!logo.dataset.lightSrc || (logo.getAttribute("src") !== logo.dataset.darkSrc)) logo.dataset.lightSrc = logo.getAttribute("src");
    if (root.dataset.theme === "dark" && light) { logo.dataset.darkSrc = light.getAttribute("src"); logo.setAttribute("src", logo.dataset.darkSrc); }
    else if (logo.dataset.lightSrc) { logo.setAttribute("src", logo.dataset.lightSrc); delete logo.dataset.darkSrc; }
  }

  const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg>';
  const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/></svg>';
  function button() {
    const actions = document.querySelector(".site-header .header-actions");
    let btn = document.querySelector(".theme-toggle");
    if (!actions || inEditor && !previewMode || !enabled()) { btn?.remove(); return; }
    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.className = "icon-button theme-toggle";
      btn.addEventListener("click", () => {
        const next = root.dataset.theme === "dark" ? "light" : "dark";
        try { localStorage.setItem(CHOICE, next); } catch { /* Then it lasts for this page only. */ }
        set(next);
      });
      actions.prepend(btn);
    }
    const dark = root.dataset.theme === "dark";
    btn.innerHTML = dark ? SUN : MOON;
    btn.setAttribute("aria-pressed", String(dark));
    btn.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
    btn.title = btn.getAttribute("aria-label");
  }

  function set(mode) {
    root.dataset.theme = mode;
    if (document.readyState !== "loading") { swapLogo(); button(); }
  }

  // Called by shared/site-overlay.js when the published (or previewed) theme arrives.
  function apply(nextTheme, nextPreviewMode) {
    theme = nextTheme || {};
    glass();
    if (nextPreviewMode !== undefined) previewMode = nextPreviewMode;
    set(decide());
  }

  set(decide());
  document.addEventListener("DOMContentLoaded", () => { swapLogo(); button(); });
  document.addEventListener("disom:content-applied", () => swapLogo());
  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => { if (theme.darkMode === "system" && !read(CHOICE)) set(decide()); });
  window.DisomThemeMode = { apply, get mode() { return root.dataset.theme; } };
})();
