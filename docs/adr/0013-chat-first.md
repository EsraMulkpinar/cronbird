# 13. Chat first

Date: 2026-12-09 · Status: accepted

## Context

ADR 12 let people describe a new automation in a sentence. They still found the
app complicated: a six-step first run, and separate screens to change, pause or
check on what they had made. Most of what they want can be said in a sentence
("only check PRs on Mondays at 10", "what is waiting for me today?"). The
assistant must not get more power than the describe-it chat had.

## Decision

- An **Assistant** item sits at the top of the sidebar. The chat box on the
  Automations screen is the same component. The conversation lives in memory
  only (the Assistant tab keeps it while the window is open, so following a
  link and coming back keeps it); nothing is stored.
- `assistant.ask(messages)` asks the user's **default provider** with the same
  text-only, no-tools call as ADR 12 (`Runner.complete`). The reply is one JSON
  object of one kind:
  - `question`: one short question.
  - `answer`: plain text about the user's own data, with links to inbox items,
    automations or runs by id.
  - `create`: a new-automation draft (ADR 12).
  - `update`: a change to one automation (name, schedule, time zone,
    instructions, read tools). The card shows it in words ("Time: 09:00 → 10:00").
  - `pause`, `resume`, `runNow`, `testRun`, `delete`: a card with one button.
- The reply is untrusted data. `parseAssistantReply`
  (`packages/core/src/assistant.ts`) reads it with a schema and checks every id
  against the ids Cronbird gave the model. When that fails, the model is asked
  once more with the error; then the user gets "say it another way".
- **What the model sees** (`AppCore.#assistantContext`, capped by
  `ASSISTANT_LIMITS`): automations (id, name, on or paused, schedule, time zone,
  read tools, the first 300 characters of the instructions); connected
  integrations with only their On read tools (names, short descriptions); the
  names of catalog tools that are not connected; inbox items that need the user
  (id, title, automation, state, a short reason); the last 20 runs (id,
  automation, status, time, a short error); templates; time zone, date and UI
  language. Never secrets, tokens, headers, URLs, tool schemas or full item
  bodies.
- **This local data goes to the user's chosen AI provider**, the same provider
  that already reads tool results during runs. The chat says so in one line:
  "The assistant uses your AI provider." Nothing goes anywhere else (ADR 5).
- **First launch is one chat box.** If the default provider is not ready, the
  first screen only offers the CLIs found on this computer ("Use Claude", "Use
  Codex") and "Enter an OpenAI key". Then "What should I do?" with a few
  examples from the templates. The old step-by-step setup is a link away.
- **Connecting from a draft.** When a draft needs a catalog tool that is not
  connected, its card offers "Connect GitHub" and runs the catalog sign-in
  inline (GitHub code or `gh` login, OAuth for the rest). Once connected,
  `assistant.pickReadTools` suggests which of its **read-only** tools the
  automation needs (a text-only call; with three or fewer it offers all of
  them). The card lists them by exact name with one button, "Turn on these read
  tools and create". That click calls `integrations.enableReadTools`, which turns
  on only tools the server marks read-only and not destructive (`onClass` is
  read) and the user has not set to "asks first". It is the user's action, not
  the model's: the model never sees a way to turn a tool on.
- After creating, the first run offers "Try now" (a test run), then the inbox.

## Invariants

- The model has no tools and cannot act. Every reply is a proposal; nothing
  changes until the user clicks its button.
- Ids in a reply must be ones Cronbird listed. A command or update for an
  unknown id is refused; links to unknown ids are dropped; link labels come from
  Cronbird's data, not the model's text.
- Read tools in a reply must be On read tools. The assistant never turns a tool
  on, adds an integration or changes approvals, limits, provider or model: an
  `update` copies those from the saved automation. Change tools a write request
  needs are only proposed, and allowed as "Asks first" by the user's click on
  the card (ADR 14).
- **Apply** saves through `automations.save`, with the editor's checks. An
  update that leaves no read tool turns the automation off. The card carries
  the automation's version (`automationVersion`, a hash of what is saved);
  when the automation changed after the card was made (an edit in the editor
  or its file), Apply saves nothing and says to ask again.
- **Delete** asks in the app before it deletes.
- Tested in `packages/core/src/assistant.test.ts`,
  `apps/desktop/src/main/app-core.test.ts` and the renderer's `assistant.test.tsx`
  and `first-run.test.tsx`.

## Consequences

- Most things can be done by typing a sentence and clicking once.
- Each message is one provider call (two when the first answer is unusable), and
  a short summary of the user's automations, inbox and runs goes with it.
- `automations.draftFromChat` is replaced by `assistant.ask`.
