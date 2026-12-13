# Gmail

Cronbird connects to Google's remote Gmail MCP server
(`https://gmailmcp.googleapis.com/mcp/v1`). Google does not let apps register
themselves for it, so there are two ways to sign in. Nothing goes through a
server of ours either way.

- **Sign in with Google (one click).** When your build of Cronbird includes its
  own Google client, picking Gmail shows a single **Sign in with Google**
  button. See [ADR 16](../adr/0016-built-in-google-client.md). Release builds
  include it only once the project's Google app is set up (and, for public
  use, verified by Google); until then you get the second way.
- **Your own Google client.** You create a sign-in client once, in your own
  Google Cloud project, and paste its ID and secret into Cronbird. When the
  one-click button is there, this is behind **Use my own Google client**. See
  [ADR 15](../adr/0015-pre-registered-oauth-clients.md).

Google's own guide: [Configure the Gmail MCP server](https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server).

## Your own client: in Google Cloud (once)

1. Open the [Google Cloud console](https://console.cloud.google.com/) and pick or
   create a project.
2. **APIs & Services > Library**: enable **Gmail API** and **Gmail MCP API**.
3. **Google Auth Platform > Branding**: fill in an app name and your email.
   Under **Audience**, choose **Internal** if you have Google Workspace,
   otherwise **External**, and add your own address under **Test users**.
4. **Google Auth Platform > Data Access**: add the scopes
   `https://www.googleapis.com/auth/gmail.readonly` and
   `https://www.googleapis.com/auth/gmail.compose`.
5. **Google Auth Platform > Clients > Create client**:
   - Application type: **Desktop app**. Cronbird signs in through your browser
     and a one-time `http://127.0.0.1` address, which Google allows for
     desktop clients without registering a redirect URI.
   - Tick **Use this client for an AI-powered agent**. Google rejects the
     server's tokens otherwise (`invalid token`).
6. Copy the **Client ID** and **Client secret**.

## In Cronbird

1. **Apps > Connect an app > Gmail**.
2. Click **Sign in with Google**. With your own client, first paste its ID and
   secret (under **Use my own Google client** if the one-click button shows).
3. Approve in your browser. Cronbird asks for read and compose access only.
4. Every Gmail tool starts Off. Turn on the read tools (search, threads,
   messages, labels). Sending, replying and drafting stay "Asks first": the AI
   proposes them, and they run only after you approve them in the inbox.

Then describe the automation, for example: "Every weekday at 6pm, summarize
the email I received today." An automation may propose a reply (`reply`) or a
draft (`create_draft`). A reply shows **Approve and send** in the inbox and is
sent only when you click it; a draft shows **Create draft** and stays in your
Gmail drafts.

## Where things are kept

- The client ID is stored with the integration.
- Your own client's secret and the Google tokens are kept in your OS keychain,
  like every other secret in Cronbird. Removing Gmail deletes them.
- The built-in client's secret is part of the app and never written to disk;
  Google does not treat a Desktop-app secret as confidential.

## Limits

- **Seven-day sign-ins in testing.** While an External app's publishing status
  is "Testing", Google ends its sign-ins after 7 days; Cronbird then shows
  "Sign in again". An Internal (Workspace) app has no such limit. This applies
  to the built-in client too until Google has verified it (at most 100 test
  users meanwhile).
- **Scopes.** Cronbird asks only for `gmail.readonly` and `gmail.compose`.
  Tools that change labels, trash or mark spam need `gmail.modify`, and
  `create_filter` needs `gmail.settings.basic`; Google refuses them with
  "The caller does not have permission".
- **Organization policies.** A Workspace administrator can block third-party
  OAuth clients or the Gmail MCP API.
