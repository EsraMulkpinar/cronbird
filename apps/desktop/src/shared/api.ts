/**
 * The contract between the main process and the window.
 *
 * The window is untrusted (it renders text from outside services), so this is
 * the whole of what it can do. Every method is a request the main process
 * validates; nothing here hands the window a capability it could misuse, e.g.
 * there is no "call tool" method: approving an action goes through the
 * approval state machine in the main process.
 */
import type {
  Action,
  ActionLogEntry,
  AssistantCommand,
  AssistantLink,
  AssistantReply,
  Automation,
  ChatMessage,
  ClaudeCodeServer,
  DraftMissing,
  InboxItem,
  Integration,
  ProviderKind,
  ProviderStatus,
  RunLimits,
  RunTrigger,
  Schedule,
  ToolCall,
  ToolClass,
  ToolProblem,
  ToolRef,
  UndoEntry,
} from "@cronbird/core/types";

export type {
  Action,
  AssistantCommand,
  AssistantLink,
  AssistantReply,
  Automation,
  ChatMessage,
  DraftMissing,
  InboxItem,
  Integration,
  ProviderKind,
  ToolClass,
  ToolRef,
  UndoEntry,
};

export type Topic =
  | "inbox"
  | "automations"
  | "runs"
  | "integrations"
  | "providers"
  | "settings"
  | "undo";

export interface RunSummary {
  readonly id: string;
  readonly automationId: string;
  readonly trigger: RunTrigger;
  readonly status: "running" | "succeeded" | "failed" | "cancelled";
  readonly provider: ProviderKind;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly error?: string;
  readonly itemCount: number;
  readonly toolCallCount: number;
  readonly costUsd?: number;
}

export interface RunView extends RunSummary {
  readonly warnings: readonly string[];
  readonly note: string;
  readonly logTail: string;
  readonly calls: readonly ToolCall[];
  readonly items: readonly InboxEntryView[];
}

/** "tomorrow" brings the item back at 9:00 the next day. */
export const INBOX_MARKS = ["read", "done", "tomorrow", "deleted"] as const;
export type InboxMark = (typeof INBOX_MARKS)[number];

export interface InboxEntryView {
  readonly item: InboxItem;
  readonly automationName: string;
  readonly actions: readonly Action[];
  /** Put away by the user (done, or reminded later): it does not wait for them. */
  readonly seen: boolean;
  /** What the user did with it. Deleted items are not in the view at all. */
  readonly mark?: "read" | "done" | "later";
  /** With mark "later": when it comes back. */
  readonly until?: string;
  /** On an entry needing attention: the current inbox item about the same subject. */
  readonly replacedBy?: string;
}

export interface InboxView {
  readonly entries: readonly InboxEntryView[];
  /** Actions on items no longer in the inbox that still need a look (failed, unknown...). */
  readonly attention: readonly InboxEntryView[];
  /** Automations whose latest run failed, for the header. */
  readonly failing: readonly {
    readonly automationId: string;
    readonly name: string;
    readonly error: string;
  }[];
  /** Undo entries that are due. */
  readonly undoDue: readonly UndoEntry[];
}

export interface AutomationView {
  readonly automation: Automation | null;
  readonly id: string;
  /** File problems; the automation cannot run while there are any. */
  readonly fileErrors: readonly string[];
  readonly toolProblems: readonly ToolProblem[];
  readonly lastRun: RunSummary | null;
  readonly running: boolean;
  readonly nextDueAt: string | null;
  readonly filePath: string;
}

/** What the editor sends. The main process validates it as it would a file. */
export interface AutomationInput {
  readonly name: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly provider: ProviderKind;
  readonly model: string;
  readonly schedule: Schedule;
  readonly readTools: readonly ToolRef[];
  readonly actionTools: readonly ToolRef[];
  readonly limits: RunLimits;
  readonly language: string;
  readonly prompt: string;
}

/** The assistant's answer: a reply to confirm with a click, or why there is none. */
export type AssistantResult =
  | AssistantReply
  /** The default AI provider is not set up. */
  | { readonly kind: "no-provider" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "error"; readonly error: string };

/**
 * Tools the assistant suggests turning on for a draft: read tools, and change
 * tools ("asks first", never destructive) when the draft prepares a change.
 * Nothing is turned on yet.
 */
export type ToolPickResult =
  | {
      readonly kind: "tools";
      readonly tools: readonly { readonly name: string; readonly description: string }[];
      readonly writeTools: readonly { readonly name: string; readonly description: string }[];
    }
  | { readonly kind: "no-provider" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "error"; readonly error: string };

