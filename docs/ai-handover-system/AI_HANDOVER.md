# DISOM BAHA — AI Developer Handover

This repository is maintained with more than one AI coding assistant (Claude Code and ChatGPT Codex). This document is the shared handover point. GitHub is the source of truth for committed code.

## Start every session with this sequence

1. Read `PROJECT_STATUS.md`.
2. Read `DEVELOPMENT_RULES.md`.
3. Read the latest entries in `CHANGELOG.md`.
4. Inspect the active Git branch and working tree.
5. Review the latest commits and open pull requests relevant to the task.
6. Inspect the exact files and database objects related to the task.
7. State the planned files and behavior changes before editing.

Do not rely on previous chat history as the authoritative record of project state.

## Project facts

- Repository: `sukhentudu/disom-baha-storefront`
- Default branch: `main`
- Storefront stack: static HTML, CSS and JavaScript.
- Hosting/deployment: GitHub Pages via `.github/workflows/pages.yml`.
- Health checks: `.github/workflows/uptime.yml`.
- Data/backend services: Supabase.
- Server-side shop/payment integration: `supabase/functions/shop/`.
- Admin UI: `admin/`.
- Main configuration file: `site-config.js`.
- No root `package.json` was present at the 2026-11-29 audit.

Do not introduce a framework, package manager, build system or deployment platform without a justified proposal and explicit approval.

## Handover protocol between Claude Code and Codex

### Before handing off

The current developer must:

1. Stop editing and inspect `git status`.
2. Preserve all user changes. Never use destructive reset/clean commands to make the tree look tidy.
3. Run the relevant checks that are available and record their exact commands/results.
4. Update `PROJECT_STATUS.md` and `CHANGELOG.md` if the task changed project behavior or architecture.
5. Commit and push finished work to a task-specific branch. Do not push unfinished or unreviewed work to `main`.
6. In the handover message, include:
   - branch name and latest commit SHA;
   - task goal and current status;
   - files changed;
   - checks run and results;
   - unfinished items and known risks;
   - any database migration or manual dashboard step required.

If work is uncommitted, hand over the local working folder to the next tool and clearly state that the code is not yet on GitHub. Do not tell the next tool that it can see uncommitted local files in a separate cloud workspace.

### When taking over

The next developer must fetch the latest repository state, verify the branch and commit SHA, read this document and the status/changelog, then inspect the diff before continuing.

### Branch and merge policy

- `main` is the protected/release-intended branch. Treat it as production-sensitive.
- Use one task-specific branch per independent change, for example `claude/product-filters` or `codex/product-filters-review`.
- Only one AI assistant should write to a given working branch at a time.
- Codex review-only work should not modify files.
- Use pull requests for feature changes and review the diff before merge.
- Never merge a feature branch just because it exists. Check its base, commits, conflicts, tests and deployment impact.
- Do not force-push or rewrite shared branch history without explicit approval.

## Build, test and deployment notes

- GitHub Pages deployment uploads the repository root; see `.github/workflows/pages.yml`.
- A push to `main` triggers the Pages deployment workflow.
- The uptime workflow checks the published site and Supabase endpoint on a schedule.
- There is no root `package.json`; do not assume `npm install`, `npm run build` or `npm test` exists.
- The Supabase Edge Function includes `handler_test.ts`. Inspect its imports and the repository's documented runtime before deciding how to run it.
- Before merging, perform task-appropriate checks and describe any checks that could not be run.

## Database and external service changes

- Read `supabase/schema.sql` and relevant upgrade scripts before touching database behavior.
- Prefer a new, clearly named, repeatable migration file for schema changes; do not silently edit an already-applied migration.
- State whether a change requires manual execution in the Supabase SQL Editor or dashboard.
- Keep service-role keys, Razorpay secrets, Gmail app passwords, Google OAuth secrets and webhook secrets in the appropriate server-side secret manager, never in Git.
- Never expose customer or order data in logs, screenshots, test fixtures or documentation.
- Do not modify production data or execute migrations against production without explicit authorization.

## What to include in every completion report

- Summary of behavior changed.
- Files changed.
- Tests/checks performed, with exact results.
- Deployment impact.
- Database migration/manual configuration requirements.
- Security/privacy considerations.
- Remaining risks or follow-up work.
