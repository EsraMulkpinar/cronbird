# 14. Allow a write request's changes from the assistant's card

Date: 2026-12-12 · Status: accepted

## Context

ADR 13 kept every write tool out of the assistant. A request such as "create a
short note in Notion" or "review this PR and prepare a comment" therefore made
an automation with read tools only. Its run could not propose the change, yet
it told the user the note "will be created if you approve". To get a real
draft the user had to switch the write tool to "Asks first" on the app's page
and then add it to the automation in the editor.

## Decision

- The model may name the change tools a `create` or `update` needs:
  `"writeTools": ["notion/notion-create-pages"]`. It sees them per integration
  under "Changes it can prepare for approval" (names and short descriptions,
  like read tools).
- The list is `writeToolCandidates` (`packages/core/src/tools.ts`): tools that
  make changes (`onClass` is write, or the user set them to "Asks first"),
  **never** destructive ones (`destructiveHint: true`, or a name with delete,
  remove, destroy, purge, erase, trash or wipe), never tools the user set to
  Read, and never tools the server changed since the user looked (those stay
  Off until reviewed on the Apps screen).
- `parseAssistantReply` checks `writeTools` against that list exactly as read
  tools are checked against the On read tools (`filterWriteTools`); anything
  else goes to `dropped`. A create keeps them out of `draft.actionTools`; an
  update can only add them to the actions it already has.
- The card lists them by readable name under "Changes you will allow (it asks
  you first)". Its one button, "Allow and create" (or "Allow and apply"),
  calls `integrations.enableWriteTools`, which turns on only candidates, only
  as `write` ("Asks first"), recording the hash the user saw, and then saves
  the tools that are now on as the automation's `actionTools`.
- After connecting an app from a card, `assistant.pickReadTools` may also
  suggest change tools from the same candidates when the instructions prepare
  a change.
- A run whose automation has no action tools is told it cannot create, change
  or send anything and must not promise drafts or approval (`buildRunPrompt`).

## Invariants

- The model has no tools and turns nothing on. Only the user's click on the
  card does, and only through `enableReadTools` / `enableWriteTools`.
- Every change still waits for an approval in the inbox (ADR 4); a tool turned
  on from the card is always "Asks first", never Read.
- A tool the server changes is Off again (ADR 11), whether it was turned on
  here or on the Apps screen.
- Destructive tools are never listed for the model and never turned on from a
  card.

## Consequences

- "Create a note in Notion" is one sentence and one click, and its first run
  proposes the note for approval.
- ADR 12's "actionTools is always empty" and ADR 13's "never picks write
  tools" now mean: never without the user's click, and never destructive ones.
