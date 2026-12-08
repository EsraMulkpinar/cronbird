import { contextBridge } from "electron";

/** Placeholder until the main process wiring lands. */
contextBridge.exposeInMainWorld("cronbird", {});
