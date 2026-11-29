# Changelog

This changelog records meaningful project and development-process changes. Add newest entries first. Do not invent historical entries from commit titles alone; link to the relevant pull request or commit where available.

## 2026-11-29

### AI agent instructions
- Added `AGENTS.md`: project facts, file map, safety rules, testing and deployment for any AI coding agent, plus `CLAUDE.md` and `GEMINI.md` pointing to it.

### Development workflow
- Added shared AI handover documentation for Claude Code and ChatGPT Codex.
- Added an initial project status based on the repository's README, admin setup guide, source tree, Supabase schema/configuration and GitHub Actions workflows.
- Added collaboration rules for task branches, handovers, review and production-sensitive changes.

### Audit notes
- Confirmed the repository default branch is `main`.
- Confirmed GitHub Pages deployment workflow at `.github/workflows/pages.yml`.
- Confirmed scheduled uptime workflow at `.github/workflows/uptime.yml`.
- Confirmed no root `package.json` exists.
- Confirmed repository visibility was Public at the time of the audit.
