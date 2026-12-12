/**
 * Cronbird's GitHub OAuth App, used only for the device flow that signs in to
 * GitHub's remote MCP server (docs/adr/0010-github-sign-in.md). A device-flow
 * client id is public by design; there is no client secret.
 *
 * Registered as "Cronbird" (docs/launch-checklist.md). If it is ever emptied,
 * "Sign in with GitHub" is hidden. A build can override it with the
 * CRONBIRD_GITHUB_CLIENT_ID environment variable (electron.vite.config.ts).
 */
export const GITHUB_OAUTH_CLIENT_ID = "Ov23ctRelmrtEp0Lzrt0";

declare const __CRONBIRD_GITHUB_CLIENT_ID__: string | undefined;

export function githubClientId(): string {
  const fromBuild =
    typeof __CRONBIRD_GITHUB_CLIENT_ID__ === "string" ? __CRONBIRD_GITHUB_CLIENT_ID__.trim() : "";
  return fromBuild || GITHUB_OAUTH_CLIENT_ID;
}

/** GitHub's remote MCP server. */
export const GITHUB_MCP_URL = "https://api.githubcopilot.com/mcp/";

/**
 * The fewest scopes the automations need. `repo` is GitHub's only classic scope
 * for private repositories, pull requests and issues (reads, and comments sent
 * after approval); `read:org` and `read:user` resolve who "me" is and team
 * reviews; `notifications` reads mentions. Nothing for packages, gists,
 * projects or e-mail. The server lists more (its protected-resource metadata),
 * and hides tools whose scope is missing.
 */
export const GITHUB_MCP_SCOPES = ["repo", "read:org", "read:user", "notifications"] as const;
