import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

/**
 * Directories where the CLIs are commonly installed. GUI apps on macOS do not
 * inherit the login shell's PATH, so PATH alone often misses them.
 */
export function commonInstallDirs(env: NodeJS.ProcessEnv, platform = process.platform): string[] {
  const home = env.HOME || env.USERPROFILE || homedir();
  const dirs = [
    path.join(home, ".local", "bin"),
    path.join(home, ".claude", "local"),
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".bun", "bin"),
  ];
  if (platform === "win32") {
    if (env.APPDATA) dirs.push(path.join(env.APPDATA, "npm"));
    if (env.LOCALAPPDATA) dirs.push(path.join(env.LOCALAPPDATA, "Programs"));
  } else {
    dirs.push("/opt/homebrew/bin", "/usr/local/bin");
  }
  return dirs;
}

/** The PATH entries followed by the common install directories, without duplicates. */
export function searchDirs(env: NodeJS.ProcessEnv, platform = process.platform): string[] {
  const pathValue = env.PATH ?? env.Path ?? "";
  const sep = platform === "win32" ? ";" : ":";
  const fromPath = pathValue.split(sep).filter((d) => d.length > 0);
  return [...new Set([...fromPath, ...commonInstallDirs(env, platform)])];
}

/**
 * Finds an executable by name. On Windows it tries the PATHEXT extensions
 * (npm installs `claude.cmd` and `codex.cmd` shims).
 */
export async function findExecutable(
  name: string,
  env: NodeJS.ProcessEnv,
  platform = process.platform,
): Promise<string | null> {
  const exts =
    platform === "win32"
      ? // Not the bare name: npm also installs an extensionless sh script there.
        (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)
      : [""];
  for (const dir of searchDirs(env, platform)) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext.toLowerCase());
      if (await isExecutableFile(candidate, platform)) return candidate;
    }
  }
  return null;
}

async function isExecutableFile(file: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    const info = await stat(file);
    if (!info.isFile()) return false;
    if (platform !== "win32") await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
