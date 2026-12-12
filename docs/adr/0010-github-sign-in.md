# 10. GitHub sign-in with the device flow, or the GitHub CLI's token

Date: 2026-12-09 · Status: accepted

## Context

GitHub's remote MCP server (`https://api.githubcopilot.com/mcp/`) publishes
protected-resource metadata, but its authorization server
(`https://github.com/login/oauth`) has no Dynamic Client Registration, so the
catalog flow of ADR 9 cannot register Cronbird. GitHub needs a pre-registered
OAuth App. The authorization-code flow would need a client secret (which a
desktop app cannot keep) and a registered callback; the **device flow** needs
neither: only a public client id.

Many developers also already have the GitHub CLI signed in.

## Decision

- **Device flow** (RFC 8628), in `apps/desktop/src/main/github-device.ts`:
  `POST https://github.com/login/device/code` with the client id and scopes;
  show the `user_code` large with Copy and "Open GitHub"
  (`https://github.com/login/device`); poll
  `https://github.com/login/oauth/access_token` with
  `grant_type=urn:ietf:params:oauth:grant-type:device_code`, waiting
  `interval` seconds, five more after each `slow_down`, and stopping on
  `expired_token`, `access_denied`, the deadline, a config error
  (`device_flow_disabled`, `incorrect_client_credentials`, ...) or Cancel.
- The token goes into the existing keychain OAuth entry for that integration
  in the `StoredOAuth` shape (`clientInformation: { client_id,
  token_endpoint_auth_method: "none" }` plus `tokens`), so `StoredOAuthProvider`
  sends it as `Bearer` and a `401` shows "needs sign-in" with "Sign in again",
  which runs the device flow again. Background runs never start it.
- Scopes are the fewest the automations need: `repo read:org read:user
  notifications`. The server's protected-resource metadata lists more
  (packages, gists, projects, e-mail); asking for them would show the user
  write permissions Cronbird never uses, so they are left out (2026-12-12).
- The client id is a committed constant, `GITHUB_OAUTH_CLIENT_ID` in
  `apps/desktop/src/main/github-oauth.ts`, optionally overridden at build time
  with `CRONBIRD_GITHUB_CLIENT_ID`. While it is empty, "Sign in with GitHub" is
  hidden. A device-flow client id is public by design; there is no secret.
- **GitHub CLI**: when `gh` is found on the app's PATH (the login-shell PATH
  from `shell-path.ts` plus common install folders), "Use my GitHub CLI
  sign-in" is offered. The integration records `auth: "gh-cli"`. On each
  connection the main process runs `gh auth token --hostname github.com` with
  `execFile` (no shell, 5 s timeout) and passes the token to the upstream pool
  as a dynamic header. It is never logged or stored; the pool's existing
  origin-limited fetch wrapper sends it only to GitHub's MCP server, never to
  an OAuth or metadata host. Both GitHub sign-ins are refused for any other URL.
- Pasting a token stays available under "Use a token instead".

## Consequences

- One click plus typing an 8-character code on github.com; no secret in the
  app, no server of ours (ADR 5). The only requests go to github.com and the
  MCP server.
- Until the OAuth App exists (launch checklist), GitHub users get the CLI
  option if `gh` is installed, otherwise the token form.
- The CLI token has whatever scopes the user gave `gh`; if they are not enough,
  tools fail with GitHub's own error.
- This is a sign-in to a tool, not to an AI provider; Cronbird still never
  embeds an OAuth login for Anthropic or OpenAI (ADR 3).
