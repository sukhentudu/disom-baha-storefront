# Free offline website admin app: design (version 1)

Date: 2026-12-18
Status: approved by the owner on 2026-12-18
Working name: "the app" (the owner will choose the real name)

## Intent and why

The owner runs Disom Baha (disombaha.com), a plant shop whose website and admin panel were built from scratch. Running it showed how much work and money a capable website takes. The owner wants to turn that experience into **a free desktop app that anyone can use to build and run a website**, so small businesses and web designers get advanced website editing without monthly fees and without being locked into one company.

The owner's own words for the goal:
1. A new admin app for every website, an e-commerce site or a normal site.
2. Free for everyone and every company, who can do whatever they want with it. It works offline and saves locally, and publishes the website online to the owner's own server.
3. Always free, with advanced website editing.

## Who it is for

Both of these, every day (owner's answer):
- **Shop owners and small businesses**, who are not technical and want to change products, text and photos quickly.
- **Web designers**, who build sites for other people and want full control of layout, styles and structure.

## The long-term product (four projects)

The full vision is four projects, built in this order. Each gives something usable before the next starts.

1. **The editor app**: create and edit sites offline, with advanced design tools.
2. **Publishing**: upload to the owner's server. Basic hosting (files only) and a VPS (can run programs) are both expected (owner's answer).
3. **Moving existing sites in**: the app copies an existing site's content in once, and from then on the site is edited and published from the app, with the old system switched off (owner's answer: "move their site into the app", not editing it in place). Content means pages, text, photos, products and blog posts. The old design is rebuilt with the app's sections, not copied line for line (proposal agreed in conversation). Shopify and Wix only export part of their data (mainly products and posts).
4. **The shop system**: on a VPS, the app installs a small order system (orders, payments through Razorpay, Stripe and others, stock, emails) that the admin syncs with when online. On basic hosting, a "light shop" sends customers to the payment company's own checkout page, and the app pulls payments in when online, with stock updated at sync time (proposal from conversation).

**This document designs version 1 only, which covers project 1 plus the basic-hosting half of project 2.**

## Version 1 scope (owner's answer)

A person can **create a site, edit it offline, and publish it to their own server.**

### Goals

