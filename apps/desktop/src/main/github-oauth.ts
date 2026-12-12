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
 * The scopes GitHub's MCP server lists in its protected-resource metadata
 * (https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/,
 * checked 2026-12-09).
 */
export const GITHUB_MCP_SCOPES = [
  "repo",
  "read:org",
  "read:user",
  "user:email",
  "read:packages",
  "write:packages",
  "read:project",
  "project",
  "gist",
  "notifications",
] as const;
