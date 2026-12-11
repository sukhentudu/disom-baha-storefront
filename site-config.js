// Disom Baha site settings. See ADMIN-SETUP.md for where each value comes from.
//
// supabaseAnonKey is the "anon public" (or "publishable") key. It is meant to be
// public: the rules in supabase/schema.sql decide what it may do. NEVER paste the
// "service_role" or "secret" key here, because this file is published.
//
// While supabaseUrl is empty, the storefront keeps using the demo catalog in
// catalog.js and the admin panel shows setup instructions.
window.DISOM_BAHA_CONFIG = {
  supabaseUrl: "https://prpnlxxplddmarxnugsw.supabase.co",
  supabaseAnonKey: "sb_publishable_OJ06U4-lJr0Varl2uvTcGA_SEozaVc4",
  // Your live website address (used for the sitemap and uptime checks).
  siteUrl: "https://disombaha.com/",
  // Used by the admin panel to show the uptime checks from GitHub Actions.
  githubRepo: "sukhentudu/disom-baha-storefront",
  // Where visitors' browsers load photos from. Empty = straight from Supabase
  // storage. Set to the Cloudflare image address (for example
  // "https://img.disombaha.com") to serve photos from Cloudflare R2 instead,
  // so Supabase egress stays near zero. See docs/image-hosting.md.
  imageBaseUrl: ""
};

// Turns a Supabase storage photo address into the imageBaseUrl address (same
// bucket/path). Any other address is returned unchanged.
window.disomImage = (url) => {
  const c = window.DISOM_BAHA_CONFIG, value = String(url || "").trim();
  const base = String(c.imageBaseUrl || "").trim().replace(/\/+$/, "");
  const from = `${String(c.supabaseUrl || "").trim().replace(/\/+$/, "")}/storage/v1/object/public/`;
  return base && c.supabaseUrl && value.startsWith(from) ? `${base}/${value.slice(from.length)}` : value;
};
