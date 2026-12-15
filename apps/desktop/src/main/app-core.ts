import { randomUUID } from "node:crypto";
import {
  type Action,
  type ActionState,
  ASSISTANT_SYSTEM_PROMPT,
  type AssistantContext,
  type AssistantInboxEntry,
  type Automation,
  automationVersion,
  buildAssistantPrompt,
  buildToolPickPrompt,
  type ChatMessage,
  type ClaudeCodeServer,
  checkAutomationTools,
  classifyTool,
  claudeCodeIntegrationId,
  type DiscoveredTool,
  draftIntegrations,
  effectiveClass,
  enableReadTools,
  enableWriteTools,
  hostAllowed,
  type Integration,
  type IntegrationTransport,
  isSafeWebUrl,
  isSlug,
  isValidHostPattern,
  onClass,
  PROVIDER_KINDS,
  type ProviderKind,
  parseAssistantReply,
  parseToolPick,
  type Runner,
  readToolCandidates,
  reconcileTools,
  switchTool,
  TOOL_PICK_SYSTEM_PROMPT,
  type ToolArgs,
  type ToolClass,
  tomorrowMorning,
  toolRefKey,
  transition,
  upcoming,
  validateSchedule,
  writeToolCandidates,
} from "@cronbird/core";
import type { InboxEntry, RunDetail, Store } from "@cronbird/store";
import type {
  AppInfo,
  AssistantResult,
  AutomationInput,
  AutomationView,
  ConnectionState,
  CronbirdApi,
  InboxEntryView,
  IntegrationInput,
  IntegrationView,
  ProjectsView,
  ProviderInfo,
  RunSummary,
  RunView,
  Settings,
  TemplateView,
  Topic,
  UpdateState,
} from "../shared/api.js";
import { INBOX_MARKS } from "../shared/api.js";
import { CATALOG, catalogEntryFor, SETUP_GUIDE_HOSTS } from "../shared/catalog.js";
import { type Locale, translator } from "../shared/i18n.js";
import type { AutomationRepo } from "./automation-repo.js";
import type { GhCli } from "./gh-cli.js";
import { type FetchLike, pollForToken, requestDeviceCode } from "./github-device.js";
import { GITHUB_MCP_SCOPES, GITHUB_MCP_URL } from "./github-oauth.js";
import type { Handoff } from "./handoff.js";
import { reposIn, toProject } from "./projects.js";
import type { RunService } from "./run-service.js";
import type { Scheduler } from "./scheduler.js";
import { type SecretStore, secretKeys } from "./secrets.js";

/** What the app needs from the upstream MCP connections (packages/gateway UpstreamPool). */
export interface UpstreamLike {
  listTools(integration: Integration): Promise<DiscoveredTool[]>;
  authorize(integration: Integration, signal?: AbortSignal): Promise<void>;
  status(integrationId: string): ConnectionState;
  disconnect(integrationId: string): Promise<void>;
}

/** Executes an approved action (packages/gateway approveAndExecute, bound to the pool). */
export type ExecuteApproved = (action: Action, edits: ToolArgs) => Promise<Action>;

export interface UpdaterLike {
  state(): UpdateState;
  check(): Promise<UpdateState>;
  install(): void;
  setEnabled(enabled: boolean): void;
}

export interface AppCoreDeps {
  store: Store;
  repo: AutomationRepo;
  runs: RunService;
  scheduler: Scheduler;
  secrets: SecretStore;
  upstream: UpstreamLike;
  /** GitHub sign-in without Dynamic Client Registration (device flow, GitHub CLI). */
  github: {
    clientId(): string;
    readonly cli: GhCli;
    readonly fetch: FetchLike;
  };
  /**
   * Cronbird's own OAuth client for a provider ("Google") in this build, or
   * null (docs/adr/0016-built-in-google-client.md).
   */
  builtInClient?(provider: string): { readonly clientId: string } | null;
  execute: ExecuteApproved;
  /** Apps connected in Claude Code (`claude mcp list`); unset where Claude Code is not offered. */
  claudeCode?: { listServers(): Promise<ClaudeCodeServer[]> };
  runnerFor(kind: ProviderKind): Runner;
  /** Templates in the UI language (from the language setting). */
  templates(language: Settings["language"]): readonly TemplateView[];
  /** The UI locale for a language setting ("system" follows the OS). Default: English for "system". */
  locale?(language: Settings["language"]): Locale;
  handoff: Handoff;
  chooseFolder(): Promise<string | null>;
  updater: UpdaterLike;
  info: Omit<AppInfo, "automationsDir">;
  openPath(path: string): Promise<void>;
  openExternal(url: string): Promise<void>;
  setLaunchAtLogin(enabled: boolean): void;
  changed(topic: Topic): void;
  now?(): Date;
}

export const DEFAULT_SETTINGS: Settings = {
  language: "system",
  theme: "system",
  updateChecks: true,
  launchAtLogin: false,
  notifications: true,
  defaultProvider: "claude-cli",
  defaultTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  onboardingDone: false,
  paused: false,
};

/** Hosts the app's own links (docs, releases) may point to. */
const APP_HOSTS = ["github.com"];

/**
 * Everything the window can ask for, in plain TypeScript. The IPC layer only
 * forwards calls here; every input from the window is treated as untrusted.
 */
export class AppCore implements Omit<CronbirdApi, "onChange"> {
  readonly #d: AppCoreDeps;
  /** Sign-ins waiting for the user, by integration id. */
  readonly #signIns = new Map<string, AbortController>();
  readonly #devicePolls = new Map<string, Promise<void>>();
  /** The assistant answer being written, if any. */
  #asking: AbortController | null = null;

  constructor(deps: AppCoreDeps) {
    this.#d = deps;
  }

