# 19. A calm to-do list as the design direction

Date: 2026-12-14 · Status: accepted

## Context

The inbox showed an agent's output: ids in titles, tool names, logs, and a separate
screen for each item. It was hard to see what needed doing. Seven directions were
compared as clickable prototypes: one item at a time, a mail layout, a chat, a board, a
command list, a to-do list and colored tiles.

## Decision

Cronbird follows the to-do list direction on every screen: rows on a warm page, grouped
by day, that open in place and offer one next step. [docs/design.md](../design.md) is the
source of truth for colors, type, parts and words.

Approvals do not change (ADR 4): the exact payload is shown before anything is sent, and
marking an item as done never approves it.

## Consequences

- Cold greys and Geist are replaced by warm neutrals and Instrument Sans, which is
  bundled. The bird's green stays as the one accent.
- Logs and tool calls leave the normal view and appear only after a failure.
- Done, remind and delete need new stored state.
- The app moves over in steps, so screens will look mixed for a while.
