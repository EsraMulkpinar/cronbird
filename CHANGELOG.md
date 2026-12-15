# Changelog

All notable changes to Cronbird are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

When you cut a release, rename "Unreleased" to `[x.y.z] - YYYY-MM-DD` and start a
new empty "Unreleased" section. The release workflow copies that section into the
GitHub release notes.

## [Unreleased]

## [0.2.0] - 2026-12-15

### Added

- ClickUp in the app catalog (one-click sign-in).
- Slack in the app catalog. It signs in with an internal Slack app you create
  once; the setup panel shows the redirect URL and scopes to paste, with copy
  buttons ([setup](docs/integrations/slack.md)). The Slack templates can now be
  connected from the catalog.
- Apps whose vendor checks the exact redirect URL sign in on a fixed
  `localhost` port, and say so plainly if another program holds it (ADR 17).
- "Connected in Claude Code" on the Apps screen: when Claude Code is your AI,
  apps you already connected in Claude Code (remote servers and claude.ai
  connectors, Slack included) are one switch. Cronbird uses them through Claude
  Code with its sign-in and never reads, stores or forwards those credentials.
  Runs may call only tools whose names read as reads; changes are proposed for
  approval and, once approved, Claude Code makes exactly that one call, checked
  by a hook before it runs and in Claude Code's output after (ADR 18). A catalog
  app connected in Claude Code offers this before its own setup.

### Changed

- New look: warm paper background, Instrument Sans, one green accent, light and
  dark ([design](docs/design.md), ADR 19).
- The inbox is a to-do list: Today, Tomorrow and Done. Items open in place, and
  each can be finished, moved to tomorrow or deleted, with undo. None of these
  sends a waiting draft.
- Rows that need a look say what happened and have one button that deals with it.
  Failed automations and due reminders are rows too, and a failure can be taken
  off the list.
- Drafts show where they go, and the button names what it does: Send, Create draft
  or Apply. A pull request review says Send review, Approve pull request or Request
  changes. Once sent, the row shows what went out and where.
- Coding work has a project: pick a git repository for all automations or for one of
  them from a searchable list, instead of typing its folder each time. Cronbird lists
  only folders you add. The automations folder opens from Settings, under About.
- Runs are listed by day with their result. A run shows which apps it looked at;
  its reads and log appear only after a failure, under Technical details.
- Claude Code runs wait for their MCP servers to connect before the first turn
  (`MCP_CONNECTION_NONBLOCKING=0`).

## [0.1.0] - 2026-12-13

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
- A tool catalog: pick Linear, Notion, Sentry, Atlassian, Stripe, Vercel,
  Cloudflare, Intercom, Square, Zapier, Webflow or monday.com and sign in in the
  browser, with no app registration or token to paste (OAuth with Dynamic Client
  Registration, see ADR 9). Any other MCP server can still be added by hand.
- GitHub sign-in with a one-time device code, or through your existing `gh` login
  (ADR 10).
- Gmail in the catalog, signed in with an OAuth client you create once in Google
  Cloud; its secret stays in the OS keychain (ADR 15, `docs/integrations/gmail.md`).
- One-click "Sign in with Google" for Gmail when the build carries Cronbird's own
  Google client (`CRONBIRD_GOOGLE_CLIENT_ID` / `_SECRET`); "Use my own Google
  client" stays available (ADR 16).
- An on/off switch per tool, plus "Turn all on" and "Turn all off". A tool turned
  on can only read when its server marks it read-only; otherwise it asks first.
  MCP tool annotations are recorded and are part of the tool's fingerprint, so a
  change turns the tool off again (ADR 11).
- Schedule presets ("Weekdays", "A few times a day", days of the week, hour windows
  past midnight), with cron under Advanced.
- Describe an automation in plain words on the Automations screen. Your default AI
  answers with a question or a draft to confirm, in a text-only call with no tools;
  it only picks read tools you turned on, and nothing is saved until you click
  Create (ADR 12).
- The Assistant, at the top of the sidebar: ask about your day ("what is waiting
  for me today?") with links to the items, or change, pause, resume, run, test or
  delete an automation in a sentence. Every change is a card you confirm; delete
  asks first. It uses your AI provider with no tools (ADR 13).
- First launch is one chat box: pick a CLI found on your computer or an OpenAI
  key if none is ready, then say what you want. A draft that needs a tool offers
  to connect it in place and to turn on the read tools it will use. The
  step-by-step setup is still a link away.
- "Sign in again" in the inbox for an integration in use whose sign-in expired.
- Templates say which ones are ready to use and list them first.
- A failed run shows its fix on a button; saving an automation offers "Try it now".

### Changed

- Simpler screens and plain wording throughout: onboarding, empty states, tool
  permissions ("Read", "Asks first", "Off") and the automation editor, with rarely
  needed fields under More options or Advanced.
- The inbox counts every row, labels old drafts, and marks rows that need a look.
- Proposals from a test run are marked as never sent.
- Only an AI that is set up can be chosen as the default.

### Fixed

- An approval shows and focuses the field it refuses, in plain words, and keeps
  the original value's type.
- An unknown outcome you checked can be marked "I checked it" and rests.
- Leaving an edited form, integration or hand-off asks first.
- The installed app keeps its data in a folder named Cronbird, apart from
  development runs.
- A template in the new-automation steps uses its own read tools and offers to
  turn on just those, instead of unrelated tools that could not do its job.
- An automation can be paused from its own page; its next run shows in its own
  time zone, in 24-hour time.
- Automations the assistant creates for pull requests or issues work in one
  named repository (or project); without one it asks which, never "all".
- Connecting an app from the assistant card also turns on, as asks first, the
  change tools the card asked for.
- Inbox items render their Markdown; a row's reason wraps to two lines.
- Draft tools say "Create draft" / "Draft created"; "Open in GitHub" appears
  after sending to GitHub; Turkish suffixes follow how names are said
  (Slack'te); the Turkish UI no longer shows English tool names title-cased.
- "Every Friday at 17:00" for one-day weekly schedules; one-off schedules turn
  the automation off after their run instead of repeating next year.
- "Show more" turns into "Show less", without a second one inside; the sidebar
  highlights where a screen belongs; the review screen follows a rename.

### Security

- Secret headers are sent only to the server's own origin, also across redirects.
- No GitHub token is stored for an integration removed while its sign-in was in
  progress.

- Electron fuses: no run-as-node, no `NODE_OPTIONS` or inspect flags, asar
  integrity checked.
- Secret scanning of the git history in CI.
- Log files and the database readable only by you.