  #now(): Date {
    return this.#d.now?.() ?? new Date();
  }

  // Settings -------------------------------------------------------------------

  settingsValue(): Settings {
    return { ...DEFAULT_SETTINGS, ...this.#d.store.getSetting<Partial<Settings>>("settings", {}) };
  }

  readonly settings: CronbirdApi["settings"] = {
    get: async () => this.settingsValue(),
    update: async (patch) => {
      const current = this.settingsValue();
      const next: Settings = { ...current, ...sanitizeSettings(patch) };
      this.#d.store.setSetting("settings", next);
      if (next.launchAtLogin !== current.launchAtLogin)
        this.#d.setLaunchAtLogin(next.launchAtLogin);
      if (next.updateChecks !== current.updateChecks) this.#d.updater.setEnabled(next.updateChecks);
      if (current.paused && !next.paused) {
        // Coming back from a pause must not fire the due times that passed.
        for (const file of this.#d.repo.list()) {
          if (file.automation) this.#d.scheduler.rebaseline(file.automation);
        }
      }
      this.#d.changed("settings");
      if (next.paused !== current.paused) this.#d.changed("automations");
      return next;
    },
  };

  // Inbox ----------------------------------------------------------------------

  #names(): Map<string, string> {
    return new Map(
      this.#d.repo.list().map((f) => [f.id, f.automation?.name ?? f.id] as [string, string]),
    );
  }

  /** Failed runs the user took off the list: automation id to run id. */
  #hiddenFailures(): Readonly<Record<string, string>> {
    return this.#d.store.getSetting<Record<string, string>>("hiddenFailures", {});
  }

  readonly inbox: CronbirdApi["inbox"] = {
    get: async () => {
      const names = this.#names();
      const view = (e: InboxEntry): InboxEntryView => ({
        item: e.item,
        actions: e.actions,
        seen: e.seen,
        ...(e.mark && e.mark !== "deleted" ? { mark: e.mark } : {}),
        ...(e.until ? { until: e.until } : {}),
        ...(e.replacedBy ? { replacedBy: e.replacedBy } : {}),
        automationName: names.get(e.item.automationId) ?? e.item.automationId,
      });
      const now = this.#now().toISOString();
      const hiddenFailures = this.#hiddenFailures();
      return {
        entries: this.#d.store
          .inbox()
          .filter((e) => e.mark !== "deleted")
          .map(view),
        attention: this.#d.store.actionsNeedingAttention().map(view),
        failing: this.#d.store
          .latestRuns()
          .filter((r) => r.status === "failed" && names.has(r.automationId))
          .filter((r) => hiddenFailures[r.automationId] !== r.id)
          .map((r) => ({
            automationId: r.automationId,
            name: names.get(r.automationId) ?? r.automationId,
            error: r.error ?? "",
          })),
        undoDue: this.#d.store.listUndo().filter((u) => u.due <= now),
      };
    },
    mark: async (subject, signature, mark) => {
      if (!INBOX_MARKS.includes(mark)) throw new Error("Unknown mark.");
      const now = this.#now();
      this.#d.store.snooze(
        str(subject, 300),
        str(signature, 100),
        now.toISOString(),
        mark === "tomorrow" ? "later" : mark,
        mark === "tomorrow" ? tomorrowMorning(now).toISOString() : undefined,
      );
      this.#d.changed("inbox");
    },
    unmark: async (subject) => {
      this.#d.store.unsnooze(str(subject, 300));
      this.#d.changed("inbox");
    },
    hideFailure: async (automationId, hidden) => {
      const id = str(automationId, 100);
      const run = this.#d.store.latestRuns().find((r) => r.automationId === id);
      const { [id]: _was, ...rest } = this.#hiddenFailures();
      this.#d.store.setSetting(
        "hiddenFailures",
        hidden === true && run?.status === "failed" ? { ...rest, [id]: run.id } : rest,
      );
      this.#d.changed("inbox");
    },
  };

  // Actions --------------------------------------------------------------------

  readonly actions: CronbirdApi["actions"] = {
    approve: async (actionId, edits) => {
      const action = this.#requireAction(actionId);
      if (action.state !== "proposed") throw new Error(`This action is already ${action.state}.`);
      this.#checkActionStillAllowed(action);
      const cleanEdits = sanitizeEdits(edits, action.editable, action.args);
      try {
        const result = await this.#d.execute(action, cleanEdits);
        // Sent: the item is dealt with, so it stops counting as waiting.
        const item = result.state === "done" ? this.#d.store.getItem(action.itemId) : null;
        if (item) this.#d.store.snooze(item.subject, item.signature, this.#now().toISOString());
        return result;
      } finally {
        this.#d.changed("inbox");
      }
    },
    dismiss: async (actionId) => this.#transition(actionId, { type: "dismiss" }, "dismiss"),
    retry: async (actionId) => this.#transition(actionId, { type: "reset" }, "retry"),
    markChecked: async (actionId) => {
      const action = this.#requireAction(actionId);
      if (action.state !== "unknown" || !this.#d.store.markUnknownChecked(action.id)) {
        throw new Error(`This action is already ${action.state}.`);
      }
      this.#d.changed("inbox");
    },
    log: async (actionId) => this.#d.store.actionLog(str(actionId, 100)),
  };

  #requireAction(id: string): Action {
    const action = this.#d.store.getAction(str(id, 100));
    if (!action) throw new Error("No such action.");
    return action;
  }

  /**
   * An action proposed earlier is only executed if it would still be proposed
   * today: its automation still lists the tool as an action, and the tool is
   * still classified write (and unchanged since the user reviewed it). Its
   * precondition, which Cronbird calls right before, must still be a read tool
   * the automation lists. Dry-run proposals are never executed.
   */
  #checkActionStillAllowed(action: Action): void {
    const run = this.#d.store.getRun(action.runId);
    if (run?.trigger === "dry-run") throw new Error("Actions from a dry run cannot be sent.");
    const automation = run ? this.#d.repo.get(run.automationId)?.automation : null;
    const key = toolRefKey(action.tool);
    if (!automation?.actionTools.some((t) => toolRefKey(t) === key)) {
      throw new Error(`${key} is no longer an action tool of this automation.`);
    }
    const integration = this.#d.store.getIntegration(action.tool.integrationId);
    const tool = integration?.tools.find((t) => t.name === action.tool.tool);
    if (!tool || effectiveClass(tool) !== "write") {
      throw new Error(`${key} is not classified as a write tool any more.`);
    }
    if (action.precondition) {
      const pre = action.precondition.tool;
      const preKey = toolRefKey(pre);
      const preTool = this.#d.store
        .getIntegration(pre.integrationId)
        ?.tools.find((t) => t.name === pre.tool);
      if (
        !automation.readTools.some((t) => toolRefKey(t) === preKey) ||
        !preTool ||
        effectiveClass(preTool) !== "read"
      ) {
        throw new Error(
          `${preKey}, which checks this action first, is no longer an allowed read tool.`,
        );
      }
    }
  }

  #transition(
    actionId: string,
    event: { type: "dismiss" } | { type: "reset" },
    name: string,
  ): Action {
    const action = this.#requireAction(actionId);
    const result = transition(action, event);
    if (!result.ok) throw new Error(result.reason);
    if (!this.#d.store.updateAction(result.action, action.state as ActionState, name)) {
      throw new Error("The action changed in the meantime. Try again.");
    }
    this.#d.changed("inbox");
    return result.action;
  }

  // Automations ----------------------------------------------------------------

  #automationView(id: string): AutomationView | null {
    const file = this.#d.repo.get(id);
    if (!file) return null;
    const [last] = this.#d.store.listRuns({ automationId: id, limit: 1 });
    const integrations = this.#d.store.listIntegrations();
    return {
      id: file.id,
      automation: file.automation,
      fileErrors: file.errors,
      toolProblems: file.automation ? checkAutomationTools(file.automation, integrations) : [],
      lastRun: last ? summary(last) : null,
      running: this.#d.runs.isRunning(id),
      nextDueAt:
        file.automation && !this.settingsValue().paused
          ? this.#d.scheduler.nextDueAt(file.automation)
          : null,
      filePath: file.path,
    };
  }

  readonly automations: CronbirdApi["automations"] = {
    list: async () =>
      this.#d.repo
        .list()
        .map((f) => this.#automationView(f.id))
        .filter((v): v is AutomationView => v !== null),
    get: async (id) => this.#automationView(str(id, 100)),
    save: async (input, id, expectedVersion) => {
      if (expectedVersion !== undefined) {
        // An assistant card's Apply: only onto the automation the card was made from.
        const current = id === undefined ? undefined : this.#d.repo.get(str(id, 100))?.automation;
        if (!current || automationVersion(current) !== str(expectedVersion, 100)) {
          return {
            ok: false,
            conflict: true,
            errors: ["This automation changed after you saw this card. Ask again."],
          };
        }
      }
      const automation = toAutomation(input);
      if ("errors" in automation) return { ok: false, errors: automation.errors };
      // An enabled automation without read tools would fail on every schedule.
      if (automation.enabled && automation.readTools.length === 0) {
        return {
          ok: false,
          errors: ["readTools: an enabled automation needs at least one read tool"],
        };
      }
      const result = this.#d.repo.save(automation, id === undefined ? undefined : str(id, 100));
      if (result.ok) {
        const saved = this.#d.repo.get(result.id)?.automation;
        if (saved) this.#d.scheduler.rebaseline(saved);
        this.#d.changed("automations");
      }
      return result;
    },
    remove: async (id) => {
      const key = str(id, 100);
      // Its history holds the record of what is being sent; keep it until done.
      if (this.#d.store.hasActionInFlight(key)) {
        throw new Error("An action of this automation is being sent. Try again in a moment.");
      }
      this.#d.repo.remove(key);
      this.#d.store.deleteRunsOf(key);
      this.#d.changed("automations");
      this.#d.changed("inbox");
      this.#d.changed("runs");
    },
    setEnabled: async (id, enabled) => {
      const file = this.#d.repo.get(str(id, 100));
      if (!file?.automation)
        throw new Error("This automation has errors and cannot be changed here.");
      if (enabled && file.automation.readTools.length === 0) {
        throw new Error("Choose at least one read tool before turning this automation on.");
      }
      const { id: _id, ...rest } = file.automation;
      const result = this.#d.repo.save({ ...rest, enabled: Boolean(enabled) }, file.id);
      if (!result.ok) throw new Error(result.errors.join("; "));
      const saved = this.#d.repo.get(file.id)?.automation;
      if (saved) this.#d.scheduler.rebaseline(saved);
      this.#d.changed("automations");
    },
    runNow: async (id) => this.#start(id, "manual"),
    dryRun: async (id) => this.#start(id, "dry-run"),
    cancelRun: async (runId) => this.#d.runs.cancel(str(runId, 100)),
    previewSchedule: async (cron, timeZone) => {
      const schedule = { cron: str(cron, 200), timeZone: str(timeZone, 100), catchUpMinutes: 0 };
      const error = validateSchedule(schedule);
      if (error) return { ok: false, error, next: [] };
      return {
        ok: true,
        next: upcoming(schedule, this.#now(), 3).map((d) => d.toISOString()),
      };
    },
    openFolder: async () => this.#d.openPath(this.#d.repo.dir),
  };

  #locale(): Locale {
    const language = this.settingsValue().language;
    return this.#d.locale?.(language) ?? (language === "tr" ? "tr" : "en");
  }

  // Assistant ------------------------------------------------------------------

  readonly assistant: CronbirdApi["assistant"] = {
    ask: async (messages) => this.#ask(messages),
    cancel: async () => {
      this.#asking?.abort();
    },
    pickReadTools: async (integrationId, automation) =>
      this.#pickReadTools(integrationId, automation),
  };

  /** The default provider, if it is ready; null otherwise. */
  async #readyRunner(): Promise<Runner | null> {
    const runner = this.#d.runnerFor(this.settingsValue().defaultProvider);
    const status = await runner.detect().catch(() => null);
    return status?.state === "ready" ? runner : null;
  }

  #beginAsking(): AbortController {
    this.#asking?.abort();
    const controller = new AbortController();
    this.#asking = controller;
    return controller;
  }

  /**
   * What the assistant sees: bounded, and only what the user already sees in
   * the app. No secrets, tokens, headers, URLs or tool schemas; only read
   * tools that are On. It goes to the user's own AI provider.
   */
  #assistantContext(): AssistantContext {
    const settings = this.settingsValue();
    const integrations = this.#d.store.listIntegrations();
    const names = this.#names();
    const automations = this.#d.repo
      .list()
      .map((f) => f.automation)
      .filter((a): a is Automation => a !== null && a !== undefined);
    const connectedUrls = new Set(
      integrations.map((i) => (i.transport.type === "http" ? i.transport.url : "")),
    );
    const notConnected = CATALOG.filter(
      (e) => !connectedUrls.has(e.url) && !integrations.some((i) => i.id === e.id),
    ).map((e) => e.name);
    const entry = (e: ReturnType<Store["inbox"]>[number], state: string): AssistantInboxEntry => ({
      id: e.item.id,
      title: e.item.title,
      automationId: e.item.automationId,
      automationName: names.get(e.item.automationId) ?? e.item.automationId,
      summary: [e.item.reason, e.item.body.slice(0, 200)].filter(Boolean).join(" "),
      state,
    });
    const inbox = [
      ...this.#d.store
        .inbox()
        .filter((e) => !e.seen)
        .map((e) =>
          entry(e, e.actions.some((a) => a.state === "proposed") ? "approval waiting" : "new"),
        ),
      ...this.#d.store
        .actionsNeedingAttention()
        .map((e) =>
          entry(
            e,
            `action ${e.actions.find((a) => a.state !== "done" && a.state !== "dismissed")?.state ?? "needs a look"}`,
          ),
        ),
    ];
    const runs = this.#d.store.listRuns({ limit: 20 }).map((r) => ({
      id: r.id,
      automationId: r.automationId,
      automationName: names.get(r.automationId) ?? r.automationId,
      status: r.status,
      trigger: r.trigger,
      startedAt: r.startedAt,
      ...(r.error ? { error: r.error } : {}),
    }));
    return {
      now: this.#now(),
      timeZone: settings.defaultTimeZone,
      language: this.#locale(),
      provider: settings.defaultProvider,
      integrations: draftIntegrations(integrations),
      templates: this.#d.templates(settings.language).map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        cron: t.schedule.cron,
        prompt: t.prompt,
        readTools: t.suggestedReadTools,
      })),
      automations,
      notConnected,
      inbox,
      runs,
    };
  }

  /**
   * One text-only answer from the default provider (no tools, no MCP), parsed
   * as untrusted data. One retry with the parse error, then a plain "say it
   * differently". Nothing is saved or changed here.
   */
  async #ask(input: unknown): Promise<AssistantResult> {
    const messages = checkMessages(input);
    if ("error" in messages) throw new Error(messages.error);
    const runner = await this.#readyRunner();
    if (!runner) return { kind: "no-provider" };
    const controller = this.#beginAsking();
    const ctx = this.#assistantContext();
    try {
      let previousError: string | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        const answer = await runner.complete({
          system: ASSISTANT_SYSTEM_PROMPT,
          prompt: buildAssistantPrompt(messages.messages, ctx, previousError),
          model: "",
          timeoutMs: DRAFT_TIMEOUT_MS,
          signal: controller.signal,
        });
        if (!answer.ok) {
          return answer.reason === "cancelled"
            ? { kind: "cancelled" }
            : { kind: "error", error: answer.error };
        }
        const parsed = parseAssistantReply(answer.text, ctx);
        if (parsed.ok) return parsed.reply;
        previousError = parsed.error;
      }
      return { kind: "question", text: translator(ctx.language)("chat.unclear") };
    } finally {
      if (this.#asking === controller) this.#asking = null;
    }
  }

  async #pickReadTools(id: unknown, automation: unknown) {
    const integration = this.#requireIntegration(str(id, 100));
    const a = automation as { name?: unknown; prompt?: unknown; changes?: unknown } | null;
    const request = {
      name: str(a?.name ?? "", 200),
      prompt: str(a?.prompt ?? "", 4000),
      changes: a?.changes === true,
    };
    const candidates = readToolCandidates(integration.tools);
    // Change tools the card may offer as "asks first"; never destructive ones.
    const writeCandidates = writeToolCandidates(integration.tools);
    const named =
      (from: readonly { name: string; description: string }[]) => (names: readonly string[]) =>
        from
          .filter((t) => names.includes(t.name))
          .map((t) => ({ name: t.name, description: t.description.slice(0, 200) }));
    const described = named(candidates);
    const describedWrites = named(writeCandidates);
    const all = candidates.map((t) => t.name);
    if (candidates.length === 0) return { kind: "tools" as const, tools: [], writeTools: [] };
    // A small server that makes no changes: offer all of its read-only tools
    // without asking the AI.
    if (candidates.length <= 3 && writeCandidates.length === 0)
      return { kind: "tools" as const, tools: described(all), writeTools: [] };
    const runner = await this.#readyRunner();
    if (!runner) return { kind: "no-provider" as const };
    const controller = this.#beginAsking();
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const answer = await runner.complete({
          system: TOOL_PICK_SYSTEM_PROMPT,
          prompt: buildToolPickPrompt(request, integration.name, candidates, writeCandidates),
          model: "",
          timeoutMs: DRAFT_TIMEOUT_MS,
          signal: controller.signal,
        });
        if (!answer.ok) {
          return answer.reason === "cancelled"
            ? { kind: "cancelled" as const }
            : { kind: "error" as const, error: answer.error };
        }
        const picked = parseToolPick(answer.text, candidates, writeCandidates);
        if (picked.ok)
          return {
            kind: "tools" as const,
            tools: described(candidates.length <= 3 ? all : picked.tools),
            writeTools: describedWrites(picked.writeTools),
          };
      }
      return { kind: "tools" as const, tools: [], writeTools: [] };
    } finally {
      if (this.#asking === controller) this.#asking = null;
    }
  }

  async #start(id: string, trigger: "manual" | "dry-run") {
    const file = this.#d.repo.get(str(id, 100));
    if (!file?.automation) return { error: "This automation has errors. Fix the file first." };
    return this.#d.runs.start(file.automation, trigger);
  }

  // Runs -----------------------------------------------------------------------

  readonly runs: CronbirdApi["runs"] = {
    list: async (automationId) =>
      this.#d.store
        .listRuns(automationId === undefined ? {} : { automationId: str(automationId, 100) })
        .map(summary),
    get: async (runId) => {
      const run = this.#d.store.getRun(str(runId, 100));
      if (!run) return null;
      const names = this.#names();
      const view: RunView = {
        ...summary(run),
        warnings: run.warnings,
        note: run.note,
        logTail: run.logTail ?? "",
        calls: this.#d.store.listToolCalls(run.id),
        items: this.#d.store.listRunItems(run.id).map((e) => ({
          item: e.item,
          actions: e.actions,
          seen: e.seen,
          automationName: names.get(e.item.automationId) ?? e.item.automationId,
        })),
      };
      return view;
    },
  };

  // Integrations ---------------------------------------------------------------

  #integrationView(integration: Integration): IntegrationView {
    const usedBy = this.#d.repo
      .list()
      .filter((f) =>
        [...(f.automation?.readTools ?? []), ...(f.automation?.actionTools ?? [])].some(
          (r) => r.integrationId === integration.id,
        ),
      )
      .map((f) => f.automation?.name ?? f.id);
    return { integration, connection: this.#d.upstream.status(integration.id), usedBy };
  }

  #beginSignIn(id: string): AbortController {
    this.#signIns.get(id)?.abort();
    const controller = new AbortController();
    this.#signIns.set(id, controller);
    return controller;
  }

  #endSignIn(id: string, controller: AbortController): void {
    if (this.#signIns.get(id) === controller) this.#signIns.delete(id);
  }

  #switchTools(id: string, pick: (name: string) => boolean, on: boolean): void {
    const integration = this.#requireIntegration(id);
    if (on !== true && on !== false) throw new Error("Invalid value.");
    this.#d.store.saveIntegration({
      ...integration,
      tools: integration.tools.map((t) => (pick(t.name) ? switchTool(t, on) : t)),
    });
    this.#d.changed("integrations");
    this.#d.changed("automations");
  }

  #requireIntegration(id: string): Integration {
    const integration = this.#d.store.getIntegration(str(id, 100));
    if (!integration) throw new Error("No such integration.");
    return integration;
  }

  readonly integrations: CronbirdApi["integrations"] = {
    list: async () => this.#d.store.listIntegrations().map((i) => this.#integrationView(i)),
    save: async (input) => {
      const checked = checkIntegrationInput(input);
      if ("error" in checked) return { ok: false, error: checked.error };
      const existing = this.#d.store.getIntegration(checked.id);
      if (checked.isNew && existing) {
        return { ok: false, error: `An integration with the id "${checked.id}" already exists.` };
      }
      // Cronbird's own client: only for a catalog app whose provider this build has one for.
      let builtIn: { clientId: string } | null = null;
      if (checked.transport.type === "http" && checked.transport.oauthClient) {
        if ("builtIn" in checked.transport.oauthClient) {
          const provider = catalogEntryFor(checked.transport.url)?.ownClient?.provider;
          builtIn = provider ? (this.#d.builtInClient?.(provider) ?? null) : null;
          if (!builtIn) return { ok: false, error: "This build has no sign-in for this app." };
        }
      }
      const ownClient =
        checked.transport.type === "http" &&
        checked.transport.oauthClient &&
        !("builtIn" in checked.transport.oauthClient)
          ? checked.transport.oauthClient
          : undefined;
      const clientId = builtIn?.clientId ?? ownClient?.clientId;
      const transport: IntegrationTransport =
        checked.transport.type === "stdio"
          ? {
              type: "stdio",
              command: checked.transport.command,
              args: checked.transport.args,
              secretEnv: Object.keys(checked.transport.secretEnv),
            }
          : {
              type: "http",
              url: checked.transport.url,
              ...(checked.transport.auth ? { auth: checked.transport.auth } : {}),
              ...(clientId
                ? {
                    oauthClient: {
                      clientId,
                      ...ownClientSettings(checked.transport.url),
                      ...(builtIn ? { builtIn: true } : {}),
                    },
                  }
                : {}),
              ...(Object.keys(checked.transport.secretHeaders).length > 0
                ? { secretHeaders: Object.keys(checked.transport.secretHeaders) }
                : {}),
            };
      // A different server is a new trust decision: its sign-in and stored
      // secrets are not carried over, and its tools start blocked again.
      const sameServer = existing !== null && sameEndpoint(existing.transport, transport);
      const secretValues =
        checked.transport.type === "stdio"
          ? checked.transport.secretEnv
          : checked.transport.secretHeaders;
      const names = Object.keys(secretValues);
      if (existing && !sameServer) {
        const missing = names.filter((n) => secretValues[n] === "");
        if (missing.length > 0) {
          return {
            ok: false,
            error: `The server changed, so enter the value of ${missing.join(", ")} again.`,
          };
        }
      }
      const oldNames = !existing
        ? []
        : existing.transport.type === "stdio"
          ? existing.transport.secretEnv
          : existing.transport.type === "http"
            ? (existing.transport.secretHeaders ?? [])
            : [];
      // Secret values go to the keychain; an empty value keeps the stored one
      // (the window never sees secrets). Names no longer used are deleted.
      const oldClientId =
        existing?.transport.type === "http" ? existing.transport.oauthClient?.clientId : undefined;
      const sameClient = sameServer && oldClientId === clientId;
      try {
        for (const [name, value] of Object.entries(secretValues)) {
          if (value !== "") this.#d.secrets.set(secretKeys.integrationEnv(checked.id, name), value);
        }
        if (ownClient && ownClient.clientSecret !== "") {
          this.#d.secrets.set(
            secretKeys.integrationOAuthClientSecret(checked.id),
            ownClient.clientSecret,
          );
        }
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
      // Another client (or none, or the built-in one, whose secret is never
      // stored): its secret and the tokens it got do not carry over.
      if (builtIn || (!sameClient && (!ownClient || ownClient.clientSecret === ""))) {
        this.#d.secrets.delete(secretKeys.integrationOAuthClientSecret(checked.id));
      }
      if (existing && sameServer && !sameClient) {
        this.#d.secrets.delete(secretKeys.integrationOAuth(existing.id));
      }
      for (const old of oldNames) {
        if (!names.includes(old))
          this.#d.secrets.delete(secretKeys.integrationEnv(checked.id, old));
      }
      if (existing && !sameServer) this.#d.secrets.delete(secretKeys.integrationOAuth(existing.id));
      const integration: Integration = {
        id: checked.id,
        name: checked.name,
        transport,
        tools: sameServer ? existing.tools : [],
        allowedLinkHosts: checked.allowedLinkHosts,
        createdAt: existing?.createdAt ?? this.#now().toISOString(),
      };
      this.#d.store.saveIntegration(integration);
      await this.#d.upstream.disconnect(integration.id);
      this.#d.changed("integrations");
      return { ok: true };
    },
    remove: async (id) => {
      const integration = this.#requireIntegration(id);
      // A sign-in still waiting must not store a token after its keys are gone.
      this.#signIns.get(integration.id)?.abort();
      this.#devicePolls.delete(integration.id);
      await this.#d.upstream.disconnect(integration.id);
      this.#d.secrets.deletePrefix(secretKeys.integrationPrefix(integration.id));
      this.#d.store.deleteIntegration(integration.id);
      this.#d.changed("integrations");
      this.#d.changed("automations");
    },
    refresh: async (id) => {
      const integration = this.#requireIntegration(id);
      try {
        const discovered = await this.#d.upstream.listTools(integration);
        const updated: Integration = {
          ...integration,
          tools: reconcileTools(integration.tools, discovered),
        };
        this.#d.store.saveIntegration(updated);
        this.#d.changed("integrations");
        this.#d.changed("automations");
        return this.#integrationView(updated);
      } catch {
        this.#d.changed("integrations");
        return this.#integrationView(integration);
      }
    },
    authorize: async (id) => {
      let integration = this.#requireIntegration(id);
      let t = integration.transport;
      // A newer build may ship another built-in client: sign in again with it.
      if (t.type === "http" && t.oauthClient?.builtIn) {
        const provider = catalogEntryFor(t.url)?.ownClient?.provider;
        const current = provider ? this.#d.builtInClient?.(provider) : null;
        if (!current) throw new Error("This build has no sign-in for this app.");
        if (current.clientId !== t.oauthClient.clientId) {
          t = { ...t, oauthClient: { ...t.oauthClient, clientId: current.clientId } };
          integration = { ...integration, transport: t };
          this.#d.store.saveIntegration(integration);
          this.#d.secrets.delete(secretKeys.integrationOAuth(integration.id));
          await this.#d.upstream.disconnect(integration.id);
        }
      }
      if (t.type !== "http") throw new Error("Only remote integrations sign in.");
      if (t.auth === "github-device") throw new Error("Sign in to GitHub with a code.");
      if (t.auth === "gh-cli") {
        // Reconnecting reads a fresh token from the GitHub CLI.
        await this.#d.upstream.disconnect(integration.id);
        return this.integrations.refresh(integration.id);
      }
      const controller = this.#beginSignIn(integration.id);
      try {
        await this.#d.upstream.authorize(integration, controller.signal);
      } finally {
        this.#endSignIn(integration.id, controller);
        this.#d.changed("integrations");
      }
      return this.integrations.refresh(integration.id);
    },
    cancelSignIn: async (id) => {
      this.#signIns.get(str(id, 100))?.abort();
    },
    builtInClients: async () => {
      const providers = new Set(
        CATALOG.flatMap((e) => (e.ownClient ? [e.ownClient.provider] : [])),
      );
      return [...providers].filter((p) => this.#d.builtInClient?.(p) != null);
    },
    githubOptions: async () => ({
      deviceFlow: this.#d.github.clientId() !== "",
      cli: await this.#d.github.cli.available(),
    }),
    githubDeviceStart: async (id) => {
      const integration = this.#requireIntegration(id);
      const t = integration.transport;
      if (t.type !== "http" || t.auth !== "github-device" || t.url !== GITHUB_MCP_URL)
        throw new Error("This integration does not sign in to GitHub with a code.");
      const clientId = this.#d.github.clientId();
      if (!clientId) throw new Error("GitHub sign-in is not set up in this build.");
      const controller = this.#beginSignIn(integration.id);
      const { fetch } = this.#d.github;
      let code: Awaited<ReturnType<typeof requestDeviceCode>>;
      try {
        code = await requestDeviceCode(fetch, clientId, GITHUB_MCP_SCOPES, controller.signal);
      } catch (error) {
        this.#endSignIn(integration.id, controller);
        throw error;
      }
      const done = pollForToken({ fetch, clientId, code, signal: controller.signal })
        .then(async (token) => {
          if (controller.signal.aborted || !this.#d.store.getIntegration(integration.id)) {
            throw new Error("authorization cancelled");
          }
          // The shape StoredOAuthProvider reads, so the connection sends it as Bearer.
          const stored = {
            clientInformation: { client_id: clientId, token_endpoint_auth_method: "none" },
            tokens: {
              access_token: token.accessToken,
              token_type: "bearer",
              ...(token.scope ? { scope: token.scope } : {}),
              ...(token.refreshToken ? { refresh_token: token.refreshToken } : {}),
              ...(token.expiresIn ? { expires_in: token.expiresIn } : {}),
            },
          };
          this.#d.secrets.set(secretKeys.integrationOAuth(integration.id), JSON.stringify(stored));
          await this.#d.upstream.disconnect(integration.id);
        })
        .finally(() => this.#endSignIn(integration.id, controller));
      done.catch(() => undefined);
      this.#devicePolls.set(integration.id, done);
      return {
        userCode: code.userCode,
        verificationUri: code.verificationUri,
        expiresAt: new Date(this.#now().getTime() + code.expiresIn * 1000).toISOString(),
      };
    },
    githubDeviceFinish: async (id) => {
      const key = str(id, 100);
      const pending = this.#devicePolls.get(key);
      if (!pending) throw new Error("No GitHub sign-in is waiting.");
      try {
        await pending;
      } finally {
        if (this.#devicePolls.get(key) === pending) this.#devicePolls.delete(key);
      }
      return this.integrations.refresh(key);
    },
    setToolOn: async (id, toolName, on) => {
      const integration = this.#requireIntegration(id);
      if (!integration.tools.some((t) => t.name === toolName)) throw new Error("No such tool.");
      this.#switchTools(integration.id, (name) => name === toolName, on);
    },
    setAllToolsOn: async (id, on) => {
      this.#switchTools(str(id, 100), () => true, on);
    },
    enableReadTools: async (id, tools) => {
      const integration = this.#requireIntegration(id);
      if (!Array.isArray(tools) || tools.length > 50) throw new Error("Invalid tools.");
      const names = tools.filter((t): t is string => typeof t === "string");
      const result = enableReadTools(integration, names);
      this.#d.store.saveIntegration(result.integration);
      this.#d.changed("integrations");
      this.#d.changed("automations");
      return result.enabled;
    },
    enableWriteTools: async (id, tools) => {
      const integration = this.#requireIntegration(id);
      if (!Array.isArray(tools) || tools.length > 10) throw new Error("Invalid tools.");
      const names = tools.filter((t): t is string => typeof t === "string");
      // Only "asks first", never read; never a destructive or changed tool.
      const result = enableWriteTools(integration, names);
      this.#d.store.saveIntegration(result.integration);
      this.#d.changed("integrations");
      this.#d.changed("automations");
      return result.enabled;
    },
    classify: async (id, toolName, cls) => {
      if (!["read", "write", "blocked"].includes(cls)) throw new Error("Unknown class.");
      const integration = this.#requireIntegration(id);
      const tool = integration.tools.find((t) => t.name === toolName);
      if (!tool) throw new Error("No such tool.");
      this.#d.store.saveIntegration({
        ...integration,
        tools: integration.tools.map((t) =>
          t.name === toolName ? classifyTool(t, cls as ToolClass) : t,
        ),
      });
      this.#d.changed("integrations");
      this.#d.changed("automations");
    },
    setAllowedHosts: async (id, hosts) => {
      const integration = this.#requireIntegration(id);
      const clean = checkHosts(hosts);
      if ("error" in clean) throw new Error(clean.error);
      this.#d.store.saveIntegration({ ...integration, allowedLinkHosts: clean.hosts });
      this.#d.changed("integrations");
    },
    claudeCodeApps: async () => {
      if (this.settingsValue().defaultProvider !== "claude-cli") {
        return { state: "other-provider", servers: [] };
      }
      const lister = this.#d.claudeCode;
      if (!lister) return { state: "unavailable", error: "", servers: [] };
      let servers: readonly ClaudeCodeServer[];
      try {
        servers = await lister.listServers();
      } catch (error) {
        return { state: "unavailable", error: (error as Error).message, servers: [] };
      }
      const integrations = this.#d.store.listIntegrations();
      return {
        state: "ready",
        servers: servers.map((server) => ({
          server,
          integrationId:
            integrations.find(
              (i) => i.transport.type === "claude-code" && i.transport.server === server.name,
            )?.id ?? null,
        })),
      };
    },
    addClaudeCodeApp: async (name) => {
      const wanted = str(name, 200);
      const lister = this.#d.claudeCode;
      if (!lister) throw new Error("Claude Code is not available.");
      const server = (await lister.listServers()).find((s) => s.name === wanted);
      if (!server) throw new Error(`Claude Code has no app called ${wanted}.`);
      if (!server.usable || server.kind === "stdio" || server.kind === "plugin") {
        throw new Error(
          `${wanted} cannot be used from Cronbird (local or plugin servers are not).`,
        );
      }
      const integrations = this.#d.store.listIntegrations();
      const existing = integrations.find(
        (i) => i.transport.type === "claude-code" && i.transport.server === wanted,
      );
      if (existing) return this.integrations.refresh(existing.id);
      const entry = server.url ? catalogEntryFor(server.url) : undefined;
      const integration: Integration = {
        id: claudeCodeIntegrationId(
          wanted,
          integrations.map((i) => i.id),
        ),
        name: entry?.name ?? wanted.replace(/^claude\.ai\s+/i, ""),
        transport: { type: "claude-code", server: wanted, kind: server.kind, url: server.url },
        tools: [],
        allowedLinkHosts: entry ? [...entry.allowedLinkHosts] : [],
        createdAt: this.#now().toISOString(),
      };
      this.#d.store.saveIntegration(integration);
      this.#d.changed("integrations");
      const view = await this.integrations.refresh(integration.id);
      // One click: the tools whose names read as reads are on; changes stay Off.
      const reads = view.integration.tools.filter((t) => onClass(t) === "read").map((t) => t.name);
      if (reads.length > 0) await this.integrations.enableReadTools(integration.id, reads);
      return this.#integrationView(this.#requireIntegration(integration.id));
    },
  };

  // Providers ------------------------------------------------------------------

  readonly providers: CronbirdApi["providers"] = {
    status: async () =>
      Promise.all(
        PROVIDER_KINDS.map(async (kind): Promise<ProviderInfo> => {
          const status = await this.#d
            .runnerFor(kind)
            .detect()
            .catch((error: Error) => ({ state: "missing" as const, hint: error.message }));
          return kind === "openai-api"
            ? { kind, status, hasKey: this.#d.secrets.has(secretKeys.openAiKey) }
            : { kind, status };
        }),
      ),
    setOpenAiKey: async (key) => {
      if (key === null || key === "") this.#d.secrets.delete(secretKeys.openAiKey);
      else {
        const value = str(key, 500).trim();
        // A cheap shape check; the key is only really tested by a run.
        if (!/^sk-[A-Za-z0-9_-]{20,}$/.test(value)) {
          throw new Error("That does not look like an OpenAI API key (they start with sk-).");
        }
        this.#d.secrets.set(secretKeys.openAiKey, value);
      }
      this.#d.changed("providers");
    },
  };

  // Templates, undo list, app ----------------------------------------------------

  readonly templates: CronbirdApi["templates"] = {
    list: async () => this.#d.templates(this.settingsValue().language),
  };

  #handoffItem(itemId: string) {
    const item = this.#d.store.getItem(str(itemId, 100));
    if (!item) throw new Error("This item is gone.");
    return item;
  }

  readonly handoff: CronbirdApi["handoff"] = {
    draft: async (itemId) => {
      const item = this.#handoffItem(itemId);
      const name = this.#names().get(item.automationId) ?? item.automationId;
      const { defaultPath, byAutomation } = this.#projects();
      return {
        itemId: item.id,
        title: item.title,
        prompt: this.#d.handoff.draft(item, name),
        repoPath: (byAutomation[item.automationId] ?? defaultPath) || null,
        targets: await this.#d.handoff.targets(),
      };
    },
    start: async (request) => {
      const item = this.#handoffItem(request.itemId);
      const result = await this.#d.handoff.start(request, item.title);
      if (result.ok && request.target !== "copy") {
        this.#addProjects([request.repoPath]);
        await this.projects.choose(request.repoPath, item.automationId);
      }
      return result;
    },
  };

  // Projects -------------------------------------------------------------------

  /** A repository that was moved or deleted drops out of the list and the choices. */
  #projects(): ProjectsView {
    const { store } = this.#d;
    const own = store.getSetting<Record<string, string>>("handoffRepos", {});
    const known = new Set([...store.getSetting<string[]>("projects", []), ...Object.values(own)]);
    const projects = [...known]
      .flatMap((path) => toProject(path) ?? [])
      .sort((a, b) => a.name.localeCompare(b.name));
    const there = new Set(projects.map((p) => p.path));
    const chosen = store.getSetting<string | null>("defaultProject", null);
    return {
      projects,
      defaultPath: chosen && there.has(chosen) ? chosen : null,
      byAutomation: Object.fromEntries(
        Object.entries(own).filter(([, path]) => path === "" || there.has(path)),
      ),
    };
  }

  #addProjects(paths: readonly string[]): void {
    const { store } = this.#d;
    store.setSetting("projects", [
      ...new Set([...store.getSetting<string[]>("projects", []), ...paths]),
    ]);
    this.#d.changed("settings");
  }

  readonly projects: CronbirdApi["projects"] = {
    get: async () => this.#projects(),
    add: async () => {
      const folder = await this.#d.chooseFolder();
      if (!folder) return { added: [] };
      const added = reposIn(folder);
      if (added.length === 0) return { added, error: "No git repository in that folder." };
      this.#addProjects(added);
      return { added };
    },
    choose: async (path, automationId) => {
      if (path !== null && !this.#projects().projects.some((p) => p.path === path)) {
        throw new Error("That folder is not a git repository.");
      }
      const { store } = this.#d;
      if (automationId === undefined) store.setSetting("defaultProject", path);
      else {
        store.setSetting("handoffRepos", {
          ...store.getSetting<Record<string, string>>("handoffRepos", {}),
          [str(automationId, 100)]: path ?? "",
        });
      }
      this.#d.changed("settings");
    },
    followDefault: async (automationId) => {
      const { store } = this.#d;
      const { [str(automationId, 100)]: _own, ...rest } = store.getSetting<Record<string, string>>(
        "handoffRepos",
        {},
      );
      store.setSetting("handoffRepos", rest);
      this.#d.changed("settings");
    },
  };

  readonly undo: CronbirdApi["undo"] = {
    list: async () => this.#d.store.listUndo(true),
    add: async (entry) => {
      const due = new Date(str(entry.due, 40));
      if (Number.isNaN(due.getTime())) throw new Error("Invalid due date.");
      const title = str(entry.title, 200).trim();
      if (!title) throw new Error("A title is required.");
      this.#d.store.addUndo({
        id: randomUUID(),
        title,
        note: str(entry.note, 2000),
        due: due.toISOString(),
        createdAt: this.#now().toISOString(),
      });
      this.#d.changed("undo");
      this.#d.changed("inbox");
    },
    complete: async (id) => {
      this.#d.store.completeUndo(str(id, 100), this.#now().toISOString());
      this.#d.changed("undo");
      this.#d.changed("inbox");
    },
    remove: async (id) => {
      this.#d.store.deleteUndo(str(id, 100));
      this.#d.changed("undo");
      this.#d.changed("inbox");
    },
  };

  readonly app: CronbirdApi["app"] = {
    info: async () => ({ ...this.#d.info, automationsDir: this.#d.repo.dir }),
    openExternal: async (url) => {
      const raw = str(url, 2000);
      if (!isSafeWebUrl(raw)) throw new Error("Only web links can be opened.");
      const hosts = [
        ...APP_HOSTS,
        ...SETUP_GUIDE_HOSTS,
        ...this.#d.store.listIntegrations().flatMap((i) => i.allowedLinkHosts),
      ];
      if (!hostAllowed(new URL(raw).hostname, hosts)) {
        throw new Error("This link points to a host that is not allowed.");
      }
      await this.#d.openExternal(raw);
    },
    updateState: async () => this.#d.updater.state(),
    checkForUpdates: async () => this.#d.updater.check(),
    installUpdate: async () => this.#d.updater.install(),
  };
}

// Input checks ------------------------------------------------------------------

function str(value: unknown, max: number): string {
  if (typeof value !== "string") throw new Error("Expected text.");
  if (value.length > max) throw new Error("Text is too long.");
  return value;
}

function summary(run: RunDetail): RunSummary {
  return {
    id: run.id,
    automationId: run.automationId,
    trigger: run.trigger,
    status: run.status,
    provider: run.provider,
    startedAt: run.startedAt,
    ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}),
    ...(run.error ? { error: run.error } : {}),
    itemCount: run.itemCount,
    toolCallCount: run.toolCallCount,
    ...(run.usage?.costUsd !== undefined ? { costUsd: run.usage.costUsd } : {}),
  };
}

