# 3. AI providers: the user's own CLIs and API keys, never a subscription login

Date: 2026-12-08 · Status: accepted

## Context

Users want to use the AI they already pay for. Providers restrict how third-party apps
may use consumer subscriptions: Anthropic does not allow third-party apps to offer a
Claude.ai login or route requests through subscription credentials.

## Decision

- Cronbird drives the user's own, unmodified `claude` and `codex` CLIs as child
  processes. The user signs in to those tools directly; Cronbird checks only that
  they are installed and signed in.
- Cronbird also supports API keys (OpenAI first), stored in the OS keychain.
- Cronbird never embeds a provider's OAuth login and never reads, stores or forwards
  subscription tokens.
- Hand-off to coding agents (T3 Code, Claude Code, Codex) is an action that opens a
  task in that tool, not a provider.
- All runners sit behind one `Runner` interface, so a provider can be added or dropped
  without touching the rest.

## Consequences

- Provider policies change often; the CLI runners stay thin and replaceable, and the
  API-key path is always available.
- Usage counts against the user's own plan or key.
- Each CLI's flags and output format must be pinned to a supported version range and
  covered by contract tests.
