# Photo hosting (GitHub Pages now, home server later)

Why: Supabase Free allows 5 GB of cached egress a month, and photos were most of it.
Uploaded photos are now copied into the repository and served by GitHub Pages for free.

## How it works

- Admin uploads still go to Supabase storage (bucket `site-images`), and the database keeps the Supabase addresses. Nothing changes in the admin.
- `scripts/sync-images.py` copies those photos into `assets/media/<bucket>/<path>.webp` (WebP, max 1600 px) and lists them in `site-config.js` → `localImages`.
- `window.disomImage()` (in `site-config.js`) is used by every storefront image. A Supabase photo address that is in `localImages` becomes the `assets/media/...` copy. Any other photo still loads from Supabase, so nothing ever breaks.

## After uploading new photos in the admin

New photos load from Supabase until they are copied. Ask Claude to "sync photos", or run:

1. Supabase SQL Editor: `select 'site-images/' || name from storage.objects where bucket_id = 'site-images';` and save the result as `paths.txt`.
2. `python3 scripts/sync-images.py < paths.txt` (needs Python with Pillow), then commit and merge.

## Moving to a home server later

`site-config.js` holds every address the browser uses: `supabaseUrl`, `supabaseAnonKey` and `imageBaseUrl`.

1. Run the home server (self-hosted Supabase or PocketBase) and expose it with **Cloudflare Tunnel** (`cloudflared`), e.g. `https://api.disombaha.com`. You don't need to open router ports or get a static IP.
2. Copy the database (`pg_dump` from Supabase, then restore it at home) and the storage files.
3. Point `supabaseUrl` / `supabaseAnonKey` at the home server. Set `imageBaseUrl` to its public photo address if it differs (`<server>/storage/v1/object/public` for self-hosted Supabase).
4. Keep the site itself on GitHub Pages. If the home server or the power goes down, the shop pages and the photos in `assets/media/` still load, and only live data (orders, login) waits for the server.

Plan for these at home: a UPS for power cuts, nightly database backups to a second place, and a new home for the `shop` Edge Function (Razorpay webhooks need an address that stays up).
