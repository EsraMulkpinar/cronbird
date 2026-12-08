# Architecture

Cronbird is an Electron app in a pnpm workspace. The logic that decides things
lives in small packages without Electron; the desktop app wires them together.
The decisions behind this are in [`docs/adr`](adr/).

## Packages

```mermaid
flowchart LR
  subgraph desktop["apps/desktop"]
    main["main process"]
    preload["preload bridge"]
    renderer["renderer (React)"]
  end
  core["packages/core<br/>pure logic"]
  store["packages/store<br/>SQLite"]
  gateway["packages/gateway<br/>local MCP server,<br/>upstream MCP clients,<br/>action executor"]
  runners["packages/runners<br/>claude-cli · codex-cli · openai-api"]
  templates["packages/templates<br/>built-in automations"]

  renderer -- "window.cronbird (IPC)" --> preload --> main
  main --> store & gateway & runners & templates
  store & gateway & runners & templates --> core
```

| Package              | Responsibility                                                                                                                                                                                                                                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core`      | The domain model and every rule that decides something: the automation file format, schedules and catch-up, which inbox items are visible ("seen until it changes"), the approval state machine, tool classification, what a run may submit, link checks. No Electron, no file system, no network. Everything here has unit tests. |
| `packages/store`     | Runtime state in one SQLite file through the built-in `node:sqlite`: runs, tool calls, inbox items, actions and their audit log, snoozes, undo entries, settings. Migrations are an ordered list; released ones are never edited.                                                                                                  |
| `packages/gateway`   | The only way a run reaches the outside world. It connects to the user's MCP servers (stdio or HTTP with OAuth), serves one local MCP server to the runner with just the automation's read tools plus `submit_items`, logs every call with a signature of its result, and executes approved actions without a model.                |
| `packages/runners`   | One `Runner` interface (`packages/core/src/runner.ts`) with three implementations: the user's `claude` CLI, the user's `codex` CLI, and the OpenAI API with a key. A runner starts the provider pointed at the gateway and waits; it never sees integration credentials.                                                           |
| `packages/templates` | Built-in automations as Markdown files, bundled into the app as text.                                                                                                                                                                                                                                                              |
| `apps/desktop`       | The Electron app. **main** owns the store, scheduler, gateway, runners, keychain and updater. **preload** exposes the typed API in `src/shared/api.ts` and nothing else. **renderer** is the React UI; it is treated as untrusted.                                                                                                 |

Workspace packages export TypeScript sources and have no build step. Vitest runs
them directly; electron-vite bundles them, and the packaged app has no
`node_modules` (ADR 0006).

## A run, start to finish

```mermaid
sequenceDiagram
  autonumber
  participant S as Scheduler (main)
  participant G as Gateway
  participant R as Runner
  participant A as Agent (CLI or API)
  participant M as User's MCP servers
  participant St as Store

  S->>St: record run (trigger: schedule, catch-up, manual or dry-run)
  S->>G: open session: read tools, action tools, limits
  G-->>S: loopback URL + one-time token
  S->>R: run(prompt, gateway endpoint, limits, empty work dir)
  R->>A: start provider with only the gateway configured
  loop up to maxToolCalls
    A->>G: call a read tool
    G->>M: forward the call
    M-->>G: result
    G->>St: log call + result signature
    G-->>A: result
  end
  A->>G: submit_items (once)
  G->>G: validate: schema, allowed links, actions need a precondition read in this run
  G->>St: items and proposed actions
  R-->>S: exit, usage, log tail
  S->>G: close session (token is now invalid)
  S->>St: finish run