export type SaveResult =
  | { readonly ok: true; readonly id: string }
  | {
      readonly ok: false;
      readonly errors: readonly string[];
      /** The automation changed after `expectedVersion` was taken; nothing was saved. */
      readonly conflict?: true;
    };

export interface SchedulePreview {
  readonly ok: boolean;
  readonly error?: string;
  /** ISO times of the next few runs. */
  readonly next: readonly string[];
}

export interface IntegrationInput {
  readonly id: string;
  readonly name: string;
  readonly transport:
    | {
        readonly type: "stdio";
        readonly command: string;
        readonly args: readonly string[];
        /** Values go to the keychain; only names are stored with the integration. */
        readonly secretEnv: Readonly<Record<string, string>>;
      }
    | {
        readonly type: "http";
        readonly url: string;
        /** Header values (e.g. Authorization) go to the keychain; empty keeps the stored one. */
        readonly secretHeaders?: Readonly<Record<string, string>>;
        /** GitHub only: sign in with the device flow, or use the GitHub CLI's token. */
        readonly auth?: "github-device" | "gh-cli";
        /**
         * The user's own OAuth client, for a server without Dynamic Client
         * Registration. The secret goes to the keychain; empty keeps the stored one.
         */
        readonly oauthClient?:
          | { readonly clientId: string; readonly clientSecret: string }
          /** Cronbird's own client for this app, if the build has one (ADR 16). */
          | { readonly builtIn: true };
      };
  readonly allowedLinkHosts: readonly string[];
  /** Set by the Add form: refuse to replace an existing integration with this id. */
  readonly isNew?: boolean;
}

export type ConnectionState =
  | { readonly state: "connected"; readonly toolCount: number }
  | { readonly state: "needs-auth" }
  | { readonly state: "error"; readonly error: string }
  | { readonly state: "unknown" };

export type ClaudeCodeAppsView =
  | {
      readonly state: "ready";
      readonly servers: readonly {
        readonly server: ClaudeCodeServer;
        /** The integration made from it, if any. */
        readonly integrationId: string | null;
      }[];
    }
  /** The default AI is not Claude Code: the section explains it needs Claude Code. */
  | { readonly state: "other-provider"; readonly servers: readonly [] }
  /** Claude Code is missing or `claude mcp list` failed. */
  | { readonly state: "unavailable"; readonly error: string; readonly servers: readonly [] };

export interface IntegrationView {
  readonly integration: Integration;
  readonly connection: ConnectionState;
  /** Automations that use this integration. */
  readonly usedBy: readonly string[];
}

/** Which GitHub sign-ins this build and computer offer. */
export interface GithubSignInOptions {
  /** A GitHub OAuth App client id is configured. */
  readonly deviceFlow: boolean;
  /** The GitHub CLI (gh) was found. */
  readonly cli: boolean;
}

/** What the user needs to approve a GitHub device sign-in. */
export interface DeviceCodeView {
  readonly userCode: string;
  /** Always a github.com page. */
  readonly verificationUri: string;
  readonly expiresAt: string;
}

export interface ProviderInfo {
  readonly kind: ProviderKind;
  readonly status: ProviderStatus;
  /** For openai-api: whether a key is stored. Never the key itself. */
  readonly hasKey?: boolean;
}

export interface TemplateView {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Kinds of integrations the template expects, e.g. "GitHub", "Slack". */
  readonly needs: readonly string[];
  readonly prompt: string;
  readonly schedule: Schedule;
  /** Tool names the template suggests; the user maps them to their integrations. */
  readonly suggestedReadTools: readonly string[];
  readonly suggestedActionTools: readonly string[];
}

export type Language = "system" | "en" | "tr";

/** "system" follows the operating system's light or dark appearance. */
export type Theme = "system" | "light" | "dark";

export interface Settings {
  readonly language: Language;
  readonly theme: Theme;
  /** Check GitHub Releases for updates. The only request Cronbird makes on its own. */
  readonly updateChecks: boolean;
  readonly launchAtLogin: boolean;
  readonly notifications: boolean;
  readonly defaultProvider: ProviderKind;
  readonly defaultTimeZone: string;
  readonly onboardingDone: boolean;
  /** Pause all schedules (manual runs still work). */
  readonly paused: boolean;
}

export interface UpdateState {
  readonly state: "idle" | "checking" | "available" | "downloaded" | "none" | "error" | "disabled";
  readonly version?: string;
  readonly error?: string;
}

