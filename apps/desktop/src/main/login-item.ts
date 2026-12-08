import { mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { writeFileAtomic } from "./fs-util.js";

export interface LoginItemDeps {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  execPath: string;
  /** Electron's app.setLoginItemSettings (macOS and Windows). */
  setLoginItemSettings(settings: { openAtLogin: boolean; args?: string[] }): void;
}

/**
 * Starts Cronbird at login, hidden in the tray. macOS and Windows use the OS
 * login items; Linux uses an XDG autostart entry.
 */
export function setLaunchAtLogin(enabled: boolean, deps: LoginItemDeps): void {
  if (deps.platform !== "linux") {
    deps.setLoginItemSettings({ openAtLogin: enabled, args: ["--hidden"] });
    return;
  }
  const dir = join(deps.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "autostart");
  const file = join(dir, "cronbird.desktop");
  if (!enabled) {
    rmSync(file, { force: true });
    return;
  }
  // An AppImage runs from a temporary mount; its own path is in APPIMAGE.
  const exec = deps.env.APPIMAGE || deps.execPath;
  mkdirSync(dir, { recursive: true });
  writeFileAtomic(
    file,
    [
      "[Desktop Entry]",
      "Type=Application",
      "Name=Cronbird",
      `Exec=${desktopExecArg(exec)} --hidden`,
      "X-GNOME-Autostart-enabled=true",
      "NoDisplay=false",
      "",
    ].join("\n"),
  );
}

/**
 * Quotes a path for a desktop entry's Exec key: inside double quotes `"`, `` ` ``,
 * `$` and `\` get a backslash, then every backslash is doubled again for the
 * string value, and `%` becomes `%%`. Control characters would add keys or
 * break the entry, so such a path is refused.
 */
export function desktopExecArg(path: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the point
  if (/[\u0000-\u001f\u007f]/.test(path))
    throw new Error("The app path contains control characters.");
  const quoted = path.replace(/(["`$\\])/g, "\\$1").replaceAll("\\", "\\\\");
  return `"${quoted.replaceAll("%", "%%")}"`;
}
