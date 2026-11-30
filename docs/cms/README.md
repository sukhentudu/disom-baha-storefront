# Disom Baha CMS — technical reference

The CMS extends the existing Supabase backend. Products, orders, customers, stock, `site_settings`, `hero_slides` and `homepage_versions` are untouched; the CMS references them and never copies them.

Status: **Phase 2, increment 1 (database core)** — tables, publishing functions and public reads. The admin screens, builder and storefront renderer come in later phases.

## Content model

Every page and every global (header, footer, theme, site) has two copies:

| Copy | Who can read it | Who can change it |
|---|---|---|
| `draft` | Admins only | Admins, directly (REST) — checked by `cms_validate_doc` on every save |
| `published` | Everyone, through the public functions | Only `cms_publish_*`, `cms_unpublish_page`, `cms_archive_page`, `cms_restore_*` |

A page document:

```json
{
  "v": 1,
  "title": "About us",
  "seo": { "title": "About Disom Baha", "description": "…", "og_image": "https://…" },
  "sections": [
    {
      "type": "heading", "id": "h1", "v": 1,
      "props": { "text": "Bring nature home", "level": 1 },
      "style": { "desktop": { "paddingTop": "lg" }, "mobile": { "paddingTop": "sm" } },
      "children": []
    },
    { "type": "ref", "id": "slot1", "ref": "<reusable section id>" }
  ]
}
```

Rules enforced by the database (`cms_validate_doc`, `cms_check_node`, `cms_check_values`):

- `type`: lowercase name, e.g. `product-grid`; which types exist is defined by the component registry (later phase).
- `id`: unique among top-level sections; letters, digits, `-`, `_`.
- `props`: any JSON; values under keys ending in `href`, `url`, `link`, `src` or `image` must be safe links (`https://`, `/path`, `#anchor`, `page.html`, `assets/…`, `mailto:`, `tel:`). Text containing `<script>`, `<iframe>`, `<style>` or `javascript:` is refused everywhere.
- `style`: per device (`desktop`, `tablet`, `mobile`), plain values only (letters, digits, `# % . , ( ) / + -`); `url(`, `var(`, `expression(` and anything that could break out of a CSS value are refused.
- Nesting up to 8 levels, 100 children per node, 200 sections per page, 600 KB per page.
- Page addresses (`slug`): lowercase words joined by `-`, up to 4 levels with `/`. Reserved first words: the site's own folders and files and other content types (`admin`, `assets`, `product`, `journal`, `collections`, `categories`, `plants`, …).

## Publishing

`cms_publish_page(id, note)` in one transaction:

1. checks the caller is an admin, the page is not archived, and the draft is valid;
2. replaces each top-level `{"type":"ref"}` with the reusable section's content (so the live page never changes behind the admin's back — editing a reusable section reaches a page at its next publish);
3. stores the result as the next numbered row in `cms_versions`;
4. swaps the live copy, records the publish in `cms_audit_log`;
5. if the address changed, adds a 301 redirect from the old address.

If any step fails, nothing changes and the previous version stays live.

`cms_restore_page_version(id, version, publish)` copies an earlier version into the draft, and publishes it when `publish` is true. Globals work the same way with `cms_publish_global` / `cms_restore_global_version`.

## Public API

Callable with the public (anon) key, published content only:

| Call | Returns |
|---|---|
| `rpc/cms_get_page` `{"p_slug":"about"}` | `{slug, title, template, version, published_at, doc}` or `null` |
| `rpc/cms_list_published` | `slug, title, version, published_at, seo` per published page |
| `rpc/cms_get_globals` | `{header: {version, published_at, doc}, …}` for published globals |
| `cms_redirects?select=*` | `from_path, to_path, code` |

Drafts, versions and the audit log are not reachable without an admin login.

## Catalogue (categories, collections, photos)

| Table / function | Visitors | Notes |
| --- | --- | --- |
| `categories` | visible ones | Nested via `parent_id` (no cycles, max 5 levels). Products reference categories by slug in `products.categories`. |
| `collections` | visible ones | `rule` null = hand-picked (`collection_products`, ordered by `position`); or `{"type":"category"|"tag","value":"…"}`, `{"type":"featured"}`, `{"type":"new","days":30}`, `{"type":"max_price","value":500}`. |
| `rpc/collection_product_ids` `{"p_slug":"…"}` | yes | Product ids in display order; only products on sale. |
| `product_images` | photos of products on sale | `products.image` stays the main photo. |
| `products.status` | — | `draft` / `active` / `archived`; kept in sync with `is_active` (on sale) both ways. |

## Testing

```bash
PGHOST=/tmp/pgsock PGPORT=55432 PGUSER=postgres supabase/tests/run-local.sh
```

Runs on a throwaway local Postgres 16+ (never the real project): loads small stand-ins for Supabase's auth (`supabase/tests/supabase-stubs.sql`), the admin parts of `schema.sql`, the CMS migration twice, then `supabase/tests/cms_core_test.sql` (50 checks).