/** JSON kind of a value, so an edit cannot turn a number into a string. */
const kindOf = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);

/** "must stay a number", "must stay a list", in plain words. */
const KIND_WORDS: Readonly<Record<string, string>> = {
  string: "text",
  number: "a number",
  boolean: "true or false",
  array: "a list",
  object: "a group of fields",
  null: "empty",
};

function sanitizeEdits(edits: unknown, editable: readonly string[], original: ToolArgs): ToolArgs {
  if (edits === null || typeof edits !== "object" || Array.isArray(edits)) {
    throw new Error("Edits must be an object.");
  }
  const out: Record<string, ToolArgs[string]> = {};
  for (const [key, value] of Object.entries(edits as Record<string, unknown>)) {
    if (!editable.includes(key)) throw new Error(`${key} cannot be edited.`);
    const before = original[key];
    if (before !== undefined && kindOf(value) !== kindOf(before)) {
      const kind = kindOf(before);
      throw new Error(`${key} must stay ${KIND_WORDS[kind] ?? kind}.`);
    }
    out[key] = JSON.parse(JSON.stringify(value)) as ToolArgs[string];
  }
  return out;
}

function sanitizeSettings(patch: unknown): Partial<Settings> {
  if (patch === null || typeof patch !== "object") throw new Error("Invalid settings.");
  const p = patch as Record<string, unknown>;
  const out: { -readonly [K in keyof Settings]?: Settings[K] } = {};
  if (p.language !== undefined) {
    if (!["system", "en", "tr"].includes(p.language as string))
      throw new Error("Invalid language.");
    out.language = p.language as Settings["language"];
  }
  if (p.theme !== undefined) {
    if (!["system", "light", "dark"].includes(p.theme as string)) throw new Error("Invalid theme.");
    out.theme = p.theme as Settings["theme"];
  }
  for (const key of [
    "updateChecks",
    "launchAtLogin",
    "notifications",
    "onboardingDone",
    "paused",
  ] as const) {
    if (p[key] !== undefined) {
      if (typeof p[key] !== "boolean") throw new Error(`Invalid ${key}.`);
      out[key] = p[key] as boolean;
    }
  }
  if (p.defaultProvider !== undefined) {
    if (!PROVIDER_KINDS.includes(p.defaultProvider as ProviderKind))
      throw new Error("Invalid provider.");
    out.defaultProvider = p.defaultProvider as ProviderKind;
  }
  if (p.defaultTimeZone !== undefined) {
    const tz = str(p.defaultTimeZone, 100);
    if (validateSchedule({ cron: "0 9 * * *", timeZone: tz }) !== null) {
      throw new Error("Invalid time zone.");
    }
    out.defaultTimeZone = tz;
  }
  return out;
}

