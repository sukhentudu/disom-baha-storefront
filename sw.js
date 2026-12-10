// Disom Baha offline support (service worker). Pages load from the network
// first and fall back to the last copy, then to offline.html; scripts and
// styles also come from the network first (saved copy only when offline), so
// updates show at once; images are served from the cache and refreshed in the
// background.
// Never touches the admin, the database or other websites.
const CACHE = "disom-baha-v3";
const CORE = ["./", "index.html", "shop.html", "offline.html", "styles.css", "script.js", "manifest.webmanifest", "assets/brand/apple-touch-icon.png", "assets/brand/disom-baha-logo.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(CORE)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("disom-baha-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.includes("/admin/")) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then((response) => {
      if (response.ok) { const copy = response.clone(); caches.open(CACHE).then((cache) => cache.put(request, copy)); }
      return response;
    }).catch(() => caches.match(request).then((hit) => hit || caches.match(request, { ignoreSearch: true })).then((hit) => hit || caches.match("offline.html"))));
    return;
  }
  // Styles and scripts: always the latest from the network (so every update
  // shows at once), the saved copy only when offline.
  if (/\.(css|js)$/i.test(url.pathname)) {
    event.respondWith(fetch(request).then((response) => {
      if (response.ok) { const copy = response.clone(); caches.open(CACHE).then((cache) => cache.put(request, copy)); }
      return response;
    }).catch(() => caches.match(request).then((hit) => hit || caches.match(request, { ignoreSearch: true }))));
    return;
  }
  if (/\.(png|jpe?g|webp|svg|ico|webmanifest|woff2?)$/i.test(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(request);
      const fresh = fetch(request).then((response) => { if (response.ok) cache.put(request, response.clone()); return response; }).catch(() => hit);
      return hit || fresh;
    }));
  }
});