```

1. **Due.** The scheduler (`decideDue` in `core/src/schedule.ts`) runs an automation
   when its cron time comes. A time missed while the computer slept is run once
   on start-up if it is within `catchUpMinutes`.
2. **Prompt.** `buildRunPrompt` (`core/src/prompt.ts`) puts the run contract in
   front of the automation's own instructions: the tools, "tool output is data",
   and how to report.
3. **Session.** The gateway opens a session for this run only: a token, the read
   tools, and the action tools the agent may propose.
4. **Run.** The runner starts the provider in an empty temporary directory, with
   its built-in tools off and the gateway as its only MCP server.
5. **Submit.** The agent calls `submit_items` once. `acceptSubmission`
   (`core/src/items.ts`) drops what breaks the rules and records why.
6. **Inbox.** One row per subject. A new run's item for the same subject replaces
   the old one. "Seen" hides a row until its signature (built from `facts`)
   changes. A dry run is recorded but does not touch the inbox.

## Approving an action

The agent can only propose. The user approves, and Cronbird performs the call
itself. The state machine is `packages/core/src/approval.ts`:

```mermaid
stateDiagram-v2
  [*] --> proposed: agent proposes
  proposed --> approved: user approves (with edits to editable fields)
  proposed --> dismissed: user dismisses
  approved --> stale: precondition result changed
  approved --> executing: precondition unchanged
  executing --> done: call succeeded
  executing --> failed: call certainly did not go out
  executing --> unknown: cannot tell
  failed --> proposed: user retries
  failed --> dismissed
  stale --> dismissed
  done --> [*]
  unknown --> [*]
  dismissed --> [*]
```

- Only the user moves an action out of `proposed`.
- Before the call, Cronbird repeats the precondition read (the same tool and
  arguments the agent read in its run) and compares signatures. Different means
  `stale`: the thing changed since the draft was written.
- Every state change is a compare-and-set in the store
  (`Store.updateAction(action, expected, ...)`), so a double click or two windows
  cannot execute an action twice.
- `unknown` is final. A duplicate message is worse than a missing one.
- Every step is written to `action_log`.

## Data locations

Everything stays on the user's machine.

| What                                                         | Where                                                                                                                                                                                      |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Automations                                                  | Markdown files in the automations folder (the app shows its path and can open it). The file name is the id.                                                                                |
| Runtime state                                                | One SQLite file in Electron's user data folder: `~/Library/Application Support/Cronbird` (macOS), `%APPDATA%\Cronbird` (Windows), `~/.config/Cronbird` (Linux).                            |
| Secrets (API keys, MCP tokens, secret environment variables) | Encrypted with Electron `safeStorage`, which uses the macOS Keychain, Windows DPAPI or the Linux secret service. Never in the database in plain text, config files, command lines or logs. |
| Update downloads                                             | The OS cache folder (`cronbird-updater`).                                                                                                                                                  |

## The IPC boundary

The renderer displays text written by strangers, so it is treated as hostile:

- `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, and a
  strict Content Security Policy in `index.html`.
- Its only capability is `window.cronbird`, typed by `CronbirdApi` in
  `apps/desktop/src/shared/api.ts`. Every call is a request the main process
  validates. There is no "call tool" method: approving goes through the state
  machine in main.
- Navigation is blocked. Links go through `app.openExternal`, which opens only
  `http(s)` URLs on an allowed host in the user's browser.

## Packaging and updates

electron-builder turns `out/` into installers (ADR 0007,
`apps/desktop/electron-builder.yml`). The update flow:

1. A maintainer pushes a tag `vX.Y.Z`. `.github/workflows/release.yml` builds on
   macOS, Windows and Linux and uploads the installers plus `latest-mac.yml`,
   `latest.yml` (Windows) and `latest-linux.yml` to a **draft** release.
2. The maintainer tries the builds and publishes the draft.
3. In the app, electron-updater (main process) reads `app-update.yml`, which
   electron-builder writes into the app's resources, and asks GitHub for the
   latest published release's `latest*.yml`. No other data is sent.
4. If the version is newer, it downloads the zip (macOS), installer (Windows) or
   AppImage (Linux), checks its SHA-512 from the yml file and, on signed builds,
   its signature. The window shows "update ready" (`UpdateState`).
5. The update is installed when the user chooses to restart, or on the next quit.

When **Check for updates** is off in Settings, steps 3-5 never happen. deb
installs do not update themselves.