const DRAFT_TIMEOUT_MS = 120_000;
const MAX_CHAT_MESSAGES = 40;

/** A conversation from the window: short user turns, the last one the user's. */
function checkMessages(input: unknown): { messages: ChatMessage[] } | { error: string } {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_CHAT_MESSAGES)
    return { error: "Invalid conversation." };
  const messages: ChatMessage[] = [];
  for (const m of input) {
    const role = (m as { role?: unknown })?.role;
    const text = (m as { text?: unknown })?.text;
    if ((role !== "user" && role !== "assistant") || typeof text !== "string" || !text.trim())
      return { error: "Invalid conversation." };
    if (text.length > (role === "user" ? 4000 : 25_000))
      return { error: "That message is too long." };
    messages.push({ role, text });
  }
  if (messages.at(-1)?.role !== "user") return { error: "Invalid conversation." };
  return { messages };
}

function toAutomation(input: AutomationInput): Omit<Automation, "id"> | { errors: string[] } {
  if (input === null || typeof input !== "object") return { errors: ["invalid input"] };
  // The repo serializes and re-parses with the strict file schema, which
  // checks every field; here we only make sure the shapes are what we spread.
  const refs = (list: unknown) =>
    Array.isArray(list)
      ? list.map((r) => ({
          integrationId: String((r as { integrationId?: unknown })?.integrationId ?? ""),
          tool: String((r as { tool?: unknown })?.tool ?? ""),
        }))
      : [];
  return {
    name: String(input.name ?? ""),
    description: String(input.description ?? ""),
    enabled: input.enabled !== false,
    provider: input.provider,
    model: String(input.model ?? ""),
    schedule: {
      cron: String(input.schedule?.cron ?? ""),
      timeZone: String(input.schedule?.timeZone ?? ""),
      catchUpMinutes: Number(input.schedule?.catchUpMinutes ?? 0),
    },
    readTools: refs(input.readTools),
    actionTools: refs(input.actionTools),
    limits: {
      timeoutSeconds: Number(input.limits?.timeoutSeconds),
      maxBudgetUsd: Number(input.limits?.maxBudgetUsd),
      maxItems: Number(input.limits?.maxItems),
      maxToolCalls: Number(input.limits?.maxToolCalls),
    },
    language: String(input.language ?? "en"),
    prompt: String(input.prompt ?? ""),
  };
}

