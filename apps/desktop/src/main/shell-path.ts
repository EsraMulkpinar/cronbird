import { execFile } from "node:child_process";
import { delimiter, posix, win32 } from "node:path";
import { searchDirs } from "@cronbird/runners";

const MARK = "__CRONBIRD_PATH__";

/**
 * Apps started from the Dock, Finder or a desktop launcher do not get the PATH
 * of the user's shell, so `npx`, `uvx`, `docker` or a Node version manager's
 * binaries would not be found when starting stdio MCP servers and CLIs. Ask
 * the login shell once (with a short timeout) and add the common install
 * folders. Windows apps inherit the user's PATH, so only the folders are added.
 */
export async function fullPath(
  env: NodeJS.ProcessEnv,
  platform = process.platform,
): Promise<string> {
  const fromShell = platform === "win32" ? "" : await loginShellPath(env);
  // The process PATH wins; the login shell only adds directories it lacks.
  const merged = [env.PATH ?? env.Path ?? "", fromShell].filter(Boolean).join(delimiter);
  // Relative entries (".", "node_modules/.bin") would resolve against
  // whatever the working directory happens to be: drop them.
  return searchDirs({ ...env, PATH: merged }, platform)
    .filter((dir) => (platform === "win32" ? win32.isAbsolute(dir) : posix.isAbsolute(dir)))
    .join(delimiter);
}

function loginShellPath(env: NodeJS.ProcessEnv): Promise<string> {
  const shell = env.SHELL || "/bin/sh";
  return new Promise((resolve) => {
    execFile(
      shell,
      ["-ilc", `printf '${MARK}%s${MARK}' "$PATH"`],
      { timeout: 3000, env: { ...env, DISABLE_AUTO_UPDATE: "true" } },
      (_error, stdout) => {
        const match = new RegExp(`${MARK}(.*)${MARK}`).exec(String(stdout ?? ""));
        resolve(match?.[1] ?? "");
      },
    );
  });
}
