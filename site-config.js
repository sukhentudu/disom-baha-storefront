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
  // Where visitors' browsers load uploaded photos from. Empty = straight from
  // Supabase storage. Later (home server) set it to that server's photo
  // address. See docs/image-hosting.md.
  imageBaseUrl: "",
  // Uploaded photos already copied into assets/media/ (served by GitHub Pages,
  // so they cost no Supabase traffic). Filled by scripts/sync-images.py.
  localImages: [
    "site-images/categories/1796236558619-xb1kpo.webp",
    "site-images/general/1796402365852-lpxg42.webp",
    "site-images/hero/1795965058587-ejgck6.webp",
    "site-images/hero/1795965068641-ywjs1g.webp",
    "site-images/hero/1795965149563-i7y214.webp",
    "site-images/hero/1795965157087-052aum.webp",
    "site-images/hero/1795965483672-f07fyu.webp",
    "site-images/hero/1795965496916-5lw9o2.webp",
    "site-images/hero/1795965665798-e0dtqp.webp",
    "site-images/hero/1796800602285-91t98q.webp",
    "site-images/hero/1796801878622-vl2dld.webp",
    "site-images/pages/1795952711634-1re6ya.png",
    "site-images/pages/1795952761820-9jwbx7.png",
    "site-images/pages/1795952781773-nla1ht.png",
    "site-images/pages/1795952806441-kxsn9r.png",
    "site-images/pages/1795952835323-9m4ypu.png",
    "site-images/pages/1795952857975-l01675.png",
    "site-images/pages/1795957961422-dbyiie.png",
    "site-images/pages/1795958167097-ugmyze.png",
    "site-images/pages/1796922554334-d2qt4q.webp",
    "site-images/pages/1796922561434-unfwa3.webp",
    "site-images/pages/1796922564818-n98mg6.webp",
    "site-images/pages/1796922570349-1e2tex.webp",
    "site-images/pages/1796922574910-k0bdoy.webp",
    "site-images/pages/1796922613148-l2iic2.webp",
    "site-images/pages/1796922621786-ywxbel.webp",
    "site-images/pages/1796922625658-cpxp0o.webp",
    "site-images/pages/1796922634988-zq7yts.webp",
    "site-images/pages/1796922639231-f1rjps.webp",
    "site-images/products/1795803110343-w9dsgz.png",
    "site-images/products/1795927531632-t6fnbs.png",
    "site-images/products/1796817532943-xjffpu.webp",
    "site-images/products/1796818824851-qvi0n2.webp",
    "site-images/products/1796818833068-v686v4.webp",
    "site-images/products/1796818838830-ac42hm.webp",
    "site-images/products/1796818843056-07kd6q.webp",
    "site-images/products/1796818847394-wxzzsq.webp",
    "site-images/products/1796818852438-jtjcf7.webp",
    "site-images/products/1796818855970-sv8uxt.webp"
  ]
};

// Turns a Supabase storage photo address into the copy in assets/media/ when
// there is one, else into the imageBaseUrl address (same bucket/path). Also
// turns siteUrl/assets/ gallery addresses into relative paths so they work
// locally as well as on GitHub Pages. Any other address is returned unchanged.
window.disomImage = (url) => {
  const c = window.DISOM_BAHA_CONFIG, value = String(url || "").trim();
  const site = String(c.siteUrl || "").trim().replace(/\/+$/, "");
  if (site && value.startsWith(`${site}/assets/`)) return value.slice(site.length + 1);
  const from = `${String(c.supabaseUrl || "").trim().replace(/\/+$/, "")}/storage/v1/object/public/`;
  if (!c.supabaseUrl || !value.startsWith(from)) return value;
  const key = value.slice(from.length).split(/[?#]/)[0];
  if ((c.localImages || []).includes(key)) return `assets/media/${key.replace(/\.\w+$/, ".webp")}`;
  const base = String(c.imageBaseUrl || "").trim().replace(/\/+$/, "");
  return base ? `${base}/${value.slice(from.length)}` : value;
};
