# 18. Use apps already connected in Claude Code, through Claude Code

Date: 2026-12-14 · Status: accepted

## Context

Connecting Slack takes a Slack app of the user's own (ADR 15, ADR 17): Slack has
no Dynamic Client Registration and lets only Marketplace and workspace-internal
apps use its MCP server. Many users whose AI is Claude Code have already
connected Slack, and other apps, in Claude Code itself (`claude mcp add`, or a
claude.ai connector). `claude mcp list` shows them, e.g.
`chat: https://mcp.example.com/mcp (HTTP) - ✔ Connected` or
`claude.ai Mail: ... - ✔ Connected`.

Cronbird must never read, copy, store or forward those credentials (ADR 3). And
its promise stays: nothing changes in the user's tools without an approval, and
what runs is exactly the payload the user approved (ADR 4).

Checked with Claude Code 2.1.340:

- An `--mcp-config` entry with only the same name, type and URL as a server the
  user added makes Claude Code use its own stored sign-in for it, with
  `--strict-mcp-config` and `--setting-sources ""` (so no user settings, hooks
  or plugins).
- claude.ai connectors cannot be named in a config file. Without
  `--strict-mcp-config` and with `--setting-sources ""`, Claude Code loads only
  the claude.ai connectors besides the `--mcp-config` servers (no user, project
  or plugin servers).
- With `MCP_CONNECTION_NONBLOCKING` unset, `-p` may start before claude.ai
  connectors are connected; `MCP_CONNECTION_NONBLOCKING=0` waits for them.
- The `system`/`init` event of `--output-format stream-json` lists every tool
  (`mcp__<server>__<tool>`), but not their descriptions or annotations. With a
  model name that does not exist, Claude Code prints `init` and stops with no
  model call and cost 0.
- HTTP hooks given with `--settings <file>` work with `--setting-sources ""` and
  `--restricted`, and their JSON answers are honored.

## Decision

- **Discovery.** `claude mcp list` (name, endpoint, state; parsed by
  `parseClaudeMcpList`). Offered: remote servers (HTTP, SSE) whose URL has no
  query string or user info, and claude.ai connectors. Not offered: local
  (stdio) and plugin servers, whose commands and environment Cronbird does not
  read, and a server named like Cronbird's gateway.
- **"Use in Cronbird".** The Apps screen shows "Connected in Claude Code" when
  Claude Code is the default AI (otherwise it says it needs Claude Code). One
  switch adds the app as an integration with transport
  `{ type: "claude-code", server, kind, url }` (name, endpoint, nothing else),
  lists its tools and turns on those whose names read as reads. A catalog app
  that is connected in Claude Code (same URL, e.g. Slack) offers this first; the
  app's own setup stays as the alternative. Templates match tools by name, so
  they work with either path.
- **Tool list.** From the `init` event of a start with a model that does not
  exist, ended as soon as `init` arrives. The tools are stored on the
  integration like any other (ADR 11: new tools start Off; a changed list turns
  changed tools Off).
- **Read or write, from the name.** Claude Code does not pass on annotations,
  so `classifyToolName` decides: a word that marks a change (send, create,
  update, delete, upload, schedule, draft, run, …) makes a tool a write, even
  next to a read verb; it is a read only when a read verb (read, get, list,
  search, fetch, query, find, …) is present and nothing marks a change. Unsure
  means write. The result is recorded as `readOnlyHint`, so the existing
  switches show "Read" or "Asks first".
- **Runs.** The gateway never connects to these apps. A Claude Code run gets
  their name, type and URL in its `--mcp-config` (no strict mode when a
  claude.ai connector is used), and `--allowedTools` lists only the gateway's
  tools plus `claudeCodeReadAllowlist`: tools the automation lists that are in
  effect as read **and** whose name reads as a read. A write stays uncallable
  even if the user set it to Read in the details panel. Everything else is
  denied (`dontAsk`). A PreToolUse HTTP hook on a loopback URL with a random
  path (written to a 0600 file, not the command line) denies any other tool
  and calls over the run's limit; PostToolUse reports each read and its answer,
  whose signature (`signatureOfHookResponse`) serves as an action's
  precondition like a gateway read. The hook only ever denies; it never grants.
  Other providers refuse a run that uses these apps.
- **Changes.** The run proposes them as approval items, exactly like gateway
  writes (`submit_items`, `acceptSubmission`, the approval state machine and
  `approveAndExecute`). On approval Cronbird:
  1. reads the precondition again through Claude Code (one start that may make
     only that read call, with the same arguments) and compares its signature;
  2. starts Claude Code once more with only the write tool allowed, a minimal
     system prompt and the approved arguments as JSON. The hook lets through
     one call whose name and input equal the approved ones (canonical JSON) and
     denies anything else, including a second call;
  3. checks the stream-json output again (`checkApprovedCall`): done only if
     exactly one call with the approved name and input was answered without an
     error and nothing else ran. No call let through and none in the stream:
     failed, nothing sent (the user may retry). A call with other arguments
     that ran, a second call, a call with no answer or an error answer:
     unknown, never retried (ADR 4).
- **Token rule.** Cronbird reads only what `claude mcp list` prints and the
  run's stream and hook events. It never opens Claude Code's configuration or
  keychain, and a server URL that could carry a key is not offered.

## Consequences

- Slack, and any app connected in Claude Code, is one click for Claude Code
  users, with the same inbox and approvals.
- An approved change costs one or two short Claude Code turns instead of a
  direct call, and takes a few seconds.
- Classification by name is coarser than annotations; it errs on "Asks
  first". A read-looking tool that changes something would only be caught by
  the write words; the user can still set any tool to Off.
- A server the user configured with static headers (an API key) cannot be
  reached from the copied name and URL; it shows as an error.
- One-click Slack for every provider needs a Cronbird Slack app in the Slack
  Marketplace (launch checklist).
