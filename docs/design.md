# Design

How Cronbird looks, behaves and speaks. Read this before you add or change a screen.

**Status:** this is the direction for every screen, decided in
[ADR 19](adr/0019-design-direction.md). The colors, the font and the inbox
follow it; the other screens come next, see [Moving the app over](#moving-the-app-over).
New and changed screens follow this file.

## The idea

Cronbird is a calm to-do list that arrives with the work already started.

People open it to finish a few things and leave. Each thing is one row: what happened,
in one line. Opening the row shows just enough to decide, and one button that does the
next step.

## Principles

1. **Say what to do, not what the agent did.** Show findings and next steps. Runs, tool
   calls and logs are not part of the work.
2. **One next step.** An open item has one filled button. Everything else is quieter.
3. **Solve it in place.** Rows open where they are. Go to a new screen only for a task
   with its own flow, such as creating an automation.
4. **Show less, keep it reachable.** Leave out what does not change the user's decision.
   Put the rest one click away.
5. **Undo instead of asking.** Anything reversible happens at once and offers Undo.
6. **Nothing leaves without approval.** Simpler never means hiding what will be sent.
   See [Approvals](#approvals).

## Layout

- A sidebar and one main pane. The main pane holds one column, at most 680px wide,
  left-aligned inside a centered container.
- Content sits directly on the page. Lists are rows with a hairline between them, not
  boxes. Do not put a card inside a card.
- Group rows under plain headings that answer "when" or "whose turn": Today, Tomorrow,
  Done. Leave out a group that is empty, unless it teaches something.
- Spacing steps: 4, 8, 12, 16, 24, 32px. Use 12px above and below a row, 24 to 32px
  between groups.
- Everything works at 480px wide. Actions wrap below the title; nothing scrolls sideways.

```
Today

( )  Checkout test came back from QA                      [later] [delete]
     2 bugs left

     Credits still drop when the connection is lost
     The screen says "you were not charged".
     ------------------------------------------------------------------
     Keyboard navigation does not work in Safari
     Tab never reaches the results.

     [ Fix ]  Open task
-----------------------------------------------------------------------
( )  Sam is waiting for an answer                         [later] [delete]
     Is the trial 3 days or 7?
-----------------------------------------------------------------------

Tomorrow
```

## Color

Warm paper, dark ink, one green. Green means "you can act on this" or "this is
selected". Nothing is green for decoration. Red is for failures and deletion, amber for something
that needs care. Never use color as the only signal.

Use the variables in `styles.css`, never a raw value in a component.

| Variable          | Light     | Dark      | Use                                       |
| ----------------- | --------- | --------- | ----------------------------------------- |
| `--bg`            | `#fffdf8` | `#1b1a17` | Page                                      |
| `--sidebar`       | `#f8f5ec` | `#151411` | Sidebar                                   |
| `--hover`         | `#f5f1e6` | `#25231f` | Row and button hover                      |
| `--active`        | `#ece7d9` | `#302d28` | Selected sidebar entry, pressed           |
| `--popover`       | `#ffffff` | `#262420` | Menus, dialogs, text fields               |
| `--border`        | `#ebe7dc` | `#353129` | Hairlines between rows                    |
| `--input`         | `#8a8373` | `#8a8475` | Outline of circles, checkboxes and fields |
| `--text`          | `#191919` | `#f1eee6` | Titles and body                           |
| `--muted`         | `#655f53` | `#b0aa9c` | Second lines, icons                       |
| `--accent`        | `#0d6d65` | `#5cc8ba` | Filled button, links, focus, unread       |
| `--primary-hover` | `#0b5f58` | `#7ed6ca` | Filled button hover                       |
| `--accent-fg`     | `#ffffff` | `#06251f` | Text on the accent                        |
| `--accent-tint`   | `#e6f2ef` | `#17332f` | "Ready" note behind a finished step       |
| `--fail`          | `#b3261e` | `#f2958c` | Failure text, Delete                      |
| `--warn`          | `#8a5200` | `#e9b65f` | Something could not be checked            |

Text colors above reach at least 4.5:1 on every surface in the table, and `--input`
reaches 3:1 on the page and the sidebar. Check again when you change one. The bird keeps
its own colors; they are not interface colors.

## Type

Instrument Sans, bundled with the app. Never load a font from the network: Cronbird makes
no requests of its own except the update check ([ADR 5](adr/0005-no-data-collection.md)).

| Role                                      | Size | Weight                   |
| ----------------------------------------- | ---- | ------------------------ |
| Screen title, group heading               | 21px | 600                      |
| Item title                                | 16px | 500, or 600 while unread |
| Body, buttons, fields                     | 15px | 400, buttons 500         |
| Second line, hints                        | 14px | 400                      |
| Smallest allowed (shortcut hints, counts) | 13px | 400                      |

- Line height 1.5 for text, 1.3 for headings. Text lines stay under 68 characters.
- Sentence case everywhere. No all-caps labels.
- Monospace only for code, commands and file paths.

## Shape and depth

- Corners: 8px for icon buttons, 10px for buttons and fields, 12px for menus and dialogs.
  Circles are only for "done", status dots and spinners.
- Separate with space first, then a hairline. Shadows are only for things that float:
  menus, dialogs and the Undo message.
- Icons: 16px grid, 1.6px stroke, rounded ends, from `ui/icons.tsx`. No emoji.

## Parts

### Item row

- **Circle:** finishes the item and moves it to Done, a closed group at the end. It never approves or sends
  anything; a waiting draft stays unsent.
- **Title:** what happened, in plain words. No ids, no `[tags]`, no copied prefixes.
- **Second line:** why it needs the user, in one line. The time and the automation's name
  are not shown here.
- **Row actions:** Remind me tomorrow, Delete. Always visible, in `--muted`.
- Clicking the title or second line opens the row and marks it as read. Several rows may
  be open.

### Open item

- What is needed to decide, as a short list. Each entry has a title and one line.
- Then the actions: one filled button, then a text link to the source ("Open task").
- Ids and codes are left out. The link to the source has them.

### Buttons

- **Filled:** the next step. At most one per open item, dialog or form.
- **Outline:** a real alternative.
- **Text:** links out and minor choices.
- The label is the verb of what happens: "Fix", "Send to QA", not "Continue" or "Submit".
- 38px high. Icon-only buttons are at least 34px, with a label for screen readers and a
  tooltip.

### Work in progress

The open item changes in place: **Fix**, then "Claude Code is fixing it" with a spinner,
then "2 bugs fixed" on `--accent-tint` with the next button. Say that the user can leave.
No step bar and no live log.

### Approvals

- Show exactly what will be sent, in an editable field, and where it goes: "Note to Sam".
- Once sent, the row shows a plain check and what went out and where. The filled circle
  is only for what the user finished.
- Something that failed, or may have been sent, says so in words and offers the one next
  step: try again, or open the app and confirm.
- The button names the effect: "Send to QA". Sending cannot be undone, so it never offers
  Undo.
- If a value cannot be shown in a friendly way, show it as it is. Never hide part of it.
- The rules are in [ADR 4](adr/0004-approvals-and-gateway.md). Design does not loosen them.

### Search and pick

For choosing one thing from a list that can grow, such as a project: a search field on
top, rows with a name and where it is, commands like "Add a folder" at the end, and the
keys in the last line. Arrows move, Enter picks, Escape closes. Not for a handful of fixed
choices; those stay on the page.

### Undo message

Bottom center, for 5 seconds, longer while it has focus or the pointer is over it: what
happened and Undo. Used for done, remind and delete. Delete removes the item from Cronbird
only, never from the connected app.

### Empty, loading and failed

- **Empty:** one line saying it is fine, one saying what will appear here.
- **Loading:** nothing for the first 300ms, then a quiet spinner in place.
- **Failed:** what went wrong and how to fix it, with the button that fixes it. Technical
  details wait behind a closed "Technical details", shown only for a failure.

## Screens

| Screen      | In this style                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------ |
| Inbox       | Today, Also (failed automations, reminders to undo), Tomorrow, Done. Everything else supports it.            |
| Automations | One row each: name, when it runs in words, a switch. Opening it shows what it reads and what it asks first.  |
| Runs        | Rows by day: the automation and its result in one sentence. No tool list and no log, except after a failure. |
| Apps        | One row each: icon, name, connected or not. Permissions inside the open row.                                 |
| Assistant   | The conversation on the page, without bubbles around every message. Proposals use the open item layout.      |
| Settings    | Groups of rows with the control on the right.                                                                |

## Words

- Short, plain sentences. Write for someone who has never seen the terms "MCP", "tool
  call" or "payload".
- Say what happened, then what to do. "Sam is waiting for an answer", not "Unanswered
  mention detected".
- The same action keeps the same name everywhere: the "Send" button leads to "Sent".
- Every text exists in English and Turkish. Leave room: Turkish is often longer.

## Accessibility

- Everything works with the keyboard, in reading order, with a visible 2px `--accent`
  outline.
- Rows that open are buttons with `aria-expanded`. The circle is a button labeled with
  the item: "Mark Checkout test as done".
- After an item leaves the list, focus goes to the next one.
- Progress and the Undo message are announced with `role="status"`.

## Motion

Only to show what changed: a row opening or leaving, 150 to 200ms, ease-out. Nothing
moves on page load. With reduced motion, changes are instant.

## Not here

- Cards around every row, or cards inside cards
- Colored status pills, badges and tag rows
- Step bars, tabs inside an item, bulk action bars
- Logs, ids, tool names or model names in normal use
- "Are you sure?" for something that can be undone
- Gradients, glass, decorative color

## Moving the app over

In this order, each step on its own:

1. **Base** (done)**:** the variables above and Instrument Sans, in place of the grey set
   and Geist.
2. **Inbox** (done)**:** rows that open in place, Done, Remind me tomorrow, Delete and Undo.
3. **Runs (done):** result sentences; tool list and log only after a failure.
4. **Fix in place:** bring a coding agent's result back to its item. Until then, "Fix"
   is called "Give to a coding agent" and opens the existing handoff screen.
5. **The rest:** Automations, Apps, Assistant, Settings.

## Before you merge a screen

- [ ] Can someone say what to do within a few seconds of opening it?
- [ ] Is there only one filled button per open item?
- [ ] Is anything shown that does not change the user's decision?
- [ ] Can every reversible action be undone, and is everything that gets sent shown in full?
- [ ] Does it work by keyboard, in light and dark, at 480px, in English and Turkish?