export interface AppInfo {
  readonly version: string;
  readonly platform: string;
  readonly automationsDir: string;
  readonly dataDir: string;
}

export interface Project {
  readonly path: string;
  readonly name: string;
  /** The folder it is in, with the home folder as ~. */
  readonly folder: string;
}

export interface ProjectsView {
  readonly projects: readonly Project[];
  readonly defaultPath: string | null;
  /** Automations with a choice of their own; "" is no project. */
  readonly byAutomation: Readonly<Record<string, string>>;
}

export type HandoffTargetId = "t3" | "claude" | "copy";

export interface HandoffTarget {
  readonly id: HandoffTargetId;
  readonly available: boolean;
  /** Where the tool was found. */
  readonly detail?: string;
}

export interface HandoffDraft {
  readonly itemId: string;
  readonly title: string;
  readonly prompt: string;
  /** The project chosen for this automation, or the one for all. */
  readonly repoPath: string | null;
  readonly targets: readonly HandoffTarget[];
}

export interface HandoffRequest {
  readonly itemId: string;
  readonly target: HandoffTargetId;
  readonly repoPath: string;
  readonly prompt: string;
}

export type HandoffResult =
  | { readonly ok: true; readonly message: string }
  | { readonly ok: false; readonly error: string };

export interface CronbirdApi {
  /** Called when data behind a topic changed; the window re-fetches. Returns an unsubscribe. */
  onChange(listener: (topic: Topic) => void): () => void;

  inbox: {
    get(): Promise<InboxView>;
    /**
     * Marks an item while its signature stays the same. Only the inbox changes:
     * a waiting draft stays unsent, and nothing happens in the connected app.
     */
    mark(subject: string, signature: string, mark: InboxMark): Promise<void>;
    unmark(subject: string): Promise<void>;
    /** Takes a failed run off the list. The automation's next failure shows again. */
    hideFailure(automationId: string, hidden: boolean): Promise<void>;
  };

  actions: {
    /** Approves with the given edits and executes. Resolves with the action's final state. */
    approve(actionId: string, edits: Readonly<Record<string, unknown>>): Promise<Action>;
    dismiss(actionId: string): Promise<Action>;
    /** Only for `failed` actions: back to proposed. */
    retry(actionId: string): Promise<Action>;
    /**
     * Only for `unknown` actions: the user checked by hand whether it went
     * through. It stays unknown and is never sent again; it only leaves the list.
     */
    markChecked(actionId: string): Promise<void>;
    log(actionId: string): Promise<readonly ActionLogEntry[]>;
  };

  automations: {
    list(): Promise<readonly AutomationView[]>;
    get(id: string): Promise<AutomationView | null>;
    /**
     * Creates (no id) or updates (id given; renaming keeps the id). With
     * `expectedVersion` (`automationVersion`), refuses with `conflict` when
     * the saved automation is no longer that version.
     */
    save(input: AutomationInput, id?: string, expectedVersion?: string): Promise<SaveResult>;
    remove(id: string): Promise<void>;
    setEnabled(id: string, enabled: boolean): Promise<void>;
    runNow(id: string): Promise<{ readonly runId: string } | { readonly error: string }>;
    /** Runs without touching the inbox; the result is a run with trigger "dry-run". */
    dryRun(id: string): Promise<{ readonly runId: string } | { readonly error: string }>;
    cancelRun(runId: string): Promise<void>;
    previewSchedule(cron: string, timeZone: string): Promise<SchedulePreview>;
    openFolder(): Promise<void>;
  };

  /**
   * The assistant: a chat with the default AI provider, called with no tools at
   * all. Its replies are proposals; nothing changes until the user clicks.
   */
  assistant: {
    /** The last message is the user's. Saves and changes nothing. */
    ask(messages: readonly ChatMessage[]): Promise<AssistantResult>;
    /** Stops the answer being written, if any. */
    cancel(): Promise<void>;
    /**
     * Suggests which of an integration's read-only tools an automation needs.
     * Turns nothing on; the user does that with enableReadTools.
     */
    pickReadTools(
      integrationId: string,
      /** `changes`: the card asked for changes there, so change tools are picked too. */
      automation: { readonly name: string; readonly prompt: string; readonly changes?: boolean },
    ): Promise<ToolPickResult>;
  };

  runs: {
    list(automationId?: string): Promise<readonly RunSummary[]>;
    get(runId: string): Promise<RunView | null>;
  };

