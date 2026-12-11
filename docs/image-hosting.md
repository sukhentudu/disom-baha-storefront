# Photo hosting (Cloudflare R2 now, home server later)

Why: Supabase Free allows 5 GB of cached egress a month. Photos are most of it.
Cloudflare R2 has no egress fees (10 GB storage free), so photos are served from there.

## How it fits together

- Admin uploads still go to Supabase storage (buckets `site-images`, `review-photos`). Nothing changes in the admin.
- The database keeps storing Supabase photo addresses. Nothing to rewrite.
- `site-config.js` → `imageBaseUrl` is the **one place** that decides where visitors load photos from.
  `window.disomImage()` swaps `https://<project>.supabase.co/storage/v1/object/public/<bucket>/<path>`
  for `<imageBaseUrl>/<bucket>/<path>`. Empty = load straight from Supabase (the old way).
- `cloudflare/image-worker.js` runs at `imageBaseUrl`. It serves from R2; on a miss it copies the photo
  from `ORIGIN` into R2 once. So no bulk copy is needed and new uploads move over by themselves.

## One-time setup (about 10 minutes, free)

1. Cloudflare dashboard → **R2** → enable it (free plan; a card may be asked for, nothing is charged within the free tier) → **Create bucket** `disom-baha-images`.
2. **Workers & Pages → Create → Worker**, name `disom-baha-images`, paste `cloudflare/image-worker.js`, Deploy.
3. Worker → **Settings → Bindings**: add R2 bucket, name `IMAGES`, bucket `disom-baha-images`.
   **Settings → Variables**: `ORIGIN` = `https://prpnlxxplddmarxnugsw.supabase.co/storage/v1/object/public`.
4. Worker → **Settings → Domains & Routes → Custom domain** `img.disombaha.com` (the domain must be on Cloudflare DNS).
   Without that, the free `https://disom-baha-images.<you>.workers.dev` address works too.
5. Check one photo opens at `https://img.disombaha.com/site-images/...`, then set
   `imageBaseUrl: "https://img.disombaha.com"` in `site-config.js` and merge. To undo, set it back to `""`.

## Moving to a home server later

The browser only knows `imageBaseUrl`, and the Worker only knows `ORIGIN`. So:

1. Run the home server (self-hosted Supabase or PocketBase) and expose it with **Cloudflare Tunnel**
   (`cloudflared`), e.g. `https://api.disombaha.com`. No open router ports, no static IP needed.
2. Copy the database (`pg_dump` from Supabase → restore at home) and the storage files.
3. Change `supabaseUrl` / `supabaseAnonKey` in `site-config.js` to the home server.
4. Change the Worker's `ORIGIN` to the home server's storage address. Photos already in R2 keep working
   even when the home server is offline, so R2 stays as the photo cache in front of the house.
5. Keep the site itself on GitHub Pages: if the home server or power goes down, the shop pages and photos
   still load; only live data (orders, login) waits for the server.

Things to plan for at home: a UPS for power cuts, automatic nightly database backups to a second place
(for example R2), and keeping Razorpay webhooks pointed at an address that is up (the Edge Function `shop`
needs a new home, e.g. Supabase self-hosted functions or a small Node/Deno service).
