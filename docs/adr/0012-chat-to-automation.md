# 12. Describe an automation in plain words

Date: 2026-12-09 · Status: accepted

## Context

Making an automation meant a name, a schedule, instructions and a list of
tools. People knew what they wanted ("every Friday at 5pm, summarize my
unanswered Linear mentions") but not how to fill in the form. The user's AI
provider can turn a sentence into those fields, but it must not get more power
than a scheduled run has, and nothing should be saved behind the user's back.

## Decision

- The Automations screen has a chat box. The main process answers with
  `automations.draftFromChat(messages)`: a short question, or a draft with a
  one-line summary. The conversation lives in the screen only; nothing is stored.
- The draft is produced by the user's **default provider** in a **text-only
  call with no tools at all** (`Runner.complete`):
  - `claude`: `-p --output-format json --strict-mcp-config` (and no
    `--mcp-config`, so no MCP server), `--tools ""`, `--setting-sources ""`,
    `--restricted`, `--disable-slash-commands`, `--no-session-persistence`,
    `--permission-mode dontAsk`, a fixed `--system-prompt` and a
    `--max-budget-usd` cap. The prompt goes on stdin; it runs in a new empty
    directory.
  - `codex`: `exec --json --ephemeral --ignore-user-config --ignore-rules
    --sandbox read-only` with web search, shell and the other extras disabled
    (the same list as a run) and no `mcp_servers` entry. A reply that contains
    any tool item is refused.
  - OpenAI API: one Chat Completions request without a `tools` field and with
    `response_format: json_object`.
    Cronbird never reads, stores or forwards provider sign-ins; it starts the
    user's own CLI or uses the stored API key, as runs do.
- The prompt has the shape of an automation, the connected integrations with
  only the read tools that are On (names and short descriptions; no secrets,
  URLs or schemas), the templates, the time zone, today's date and the UI
  language.
- The answer is untrusted data. `parseDraftReply` (`packages/core/src/chat-draft.ts`)
  reads one JSON object with a schema, normalizes hour windows past midnight
  into an hour list, and checks the result with the same file schema a saved
  automation gets. When that fails, the model is asked once more with the error;
  then the user gets "say it another way".

## Invariants

- The chat can only select read tools that are On (`effectiveClass` is `read`).
  Write, Off, changed and unknown tools are removed and listed in `dropped`;
  `actionTools` is always empty (since ADR 14, change tools are proposed
  separately and added only after the user's click allows them). It cannot turn a tool on or add an integration;
  it can only point to the screen where the user does that.
- Nothing is saved until the user clicks **Create**, which calls the same
  `automations.save` as the editor, with the same checks. A draft without a read
  tool is saved turned off. **Edit** opens the editor with the draft, unsaved.
- If the default provider is not ready, no call is made and the chat offers
  provider setup.

## Consequences

- Creating an automation can be one sentence and one click, and the result is an
  ordinary automation file that can be edited like any other.
- Each message costs one provider call (two when the first answer is unusable).
- Actions (write tools that ask first) are still chosen in the editor.
