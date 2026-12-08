# Cronbird

Scheduled AI automations that do the checking for you and wait for your approval.

Cronbird runs your automations on a schedule: "which of my pull requests have new
review comments", "which mentions haven't I answered", "what broke overnight". An
agent reads your tools, and everything that needs you lands in one inbox, often with
a draft ready. **Nothing leaves your computer on your behalf until you click.**

> **Status:** early development. Nothing to install yet. See the [roadmap](#roadmap).

## Principles

- **You approve every outside effect.** The agent can only read. Sending a message,
  posting a comment or changing a ticket is proposed as an action, and Cronbird
  performs it itself after your click, with exactly the arguments you saw. If the
  thing changed in the meantime, the action is refused, not sent.
- **No data collection.** No account, no server, no telemetry, no analytics, no crash
  reporting. Your automations, inbox and history stay on your machine; keys stay in
  your OS keychain. The only request Cronbird makes on its own is the update check
  against GitHub Releases, and you can turn it off.
- **Bring your own AI.** Use the `claude` or `codex` CLI you already signed in to, or
  an API key. Cronbird never reads or stores your subscription login.
- **Bring your own tools.** Integrations are [MCP](https://modelcontextprotocol.io)
  servers you connect. Every tool starts blocked until you mark it read or write.

## How it works

1. **Automation**: a prompt, the tools it may read, a schedule and an AI provider.
2. **Run**: on schedule (or when you press Run), the agent reads what it was allowed
   to and reports items. A run missed while your computer slept is caught up once.
3. **Inbox**: one row per subject. "Seen" hides a row until something about it changes.
4. **Action**: a proposed outside effect. You can edit the allowed fields, then approve.
   Cronbird re-checks the source, calls the tool once, and records the outcome. When it
   cannot tell whether a call went through, it never retries on its own.

## Roadmap

| Phase | Scope                                                                              |
| ----- | ---------------------------------------------------------------------------------- |
| 0     | Repository, CI, domain model, decisions                                            |
| 1     | Storage, automation file format, scheduler with catch-up, MCP gateway, CLI runners |
| 2     | Inbox and automations UI, approvals, snooze, undo list, keychain, onboarding       |
| 3     | Templates, deterministic sources, hand-off to coding agents                        |
| 4     | Signed releases for macOS, Windows and Linux, auto-update, public beta             |

## Development

Requires Node.js 22 and pnpm.

```sh
pnpm install
pnpm dev        # start the desktop app
pnpm check      # lint, typecheck, test
```

The repository is a pnpm workspace:

| Path            | What                                                                         |
| --------------- | ---------------------------------------------------------------------------- |
| `packages/core` | Domain model and pure logic (inbox, snooze, approvals). No Electron imports. |
| `apps/desktop`  | Electron app: main process, preload bridge, React renderer.                  |
| `docs/adr`      | Architecture decision records.                                               |

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## License

[Apache-2.0](LICENSE)
