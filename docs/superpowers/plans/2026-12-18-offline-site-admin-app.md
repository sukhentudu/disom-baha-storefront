# Offline Website Admin App (Version 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A free desktop app (Windows, macOS, Linux) in which a person creates a website from a template or blank page, edits it visually offline, and publishes it as static files to their own server by FTP, FTPS or SFTP.

**Architecture:** Electron. The main process owns the file system, secrets, building, preview and publishing; the renderer is plain-JavaScript screens that talk to it only through a typed preload bridge (`window.siteApi`). The editing core (document, undo/redo, inspector, section library) is ported from Disom Baha's `shared/editor-engine.js`, `shared/editor-inspector.js` and `shared/cms-components.js`, which already run in plain Node and contain no Supabase code. A site is an ordinary folder; publishing builds it to `dist/` and uploads only changed files.

**Tech Stack:** Electron (latest stable), Node's built-in `node:test` for unit tests, Playwright's `_electron` for end-to-end tests, `basic-ftp` (FTP/FTPS), `ssh2-sftp-client` (SFTP), `yazl` (zip backups), `electron-builder` (installers). Dev-only: `ftp-srv` and `ssh2` (local test servers). No UI framework.

**Spec:** `docs/superpowers/specs/2026-12-18-offline-site-admin-app-design.md` (in the Disom Baha repository; copy it to `docs/design.md` in the new repository in Task 0).

## Global Constraints

