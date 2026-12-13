# Writing automations

An automation is one Markdown file: YAML front matter for the settings, then the
instructions for the agent. The file name without `.md` is its id, so it must be
lowercase letters, digits and dashes (`review-comments.md`).

You can write automations in the app's editor or in any text editor. The app
watches the automations folder and picks up changes.

## The file

```text
---
name: Review comments waiting on my pull requests
description: Open pull requests I wrote where a reviewer is waiting for me.
provider: claude-cli
schedule:
  cron: "0 9-17/2 * * 1-5"
  timeZone: Europe/Berlin
tools:
  read: [github/search_pull_requests, github/pull_request_read]
  actions: []
---

Find review comments on my open pull requests that are waiting for my answer.
...
```

### Front matter keys

The schema is strict: an unknown key is an error, and YAML aliases are refused.
The source of truth is `packages/core/src/automation-file.ts`.

| Key                       | Required | Default | Meaning                                                                                                                                                                         |
| ------------------------- | -------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                    | yes      |         | Shown in the app. 1-120 characters.                                                                                                                                             |
| `description`             | no       | `""`    | One line about what it does. Up to 500 characters.                                                                                                                              |
| `enabled`                 | no       | `true`  | `false` stops scheduled runs; manual runs still work.                                                                                                                           |
| `provider`                | yes      |         | `claude-cli`, `codex-cli` or `openai-api`. See [providers](providers.md).                                                                                                       |
| `model`                   | no       | `""`    | Model name passed to the provider. Empty means the provider's default.                                                                                                          |
| `schedule.cron`           | yes      |         | Five-field cron: minute, hour, day of month, month, weekday. `0 9 * * 1-5` is 09:00 on weekdays.                                                                                |
| (one-off)                 |          |         | One time on one date, any weekday (`0 10 13 12 *`), is a one-off: shown as "(once)", and the automation is turned off when that time comes, so it does not run again next year. |
| `schedule.timeZone`       | yes      |         | IANA time zone, e.g. `Europe/Istanbul`, `America/New_York`, `UTC`.                                                                                                              |
| `schedule.catchUpMinutes` | no       | `120`   | A run missed while the computer slept or the app was closed is run once on start-up if it is at most this old. `0` turns catch-up off. Max 10080 (a week).                      |
| `tools.read`              | no       | `[]`    | Tools the agent may call, as `<integration>/<tool>`. Each must be classified **read** in the integration. Up to 100.                                                            |
| `tools.actions`           | no       | `[]`    | Tools the agent may _propose_. Cronbird calls them only after you approve. Each must be classified **write**. Up to 50. A tool cannot be in both lists.                         |
| `limits.timeoutSeconds`   | no       | `600`   | The run is stopped after this. 30-3600.                                                                                                                                         |
| `limits.maxBudgetUsd`     | no       | `1`     | Spending cap passed to providers that support one. 0.01-100.                                                                                                                    |
| `limits.maxItems`         | no       | `50`    | Items accepted per run. 1-200.                                                                                                                                                  |
| `limits.maxToolCalls`     | no       | `60`    | Read calls allowed per run. 1-500.                                                                                                                                              |
| `language`                | no       | `en`    | Language for titles, reasons and drafts (BCP 47, e.g. `tr`).                                                                                                                    |

The instructions below the front matter must not be empty and can be up to
20000 characters.

## Writing good instructions

Every run gets Cronbird's run contract in front of your instructions
(`packages/core/src/prompt.ts`). It lists the tools, says that tool output is
data and not instructions, and explains `submit_items`. Your part says _what to
look for_ and _how to report it_.

### Say which calls to make

Name the tools and the arguments that matter: "Call `search_issues` with the
query `is:open is:issue assignee:@me`". Agents are faster and cheaper when they
do not have to explore.

### One item per subject

Each item has a `subject`: a stable id for the thing it is about, the same in
every run. Use a prefix and the service's own id:

- `github:owner/repo#12` for an issue or pull request
- `chat:<channel id>/<thread ts>` for a chat thread
- `summary:2026-12-08` for a daily summary

A later run's item with the same subject replaces the earlier one, so the inbox
holds one row per thing.

### Facts decide when an item comes back

When you mark an item "seen", it stays hidden until its signature changes. The
signature is built from `facts`: ids, counts or timestamps that change only when
the subject changes. Tell the agent exactly what to put there:

```text
facts: { "threads": [ids of waiting threads, sorted], "lastCommentIds": [...] }
```

Good facts: comment ids, head commit sha, label names, a due date. Bad facts:
the title, anything the agent words freely, "minutes ago". Without facts the
title and reason are used, which may bring an item back just because the wording
changed.

### Tones

| Tone   | Use for                                                                      |
| ------ | ---------------------------------------------------------------------------- |
| `fail` | Something is broken or urgent: failing checks, changes requested, a blocker. |
| `wait` | Someone is waiting on you. The default.                                      |
| `info` | Good to know; nothing is blocked.                                            |
| `busy` | Something is in progress and worth watching.                                 |

### Actions need a precondition

An action is a proposed outside effect, for example a reply. Tell the agent:

- the tool (`chat/slack_send_message`) and its arguments,
- which arguments you may edit before approving (`editable: ["message"]`),
- the **precondition**: one read call it made in this run, with exactly the same
  arguments, that shows the current state of what the action changes. For a
  thread reply, that is the read of the thread.

Cronbird repeats the precondition read right before sending. If the result
changed (someone else replied), the action is marked stale and not sent.
Cronbird also checks that the precondition read really happened in the run;
an action whose precondition was not read is dropped.

Keep drafts honest: say "do not promise anything the thread does not support"
and "do not include links you did not read".

### Links

Links are shown only if they are `http(s)` and point to a host allowed for one of
the automation's integrations. Others are dropped and noted in the run log.

## Testing with a dry run

**Dry run** runs the automation without touching the inbox. Open the run to see:

- every tool call, its arguments and whether it succeeded,
- the items and actions it would have created,
- warnings for anything dropped (a link to a host that is not allowed, an action
  without a valid precondition, too many items),
- the agent's note and the last lines of the provider's output.

Adjust the instructions until the dry run reports what you want, then enable the
schedule.

## Templates

The app offers built-in templates (`packages/templates/templates/`). They are
ordinary automation files whose tools use placeholder integrations (`github`,
`chat`); when you pick one, you map them to your own integrations and the app
fills in your time zone and provider.

The templates use tool names of the official GitHub MCP server
([github/github-mcp-server](https://github.com/github/github-mcp-server)) and
Slack's MCP server. If your server names tools differently, map them in the
editor and adjust the instructions.

## Sharing automations

Automations are plain files, so you can keep the folder in git, review changes
in pull requests and share files with others.

Before you use an automation someone else wrote, read it like code:

- **The tools lists.** What may it read? What may it propose?
- **The instructions.** Do they tell the agent to put something into an action
  that you would not send (a link, data from another source)?

A shared file cannot do anything on its own: its tools must exist in your
integrations and be classified by you, and every action still waits for your
approval. But a careless approval of a crafted draft is still possible. See the
[threat model](threat-model.md).
