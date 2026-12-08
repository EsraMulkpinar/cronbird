import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { desktopExecArg, setLaunchAtLogin } from "./login-item.js";

let dir = "";
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("setLaunchAtLogin", () => {
  it("uses the OS login items on macOS and Windows", () => {
    const set = vi.fn();
    setLaunchAtLogin(true, {
      platform: "darwin",
      env: {},
      execPath: "/x",
      setLoginItemSettings: set,
    });
    expect(set).toHaveBeenCalledWith({ openAtLogin: true, args: ["--hidden"] });
  });

  it("writes and removes an XDG autostart entry on Linux", () => {
    dir = mkdtempSync(join(tmpdir(), "cronbird-autostart-"));
    const deps = {
      platform: "linux" as const,
      env: { XDG_CONFIG_HOME: dir, APPIMAGE: "/apps/Cronbird.AppImage" },
      execPath: "/tmp/.mount/cronbird",
      setLoginItemSettings: vi.fn(),
    };
    setLaunchAtLogin(true, deps);
    const file = join(dir, "autostart", "cronbird.desktop");
    expect(readFileSync(file, "utf8")).toContain('Exec="/apps/Cronbird.AppImage" --hidden');
    setLaunchAtLogin(false, deps);
    expect(existsSync(file)).toBe(false);
    expect(deps.setLoginItemSettings).not.toHaveBeenCalled();
  });

  it("quotes the Exec path by the desktop entry rules", () => {
    expect(desktopExecArg('/a b/"x"$`%\\')).toBe('"/a b/\\\\"x\\\\"\\\\$\\\\`%%\\\\\\\\"');
    expect(() => desktopExecArg("/apps/x\nHidden=true")).toThrow(/control/);
  });
});
