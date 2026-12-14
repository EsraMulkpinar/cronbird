# 17. A fixed redirect port for vendors that check the exact redirect URL

Date: 2026-12-14 · Status: accepted

## Context

ADR 15 signs in with a client the user registered, through a one-shot loopback
redirect on a random `127.0.0.1` port. Google's Desktop app clients accept any
loopback port, so that is enough for Gmail.

Slack's MCP server (`https://mcp.slack.com/mcp`) has no Dynamic Client
Registration either (ADR 9), so the user creates their own Slack app, internal
to their workspace (Slack lets only Marketplace and internal apps use the
server). But Slack sends the browser back only to a redirect URL registered in
that app's **OAuth & Permissions** settings, matched exactly, port included. A
random port never matches. Slack's PKCE documentation accepts
`http://localhost:<port>/...` redirects for desktop apps.

## Decision

- A catalog `"oauth-client"` entry may name `ownClient.redirectPort`. Saving the
  integration copies it to `transport.oauthClient.redirectPort`, next to the
  scopes.
- With a `redirectPort`, the sign-in listens on that port only, on `127.0.0.1`
  and on `::1` (where the machine has IPv6 loopback, since `localhost` may
  resolve to either), and the redirect URL is always
  `http://localhost:<port>/callback`.
- If the port is taken, the sign-in fails at once with a message naming the
  port. It never falls back to another port: the vendor would refuse it, and a
  program already on that port must not receive the browser's redirect.
- The setup panel shows that redirect URL and the scopes, each with a copy
  button, so the user can paste them into the vendor's app settings. Entries
  without a `redirectPort` (Gmail) keep the random port and the panel as before.
- Slack uses port `47321`: above the registered range most tools use, and not a
  port another well-known program or OAuth helper uses as far as we know.

## Consequences

- Slack works with a one-time setup: create an internal app, add
  `http://localhost:47321/callback` and the user token scopes, paste the client
  ID and secret.
- Changing the port later breaks every existing Slack setup until the user
  updates the redirect URL in their Slack app, so it should not change.
- Two sign-ins to apps with the same fixed port cannot run at once; the second
  fails with the "in use" message. Each fixed-port entry gets its own port.
