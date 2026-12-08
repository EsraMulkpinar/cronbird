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
      `Exec="${exec.replace(/(["\\`$])/g, "\\$1")}" --hidden`,
      "X-GNOME-Autostart-enabled=true",
      "NoDisplay=false",
      "",
    ].join("\n"),
  );
}