- Install the app on Windows, macOS or Linux and use it **without an account, a subscription or an internet connection**.
- Create a new site from a starter template or from a blank page.
- Edit pages visually: add, move, hide, duplicate and delete sections, edit text, photos and links in place, and set styles per device (desktop, tablet, phone).
- Two levels of tools (proposal, based on Disom Baha's existing "Simple mode" and "Show all tools"):
  - **Simple**: pages, text, photos, menus, basic colours and fonts.
  - **Advanced**: layouts, spacing, per-device styles, page structure (layers), saved reusable sections, custom HTML/CSS blocks and site-wide custom CSS.
- Site-wide settings: theme (colours, fonts, buttons), header and footer navigation, site name, logo and favicon.
- Multiple pages per site, with clean addresses (`/about/`), a home page and a 404 page.
- A media library: images are resized and converted to WebP on the computer before they're used, so sites stay fast on cheap hosting.
- SEO per page (title, description, social share image), plus an automatic `sitemap.xml` and `robots.txt`.
- **Never lose work**: every change autosaves to the site folder; undo/redo; local version history with restore; one-click backup as a zip file.
- Preview the whole site in the computer's own browser before publishing.
- **Publish** to the owner's server by **FTP, FTPS or SFTP**: test the connection, upload only the files that changed, show progress, and say clearly what happened when something fails.
- The published site is **plain static files** (HTML, CSS, images, a little JavaScript), so it runs on the cheapest hosting with no database and no server programs.

### Non-goals for version 1 (later projects)

- Online shop features: products, cart, checkout, orders, payments (project 4).
- Importing existing websites (project 3).
- Installing anything on a VPS beyond uploading files; a VPS is used like basic hosting in version 1 (project 2, second half).
- Contact forms that need a server. Version 1 offers a form section that sends to a free form service the user configures, or a "mailto" fallback (my call).
- Blog posts with categories and archives (my call: version 1 is about pages; a blog comes with importing in project 3, since most imported sites have one).
- Several people editing the same site at once, and cloud sync between computers. (A site folder can still be copied, or kept in Dropbox or Git, by the user.)
- Phone and tablet versions of the app itself.
- Running a hosting service. The app never publishes to a server run by the app's makers.

### Anti-goals (would make it a failure even if it works)

- **Lock-in**: a site format only this app can read, or a published site that depends on the app's makers being online. Sites are open, documented files, and published sites are ordinary HTML.
- **Losing someone's work**: a crash, a failed upload or an update must never corrupt or delete a site.
- **A free trial in disguise**: paywalls, "pro" features, ads, forced accounts, or usage limits.
- **Tracking**: no telemetry or analytics sent anywhere without the user explicitly turning it on.
- **Leaking server passwords**: passwords must never be stored in the site folder, backups or logs.

## Constraints

- **Free forever, for everyone including companies** (owner). My call: release it as open source under the **MIT licence**, which lets anyone use, change and sell it, matching "can do whatever they want". The owner should confirm the licence.
- **Offline-first** (owner): everything except publishing works with no internet.
- **The user's own server** (owner): publishing goes only to servers the user controls. Version 1 must work on basic shared hosting that only serves files.
- **Desktop app** (owner chose this approach).
- **Separate from Disom Baha**: a new code repository. The live shop's code and data are not changed by this project.
- **Code signing**: an unsigned Windows app shows an "unknown publisher" warning, and macOS needs notarisation to open without warnings. Both cost money every year. Version 1 can ship unsigned with clear install instructions; signing is the owner's later decision.

## Approaches considered

| Approach | What it is | Trade-offs |
| --- | --- | --- |
| **A. Desktop app (chosen)** | Installed program for Windows, macOS and Linux. Each site is a folder on the computer. Publishing by FTP/FTPS/SFTP is built in. | Fully offline and safe; publishing works on any hosting. About a 100 MB download; unsigned-app warnings unless certificates are bought. |
| B. Installable browser app | Opens in Chrome, "installed" as an offline web app. | No download and could run on tablets later. But browsers can't upload by FTP, so publishing needs a helper file on the server, and work saved inside the browser can be wiped by clearing browser data. |
| C. Grow the Disom Baha admin | Turn the existing admin into the product. | Built around Supabase and needs the internet for everything; would mean rewriting most of it and would tangle the live shop with the new product. Its editor parts are reused in A instead. |

**Picked: A**, because offline editing and publishing to one's own server are exactly what a desktop app does well and a browser does badly.

## How it is built (decided)

- **Electron**, so the whole app is JavaScript, like the Disom Baha site. (My call within the owner's choice of a desktop app.)
- **Reuse Disom Baha's editor parts**, copied into the new repository and renamed (they have no Supabase code):
  - `shared/editor-engine.js`: document model, selection, undo/redo, autosave, structure operations, publish checks, device frames.
  - `shared/editor-inspector.js`: the property and style panel built from component schemas.
  - `shared/cms-components.js`: the section library (25 types today: hero, heading, text, image, image-text, button, features, testimonials, FAQ, call to action, video, spacer, columns, grid and others) with fields, defaults, renderer and per-device styles.
  - Shop-only sections (product grid, category grid, featured products, product slider, collection grid, newsletter) are left out of version 1 and come back with the shop project.
  - The Disom Baha workspace screens (`admin/builder.js`, `admin/builder-wp.js`, `admin/media.js`) are a reference for the user interface, not copied as-is, because they read and write Supabase.
- **Plain JavaScript in the editor screens** (my call, following the owner's existing decision for Disom Baha): no React or similar. Electron itself, the FTP/SFTP library and the packaging tool are normal npm dependencies, unlike in Disom Baha.

## How a site is stored (my call)

A site is a normal folder the user picks, for example `Documents/Sites/my-bakery/`:

```
my-bakery/
  site.json          site name, theme, navigation, SEO defaults, publish profiles (no passwords)
  pages/
    index.json       one file per page, in the editor document format {v, seo, settings, sections}
    about.json
  sections/          saved reusable sections
  media/             original uploads, plus generated WebP sizes
  history/           local version snapshots, so changes can be restored
  dist/              the last built site (rebuilt before each publish; safe to delete)
```

- The page format is the one the reused engine already uses: `{v, seo?, settings?, sections: [ {type, id, props?, style?, children?, hidden?, name?} ]}`. It will be documented in the repository so other tools can read it.
- Server passwords and SSH keys go in the operating system's secure storage (Windows Credential Manager, macOS Keychain, the Linux secret service), never in the folder.

## What the user sees (version 1)

1. **Start screen**: "New site" (pick a starter template or blank), "Open site" (choose a folder), and recent sites.
2. **Editor**: a page list on the left, the live page in the middle with desktop/tablet/phone switches, and the section library and settings panel on the right. Undo, redo, Preview and Publish are at the top. A Simple/Advanced switch is in the corner.
3. **Site settings**: theme, navigation, logo and favicon, SEO defaults, custom CSS (Advanced).
4. **Media library**: drag photos in; they are optimised automatically.
5. **History**: a list of saved versions with Restore.
6. **Publish**: add a server once (host, protocol, username, password or key, folder on the server, website address). Then click "Test connection" and "Publish". The app builds the site, compares it with what was uploaded last time, uploads only changes, and shows progress and a clear result: "Published 14 files to https://example.com".

**Publishing safety (my call):** the app deletes a file on the server only if it uploaded that file itself in an earlier publish (it keeps a list per server), so other files already in the server folder are never touched. The first publish to a folder that already has files asks before uploading.

**Distribution (my call):** installers are published on the new repository's GitHub Releases page. The app's own screens are in English to start, with all text kept in one place so translations can be added later.

**Look of published sites (my call):** the Disom Baha section renderer relies on the storefront's `styles.css`. The new app ships its own small base stylesheet, driven by the theme settings (colours, fonts, buttons as CSS variables), so published sites carry nothing from Disom Baha's design.

Starter templates (my call): about four, covering a small business, a portfolio, a restaurant or café, and a personal page. Each uses only version 1 sections.

## Left to the builder

- Electron security settings (context isolation, no Node in the page renderer, a strict CSP), and how the editor talks to the file system and the network through a safe bridge.
- Choice of FTP/FTPS and SFTP libraries, packaging tool and installer formats.
- How "only changed files" is detected (for example a manifest of file hashes kept per publish profile), and how a half-finished upload is retried safely.
- How the built HTML is produced from the documents (reusing the section renderer), including clean addresses as `about/index.html`.
- Test setup: unit tests for the engine and builder; an end-to-end test that creates a site, edits it, and publishes to a local test FTP/SFTP server.
- Whether version 1 includes an in-app "a new version is available" notice. If it does, it must not send any data except the version check.

## Open for the owner

- The app's **name**.
- Confirm the **MIT licence**.
- Whether to buy **code-signing certificates** (later; not needed to start).
