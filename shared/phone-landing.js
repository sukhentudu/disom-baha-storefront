// On phones, a visitor who arrives on the home page from outside (a shared
// link, Google, typing the address) lands on Shop All, so they see the plants
// first. Inside the site the Home tab still opens the home page. Search
// engines and links with ?…/#… are left alone. Runs before the page draws.
(function () {
  try {
    var seen = sessionStorage.getItem("disom-landed");
    sessionStorage.setItem("disom-landed", "1");
    if (seen || location.search || location.hash) return;
    if (!window.matchMedia || !window.matchMedia("(max-width: 720px)").matches) return;
    if (/bot|crawl|spider|slurp|lighthouse|preview/i.test(navigator.userAgent)) return;
    var from = "";
    try { from = document.referrer ? new URL(document.referrer).host : ""; } catch (e) { from = ""; }
    if (from === location.host) return;
    location.replace("shop.html");
  } catch (e) { /* Storage blocked: stay on the home page. */ }
})();
