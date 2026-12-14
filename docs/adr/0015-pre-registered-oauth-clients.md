# 15. Sign in with an OAuth client the user registered, for servers without DCR

Date: 2026-12-13 · Status: accepted, amended by [ADR 16](0016-built-in-google-client.md) and [ADR 17](0017-fixed-redirect-port.md)

## Context

ADR 9 lists only servers whose authorization server offers Dynamic Client
Registration (DCR), so Cronbird can register itself. Google's remote Gmail MCP
server (`https://gmailmcp.googleapis.com/mcp/v1`) publishes protected-resource
metadata pointing to `https://accounts.google.com/`, which has no
`registration_endpoint` and accepts only `client_secret_basic` and
`client_secret_post`. Google's guide has the user create an OAuth client in
their own Google Cloud project, tick "Use this client for an AI-powered
agent", and give the client's ID and secret to the MCP host.

Checked live on 2026-12-13 with `curl`:

- `initialize` and `tools/list` answer `200` without a token; only
  `tools/call` answers `401` with
  `WWW-Authenticate: Bearer resource_metadata=".../oauth-protected-resource/<tool>"`.
  So the existing sign-in, which waits for a `401` while connecting, would
  never start, and the integration would look connected without a sign-in.
- `/.well-known/oauth-protected-resource/mcp/v1` lists 20 scopes, including
  `https://mail.google.com/` (full mailbox access).
- Tools carry annotations: reads (`search_threads`, `get_thread`,
  `get_message`, `list_labels`, `list_drafts`, ...) are `readOnlyHint: true`;
  `send_message`, `reply`, `forward`, `create_draft` and the label, trash and
  spam tools are not.

Cronbird runs no server of its own (ADR 5), so it cannot ship one Google
client for everyone, and a shared desktop client secret would not be secret.

## Decision

- An HTTP integration may carry `oauthClient: { clientId, scope? }`. The
  optional client secret is stored only in the OS keychain
  (`integration:<id>:oauth-client-secret`), never in the database or a file.
  Removing the integration deletes it; changing the client ID drops the old
  secret and tokens.
- `StoredOAuthProvider` returns that client instead of registering one and
  never writes it to the token store. Everything else is unchanged: PKCE
  (S256) by the MCP SDK, a one-shot loopback redirect on `127.0.0.1`, the
  `state` check, tokens in the keychain, refresh by the SDK on a `401`.
- With such a client, `UpstreamPool.authorize` starts the OAuth flow itself
  (the SDK's `auth()`), rather than waiting for the server to refuse a
  request, and a background connection without tokens reports "needs sign-in"
  before connecting.
- Scopes are the fewest the automations need. The catalog entry names them;
  for Gmail, `gmail.readonly` and `gmail.compose` (read, draft, send). The
  authorization URL's `scope` is replaced with them, so Google never shows the
  full list the server advertises.
- Google issues a refresh token only with `access_type=offline`, and again
  for an existing grant only with `prompt=consent`. Both are added when the
  authorization endpoint is `accounts.google.com`.
- The catalog marks such entries `auth: "oauth-client"` with the provider's
  name, a setup guide URL and the scopes. Picking one shows a short setup
  panel: three steps, a link to the vendor's guide (its host may be opened
  before the app is added), the client ID and secret fields, then
  "Sign in with Google".
- Gmail is not special-cased anywhere else: its tools start Off, the switch
  picks Read or Asks first from the annotations (ADR 11), and sending or
  drafting runs only after an approval (ADR 4).
- This is a sign-in to a tool, not to an AI provider; Cronbird still never
  handles AI subscription logins or tokens (ADR 3).

## Consequences

- Gmail works with a one-time setup in Google Cloud. The setup is the user's
  own project, so there is no shared client, quota or verification on our side.
- The recommended client type is **Desktop app**, whose redirect may be any
  `http://127.0.0.1` port. A **Web application** client would need the exact
  redirect URI, which changes per sign-in, so it is not supported.
- An External app in "Testing" gets refresh tokens that expire after 7 days;
  the user then sees "Sign in again". Internal (Workspace) apps do not.
- Tools that need other scopes (labels, trash, spam: `gmail.modify`;
  filters: `gmail.settings.basic`) fail with Google's permission error.
- The same mechanism serves any other server without DCR; Slack uses it too,
  with a fixed redirect port (ADR 17).
