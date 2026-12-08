# 8. In-app scheduler with catch-up; secrets through Electron safeStorage

Date: 2026-12-08 · Status: accepted

## Context

Automations run on cron schedules on three operating systems. Per-OS schedulers
(launchd, Task Scheduler, systemd timers) would mean three installers, three
ways to fail and a second process with access to the user's data. Secrets (API
keys, integration tokens, OAuth tokens) need OS-level protection on all three
platforms. The maintained cross-platform keychain module for Node (keytar) is
archived and native.

## Decision

- Schedules run inside the app. Closing the window keeps Cronbird in the tray /
  menu bar; an option starts it at login (hidden).
- The scheduler ticks every 30 seconds, on wake from sleep and on screen unlock,
  and whenever automation files change. For each automation it compares the
  latest due time with the last one it handled (stored in SQLite):
  - due within the last minute: a regular run;
  - older but inside the automation's `catchUpMinutes`: one catch-up run, however
    many due times were missed;
  - older still: skipped.
- A newly created, edited or re-enabled automation starts counting from now, so
  saving never triggers a catch-up. Pausing all schedules skips due times without
  catching them up later. A due time that arrives while the previous run is still
  going is skipped.
- Secrets are encrypted with Electron `safeStorage` (Keychain on macOS, DPAPI on
  Windows, libsecret/kwallet on Linux) and kept in `secrets.json` (mode 0600) in
  the data folder. If Linux has no keyring (`basic_text` backend), Cronbird refuses
  to store secrets instead of keeping them in the clear.
- Runs and actions interrupted by a crash or forced quit are marked failed /
  `unknown` on the next start; an interrupted action is never resumed.

## Consequences

- Nothing runs while the app is not running. Catch-up covers sleep and short
  absences; a future ADR can add a small OS agent if people need runs while the
  app is closed.
- No native modules for secrets; behaviour follows Chromium's own cookie
  encryption on each platform.
