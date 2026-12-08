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
