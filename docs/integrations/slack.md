# Slack

Cronbird connects to Slack's MCP server (`https://mcp.slack.com/mcp`). Slack
does not let apps register themselves for it, and only Marketplace apps and
apps internal to a workspace may use it. So you create a small Slack app of
your own, once, and paste its ID and secret into Cronbird. Nothing goes through
a server of ours. See [ADR 15](../adr/0015-pre-registered-oauth-clients.md) and
[ADR 17](../adr/0017-fixed-redirect-port.md).

Slack's own guide: [Slack MCP server](https://docs.slack.dev/ai/slack-mcp-server/).

**Already connected Slack in Claude Code?** If Claude Code is your AI and
`claude mcp list` shows Slack as connected, skip the steps below: **Apps >
Connect an app > Slack > Use it from Claude Code** (or the switch under
"Connected in Claude Code"). Cronbird then uses Slack through Claude Code, with
Claude Code's sign-in ([ADR 18](../adr/0018-apps-connected-in-claude-code.md)).

## In Slack (once)

1. Open [api.slack.com/apps](https://api.slack.com/apps), **Create New App >
   From scratch**, and pick your workspace. Do not distribute it: the app
   stays internal to your workspace.
2. **OAuth & Permissions > Redirect URLs**: add exactly
   `http://localhost:47321/callback` and save.
3. **OAuth & Permissions > Scopes > User Token Scopes**: add
   `search:read.public`, `search:read.private`, `search:read.im`,
   `search:read.mpim`, `channels:history`, `groups:history`, `im:history`,
   `mpim:history`, `channels:read`, `groups:read`, `im:read`, `mpim:read`,
   `users:read` and `chat:write`. No bot scopes are needed.
4. **Basic Information > App Credentials**: copy the **Client ID** and
   **Client Secret**.

If your workspace requires admin approval for apps, an admin approves it on
your first sign-in.

## In Cronbird

1. **Apps > Connect an app > Slack**. The panel shows the redirect URL and the
   scopes with copy buttons.
2. Paste the client ID and secret, then click **Sign in with Slack** and
   approve in your browser.
3. Every Slack tool starts Off. Turn on the ones the automation reads (search,
   read a thread or channel, read a profile). Sending a message is "Asks
   first": the AI proposes it, and it is sent only after you approve it in the
   inbox.

Cronbird listens on port `47321` during the sign-in only. If another program
uses that port, the sign-in stops with a message naming it; close that program
and try again.

## Where things are kept

- The client ID is stored with the integration.
- The client secret and the Slack tokens are kept in your OS keychain. Removing
  Slack deletes them.
