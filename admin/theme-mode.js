// Admin appearance: Auto (follows the computer), Light or Dark. Loaded in
// <head> without defer so the admin never flashes the wrong colours. The
// choice is kept in this browser only; the buttons are in the profile menu.
(() => {
  const KEY = "disom-admin-theme";
  const read = () => { try { return localStorage.getItem(KEY) || "auto"; } catch { return "auto"; } };
  const apply = (mode) => {
    if (mode === "light" || mode === "dark") document.documentElement.dataset.theme = mode;
    else delete document.documentElement.dataset.theme;
    document.querySelectorAll("[data-appearance]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.appearance === mode)));
  };
  apply(read());
  document.addEventListener("DOMContentLoaded", () => {
    apply(read());
    document.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-appearance]");
      if (!btn) return;
      try { localStorage.setItem(KEY, btn.dataset.appearance); } catch { /* For this visit only. */ }
      apply(btn.dataset.appearance);
    });
  });
})();
