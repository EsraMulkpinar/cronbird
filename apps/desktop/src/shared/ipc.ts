import type { CronbirdApi } from "./api.js";

/** IPC channel for requests from the window; carries a method path and arguments. */
export const INVOKE_CHANNEL = "cronbird:invoke";
/** IPC channel for change notifications from the main process. */
export const CHANGE_CHANNEL = "cronbird:change";

type Namespaces = Exclude<keyof CronbirdApi, "onChange">;
type MethodPath = {
  [N in Namespaces]: `${N}.${Extract<keyof CronbirdApi[N], string>}`;
}[Namespaces];

/**
 * Every method the window may call. The preload builds the API from this list
 * and the main process refuses anything not in it.
 */
export const METHODS = {
  inbox: ["get", "mark", "unmark", "hideFailure"],
  actions: ["approve", "dismiss", "retry", "markChecked", "log"],
  automations: [
    "list",
    "get",
    "save",
    "remove",
    "setEnabled",
    "runNow",
    "dryRun",
    "cancelRun",
    "previewSchedule",
    "openFolder",
  ],
  assistant: ["ask", "cancel", "pickReadTools"],
  runs: ["list", "get"],
  integrations: [
    "list",
    "save",
    "remove",
    "refresh",
    "authorize",
    "cancelSignIn",
    "classify",
    "setToolOn",
    "setAllToolsOn",
    "enableReadTools",
    "enableWriteTools",
    "githubOptions",
    "builtInClients",
    "githubDeviceStart",
    "githubDeviceFinish",
    "setAllowedHosts",
    "claudeCodeApps",
    "addClaudeCodeApp",
  ],
  providers: ["status", "setOpenAiKey"],
  templates: ["list"],
  handoff: ["draft", "start"],
  projects: ["get", "add", "choose", "followDefault"],
  undo: ["list", "add", "complete", "remove"],
  settings: ["get", "update"],
  app: ["info", "openExternal", "updateState", "checkForUpdates", "installUpdate"],
} as const satisfies { [N in Namespaces]: readonly Extract<keyof CronbirdApi[N], string>[] };

export const METHOD_PATHS: ReadonlySet<string> = new Set(
  Object.entries(METHODS).flatMap(([ns, names]) => names.map((n) => `${ns}.${n}`)),
);

export type { MethodPath };
