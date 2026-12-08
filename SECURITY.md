# Security

## Reporting a vulnerability

Please report it privately through GitHub: the repository's **Security** tab →
**Report a vulnerability**. Do not open a public issue. You will get an answer
within a week.

## Threat model

Cronbird runs an AI agent over content from outside services (chat messages, issue
comments, pull requests). Anyone who can write into those services can try to steer
the agent. The design assumes they will. This is the short version; the full one,
with each protection mapped to code, is [docs/threat-model.md](docs/threat-model.md).

### What protects you

- **Read-only runs.** During a run the agent reaches your integrations only through
  Cronbird's local gateway, which exposes the tools you classified as `read`. Write
  tools, a shell and file access are not available to it.
- **Approval before any outside effect.** The agent can only propose an action. You
  see the exact arguments and approve them. Cronbird then re-reads the source; if it
  changed, the action is marked stale and not sent. The call is made by Cronbird
  itself, not by the agent.
- **No automatic retry of an unknown outcome.** If Cronbird cannot tell whether a
  call reached the service, it stops. A duplicate message is worse than a missing one.
- **Tools start blocked.** A newly connected integration exposes nothing until you
  classify each tool. If a server changes a tool's description or schema, you are
  asked again.
- **Untrusted text stays text.** Inbox content is rendered as plain text. Links open
  in your browser only if they are `http(s)` and point to a host the integration allows.
- **A locked-down window.** The UI runs sandboxed with context isolation, no Node
  access and a strict Content Security Policy.
- **Secrets in the OS keychain.** Never in the database, config files, command lines
  or logs.

### What it does not protect against

- A malicious MCP server or a compromised AI CLI. They run with your user's rights.
  Install only servers you trust.
- An approval given without reading it. The approval screen is the last line of defence.
- There is no operating-system sandbox around runs yet.

## Data

Cronbird collects nothing. It has no server and sends no telemetry. The only request
it makes on its own is the update check against GitHub Releases, which can be
turned off.