  integrations: {
    list(): Promise<readonly IntegrationView[]>;
    save(
      input: IntegrationInput,
    ): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }>;
    remove(id: string): Promise<void>;
    /** Connects, lists tools and merges them (new tools start blocked). */
    refresh(id: string): Promise<IntegrationView>;
    /**
     * Signs in: the MCP OAuth flow in the user's browser for an HTTP
     * integration (rejects with "authorization cancelled", "authorization timed
     * out" or "authorization failed: ..."), or a fresh GitHub CLI token.
     */
    authorize(id: string): Promise<IntegrationView>;
    /** Stops waiting for a sign-in started by authorize or githubDeviceStart. */
    cancelSignIn(id: string): Promise<void>;
    classify(id: string, tool: string, cls: ToolClass): Promise<void>;
    /** Turns a tool on (read if the server marks it read-only, else asks first) or off. */
    setToolOn(id: string, tool: string, on: boolean): Promise<void>;
    setAllToolsOn(id: string, on: boolean): Promise<void>;
    /**
     * The user's click on "turn on these read tools": turns on only the named
     * tools the server marks read-only and not destructive, as read. Never a
     * write or asks-first tool. Resolves with the names that are now read tools.
     */
    enableReadTools(id: string, tools: readonly string[]): Promise<readonly string[]>;
    /**
     * The user's click on an assistant card that needs changes: turns on the
     * named tools as "asks first" (never read), skipping destructive tools and
     * tools the server changed. Resolves with the names that are now "asks first".
     */
    enableWriteTools(id: string, tools: readonly string[]): Promise<readonly string[]>;
    githubOptions(): Promise<GithubSignInOptions>;
    /**
     * Providers ("Google") this build has its own OAuth client for, so their
     * catalog apps sign in with one click instead of the user's own client.
     */
    builtInClients(): Promise<readonly string[]>;
    /** Starts a GitHub device sign-in for an integration made with auth "github-device". */
    githubDeviceStart(id: string): Promise<DeviceCodeView>;
    /** Resolves once the user approved the code; rejects like authorize. */
    githubDeviceFinish(id: string): Promise<IntegrationView>;
    /** Hosts that links from this integration may point to. */
    setAllowedHosts(id: string, hosts: readonly string[]): Promise<void>;
    /**
     * Apps the user connected in Claude Code itself (`claude mcp list`), when
     * Claude Code is the default AI (ADR 18). Never reads their credentials.
     */
    claudeCodeApps(): Promise<ClaudeCodeAppsView>;
    /**
     * "Use in Cronbird": adds a Claude Code app as an integration, lists its
     * tools through Claude Code and turns on those whose names read as reads.
     * Changes stay Off. Resolves with the integration (an existing one if added before).
     */
    addClaudeCodeApp(name: string): Promise<IntegrationView>;
  };

  providers: {
    status(): Promise<readonly ProviderInfo[]>;
    setOpenAiKey(key: string | null): Promise<void>;
  };

  templates: {
    list(): Promise<readonly TemplateView[]>;
  };

  /**
   * Hand an inbox item to a coding agent (T3 Code, Claude Code) in a new git
   * worktree, or copy the prompt. Only ever on the user's click, with the
   * prompt they saw.
   */
  handoff: {
    draft(itemId: string): Promise<HandoffDraft>;
    start(request: HandoffRequest): Promise<HandoffResult>;
  };

  /** Git repositories on this computer that coding work can start in. */
  projects: {
    get(): Promise<ProjectsView>;
    /**
     * Asks for a folder and adds it, or the repositories directly inside it.
     * Nothing is added when the user cancels.
     */
    add(): Promise<{ readonly added: readonly string[]; readonly error?: string }>;
    /** For one automation, or for all that have no choice of their own. Null: no project. */
    choose(path: string | null, automationId?: string): Promise<void>;
    /** Drops the automation's own choice. */
    followDefault(automationId: string): Promise<void>;
  };

  undo: {
    list(): Promise<readonly UndoEntry[]>;
    add(entry: {
      readonly title: string;
      readonly note: string;
      readonly due: string;
    }): Promise<void>;
    complete(id: string): Promise<void>;
    remove(id: string): Promise<void>;
  };

  settings: {
    get(): Promise<Settings>;
    update(patch: Partial<Settings>): Promise<Settings>;
  };

  app: {
    info(): Promise<AppInfo>;
    /** Opens an http(s) link in the default browser if its host is allowed. */
    openExternal(url: string): Promise<void>;
    updateState(): Promise<UpdateState>;
    checkForUpdates(): Promise<UpdateState>;
    installUpdate(): Promise<void>;
  };
}
