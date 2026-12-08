import { contextBridge } from "electron";
import type { CronbirdApi } from "./api.js";

/**
 * The only surface the renderer sees. Keep it small and typed; every method
 * added here is reachable by any script that runs in the window.
 */
const api: CronbirdApi = {
  platform: process.platform,
};

contextBridge.exposeInMainWorld("cronbird", api);
