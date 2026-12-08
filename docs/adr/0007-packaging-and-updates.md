# 7. Packaging with electron-builder, updates from GitHub Releases

Date: 2026-12-08 · Status: accepted

## Context

Cronbird ships for macOS, Windows and Linux (ADR 0002) and checks for updates
against GitHub Releases, its only request of its own (ADR 0005). Signing costs
money and needs accounts the project may not have on day one. The app also needs
a place in the OS: a tray or menu-bar icon for "something is waiting", and a
window for reading and approving.

## Decision

- **electron-builder** packages the app (`apps/desktop/electron-builder.yml`).
  It produces every target from one config and writes the update metadata that
  electron-updater reads.
- Only `out/` (the electron-vite bundle) and `package.json` go into `app.asar`;
  no `node_modules`. A CI job packages the app on every push and fails if
  `node_modules` appears in the archive.
- **Targets:** macOS DMG and zip for Apple silicon and Intel (the zip is what the
  updater downloads); one Windows NSIS installer with x64 and Arm64, installed per
  user without admin rights; Linux AppImage and deb for x64. AppImage is the
  Linux target that updates itself.
- **App id** `dev.cronbird.app`.
- **Updates:** electron-updater with the GitHub provider. Tags `v*` build all
  platforms and upload to a **draft** release; a maintainer publishes it.
  Only published releases are offered as updates. The version comes from the tag.
- **Signing is optional and comes from secrets.** With them, macOS builds are
  signed with a Developer ID, use the hardened runtime and are notarized; Windows
  builds are signed with a certificate or Azure Trusted Signing. Without them the
  workflow builds unsigned and says so in the log. The only entitlement is
  `com.apple.security.cs.allow-jit`, which V8 needs.
- **Dock and menu bar:** Cronbird keeps its Dock icon (no `LSUIElement`) and also
  has a tray / menu-bar icon. The window is where approvals happen; it should be
  reachable with Cmd-Tab and the Dock like any app, and behave the same on all
  three platforms. The tray icon shows that something is waiting and opens the
  window. A setting to hide the Dock icon while the window is closed can come
  later (`app.dock.hide()` at run time, not a build-time flag).
- Tray images live in `apps/desktop/resources/tray` and are copied to
  `<resources>/tray`: `trayTemplate.png` / `@2x` are macOS template images
  (black on transparent, tinted by the OS), `tray.png` / `@2x` are colored for
  Windows and Linux.
- Each release gets a CycloneDX SBOM (`pnpm sbom`) and its notes from the
  matching `CHANGELOG.md` section. No changesets.

## Consequences

- Unsigned builds work but show OS warnings, and Gatekeeper blocks them on first
  open; they are for testing until signing secrets exist
  ([launch checklist](../launch-checklist.md)).
- The Windows installer contains both architectures, so it is larger than a
  single-architecture one.
- Users of the deb package do not get automatic updates; they download new
  releases or use the AppImage.
- Moving to another update host would need a new ADR (ADR 0005).