function checkHosts(hosts: unknown): { hosts: string[] } | { error: string } {
  if (!Array.isArray(hosts) || hosts.length > 50) return { error: "Invalid host list." };
  const clean = [...new Set(hosts.map((h) => String(h).trim().toLowerCase()).filter(Boolean))];
  const bad = clean.filter((h) => !isValidHostPattern(h));
  return bad.length > 0 ? { error: `Not a host name: ${bad.join(", ")}` } : { hosts: clean };
}

type CheckedIntegration = {
  id: string;
  name: string;
  allowedLinkHosts: string[];
  transport:
    | { type: "stdio"; command: string; args: string[]; secretEnv: Record<string, string> }
    | {
        type: "http";
        url: string;
        secretHeaders: Record<string, string>;
        auth?: "github-device" | "gh-cli";
        oauthClient?: { clientId: string; clientSecret: string } | { builtIn: true };
      };
  isNew: boolean;
};

function checkIntegrationInput(input: IntegrationInput): CheckedIntegration | { error: string } {
  if (input === null || typeof input !== "object") return { error: "Invalid integration." };
  const id = String(input.id ?? "");
  if (!isSlug(id)) return { error: "The id must be lowercase letters, digits and dashes." };
  const name = String(input.name ?? "").trim();
  if (!name || name.length > 80) return { error: "A name is required (up to 80 characters)." };
  const hosts = checkHosts(input.allowedLinkHosts ?? []);
  if ("error" in hosts) return hosts;
  const t = input.transport;
  if (t?.type === "stdio") {
    const command = String(t.command ?? "").trim();
    if (!command) return { error: "A command is required." };
    if (!Array.isArray(t.args) || t.args.length > 50) return { error: "Invalid arguments." };
    const secretEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(t.secretEnv ?? {})) {
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(k)) return { error: `Invalid variable name: ${k}` };
      secretEnv[k] = String(v);
    }
    return {
      id,
      name,
      allowedLinkHosts: hosts.hosts,
      transport: { type: "stdio", command, args: t.args.map(String), secretEnv },
      isNew: input.isNew === true,
    };
  }
  if (t?.type === "http") {
    const url = String(t.url ?? "").trim();
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { error: "Invalid URL." };
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && local)) {
      return { error: "Remote integrations must use https (http only for localhost)." };
    }
    if (parsed.username || parsed.password)
      return { error: "Put credentials in the sign-in, not the URL." };
    const secretHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(t.secretHeaders ?? {})) {
      if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/.test(k))
        return { error: `Invalid header name: ${k}` };
      if (/[\r\n]/.test(String(v))) return { error: `Invalid value for header ${k}.` };
      secretHeaders[k] = String(v);
    }
    const auth = t.auth;
    if (auth !== undefined && auth !== "github-device" && auth !== "gh-cli")
      return { error: "Unknown sign-in." };
    // A GitHub token must never go to another server.
    if (auth !== undefined && url !== GITHUB_MCP_URL)
      return { error: "This sign-in is only for GitHub." };
    let oauthClient: { clientId: string; clientSecret: string } | { builtIn: true } | undefined;
    if (t.oauthClient !== undefined && "builtIn" in t.oauthClient) {
      if (auth !== undefined) return { error: "Choose one sign-in." };
      oauthClient = { builtIn: true };
    } else if (t.oauthClient !== undefined) {
      if (auth !== undefined) return { error: "Choose one sign-in." };
      const clientId = String(t.oauthClient?.clientId ?? "").trim();
      const clientSecret = String(t.oauthClient?.clientSecret ?? "").trim();
      if (!/^[\x21-\x7e]{1,300}$/.test(clientId)) return { error: "Enter a valid client ID." };
      if (!/^[\x21-\x7e]{0,500}$/.test(clientSecret))
        return { error: "Enter a valid client secret." };
      oauthClient = { clientId, clientSecret };
    }
    return {
      id,
      name,
      allowedLinkHosts: hosts.hosts,
      transport: {
        type: "http",
        url,
        secretHeaders,
        ...(auth ? { auth } : {}),
        ...(oauthClient ? { oauthClient } : {}),
      },
      isNew: input.isNew === true,
    };
  }
  return { error: "Unknown transport." };
}

/** The scopes and fixed redirect port a catalog app's own OAuth client uses, if it names them. */
function ownClientSettings(url: string): { scope?: string; redirectPort?: number } {
  const own = catalogEntryFor(url)?.ownClient;
  return {
    ...(own?.scope ? { scope: own.scope } : {}),
    ...(own?.redirectPort ? { redirectPort: own.redirectPort } : {}),
  };
}

/** Whether two transports reach the same server (secret values aside). */
function sameEndpoint(a: IntegrationTransport, b: IntegrationTransport): boolean {
  if (a.type === "http" && b.type === "http") return a.url === b.url;
  if (a.type === "stdio" && b.type === "stdio") {
    return a.command === b.command && JSON.stringify(a.args) === JSON.stringify(b.args);
  }
  return false;
}
