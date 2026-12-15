# Cronbird

Scheduled AI automations that do the checking for you and wait for your approval.

Cronbird runs automations on a schedule: "which of my pull requests have new review
comments", "which mentions haven't I answered", "what broke overnight". An AI reads
the tools you connected, and everything that needs you lands in one inbox, often with
a draft ready. **Nothing leaves your computer on your behalf until you click.**

<p>
  <img src="docs/images/assistant-card.png" alt="The Assistant turns a sentence into an automation card: when it runs, what it does and what it asks first" width="49%">
  <img src="docs/images/inbox.png" alt="The inbox as a to-do list: three reviewed pull requests, each with its result in one line" width="49%">
</p>
<p>
  <img src="docs/images/review-draft.png" alt="A pull request review opened in the inbox, with its text ready to edit and a Send review button" width="49%">
  <img src="docs/images/app-catalog.png" alt="The catalog of apps to connect, with their icons" width="49%">
</p>

## Install

Download the installer for your system from the
[Releases](https://github.com/EsraMulkpinar/cronbird/releases) page: `.dmg` for
macOS (`arm64` for Apple silicon, `x64` for Intel), `.exe` for Windows,
`.AppImage` or `.deb` for Linux.

The builds are not signed yet, so the first open needs one extra step:

- **macOS:** if it says the app "is damaged" or "cannot be opened", move it to
  Applications and run `xattr -cr /Applications/Cronbird.app` once, or use
  System Settings → Privacy & Security → **Open Anyway**.
- **Windows:** in the SmartScreen warning, choose **More info** → **Run anyway**.

To build from source:

```sh
pnpm install
cd apps/desktop && pnpm dev
```

## How to use it

Mostly by typing. On first launch Cronbird asks which AI to use (only if none is
ready), then "What should I do?". Say it in a sentence; the **Assistant** shows a
card with when it runs, what it reads and what it asks you first, and does nothing
until you click. Later it answers "what is waiting for me today?" and changes,
pauses or deletes an automation the same way. The steps below are what it does for you, and how to do
them by hand:

1. **Connect an AI.** Use the `claude` or `codex` CLI you already signed in to, or an
   OpenAI API key, which is kept in your OS keychain.
2. **Connect your tools.** Pick one from the catalog and sign in in your browser:
   Linear, Notion, Sentry, Atlassian, Stripe, Vercel, Cloudflare, Intercom, Square,
   Zapier, Webflow, ClickUp or monday.com. GitHub signs in with a one-time code or uses your
   existing `gh` login. Gmail signs in with Google; a build without a bundled Google
   client uses one you create once ([setup](docs/integrations/gmail.md)). Slack signs in
   with an internal Slack app you create once ([setup](docs/integrations/slack.md)). If
   Claude Code is your AI, apps you already connected in Claude Code (Slack included)
   are one switch under "Connected in Claude Code": Cronbird uses them through Claude
   Code and never sees their sign-in ([ADR 18](docs/adr/0018-apps-connected-in-claude-code.md)).
   Any other [MCP](https://modelcontextprotocol.io) server can be added by hand.
3. **Choose what the AI may do.** Each tool has an on/off switch. New and changed
   tools start Off. A tool you turn on can only read if its server marks it
   read-only; otherwise it asks first.
4. **Describe it**, for example "every morning at 9, review the open PRs in
   acme/todo-api and draft a review comment if the code has problems". Name a
   repository and it stays within it. Your AI asks if something is unclear, then
   shows a card; nothing is saved until you click Create. Or pick a template, or
   start blank. Schedules are presets like "Weekdays" or "A few times a day", or a
   single date and time, which runs once and then turns the automation off; a cron
   expression is under Advanced.
5. **Try it.** A test run shows what the AI looked at and what it would report. It
   never sends anything.
6. **Work through the inbox.** It counts what is waiting and marks what needs a
   look. Drafts (a review comment, a Gmail reply, a task) are shown with the exact
   text; edit and approve, or dismiss.

Cronbird is available in English and Turkish, with light and dark mode.

## Principles

- **You approve every outside effect.** The AI can only read. Sending a message,
  posting a comment or changing a ticket is proposed as a draft, and Cronbird
  performs it itself after your click, with exactly the details you saw. It checks
  the source again first; if something changed in the meantime, nothing is sent.
  When it cannot tell whether a send went through, it never retries on its own.
- **No data collection.** No account, no server, no telemetry, no analytics, no crash
  reporting. Your automations, inbox and history stay on your machine; keys stay in
  your OS keychain. The only request Cronbird makes on its own is the update check
  against GitHub Releases, and you can turn it off.
- **Your AI subscription stays yours.** Cronbird runs the `claude` or `codex` CLI you
  installed. It never embeds, reads or stores your subscription login or its tokens.

## Development

Requires Node.js 24 (see `.nvmrc`) and pnpm.

```sh
pnpm install
pnpm dev        # start the desktop app
pnpm check      # lint, typecheck, test
pnpm build      # build every package
pnpm --filter @cronbird/desktop e2e        # build the app and run the Playwright end-to-end tests

pnpm --filter @cronbird/desktop dist:dir   # package an unpacked app into apps/desktop/release
pnpm --filter @cronbird/desktop dist       # build installers for this OS (unsigned without secrets)
```

The repository is a pnpm workspace:

| Path                 | What                                                                         |
| -------------------- | ---------------------------------------------------------------------------- |
| `packages/core`      | Domain model and pure logic (inbox, snooze, approvals). No Electron imports. |
| `packages/store`     | Local SQLite storage.                                                        |
| `packages/gateway`   | Local MCP gateway, connections to your MCP servers, action executor.         |
| `packages/runners`   | Runners for the `claude` and `codex` CLIs and the OpenAI API.                |
| `packages/templates` | Built-in automation templates.                                               |
| `apps/desktop`       | Electron app: main process, preload bridge, React renderer.                  |
| `docs`               | Documentation and architecture decision records.                             |

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## Documentation

- [Architecture](docs/architecture.md): packages, the run and approval lifecycles, data locations
- [Design](docs/design.md): how screens look, behave and speak
- [Writing automations](docs/automations.md): the file format, prompts, test runs, sharing
- [AI providers](docs/providers.md): setting up `claude`, `codex` or an OpenAI key, and their terms
- [Threat model](docs/threat-model.md): what Cronbird protects against, and what it does not
- [Gmail setup](docs/integrations/gmail.md): one-click Google sign-in, or your own Google Cloud client
- [Slack setup](docs/integrations/slack.md): an internal Slack app of your own, or the Slack you connected in Claude Code
- [Decision records](docs/adr/), for example the [tool catalog](docs/adr/0009-tool-catalog.md),
  [GitHub sign-in](docs/adr/0010-github-sign-in.md), [tool switches](docs/adr/0011-tool-switches.md)
  [describing an automation](docs/adr/0012-chat-to-automation.md), [chat first](docs/adr/0013-chat-first.md)
  [pre-registered OAuth clients](docs/adr/0015-pre-registered-oauth-clients.md), the [built-in Google client](docs/adr/0016-built-in-google-client.md)
  the [fixed redirect port](docs/adr/0017-fixed-redirect-port.md) and
  [apps connected in Claude Code](docs/adr/0018-apps-connected-in-claude-code.md)
- [Changelog](CHANGELOG.md)

## License

[Apache-2.0](LICENSE)

### Credits

App icons in the catalog come from [Simple Icons](https://simpleicons.org) (CC0 1.0).
Brand names and logos are trademarks of their respective owners; their use does not
imply endorsement.
