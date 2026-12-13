# 16. A built-in Google client for one-click Gmail sign-in

Date: 2026-12-13 · Status: accepted · Amends [ADR 15](0015-pre-registered-oauth-clients.md)

## Context

ADR 15 has every Gmail user create an OAuth client in their own Google Cloud
project and paste its ID and secret. That works, but it is a long detour for
people who only want their inbox summarized. GitHub, which also lacks Dynamic
Client Registration, signs in with one click because Cronbird ships its public
client id (ADR 10).

Google's OAuth client of type **Desktop app** ("installed application") comes
with a client secret, but Google's documentation for installed apps says the
secret cannot be kept confidential in such an app and is not treated as a
secret; the flow is protected by PKCE and a loopback redirect instead. Google's
own installed-app samples ship it in the binary.

## Decision

- `apps/desktop/src/main/google-oauth.ts` holds `GOOGLE_OAUTH_CLIENT_ID` and
  `GOOGLE_OAUTH_CLIENT_SECRET`, both empty for now. A build may set them with
  `CRONBIRD_GOOGLE_CLIENT_ID` and `CRONBIRD_GOOGLE_CLIENT_SECRET`
  (`electron.vite.config.ts`; the release workflow passes a repository variable
  and secret). A build id always comes with the build secret; the two sources
  are never mixed.
- `integrations.builtInClients()` tells the window which providers ("Google")
  the build has a client for. When Google is one, picking Gmail shows a single
  "Sign in with Google" button; "Use my own Google client" opens the ADR 15
  setup panel. When it is empty, Gmail behaves exactly as in ADR 15.
- The integration stores `oauthClient: { clientId, scope, builtIn: true }`.
  The secret is never written to disk or the keychain: the gateway asks for it
  per connection, and the main process answers from the build. A newer build
  with another client id makes the next sign-in use the new client (old
  tokens are dropped).
- Same sign-in as ADR 15: PKCE (S256), a one-shot `127.0.0.1` loopback
  redirect, the `state` check, `access_type=offline` and `prompt=consent`,
  tokens in the keychain, and only the `gmail.readonly` and `gmail.compose`
  scopes.
- Nothing else changes: Gmail tools start Off, sends and drafts are "Asks
  first", and nothing is sent before the user approves it (ADR 4). This is a
  sign-in to a tool, not to an AI provider (ADR 3). There is still no server of
  ours (ADR 5): the requests go from the app to Google only.

## Consequences

- The project owner registers and maintains one Google Cloud project and
  client (launch checklist, section 4c). Its quota is shared by all users.
- `gmail.readonly` and `gmail.compose` are restricted scopes. Until Google's
  verification (including a security assessment) passes, the app stays in
  "Testing": at most 100 test users, added by hand, and refresh tokens that
  expire after 7 days. Releases before then should leave the values empty.
- Anyone can copy the client id and secret out of the app and start a sign-in
  that says "Cronbird". This is the accepted risk of every installed-app
  client; the user still sees Google's consent screen, and the redirect only
  reaches their own machine.
- Users who prefer their own Google Cloud project, or whose Workspace blocks
  unverified apps, keep the ADR 15 path.