- Free forever for everyone; licence **MIT** (owner to confirm; ship `LICENSE` as MIT unless told otherwise).
- Works with **no account, no subscription and no internet** for everything except publishing.
- Publishing goes **only to servers the user controls**; nothing is sent to the app's makers. **No telemetry** unless the user explicitly turns it on (version 1 has none).
- Published output is **plain static files** that run on basic shared hosting (no database, no server programs).
- Server passwords and SSH keys are **never stored in the site folder, backups or logs**; they live in the OS secure storage via Electron `safeStorage`.
- Plain JavaScript in renderer screens; **no React or similar**. npm dependencies are allowed (unlike Disom Baha).
- Separate repository; **Disom Baha's code and data are not changed** by this project.
- Images are resized and converted to WebP **on the computer**; longest edge **2000 px**, WebP quality **0.82** (Disom Baha's `admin/media.js` values).
- Device widths for preview: **desktop 1280, tablet 820, mobile 390** (from `DEVICE_WIDTH` in the engine).
- App screens in **English**, with every UI string in `src/renderer/strings.js` so translations can be added.
- Clean addresses: page `about` publishes as `about/index.html`; home is `index.html`; a `404.html` is always produced.
- Working package name **`offline-site-admin`** until the owner names the app (renaming is a find-and-replace in `package.json`, `electron-builder.yml`, `strings.js` and README).

## Review Focus

1. **The computer crashes or loses power while a page is saving** → the page file is either the old version or the new one, never half-written or empty. (Task 2, atomic write test.)
2. **The connection drops halfway through a publish** → running Publish again finishes the job; the live site is never left with files deleted before their replacements were uploaded. (Task 7, interrupted-upload test.)
3. **The server folder already holds other files** (an old WordPress install, a client's PDFs) → the app never deletes a file it didn't upload, and the first publish into a non-empty folder asks first. (Task 7, foreign-file test.)
4. **Page names and photo file names with spaces, capitals or non-English letters** (for example "Our Story", "আমাদের গল্প", "Photo 1 (copy).JPG") → safe, working addresses and file names, and no file written outside the site folder. (Task 2 slug test, Task 5 file-name test.)
5. **A huge phone photo or an unsupported format** (a 6000 × 8000 px JPEG, a HEIC or a PDF) → the big photo is shrunk to 2000 px WebP; the unsupported file gets a plain error message and nothing is saved. (Task 5.)

---

## File Structure (new repository)

```
package.json, electron-builder.yml, LICENSE, README.md
docs/design.md                 copy of the approved spec
docs/site-format.md            documented site folder format (Task 13)
src/main/main.js               app start, window, IPC registration
src/main/preload.js            window.siteApi bridge (contextBridge)
src/main/ipc.js                maps IPC channels to the modules below
src/main/site-store.js         site folders: create, open, pages, settings, atomic writes
src/main/history.js            snapshots, restore, zip backup
src/main/media-store.js        saving and listing media files
src/main/secrets.js            server passwords/keys via safeStorage, in userData
src/main/build-site.js         documents → dist/ (HTML, CSS, sitemap, robots)
src/main/preview.js            local preview server on 127.0.0.1
src/main/publish/manifest.js   hashing and diffing
src/main/publish/transports.js FTP/FTPS and SFTP behind one interface
src/main/publish/publish.js    the publish run
src/shared/editor-engine.js    ported from Disom Baha (window.SiteEditor)
src/shared/editor-inspector.js ported from Disom Baha (window.SiteEditor.createInspector)
src/shared/components.js       ported section library (window.SiteCMS)
src/shared/theme.js            themeCss(theme), shared by the builder and the editor canvas (window.SiteTheme)
src/shared/load-shared.js      loads the shared files in Node (for main + tests)
src/renderer/index.html, app.css, strings.js
src/renderer/start.js          start screen
src/renderer/editor.js         editor workspace
src/renderer/settings.js       site settings + page SEO
src/renderer/media.js          media library + resize/WebP
src/renderer/history.js        history screen
src/renderer/publish.js        server profiles + publish screen
templates/business|portfolio|cafe|personal/   starter sites (site.json + pages/)
assets/base.css                base stylesheet for published sites
tests/unit/*.test.js           node:test
tests/e2e/*.test.js            Playwright _electron
tests/helpers/servers.js       local FTP and SFTP test servers
```

### The `window.siteApi` bridge (all methods return Promises)

Every task that adds a method adds it to `preload.js`, `ipc.js` and this table in `docs/site-format.md`. Names and shapes are fixed here so tasks agree:

| Method | Owner task |
| --- | --- |
| `createSite(parentDir, name, templateId) → {dir}` / `openSite(dir) → Site` / `recentSites() → [{dir, name}]` / `chooseFolder() → dir\|null` | 2, 9 |
| `listPages(dir) → [{slug, title}]` / `readPage(dir, slug) → Doc` / `writePage(dir, slug, doc)` / `addPage(dir, title) → {slug}` / `renamePage(dir, slug, title) → {slug}` / `deletePage(dir, slug)` | 2 |
| `readSettings(dir) → Settings` / `writeSettings(dir, settings)` | 2 |
| `listSavedSections(dir) → [{id, name}]` / `readSavedSection(dir, id) → Node` / `saveSection(dir, name, node) → {id}` / `deleteSavedSection(dir, id)` | 2 |
| `snapshot(dir, label) → {id}` / `listSnapshots(dir) → [{id, label, time}]` / `restoreSnapshot(dir, id)` / `backup(dir, outPath)` | 3 |
| `importMedia(dir, {name, bytes, width, height, mime}) → MediaItem` / `listMedia(dir) → [MediaItem]` / `deleteMedia(dir, file)` | 5 |
| `saveSecret(profileId, secret)` / `hasSecret(profileId) → bool` / `deleteSecret(profileId)` | 6 |
| `testConnection(dir, profileId) → {ok, message, remoteFileCount}` / `publish(dir, profileId, {confirmNonEmpty}) → PublishResult` + event `publish-progress {done, total, file}` | 7 |
| `buildSite(dir) → {pages, files}` / `startPreview(dir) → {url}` | 4, 8 |

Types:
- `Doc` = `{v: 1, seo?: {title, description, image}, settings?: {}, sections: [Node]}`; `Node` = `{type, id, props?, style?, children?, hidden?, name?}` (the engine's format).
- `Settings` (`site.json`) = `{v: 1, name, url, theme: {colors: {text, bg, surface, primary, accent}, fonts: {heading, body}, radius, buttonStyle}, nav: {header: [{label, href}], footer: [{label, href}]}, logo, favicon, seo: {title, description, image}, customCss, pages: [{slug, title}], publishProfiles: [{id, label, protocol: "ftp"|"ftps"|"sftp", host, port, user, remoteDir, siteUrl}]}`.
- `MediaItem` = `{file, width, height, bytes}` with `file` relative to the site folder (`media/photo-1.webp`).
- `PublishResult` = `{uploaded, deleted, unchanged, url}`.

---

### Task 0: Repository and app skeleton

**Files:** Create `package.json`, `src/main/main.js`, `src/main/preload.js`, `src/main/ipc.js`, `src/renderer/index.html`, `src/renderer/app.css`, `src/renderer/strings.js`, `LICENSE`, `README.md`, `docs/design.md`, `tests/e2e/launch.test.js`, `.gitignore` (`node_modules`, `dist-app/`, `out/`)

**Interfaces:** Produces `createWindow()` in `main.js`; `registerIpc(ipcMain)` in `ipc.js`; `window.siteApi` object in `preload.js` (empty except `version() → string`).

- [ ] **Step 1: The owner creates an empty private repository** named after the app (working name `offline-site-admin`) and adds it to the session. Clone it; all further tasks happen there.
- [ ] **Step 2: Write the failing e2e test** `tests/e2e/launch.test.js`: launch with `_electron.launch({ args: ["."] })`; assert the window title is `"offline-site-admin"`, `await page.evaluate(() => typeof window.require)` is `"undefined"`, and `await page.evaluate(() => window.siteApi.version())` equals `package.json` version.
- [ ] **Step 3: Run** `npm run test:e2e` → FAIL (no app).
- [ ] **Step 4: Implement** the window with `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, preload `src/main/preload.js`, and a CSP meta in `index.html`: `default-src 'self'; img-src 'self' data: blob: file:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-src 'self' blob:`. Scripts: `"test": "node --test tests/unit"`, `"test:e2e": "node --test tests/e2e"`, `"start": "electron ."`. Add MIT `LICENSE` and copy the spec to `docs/design.md`.
- [ ] **Step 5: Run** `npm run test:e2e` → PASS. **Commit** `"App skeleton with secure window and siteApi bridge"`.

### Task 1: Port the editing core

**Files:** Create `src/shared/editor-engine.js`, `src/shared/editor-inspector.js`, `src/shared/components.js`, `src/shared/load-shared.js`, `tests/unit/engine.test.js`, `tests/unit/components.test.js`

**Interfaces:**
- Consumes: Disom Baha `shared/editor-engine.js`, `shared/editor-inspector.js`, `shared/cms-components.js` (copy from `sukhentudu/disom-baha-storefront` at `main`).
- Produces: `window.SiteEditor = { createEngine, createInspector, getPath, setPath, find, walk, reId, clone, fitFrame, watchFrames, DEVICE_WIDTH }`; `window.SiteCMS = { COMPONENTS, STYLE_FIELDS, DEVICES, CHILD_TYPES, esc, rich, safeLink, safeImage, renderNode, renderPage, pageCss, flat, createNode, newId }`; `loadShared() → {SiteEditor, SiteCMS}` in `load-shared.js` (Node, same `new Function("window", src)` pattern as Disom Baha's `tests/node/editor-engine.test.js`).

- [ ] **Step 1: Copy** the three files and Disom Baha's `tests/node/editor-engine.test.js` as `tests/unit/engine.test.js` (converted to `node:test`). Rename globals `DisomEditor` → `SiteEditor`, `DisomCMS` → `SiteCMS`.
- [ ] **Step 2: Write the failing test** `tests/unit/components.test.js`:
  - `Object.keys(SiteCMS.COMPONENTS)` contains none of `product-grid, category-grid, featured-products, product-slider, collection-grid, blog-grid, newsletter, promo-banner, wp-block`.
  - It contains `hero, heading, text, image, image-text, button, features, testimonials, faq, cta, contact-form, video, spacer, columns, grid, custom-html`.
  - No component default contains `plant`, `Disom` or `index.html#shop` (case-insensitive, scanning `JSON.stringify(def.defaults)`).
  - `SiteCMS.renderNode(createNode("custom-html"), {})` with `props.html = "<p class=x>Hi</p>"` contains `<p class=x>Hi</p>` unchanged.
  - `testimonials` has no `from: "reviews"` option; `contact-form` has field `action` (form-service URL) and renders `<form method="post" action="…">`, or `mailto:` when `action` is empty and `email` is set.
- [ ] **Step 3: Run** `npm test` → components test FAILS.
- [ ] **Step 4: Implement:** remove the shop and WordPress sections and every reference to them (`needs`, `collectionsUsed`, `PRODUCT_TYPES`, `sanitizeWpHtml`); replace Disom Baha copy in defaults with neutral copy ("Your headline here", "Tell visitors what you do"); add `custom-html` (Advanced only: `advanced: true` on its definition; renders `props.html` raw, because the site owner writes it for their own site); change `contact-form` as tested.
- [ ] **Step 5: Run** `npm test` → PASS (engine and components). **Commit** `"Port editing core from Disom Baha without shop sections"`.

### Task 2: Site folders and pages

**Files:** Create `src/main/site-store.js`, `tests/unit/site-store.test.js`; modify `ipc.js`, `preload.js`

**Interfaces:**
- Produces (all `async`): `createSite(parentDir, name, templateId) → {dir}`, `openSite(dir) → {dir, settings, pages}`, `listPages(dir)`, `readPage(dir, slug) → Doc`, `writePage(dir, slug, doc)`, `addPage(dir, title) → {slug}`, `renamePage(dir, slug, title) → {slug}`, `deletePage(dir, slug)`, `readSettings(dir)`, `writeSettings(dir, settings)`, `listSavedSections(dir)`, `readSavedSection(dir, id)`, `saveSection(dir, name, node) → {id}` (stored as `sections/<id>.json` = `{id, name, node}`), `deleteSavedSection(dir, id)`, `slugify(title, taken: string[]) → string`, `writeFileAtomic(path, data)`, `resolveInside(dir, relPath) → absPath` (throws `Error("Path outside site folder")`).
- Folder layout exactly as in the spec: `site.json`, `pages/<slug>.json`, `sections/`, `media/`, `history/`, `dist/`.

- [ ] **Step 1: Write the failing tests:**
  - `createSite(tmp, "My Bakery", "blank")` creates `my-bakery/` with `site.json` (`name: "My Bakery"`, `pages: [{slug: "index", title: "Home"}]`) and `pages/index.json` (`{v: 1, sections: []}`); a second `createSite` with the same name makes `my-bakery-2/`.
  - `slugify("Our Story", [])` → `"our-story"`; `slugify("আমাদের গল্প", [])` → a non-empty string matching `/^[a-z0-9-]+$/` (fallback `page-<n>`); `slugify("About", ["about"])` → `"about-2"`; `"index"`, `"404"`, `"media"`, `"assets"` are reserved and get `-2`.
  - `resolveInside(dir, "../evil.json")` and `resolveInside(dir, "/etc/passwd")` throw `"Path outside site folder"`; `readPage(dir, "../../x")` rejects.
  - Atomic write: stub `fs.promises.rename` to throw once; after `writePage` rejects, `readPage` returns the previous document intact, and no `*.tmp` file remains.
  - `deletePage(dir, "index")` rejects with `"The home page can't be deleted"`.
  - `saveSection(dir, "Price table", node)` then `listSavedSections` returns `[{id, name: "Price table"}]`, and `readSavedSection` returns the node unchanged.
  - `openSite` on a folder without `site.json` rejects with `"This folder isn't a site made with this app"`.
- [ ] **Step 2: Run** `npm test` → FAIL.
- [ ] **Step 3: Implement.** `writeFileAtomic` writes `<file>.<random>.tmp`, calls `fsync`, then `rename`s; on error it removes the temp file and rethrows. `slugify` lowercases, transliterates nothing (ASCII letters, digits and dashes are kept, everything else becomes a dash), trims dashes, and falls back to `page-<n>`. Templates are copied from `templates/<id>/` (`blank` is built in). Register the IPC channels.
- [ ] **Step 4: Run** `npm test` → PASS. **Commit** `"Site folders, pages and safe atomic writes"`.

### Task 3: History and backups

**Files:** Create `src/main/history.js`, `tests/unit/history.test.js`; modify `ipc.js`, `preload.js`

**Interfaces:**
- Consumes: `resolveInside`, `writeFileAtomic` (Task 2).
- Produces: `snapshot(dir, label) → {id}` (copies `site.json`, `pages/`, `sections/` into `history/<id>/`, where `id` is an ISO time plus a counter), `listSnapshots(dir) → [{id, label, time}]` newest first, `restoreSnapshot(dir, id)` (first takes a snapshot labelled `"Before restore"`), `backup(dir, outPath)` (zip of the whole folder except `dist/` and `history/`). `KEEP_SNAPSHOTS = 100`.

- [ ] **Step 1: Write the failing tests:** a snapshot then `writePage` change then `restoreSnapshot` brings back the old page; restoring creates a `"Before restore"` snapshot; after 105 snapshots only 100 remain and the oldest are gone; the backup zip lists `site.json`, `pages/index.json` and media, has no `dist/` or `history/` entries, and does not contain the test password string saved through Task 6's `saveSecret` (add this check in Task 6 if Task 3 runs first).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** with `yazl`. **Step 4: Run** → PASS. **Step 5: Commit** `"Version history and zip backups"`.

### Task 4: Build the published site

**Files:** Create `src/main/build-site.js`, `src/shared/theme.js`, `assets/base.css`, `tests/unit/build-site.test.js`; modify `ipc.js`, `preload.js`

**Interfaces:**
- Consumes: `loadShared()` (Task 1); `readSettings`, `listPages`, `readPage` (Task 2).
- Produces: `buildSite(dir) → {pages: number, files: string[]}` writing to `<dir>/dist/` (emptied first); `window.SiteTheme.themeCss(theme) → string` in `src/shared/theme.js` (also returned by `loadShared()`) (CSS variables `--color-text`, `--color-bg`, `--color-surface`, `--color-primary`, `--color-accent`, `--font-heading`, `--font-body`, `--radius`).

- [ ] **Step 1: Write the failing tests** on a site with pages `index`, `about`, settings `url: "https://example.com"`:
  - `dist/index.html`, `dist/about/index.html`, `dist/404.html`, `dist/assets/base.css`, `dist/assets/site.css`, `dist/sitemap.xml`, `dist/robots.txt` exist.
  - `sitemap.xml` contains `<loc>https://example.com/</loc>` and `<loc>https://example.com/about/</loc>` and not `404`; `robots.txt` contains `Sitemap: https://example.com/sitemap.xml`. With no `url`, the sitemap and the robots `Sitemap:` line are skipped and the build still succeeds.
  - A section with `hidden: true` is absent from the HTML.
  - The page `<title>` is the page SEO title, or `"<page title> · <site name>"`; `<meta name="description">` falls back to the site SEO description; `og:image` is an absolute URL when `url` is set.
  - With `settings.logo` and `settings.favicon` set, the header shows the logo `<img>` with the site name as `alt`, `<link rel="icon">` points at the favicon, and both files are in `dist/media/`.
  - Header and footer nav links from `settings.nav` appear; a nav `href` of `"about"` becomes `/about/`.
  - `site.css` contains `themeCss` output, the per-page `pageCss`, and `settings.customCss` last.
  - Only media files referenced by any page or settings are copied to `dist/media/`.
  - Text with `<script>` typed into a `text` section appears escaped in the HTML.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Each page is an HTML shell (`<!doctype html>`, `lang="en"`, viewport meta, the two stylesheet links, header nav, `renderPage(doc, {})`, footer nav). Paths are root-relative (`/about/`), because sites publish to a domain root; a `basePath` setting is out of scope.
- [ ] **Step 4: Run** → PASS. **Commit** `"Build sites to static HTML with sitemap and robots"`.

### Task 5: Media library

**Files:** Create `src/main/media-store.js`, `src/renderer/media.js`, `tests/unit/media-store.test.js`, `tests/e2e/media.test.js`; modify `ipc.js`, `preload.js`

**Interfaces:**
- Produces: main `importMedia(dir, {name, bytes, width, height, mime}) → MediaItem`, `listMedia(dir)`, `deleteMedia(dir, file)` (rejects with `"This image is used on: <page titles>"` when referenced); renderer `prepareImage(file: File) → {bytes: Uint8Array, mime, width, height}` (port of Disom Baha `admin/media.js` `prepare()`, `MAX_EDGE = 2000`, quality `0.82`) and `pickImage(dir) → MediaItem|null` (dialog used by the inspector's image fields).

- [ ] **Step 1: Write the failing unit tests:** `importMedia` with name `"Photo 1 (copy).JPG"` saves `media/photo-1-copy.webp` when `mime` is `image/webp`; a second import of the same name saves `photo-1-copy-2.webp`; a name like `"../../x.png"` is saved inside `media/`; mime `application/pdf` rejects with `"Please choose a PNG, JPG or WebP image."`; deleting an image used on the home page rejects with `"This image is used on: Home"`.
- [ ] **Step 2: Write the failing e2e test:** drop a generated 6000 × 8000 JPEG into the media library; the saved item has `width ≤ 2000`, `height ≤ 2000`, `file` ends with `.webp`; dropping a `.heic` file shows the unsupported-format message and adds nothing.
- [ ] **Step 3: Run** both → FAIL. **Step 4: Implement.** **Step 5: Run** → PASS. **Commit** `"Media library with on-device WebP resizing"`.

### Task 6: Server passwords

**Files:** Create `src/main/secrets.js`, `tests/unit/secrets.test.js`; modify `ipc.js`, `preload.js`

**Interfaces:**
- Produces: `saveSecret(profileId, {password?, privateKey?, passphrase?})`, `getSecret(profileId) → object|null` (main process only, **not exposed on `siteApi`**), `hasSecret(profileId) → bool`, `deleteSecret(profileId)`. Storage: `app.getPath("userData")/secrets.json` holding `safeStorage.encryptString` output in base64, keyed by profile id. When `safeStorage.isEncryptionAvailable()` is false (some Linux setups), refuse to save and return the message `"Your computer has no secure password storage. Enter the password each time you publish."`; publish then asks for it each time and keeps it only in memory.

- [ ] **Step 1: Write the failing tests** (with `safeStorage` stubbed by a reversible fake): save, then `hasSecret` true and `getSecret` round-trips; the file on disk does not contain the plain password; after creating a site, saving a secret and running `backup`, neither the site folder nor the zip contains the password string; `deleteSecret` removes it; with encryption unavailable, `saveSecret` rejects with the exact message above.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS. **Commit** `"Server passwords in OS secure storage"`.

### Task 7: Publishing

**Files:** Create `src/main/publish/manifest.js`, `src/main/publish/transports.js`, `src/main/publish/publish.js`, `tests/helpers/servers.js`, `tests/unit/manifest.test.js`, `tests/unit/publish.test.js`; modify `ipc.js`, `preload.js`

**Interfaces:**
- Consumes: `buildSite` (Task 4), `readSettings` (Task 2), `getSecret` (Task 6).
- Produces:
  - `hashDir(distDir) → {[relPath]: sha256hex}`; `diff(local, previous) → {upload: string[], remove: string[], unchanged: string[]}`, where `remove` holds only paths present in `previous` and absent from `local`.
  - `openTransport(profile, secret) → Transport` with `Transport = {list(remoteDir) → string[] (recursive relative paths), put(localPath, remotePath), mkdirp(remoteDir), remove(remotePath), close()}`; `protocol` `"ftp"` (`basic-ftp`, plain), `"ftps"` (`basic-ftp`, explicit TLS), `"sftp"` (`ssh2-sftp-client`, password or key).
  - `testConnection(dir, profileId) → {ok, message, remoteFileCount}`.
  - `publish(dir, profileId, {confirmNonEmpty, onProgress}) → PublishResult`. The manifest of the last successful publish is stored at `app.getPath("userData")/manifests/<sha256(dir)>-<profileId>.json`.
  - Errors map to plain messages: authentication → `"The server refused the username or password."`; host not found or timeout → `"Couldn't reach <host>. Check the address and your internet connection."`; permission denied → `"The server didn't allow writing to <remoteDir>."`.

- [ ] **Step 1: Write the failing tests** with `tests/helpers/servers.js` starting an `ftp-srv` server and an `ssh2` SFTP server on random localhost ports, each rooted at a temp folder. Run every case for both FTP and SFTP:
  - First publish to an empty folder uploads every `dist/` file; `PublishResult.uploaded` equals the file count.
  - Changing one page and publishing again uploads only `index.html` (plus `site.css` if CSS changed) and reports the rest `unchanged`.
  - Deleting page `about` and publishing removes `about/index.html` from the server.
  - A file `client-report.pdf` already in the server folder before the first publish is still there after three publishes, including one that deletes a page.
  - First publish into a folder containing that file without `confirmNonEmpty` rejects with `{code: "NON_EMPTY", remoteFileCount: 1}`; with `confirmNonEmpty: true` it proceeds.
  - Interrupted upload: make the transport's `put` throw on the 3rd file; `publish` rejects, the stored manifest is unchanged, and nothing was removed from the server; publishing again completes and the server matches `dist/`.
  - Wrong password → rejects with `"The server refused the username or password."`.
  - `onProgress` is called with increasing `done` and a constant `total`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `publish` in this order: build → hash → load the previous manifest → if there's no manifest, `list` the remote folder and enforce `NON_EMPTY` → upload `upload` paths (`mkdirp` as needed, `index.html` files last so pages never point at missing assets) → remove `remove` paths → write the new manifest atomically → return. Removal happens only after every upload has succeeded.
- [ ] **Step 4: Run** → PASS. **Commit** `"Publish by FTP, FTPS and SFTP, uploading only changes"`.

### Task 8: Preview in the browser

**Files:** Create `src/main/preview.js`, `tests/unit/preview.test.js`; modify `ipc.js`, `preload.js`

**Interfaces:** Consumes `buildSite` (Task 4). Produces `startPreview(dir) → {url}`: builds the site, serves `dist/` from `http.createServer` bound to `127.0.0.1` on a free port (one server per open site, reused), and opens `url` with `shell.openExternal`.

- [ ] **Step 1: Write the failing tests:** `GET /` → 200 with the home HTML; `GET /about/` → the about page; `GET /missing` → 404 with `404.html`'s body; `GET /../site.json` and `GET /%2e%2e/site.json` → 404; the server's `address().address` is `"127.0.0.1"`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS. **Commit** `"Local preview server"`.

### Task 9: Start screen and templates

**Files:** Create `src/renderer/start.js`, `templates/business/`, `templates/portfolio/`, `templates/cafe/`, `templates/personal/` (each `site.json`, `pages/*.json`, `template.json` = `{id, name, description}`), `tests/e2e/start.test.js`; modify `src/renderer/index.html`, `strings.js`

**Interfaces:** Consumes `createSite`, `openSite`, `recentSites`, `chooseFolder`. Produces `showStart()` and the event `site-opened {dir}` that Task 10's editor listens for. Recent sites are stored in `userData/recent.json` (max 10, missing folders dropped).

- [ ] **Step 1: Write the failing e2e test:** the start screen shows "New site", "Open site" and five template cards (Blank plus the four); creating "Test Café" from the café template opens the editor with that template's pages listed; relaunching the app lists "Test Café" under recent sites; opening a deleted recent site shows `"That folder is no longer there."` and removes it from the list.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Templates use only Task 1 sections, neutral copy and no external images (photos are left empty, so they use the image placeholder).
- [ ] **Step 4: Run** → PASS. **Commit** `"Start screen with four starter templates"`.

### Task 10: Editor workspace

**Files:** Create `src/renderer/editor.js`, `src/renderer/canvas.html`, `tests/e2e/editor.test.js`; modify `index.html`, `app.css`, `strings.js`

**Interfaces:** Consumes `SiteEditor.createEngine`, `SiteEditor.createInspector`, `SiteCMS` (Task 1); `SiteTheme.themeCss` (Task 4); `listSavedSections`, `readSavedSection`, `saveSection`, `deleteSavedSection`, `listPages`, `readPage`, `writePage`, `addPage`, `renamePage`, `deletePage`, `snapshot` (Tasks 2, 3); `pickImage` (Task 5). Produces `openEditor(dir)`; the engine's `save` callback calls `writePage`; a snapshot labelled `"Autosave"` is taken at most every 10 minutes while editing, and one labelled `"Before publish"` in Task 12. The Simple/Advanced mode is stored in `userData/prefs.json` as `mode: "simple"|"advanced"`.

- [ ] **Step 1: Write the failing e2e tests:**
  - Add a Heading section from the library; it appears on the canvas; editing its text in the inspector updates the canvas; after 3 s, `pages/index.json` on disk contains the new text.
  - Undo removes the edit; Redo brings it back (buttons and Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z).
  - Move up/down, duplicate, hide and delete work on a section.
  - The device buttons set the canvas width to 1280, 820 and 390.
  - In Simple mode, the library shows no `custom-html` and the inspector hides per-device style fields and the layers panel; in Advanced mode, both are shown.
  - Add page "Our Story" → page `our-story` is listed; rename it; delete it, with a confirm dialog; the home page has no delete button.
  - Advanced mode: "Save as reusable section" on a selected section asks for a name; the saved section appears under "Saved" in the library, and inserting it adds a copy with new ids (`SiteEditor.reId`); deleting it from "Saved" doesn't change pages that already use a copy.
  - Closing the window with unsaved changes saves them first (no "lose changes" path).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The canvas is a sandboxed same-origin iframe (`canvas.html`) that renders with `SiteCMS.renderPage(doc, {editable: true})`, loads `assets/base.css` plus the theme CSS, and posts clicks back for selection. Use Disom Baha's `admin/builder.js` and `admin/builder-wp.js` as the layout reference, not as code to copy.
- [ ] **Step 4: Run** → PASS. **Commit** `"Visual editor workspace with Simple and Advanced modes"`.

### Task 11: Site settings and page SEO

**Files:** Create `src/renderer/settings.js`, `tests/e2e/settings.test.js`; modify `editor.js`, `strings.js`

**Interfaces:** Consumes `readSettings`, `writeSettings`, `pickImage`, `SiteTheme.themeCss` (Task 4). Produces `openSettings(dir)` (tabs: Site, Theme, Navigation, SEO, Custom CSS (Advanced only)) and a page SEO panel in the editor (title, description, share image) writing `doc.seo`.

- [ ] **Step 1: Write the failing e2e tests:** changing the primary colour updates the canvas immediately and is saved in `site.json`; adding a header nav link "About" → `about` shows in the built `index.html` header as `/about/`; setting the site URL to `example.com` (no scheme) saves `https://example.com`; a page SEO title appears as the built page `<title>`; Custom CSS is hidden in Simple mode, and in Advanced mode its CSS ends up last in `dist/assets/site.css`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS. **Commit** `"Site settings, theme, navigation and SEO"`.

### Task 12: History and Publish screens, end to end

**Files:** Create `src/renderer/history.js`, `src/renderer/publish.js`, `tests/e2e/publish.test.js`; modify `editor.js`, `strings.js`

**Interfaces:** Consumes `listSnapshots`, `restoreSnapshot`, `backup` (Task 3); `saveSecret`, `hasSecret`, `deleteSecret` (Task 6); `testConnection`, `publish`, the `publish-progress` event (Task 7); `startPreview` (Task 8); `tests/helpers/servers.js` (Task 7). Produces `openHistory(dir)` and `openPublish(dir)`.

- [ ] **Step 1: Write the failing e2e test** against the local FTP and SFTP test servers: create a site from a template → edit the home heading → Preview opens a `http://127.0.0.1:` URL (assert the `shell.openExternal` call through a test hook) → add a server profile (password saved through `saveSecret`; `site.json` holds no password) → Test connection shows "Connected" → Publish shows progress and then `"Published <n> files to <siteUrl>"` → the server folder matches `dist/` → edit again → Publish reports 1–2 files uploaded → History lists a `"Before publish"` snapshot and Restore brings back the old heading → Backup saves a zip where the user chose. A publish into a non-empty folder shows a confirm dialog naming the file count, and Cancel uploads nothing.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**, taking a `"Before publish"` snapshot at the start of each publish. **Step 4: Run** → PASS. **Commit** `"History and publish screens"`.

### Task 13: Installers, release workflow and docs

**Files:** Create `electron-builder.yml`, `.github/workflows/test.yml`, `.github/workflows/release.yml`, `docs/site-format.md`; modify `README.md`

**Interfaces:** Consumes the whole app. Produces installers: Windows NSIS `.exe`, macOS `.dmg` (x64 and arm64), Linux `.AppImage` and `.deb`, all unsigned for now.

- [ ] **Step 1:** `test.yml` runs `npm ci`, `npm test` and `npm run test:e2e` (Linux, under `xvfb-run`) on every push and pull request.
- [ ] **Step 2:** `release.yml` builds the three platforms on a `v*` tag and uploads to that tag's GitHub Release.
- [ ] **Step 3:** `docs/site-format.md` documents the folder layout, `site.json`, the page `Doc` format and the `siteApi` table, so other tools can read sites. README: what the app is, download links, the unsigned-app install steps for Windows ("More info → Run anyway") and macOS (right-click → Open), how to build, and the MIT licence.
- [ ] **Step 4: Verify** `npx electron-builder --linux AppImage` produces `dist-app/*.AppImage`, and that it launches and shows the start screen (`xvfb-run` plus the launch e2e test pointed at the packaged binary).
- [ ] **Step 5: Commit** `"Installers, CI and site format docs"`.
