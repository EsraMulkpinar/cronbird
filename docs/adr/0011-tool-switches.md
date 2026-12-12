# 11. An on/off switch per tool, with the class taken from MCP annotations

Date: 2026-12-09 · Status: accepted

## Context

Every tool an integration offers had a three-way choice: Off, Read, or Suggest
(write, runs only after an approval). A server with 30 tools meant 30 decisions
before the first run, and most people did not know which class a tool needed.
MCP servers can describe their tools with annotations (`readOnlyHint`,
`destructiveHint`), which most catalog servers now send. The safety rule from
ADR 4 does not change: the AI only reads, and every write waits for an approval.

## Decision

- Each tool row shows one switch. Off is `blocked`. Turning it on picks the
  class with `onClass` in `packages/core/src/tools.ts`:
  - `read` only when the server says `readOnlyHint: true` and `destructiveHint`
    is not `true`;
  - otherwise `write`, shown as "Asks first": the AI can only propose it, and it
    runs after your approval.
- A tool without annotations therefore asks first. Annotations are hints from
  the server, so the switch shows the class it gives ("Read" or "Asks first")
  before you rely on it.
- New tools start Off (`reconcileTools` gives them `blocked` and no reviewed
  hash).
- Annotations are part of the tool's fingerprint (`hashTool`: name,
  description, input schema and annotations). When a server changes any of
  these, the tool is Off again (`effectiveClass`) until you turn it back on.
  The row says why and offers "Turn back on" with the class it had. Tools that
  send no annotations keep the hash they had before annotations were recorded.
- The three-way choice stays in the tool's details panel, for the case where
  you know better than the annotations, for example a read-only tool you want
  to keep as "Asks first".
- The integration screen groups tools into "Reads" (`onClass` is read) and
  "Makes changes", both collapsed, one line per tool. The one recommended
  action, "Turn on read tools (N)", turns on only the read-class tools that are
  Off (not changed ones, not ones set to "Asks first"). "Turn all off" applies
  to every tool; "Turn all on" exists only inside "Makes changes", where it
  sets those tools to "Asks first". Changed tools show in a banner that opens
  their group, so they are never hidden.

## Consequences

- Connecting a tool and making it usable is a few clicks instead of a decision
  per tool.
- Servers without annotations get "Asks first" for every tool, which is safe
  but means reads need the details panel to become `read`.
- A server that changes a tool's annotations turns it off for every automation
  that uses it until you look again; runs that need it are refused with a
  plain reason, not run with a different class.
