# DISOM BAHA — Development Rules

These rules apply to every human and AI contributor.

## 1. Protect existing functionality

- Inspect before editing. Do not rebuild the storefront or admin panel from scratch.
- Preserve current URL paths, relative asset paths and GitHub Pages project/custom-domain behavior.
- Make the smallest change that safely meets the task.
- Do not remove or replace working features without explicit approval.
- Do not perform unrelated formatting, dependency upgrades or refactoring in a feature task.
- Check mobile and desktop layouts for UI changes.

## 2. Git discipline

- Check `git status`, current branch and recent commits before editing.
- Never overwrite, discard, reset or clean uncommitted user work.
- Work on task-specific branches, not directly on `main`.
- Do not force-push, amend shared commits or rewrite branch history without explicit approval.
- Do not allow Claude Code and Codex to edit the same working tree/branch concurrently.
- Review diffs and run relevant checks before opening or merging a pull request.

## 3. Secrets and public repository safety

- Treat this repository as public unless its visibility is deliberately changed and verified.
- Never commit passwords, access tokens, private keys, Supabase service-role/secret keys, Razorpay secrets, Gmail app passwords, Google OAuth client secrets or webhook secrets.
- Client-side Supabase publishable/anon keys may be exposed by design, but only when database policies and server-side authorization are correctly configured.
- Do not assume a key is safe solely because it is labelled publishable. Verify its intended role and restrictions.
- If a secret is found in the current tree or Git history: stop, do not repeat it in chat or logs, notify the owner, and recommend revocation/rotation. Deleting the line in a later commit does not remove historical exposure.
- Never paste credentials into AI prompts, issue comments, pull requests or documentation.

## 4. Customer, order and business data

- Do not use real customer information in sample data, tests, screenshots or logs.
- Do not expose order addresses, phone numbers, payment information or private admin notes.
- Do not weaken admin checks or Row Level Security (RLS) policies to make a feature work.
- Do not change production data or run destructive SQL without explicit authorization.

## 5. Supabase and payment changes

- Review the relevant tables, functions, grants, policies and Edge Function code before making backend changes.
- Keep privileged operations server-side.
- Validate payment provider signatures server-side; never trust a browser success message alone.
- Recalculate prices and validate inventory on the server/database side.
- Use test-mode credentials and test flows for payment development.
- Add a new migration for an applied schema change; document the execution order and rollback/recovery considerations.
- Never claim a payment, refund or order workflow is production-ready without an end-to-end test.

## 6. Frontend and accessibility

- Preserve the brand's existing visual system unless the task requests a change.
- Keep interactions usable on mobile, keyboard accessible and understandable.
- Provide loading, empty, success and error states where relevant.
- Avoid breaking navigation, SEO metadata, canonical URLs, breadcrumbs or existing responsive behavior.
- Use existing assets and patterns before adding dependencies.

## 7. Testing and reporting

- Identify the relevant test/check commands before running them; do not invent scripts.
- Run the narrowest useful checks, then broader checks when practical.
- Report exact checks performed and their results.
- Explicitly identify untested behavior and assumptions.
- Update `PROJECT_STATUS.md` and `CHANGELOG.md` for meaningful changes.
- Do not deploy or merge without the required review and authorization.

## 8. Production deployment

- A push to `main` triggers GitHub Pages deployment.
- Treat every merge to `main` as potentially production-impacting.
- Check workflow results after deployment.
- Do not change custom-domain settings, DNS, GitHub Pages configuration or production environment secrets without authorization.
