# 9. A catalog of remote MCP servers that sign in with Dynamic Client Registration

Date: 2026-12-09 · Status: accepted

## Context

Connecting a tool should be "pick it, click Sign in, approve in the browser,
done": no commands, URLs or tokens to paste. Cronbird already speaks standard
MCP OAuth (`UpstreamPool.authorize`, loopback redirect, PKCE, tokens in the OS
keychain) and registers itself with Dynamic Client Registration (DCR) as a
public client (`token_endpoint_auth_method: "none"`). That works with no
per-vendor app registration and no client secret, but only where the server
publishes OAuth discovery and its authorization server offers a
`registration_endpoint`. Cronbird runs no server of its own (ADR 5), so a
vendor that requires a pre-registered client cannot be in this path.

## Decision

- Keep the catalog as data in `apps/desktop/src/shared/catalog.ts`: id, name,
  a 3–5 word description (EN, TR), the Streamable HTTP endpoint from the
  vendor's own docs, `auth`, and default link hosts. Tiles show the brand's
  mark from Simple Icons (CC0), embedded as one monochrome path drawn in the
  text color (`renderer/src/ui/brand-icons.ts`); a brand Simple Icons does not
  carry keeps a neutral letter. Nothing is fetched at runtime.
- An entry with `auth: "oauth"` is listed only after a live check of all three:
  1. `POST` an MCP `initialize` without a token answers `401` with
     `WWW-Authenticate: Bearer resource_metadata=...`;
  2. the protected-resource metadata names an authorization server;
  3. that server's metadata (`/.well-known/oauth-authorization-server`) has a
     `registration_endpoint`, S256 PKCE and the `none` client auth method.
- Only Streamable HTTP endpoints: the gateway does not speak the older SSE
  transport.
- Picking an entry creates the integration and runs the existing authorize
  flow at once. Leaving before the sign-in succeeded removes what was created.
  New tools still start Off.
- A unit test checks the catalog is well formed (https only, unique ids and
  URLs, valid link hosts). Re-run the checks below before adding or changing an
  entry.

## Verification (2026-12-09)

Checked with `curl` from a machine with no Cronbird state.

| Entry      | Endpoint                                | Authorization server                                          | `registration_endpoint`                                                    |
| ---------- | --------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Linear     | `https://mcp.linear.app/mcp`            | `https://mcp.linear.app`                                      | `https://mcp.linear.app/register`                                          |
| Notion     | `https://mcp.notion.com/mcp`            | `https://mcp.notion.com`                                      | `https://mcp.notion.com/register`                                          |
| Sentry     | `https://mcp.sentry.dev/mcp`            | `https://mcp.sentry.dev`                                      | `https://mcp.sentry.dev/oauth/register`                                    |
| Atlassian  | `https://mcp.atlassian.com/v2/mcp`      | `https://auth.atlassian.com/VCeDsk8ZHncYF1g234fKtc4lNipbBhu3` | `https://auth.atlassian.com/VCeDsk8ZHncYF1g234fKtc4lNipbBhu3/dcr/register` |
| Stripe     | `https://mcp.stripe.com`                | `https://access.stripe.com/mcp`                               | `https://access.stripe.com/mcp/oauth2/register`                            |
| Vercel     | `https://mcp.vercel.com`                | `https://vercel.com`                                          | `https://api.vercel.com/login/oauth/register`                              |
| Cloudflare | `https://mcp.cloudflare.com/mcp`        | `https://mcp.cloudflare.com`                                  | `https://mcp.cloudflare.com/register`                                      |
| Intercom   | `https://mcp.intercom.com/mcp`          | `https://mcp.intercom.com`                                    | `https://mcp.intercom.com/register`                                        |
| Square     | `https://mcp.squareup.com/mcp`          | `https://mcp.squareup.com`                                    | `https://mcp.squareup.com/register`                                        |
| Zapier     | `https://mcp.zapier.com/api/v1/connect` | `https://mcp.zapier.com`                                      | `https://mcp.zapier.com/api/v1/oauth/register`                             |
| Webflow    | `https://mcp.webflow.com/mcp`           | `https://mcp.webflow.com`                                     | `https://mcp.webflow.com/oauth/register`                                   |
| monday.com | `https://mcp.monday.com/mcp`            | `https://auth.monday.com/mcp`                                 | `https://auth.monday.com/oauth_ms/oauth/register`                          |

Every row: `401` with `resource_metadata`, S256 PKCE, and `none` among
`token_endpoint_auth_methods_supported`. Endpoints match each vendor's MCP
documentation (Linear, Notion, Sentry, Atlassian's `atlassian-mcp-server`
README, Stripe, Vercel, Cloudflare's `mcp-server-cloudflare`, Intercom, Square,
Zapier, Webflow, monday.com developer docs).

Added 2026-12-14, checked the same way:

| Entry   | Endpoint                      | Authorization server      | `registration_endpoint`             |
| ------- | ----------------------------- | ------------------------- | ----------------------------------- |
| ClickUp | `https://mcp.clickup.com/mcp` | `https://mcp.clickup.com` | yes (S256 PKCE, `none` client auth) |

ClickUp's `401` names
`https://mcp.clickup.com/.well-known/oauth-protected-resource/mcp`; links point
to `app.clickup.com`.

**Slack** (`https://mcp.slack.com/mcp`) answers `401` with
`resource_metadata="https://mcp.slack.com/.well-known/oauth-protected-resource"`,
but its authorization server (`https://mcp.slack.com`) has no
`registration_endpoint`: authorization at
`https://slack.com/oauth/v2_user/authorize`, tokens at
`https://slack.com/api/oauth.v2.user.access`, `client_secret_post` only, S256
PKCE. Slack lets only Marketplace apps and apps internal to a workspace use the
server. It is listed as an `"oauth-client"` entry (ADR 15) with a fixed
redirect port (ADR 17); the user creates an internal Slack app.

Left out, and why:

- **GitHub** (`https://api.githubcopilot.com/mcp/`): discovery works but
  `https://github.com/login/oauth` has no `registration_endpoint`. Listed with
  its own sign-in instead (ADR 10).
- **Asana** (`https://mcp.asana.com/v2/mcp`), **Box** (`https://mcp.box.com`):
  authorization server without `registration_endpoint`.
- **Canva**: the documented `https://api.canva.com/connect/v1/mcp` points to
  `https://www.canva.com`, which has no `registration_endpoint`. (An older
  `mcp.canva.com/mcp` has DCR but is not in Canva's developer docs.)
- **PayPal**: the documented `https://mcp.paypal.com/http` answered `404`; the
  undocumented `/mcp` has DCR but is not what PayPal documents.
- **Figma** (`https://mcp.figma.com/mcp`): has a registration endpoint but only
  confidential client methods (`client_secret_basic`, `client_secret_post`).
- **Cloudflare docs** (`https://docs.mcp.cloudflare.com/mcp`), **Hugging Face**
  (`https://huggingface.co/mcp`): answer without sign-in, so they are not OAuth
  entries. They can be added through "Something else".
- **Cloudflare Workers Bindings** (`https://bindings.mcp.cloudflare.com/mcp`)
  passes, but Cloudflare now points to `https://mcp.cloudflare.com/mcp`, which
  is the one listed.

## Consequences

- Most tools connect with one click and no secret ever passes through the UI.
- Vendors change endpoints. A wrong entry fails at sign-in with a plain error
  and "Try again"; "Something else" remains for any server.
- Discovery metadata is not trusted beyond what the MCP SDK already does; the
  only requests go to the tool's own endpoints (ADR 5).
