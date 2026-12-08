# 5. No data collection

Date: 2026-12-08 · Status: accepted

## Context

Cronbird sees private work data: messages, tickets, code review. The maintainers do
not want to hold any of it, and users should not have to trust them with it.

## Decision

- No server, no account system, no telemetry, no analytics, no crash reporting, not
  even opt-in.
- All user data stays on the user's machine; secrets stay in the OS keychain.
- The only request Cronbird makes on its own is the update check against GitHub
  Releases, which the user can turn off.

## Consequences

- Bugs are found through user reports, not dashboards. Good logs the user can read and
  choose to attach matter more.
- Any change that adds a network request needs a new ADR.
