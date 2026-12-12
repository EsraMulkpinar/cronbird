import { existsSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import electronUpdater from "electron-updater";
import type { UpdateState } from "../shared/api.js";
import type { UpdaterLike } from "./app-core.js";
import type { Logger } from "./logger.js";

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * Update checks against GitHub Releases: the only request Cronbird makes on
 * its own. Off when the user turns it off, and always off in development.
 */
export function createUpdater(options: {
  enabled: boolean;
  log: Logger;
  changed(): void;
}): UpdaterLike {
  const { autoUpdater } = electronUpdater;
  let state: UpdateState = { state: "idle" };
  let enabled = options.enabled;
  let timer: NodeJS.Timeout | null = null;
  const set = (next: UpdateState) => {
    state = next;
    options.changed();
  };

  // A build without an update feed (e.g. `electron-builder --dir` from source)
  // has no app-update.yml: it cannot update, which is not an error.
  const supported = app.isPackaged && existsSync(join(process.resourcesPath, "app-update.yml"));
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = {
    info: (m: unknown) => options.log.info(`updater: ${String(m)}`),
    warn: (m: unknown) => options.log.info(`updater: ${String(m)}`),
    error: (m: unknown) => options.log.error(`updater: ${String(m)}`),
    debug: () => {},
  };
  autoUpdater.on("checking-for-update", () => set({ state: "checking" }));
  autoUpdater.on("update-available", (info) => set({ state: "available", version: info.version }));
  autoUpdater.on("update-not-available", () => set({ state: "none" }));
  autoUpdater.on("update-downloaded", (info) =>
    set({ state: "downloaded", version: info.version }),
  );
  autoUpdater.on("error", (error) => set({ state: "error", error: error.message }));

  const check = async (): Promise<UpdateState> => {
    if (!supported || !enabled) {
      set({ state: "disabled" });
      return state;
    }
    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      set({ state: "error", error: (error as Error).message });
    }
    return state;
  };

  const schedule = () => {
    if (timer) clearInterval(timer);
    timer = null;
    if (supported && enabled) {
      void check();
      timer = setInterval(() => void check(), CHECK_EVERY_MS);
    } else {
      set({ state: "disabled" });
    }
  };
  schedule();

  return {
    state: () => state,
    check,
    install: () => {
      if (state.state === "downloaded") autoUpdater.quitAndInstall();
    },
    setEnabled: (value) => {
      enabled = value;
      schedule();
    },
  };
}
