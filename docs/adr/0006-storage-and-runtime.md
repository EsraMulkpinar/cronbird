# 6. SQLite through node:sqlite, automations as Markdown files, Node 24

Date: 2026-12-08 · Status: accepted

## Context

Cronbird needs durable local state (runs, inbox, actions, audit log, settings) and a
format for automation definitions that people can read, diff and share. Native
Node modules (better-sqlite3) must be rebuilt for each Electron version and each
platform, which complicates a three-platform release.

Electron 45 ships Node 24.22, where `node:sqlite` works without a flag.

## Decision

- Runtime state lives in one SQLite file in the user data directory, opened with
  the built-in `node:sqlite` module. No native dependency. Migrations are an
  ordered list in `packages/store/src/migrations.ts`; `PRAGMA user_version`
  records how many ran. Released migrations are never edited.
- Automation definitions are Markdown files with YAML front matter, one per
  automation, in the user's automations folder (the file name is the id). They
  are validated with a strict schema: unknown keys are errors, YAML aliases are
  refused.
- Development and CI use Node 24 (`.nvmrc`), the same major version as Electron's.
- Workspace packages (`core`, `store`, `gateway`, `runners`, `templates`) export
  their TypeScript sources. They have no build step of their own: Vitest runs them
  directly and electron-vite bundles them into the app. The packaged app contains
  no `node_modules`.
- Electron 45 downloads its binary on first use rather than in a postinstall
  script. CI runs `install-electron` explicitly before anything that starts
  Electron.

## Consequences

- One fewer native module to build, sign and keep compatible.
- `node:sqlite` is still marked experimental in Node 24; its API is small and
  wrapped in one class (`Store`), so a switch would be contained.
- Users can keep their automations in git and edit them in any editor; the app
  watches the folder.
