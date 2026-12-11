// Disom Baha photo server: a Cloudflare Worker in front of an R2 bucket.
// Serves https://img.disombaha.com/<bucket>/<path>.
// 1. Looks for the photo in R2 (free egress).
// 2. If it is not there yet, fetches it once from ORIGIN (Supabase storage
//    today, a home server later), saves a copy in R2 and returns it.
// So every photo leaves Supabase at most once, and new admin uploads move over
// by themselves. Setup: docs/image-hosting.md.
//
// Bindings (Worker → Settings): R2 bucket IMAGES, variable ORIGIN, e.g.
// https://prpnlxxplddmarxnugsw.supabase.co/storage/v1/object/public
const BUCKETS = ["site-images", "review-photos"];
const CACHE = "public, max-age=31536000, immutable";

export default {
  async fetch(request, env, ctx) {
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    const key = decodeURIComponent(new URL(request.url).pathname.slice(1));
    if (!BUCKETS.includes(key.split("/")[0]) || key.includes("..")) return new Response("Not found", { status: 404 });

    const object = await env.IMAGES.get(key);
    if (object) {
      const headers = new Headers({ "Cache-Control": CACHE, ETag: object.httpEtag });
      object.writeHttpMetadata(headers);
      return new Response(request.method === "HEAD" ? null : object.body, { headers });
    }

    const origin = await fetch(`${env.ORIGIN.replace(/\/+$/, "")}/${key.split("/").map(encodeURIComponent).join("/")}`);
    if (!origin.ok) return new Response("Not found", { status: 404 });
    const type = origin.headers.get("Content-Type") || "application/octet-stream";
    const body = await origin.arrayBuffer();
    ctx.waitUntil(env.IMAGES.put(key, body, { httpMetadata: { contentType: type } }));
    return new Response(request.method === "HEAD" ? null : body, { headers: { "Content-Type": type, "Cache-Control": CACHE } });
  }
};
