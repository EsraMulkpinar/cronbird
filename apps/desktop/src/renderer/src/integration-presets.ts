/**
 * Ready-made setups for common tools, so a new integration needs only a token.
 * Every value here comes from the tool's own setup guide; add a preset only
 * when its official instructions can be followed exactly.
 */
export interface IntegrationPreset {
  readonly id: "github" | "github-docker";
  /** Suggested name; the short id is made from it. */
  readonly name: string;
  readonly transport:
    | { readonly type: "http"; readonly url: string }
    | { readonly type: "stdio"; readonly command: string; readonly args: readonly string[] };
  /** The one secret the user types: a header (http) or an environment variable (stdio). */
  readonly secret: { readonly name: string; readonly prefix: string };
  readonly allowedLinkHosts: readonly string[];
}

/** From https://github.com/github/github-mcp-server (remote server, and local with Docker). */
export const PRESETS: readonly IntegrationPreset[] = [
  {
    id: "github",
    name: "GitHub",
    transport: { type: "http", url: "https://api.githubcopilot.com/mcp/" },
    secret: { name: "Authorization", prefix: "Bearer " },
    allowedLinkHosts: ["github.com"],
  },
  {
    id: "github-docker",
    name: "GitHub",
    transport: {
      type: "stdio",
      command: "docker",
      args: [
        "run",
        "-i",
        "--rm",
        "-e",
        "GITHUB_PERSONAL_ACCESS_TOKEN",
        "ghcr.io/github/github-mcp-server",
      ],
    },
    secret: { name: "GITHUB_PERSONAL_ACCESS_TOKEN", prefix: "" },
    allowedLinkHosts: ["github.com"],
  },
];
