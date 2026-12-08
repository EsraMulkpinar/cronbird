# 4. Read-only runs behind a local MCP gateway; outside effects only after approval

Date: 2026-12-08 · Status: accepted

## Context

Automations read content that strangers can write (messages, comments, issues). An
agent that can also write is one prompt injection away from sending something the
user never saw.

## Decision

- Cronbird connects to the user's MCP servers itself and exposes a single local MCP
  server (the gateway) to the runner. The gateway offers only the tools the
  automation may read, logs every call, and provides a `submit_items` tool whose
  input is schema-checked.
- Write tools are never offered to the agent. The agent proposes actions; the user
  approves them; Cronbird executes them without a model in the loop.
- Before executing, Cronbird repeats the action's precondition read and compares its
  signature. A changed signature makes the action stale.
- An outcome that cannot be determined is final (`unknown`) and is never retried
  automatically. The state machine is `packages/core/src/approval.ts`.
- The gateway listens on loopback only, with a single-use token per run.

## Consequences

- Safety does not depend on any provider's permission system or hooks.
- Some workflows need two steps (propose, approve) where a fully autonomous agent
  would need one. That is the product.
- Precondition signatures depend on tool output; noisy fields may need to be ignored
  per tool to avoid false "changed" results.
