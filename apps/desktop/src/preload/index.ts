import { contextBridge, ipcRenderer } from "electron";
import type { CronbirdApi, Topic } from "../shared/api.js";
import { CHANGE_CHANNEL, INVOKE_CHANNEL, METHODS } from "../shared/ipc.js";

/**
 * The only surface the window sees: one async function per method in
 * METHODS, plus change notifications. No Node or Electron object is exposed.
 */
const api: Record<string, unknown> = {
  onChange(listener: (topic: Topic) => void): () => void {
    const handler = (_event: unknown, topic: Topic) => listener(topic);
    ipcRenderer.on(CHANGE_CHANNEL, handler);
    return () => {
      ipcRenderer.removeListener(CHANGE_CHANNEL, handler);
    };
  },
};

for (const [namespace, names] of Object.entries(METHODS)) {
  const group: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  for (const name of names) {
    group[name] = (...args) => ipcRenderer.invoke(INVOKE_CHANNEL, `${namespace}.${name}`, args);
  }
  api[namespace] = Object.freeze(group);
}

contextBridge.exposeInMainWorld("cronbird", Object.freeze(api) as unknown as CronbirdApi);
