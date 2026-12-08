# Changelog

All notable changes to Cronbird are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

When you cut a release, rename "Unreleased" to `[x.y.z] - YYYY-MM-DD` and start a
new empty "Unreleased" section. The release workflow copies that section into the
GitHub release notes.

## [Unreleased]

### Added

- Domain model and pure logic in `packages/core`: automations, inbox items,
  "seen until it changes", the approval state machine, schedules with catch-up,
  tool classification and link checks.
- Automation files: Markdown with YAML front matter, validated with a strict schema.
- Local storage in one SQLite file through `node:sqlite` (`packages/store`).
- Typed IPC contract between the main process and the window.
- Five built-in templates: review comments waiting on my pull requests, issues
  assigned to me, unanswered mentions with a reply draft, broken CI or merge
  conflicts on my pull requests, and a morning summary.
- Packaging for macOS (DMG and zip, Apple silicon and Intel), Windows (installer,
  x64 and Arm) and Linux (AppImage and deb), with optional signing and
  notarization, update metadata for GitHub Releases, a CycloneDX SBOM per release
  and a Homebrew cask template.
- Documentation: architecture, automation authoring, providers, threat model,
  launch checklist and architecture decision records.
- Desktop app: inbox, approval screen, automations, editor, run history,
  integrations with tool review, settings and onboarding, in English and Turkish,
  with light and dark mode.
- Local MCP gateway: runs see only read tools; write tools run only after your
  approval, after a fresh precondition read, and never retry an unknown outcome.
- Providers: your own `claude` and `codex` CLIs (with a sign-in check) and an
  OpenAI API key kept in the OS keychain.
- Remote MCP servers with OAuth sign-in or keychain-held headers.
- Hand-off of an inbox item to a coding agent (T3 Code, Claude Code, or copy).
- Launch at login on macOS, Windows and Linux; the tray menu and notifications
  follow the language setting.

### Security

- Electron fuses: no run-as-node, no `NODE_OPTIONS` or inspect flags, asar
  integrity checked.
- Secret scanning of the git history in CI.
- Log files readable only by you.
