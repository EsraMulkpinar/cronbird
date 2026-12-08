import { execFile } from "node:child_process";
import { findExecutable } from "@cronbird/runners";

/**
 * "Use my GitHub CLI sign-in": the token `gh` already holds, read when a
 * connection is made and sent only to GitHub's MCP server. It is never logged
 * or stored (docs/adr/0010-github-sign-in.md).
 */
export interface GhCli {
  /** Whether a `gh` executable is on the PATH. */
  available(): Promise<boolean>;
  /** The token for github.com; throws a plain message when gh cannot give one. */
  token(): Promise<string>;
}

export const GH_NOT_SIGNED_IN =
  "The GitHub CLI is not signed in. Run gh auth login, then try again.";
export const GH_MISSING = "The GitHub CLI (gh) was not found.";

export function ghCli(
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = 5000,
  find: () => Promise<string | null> = () => findExecutable("gh", env),
): GhCli {
  return {
    available: async () => (await find()) !== null,
    token: async () => {
      const gh = await find();
      if (!gh) throw new Error(GH_MISSING);
      const out = await new Promise<string>((resolve, reject) => {
        execFile(
          gh,
          ["auth", "token", "--hostname", "github.com"],
          { timeout: timeoutMs, env, windowsHide: true, maxBuffer: 64 * 1024 },
          // The error text may echo what gh printed; do not pass it on.
          (error, stdout) =>
            error ? reject(new Error(GH_NOT_SIGNED_IN)) : resolve(String(stdout)),
        );
      });
      const token = out.trim();
      if (!/^[\w.-]{10,400}$/.test(token)) throw new Error(GH_NOT_SIGNED_IN);
      return token;
    },
  };
}
