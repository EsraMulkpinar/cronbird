/**
 * Cronbird's own Google OAuth client ("Desktop app" type), used to sign in to
 * Google's Gmail MCP server with one click (docs/adr/0016-built-in-google-client.md).
 *
 * Google treats a Desktop-app client secret as not confidential: its docs for
 * installed apps say the secret cannot be kept secret there, and the flow is
 * protected by PKCE and a loopback redirect instead. So it ships with the app,
 * like GitHub's public client id (ADR 10). It is never written to disk.
 *
 * Empty until the project owner registers the client (docs/launch-checklist.md).
 * While the id is empty, "Sign in with Google" needs the user's own client
 * (ADR 15). A build can set both with the CRONBIRD_GOOGLE_CLIENT_ID and
 * CRONBIRD_GOOGLE_CLIENT_SECRET environment variables (electron.vite.config.ts).
 */
export const GOOGLE_OAUTH_CLIENT_ID = "";
export const GOOGLE_OAUTH_CLIENT_SECRET = "";

declare const __CRONBIRD_GOOGLE_CLIENT_ID__: string | undefined;
declare const __CRONBIRD_GOOGLE_CLIENT_SECRET__: string | undefined;

export interface BuiltInClient {
  readonly clientId: string;
  readonly clientSecret: string;
}

/** Picks the build's values over the committed ones; null without a client id. */
export function resolveGoogleClient(
  fromBuild: { readonly clientId?: string; readonly clientSecret?: string },
  committed: BuiltInClient = {
    clientId: GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: GOOGLE_OAUTH_CLIENT_SECRET,
  },
): BuiltInClient | null {
  const buildId = fromBuild.clientId?.trim() ?? "";
  // The build's id comes with the build's secret; never mix two clients.
  const client = buildId
    ? { clientId: buildId, clientSecret: fromBuild.clientSecret?.trim() ?? "" }
    : { clientId: committed.clientId.trim(), clientSecret: committed.clientSecret.trim() };
  return client.clientId ? client : null;
}

export function googleClient(): BuiltInClient | null {
  return resolveGoogleClient({
    clientId:
      typeof __CRONBIRD_GOOGLE_CLIENT_ID__ === "string" ? __CRONBIRD_GOOGLE_CLIENT_ID__ : "",
    clientSecret:
      typeof __CRONBIRD_GOOGLE_CLIENT_SECRET__ === "string"
        ? __CRONBIRD_GOOGLE_CLIENT_SECRET__
        : "",
  });
}
