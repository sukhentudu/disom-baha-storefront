// Runs in the Pages deploy (and once a day): writes sitemap.xml from the live
// catalogue and pages, and adds the Google Search Console verification tag
// from Admin → SEO → Search Console to index.html. Reads only public data with
// the publishable key from site-config.js. If the database cannot be reached,
// the sitemap still lists the built-in pages and the deploy carries on.
//
//   node scripts/build-seo.js            # from the repository root
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const SITE = "https://disombaha.com/";
const STATIC_PAGES = ["", "shop.html", "categories.html", "collections.html", "journal.html", "help.html", "about.html", "policies.html", "privacy.html", "terms.html", "refunds.html", "shipping.html", "contact.html", "track.html", "credits.html"];
const config = fs.readFileSync(path.join(root, "site-config.js"), "utf8");
const url = (config.match(/supabaseUrl:\s*"([^"]+)"/) || [])[1];
const key = (config.match(/supabaseAnonKey:\s*"([^"]+)"/) || [])[1];
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function rest(query) {
  const response = await fetch(`${url}/rest/v1/${query}`, { headers: { apikey: key } });
  if (!response.ok) throw new Error(`${query.split("?")[0]}: HTTP ${response.status}`);
  return response.json();
}
async function rpc(name) {
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: key, "Content-Type": "application/json" }, body: "{}" });
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return response.json();
}
const day = (value) => (value ? String(value).slice(0, 10) : "");

(async () => {
  const entries = STATIC_PAGES.map((p) => ({ loc: SITE + p }));
  let verification = "";
  if (url && key) {
    const tryRead = async (label, fn) => { try { return await fn(); } catch (error) { console.warn(`build-seo: ${label} skipped (${error.message})`); return null; } };
    const products = await tryRead("products", () => rest("products?select=id,updated_at&is_active=eq.true&order=sort_order.asc,name.asc"));
    (products || []).filter((p) => /^[a-z0-9-]{1,80}$/.test(p.id)).forEach((p) => entries.push({ loc: `${SITE}product.html?product=${p.id}`, lastmod: day(p.updated_at) }));
    const categories = await tryRead("categories", () => rest("categories?select=slug&order=sort_order.asc"));
    (categories || []).filter((c) => /^[a-z0-9-]{1,60}$/.test(c.slug)).forEach((c) => entries.push({ loc: `${SITE}shop.html?category=${c.slug}` }));
    const collections = await tryRead("collections", () => rest("collections?select=slug,updated_at&is_visible=eq.true"));
    (collections || []).filter((c) => /^[a-z0-9-]{1,60}$/.test(c.slug)).forEach((c) => entries.push({ loc: `${SITE}shop.html?collection=${c.slug}`, lastmod: day(c.updated_at) }));
    const posts = await tryRead("posts", () => rest("posts?select=slug,updated_at&is_published=eq.true"));
    (posts || []).filter((p) => /^[a-z0-9-]{1,80}$/.test(p.slug)).forEach((p) => entries.push({ loc: `${SITE}journal.html?post=${p.slug}`, lastmod: day(p.updated_at) }));
    const pages = await tryRead("builder pages", () => rpc("cms_list_published"));
    (Array.isArray(pages) ? pages : []).filter((p) => /^[a-z0-9-]{1,80}$/.test(p.slug || "")).forEach((p) => entries.push({ loc: `${SITE}page.html?p=${p.slug}`, lastmod: day(p.published_at) }));
    const settings = await tryRead("settings", () => rest("site_settings?select=value&key=eq.google_site_verification"));
    const code = String(settings?.[0]?.value || "").trim();
    if (/^[A-Za-z0-9_-]{10,100}$/.test(code)) verification = code;
  }
  const seen = new Set();
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.filter((e) => !seen.has(e.loc) && seen.add(e.loc)).map((e) => `  <url><loc>${esc(e.loc)}</loc>${e.lastmod ? `<lastmod>${esc(e.lastmod)}</lastmod>` : ""}</url>`).join("\n")}\n</urlset>\n`;
  fs.writeFileSync(path.join(root, "sitemap.xml"), xml);
  console.log(`build-seo: sitemap.xml with ${seen.size} addresses`);

  const indexPath = path.join(root, "index.html");
  let index = fs.readFileSync(indexPath, "utf8").replace(/\n\s*<meta name="google-site-verification"[^>]*>/g, "");
  if (verification) {
    index = index.replace(/<meta charset="utf-8">/i, (m) => `${m}\n  <meta name="google-site-verification" content="${esc(verification)}">`);
    console.log("build-seo: Search Console verification tag added");
  }
  fs.writeFileSync(indexPath, index);
})().catch((error) => { console.warn(`build-seo: ${error.message}`); });
