/**
 * An in-memory `CronbirdApi` with generic sample data, for running the window in
 * a plain browser (`pnpm dev:web`) and for tests. Never installed when the
 * preload bridge exists. Nothing here talks to the network.
 */

import type { ActionLogEntry, ClaudeCodeServer } from "@cronbird/core/types";
import type {
  Action,
  AssistantResult,
  AutomationInput,
  AutomationView,
  ChatMessage,
  CronbirdApi,
  DraftMissing,
  InboxEntryView,
  InboxItem,
  InboxMark,
  IntegrationInput,
  IntegrationView,
  ProviderInfo,
  RunSummary,
  RunView,
  SchedulePreview,
  Settings,
  TemplateView,
  Topic,
  UndoEntry,
  UpdateState,
} from "../../../shared/api.js";
import { resolveLocale } from "../../../shared/i18n.js";
import {
  DEMO_NAMES,
  type Demo,
  type DemoAutomation,
  type DemoName,
  type DemoToolRef,
  demoData,
} from "./demos/index.js";

/** Turkish names and descriptions of the sample templates. */
const TEMPLATES_TR: Readonly<
  Record<string, { name: string; description: string; needs?: readonly string[] }>
> = {
  "pr-reviews": {
    name: "Pull request'lerimdeki inceleme yorumları",
    description:
      "Açtığın pull request'lerdeki yeni yorumlar ve başarısız kontroller, yanıt taslaklarıyla.",
  },
  mentions: {
    name: "Yanıtlanmamış bahsetmeler",
    description: "Senden bahseden ve yanıtlanmamış mesajlar, bir taslakla.",
    needs: ["Sohbet"],
  },
  "assigned-issues": {
    name: "Bana atanan issue'lar",
    description: "Sana atanmış yeni ya da değişmiş issue'lar.",
    needs: ["Issue takip aracı"],
  },
  "morning-summary": {
    name: "Sabah özeti",
    description: "Gece boyunca araçlarında değişenleri anlatan tek bir öğe.",
    needs: ["GitHub", "Sohbet"],
  },
};

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Outcome = "done" | "stale" | "failed" | "unknown";

export interface MockOptions {
  /** Delay of every call, in ms. Tests use 0. */
  readonly latencyMs?: number;
  /** How long an approved action "executes" before its outcome. */
  readonly executeMs?: number;
  /** How long a run takes. */
  readonly runMs?: number;
  readonly onboardingDone?: boolean;
  readonly theme?: Settings["theme"];
  readonly now?: Date;
  /** A crowded, realistic account (dev preview: `?heavy`). */
  readonly heavy?: boolean;
  /**
   * A small demo account (dev preview: `?demo=jira`, or one of `./demos`, with
   * `&lang=tr` for Turkish).
   */
  readonly demo?: "jira" | DemoName;
  /**
   * With a demo from `./demos` (`&fresh`): the automation the assistant drafts
   * does not exist yet; its items arrive once the card is confirmed.
   */
  readonly demoFresh?: boolean;
  readonly language?: Settings["language"];
}

export interface MockApi extends CronbirdApi {
  /** Outcome of approving an action (default "done"). */
  readonly outcomes: Map<string, Outcome>;
  /** URLs passed to openExternal. */
  readonly opened: string[];
  /** How the next sign-ins end, and which GitHub sign-ins exist. Change freely. */
  readonly signIn: {
    outcome: "ok" | "cancelled" | "timeout" | "denied" | "error";
    /** How long the browser takes; 0 uses the call latency. */
    ms: number;
    github: { deviceFlow: boolean; cli: boolean };
    /** Providers with a built-in OAuth client ("Google"); none, like today's builds. */
    builtIn: string[];
  };
}

const iso = (base: number, minutes: number) => new Date(base + minutes * 60_000).toISOString();

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Like core's onClass: read only for read-only, non-destructive tools. */
const onClass = (t: {
  readonly annotations?: { readonly readOnlyHint?: boolean; readonly destructiveHint?: boolean };
}): "read" | "write" =>
  t.annotations?.readOnlyHint === true && t.annotations.destructiveHint !== true ? "read" : "write";

/** Like core's isDestructiveTool. */
const destructive = (t: {
  readonly name: string;
  readonly annotations?: { readonly destructiveHint?: boolean };
}) =>
  t.annotations?.destructiveHint === true ||
  /delete|remove|destroy|purge|erase|trash|wipe/i.test(t.name);

/** Like core's writeToolCandidates: change tools the assistant may offer as "asks first". */
const writeCandidates = <
  T extends {
    readonly name: string;
    readonly class: string;
    readonly hash: string;
    readonly reviewedHash: string | null;
    readonly annotations?: { readonly readOnlyHint?: boolean; readonly destructiveHint?: boolean };
  },
>(
  tools: readonly T[],
): T[] =>
  tools.filter((t) => {
    const changed = t.reviewedHash !== null && t.reviewedHash !== t.hash;
    const current = t.reviewedHash === t.hash ? t.class : "blocked";
    return (
      !changed &&
      current !== "read" &&
      (onClass(t) === "write" || current === "write") &&
      !destructive(t)
    );
  });

/** Demo servers for the "Connected in Claude Code" section (generic names). */
const MOCK_CLAUDE_CODE_SERVERS = [
  {
    name: "slack",
    kind: "http",
    url: "https://mcp.slack.com/mcp",
    status: "connected",
    usable: true,
  },
  {
    name: "claude.ai Gmail",
    kind: "claudeai",
    url: "https://gmailmcp.googleapis.com/mcp/v1",
    status: "connected",
    usable: true,
  },
  { name: "notes", kind: "stdio", url: "", status: "connected", usable: false },
] as const satisfies readonly ClaudeCodeServer[];

const MOCK_CLAUDE_CODE_TOOLS: Readonly<Record<string, readonly string[]>> = {
  slack: [
    "slack_read_channel",
    "slack_read_thread",
    "slack_search_public_and_private",
    "slack_read_user_profile",
    "slack_send_message",
  ],
  "claude.ai Gmail": ["search_threads", "get_thread", "create_draft"],
};

export function createMockApi(options: MockOptions = {}): MockApi {
  const latency = options.latencyMs ?? 120;
  const executeMs = options.executeMs ?? 900;
  const runMs = options.runMs ?? 1800;
  const base = (options.now ?? new Date()).getTime();
  const at = (minutes: number) => iso(base, minutes);
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

  const listeners = new Set<(topic: Topic) => void>();
  const emit = (...topics: Topic[]) => {
    for (const topic of topics) for (const l of listeners) l(topic);
  };
  const signIn: MockApi["signIn"] = {
    outcome: "ok",
    ms: 0,
    github: { deviceFlow: true, cli: true },
    builtIn: [],
  };
  const waiting = new Map<string, (error: Error) => void>();
  /** Waits like a browser sign-in; cancelSignIn ends it early. */
  const browser = (id: string) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => {
          waiting.delete(id);
          const errors = {
            cancelled: "authorization cancelled",
            timeout: "authorization timed out",
            denied: "authorization failed: access_denied",
            error: "HTTP 500: the server could not sign you in",
          } as const;
          if (signIn.outcome === "ok") resolve();
          else reject(new Error(errors[signIn.outcome]));
        },
        signIn.ms || latency * 3,
      );
      waiting.set(id, (error) => {
        clearTimeout(timer);
        waiting.delete(id);
        reject(error);
      });
    });
  const wait = <T>(value: T, ms = latency): Promise<T> =>
    ms > 0 ? new Promise((r) => setTimeout(() => r(value), ms)) : Promise.resolve(value);
  const later = (ms: number, fn: () => void) => {
    if (ms > 0) setTimeout(fn, ms);
    else queueMicrotask(fn);
  };
  let seq = 100;
  /** Bumped by cancelDraft; a draft that sees a newer value was cancelled. */
  let draftSeq = 0;
  const nextId = (prefix: string) => `${prefix}-${++seq}`;

  let settings: Settings = {
    language: options.language ?? "system",
    theme: options.theme ?? "system",
    updateChecks: true,
    launchAtLogin: false,
    notifications: true,
    defaultProvider: "claude-cli",
    defaultTimeZone: localZone,
    onboardingDone: options.onboardingDone ?? true,
    paused: false,
  };
  const projects = ["parser", "web-app", "webhooks"].map((name) => ({
    path: `/Users/me/code/${name}`,
    name,
    folder: "~/code",
  }));
  let defaultProject: string | null = null;
  const ownProject: Record<string, string> = {};
  let updateState: UpdateState = { state: "idle" };
  let openAiKey = false;

  const tool = (
    name: string,
    description: string,
    cls: "read" | "write" | "blocked",
    review: "ok" | "changed" | "new" = "ok",
    // Read tools say they only look, like most catalog servers do.
    readOnly = cls === "read",
  ) => ({
    name,
    description,
    ...(readOnly ? { annotations: { readOnlyHint: true } } : {}),
    inputSchema: {
      type: "object",
      properties: { owner: { type: "string" }, repo: { type: "string" } },
    },
    class: cls,
    hash: `h-${name}-2`,
    reviewedHash: review === "ok" ? `h-${name}-2` : review === "changed" ? `h-${name}-1` : null,
  });

  const integrations: Mutable<IntegrationView>[] = [
    {
      integration: {
        id: "github",
        name: "GitHub",
        transport: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-github"],
          secretEnv: ["GITHUB_TOKEN"],
        },
        tools: [
          tool(
            "search_pull_requests",
            "Search pull requests by author, reviewer or state.",
            "read",
          ),
          tool("get_pull_request", "Get a pull request with its checks and reviews.", "read"),
          tool("list_review_comments", "List review comments on a pull request.", "read"),
          tool("create_issue_comment", "Comment on an issue or pull request.", "write"),
          tool("add_labels", "Add labels to an issue or pull request.", "write", "changed"),
          tool("merge_pull_request", "Merge a pull request.", "blocked"),
          tool("list_issues", "List issues in a repository.", "blocked", "ok", true),
          tool("get_issue", "Get an issue with its comments.", "blocked", "ok", true),
          tool("search_code", "Search code across repositories.", "blocked", "ok", true),
          tool("get_file_contents", "Read a file from a repository.", "blocked", "ok", true),
          tool("list_commits", "List commits on a branch.", "blocked", "ok", true),
          tool("create_issue", "Open a new issue.", "blocked"),
          tool("update_issue", "Edit an issue's title, body or state.", "blocked"),
          tool("create_branch", "Create a branch.", "blocked"),
        ],
        allowedLinkHosts: ["github.com"],
        createdAt: at(-60 * 24 * 20),
      },
      connection: { state: "connected", toolCount: 14 },
      usedBy: ["My pull requests", "Broken builds"],
    },
    {
      integration: {
        id: "chat",
        name: "Team chat",
        transport: { type: "http", url: "https://mcp.chat.example.com/mcp" },
        tools: [
          tool("search_mentions", "Find messages that mention you.", "read"),
          tool("get_thread", "Read a thread with all replies.", "read"),
          tool("post_reply", "Reply in a thread as you.", "write"),
          tool("delete_message", "Delete a message.", "blocked"),
          tool("list_channels", "List channels you are a member of.", "blocked", "new"),
        ],
        allowedLinkHosts: ["chat.example.com"],
        createdAt: at(-60 * 24 * 10),
      },
      connection: { state: "connected", toolCount: 5 },
      usedBy: ["Unanswered mentions"],
    },
    {
      integration: {
        id: "tracker",
        name: "Issue tracker",
        transport: { type: "http", url: "https://mcp.tracker.example.com/v1" },
        tools: [],
        allowedLinkHosts: [],
        createdAt: at(-60 * 3),
      },
      connection: { state: "needs-auth" },
      usedBy: [],
    },
  ];

  const limits = { timeoutSeconds: 300, maxBudgetUsd: 0.5, maxItems: 20, maxToolCalls: 40 };
  const ref = (integrationId: string, t: string) => ({ integrationId, tool: t });

  const automations: Mutable<AutomationView>[] = [
    {
      id: "my-pull-requests",
      automation: {
        id: "my-pull-requests",
        name: "My pull requests",
        description: "New review comments and failing checks on pull requests I opened.",
        enabled: true,
        provider: "claude-cli",
        model: "",
        schedule: { cron: "0 * * * 1-5", timeZone: localZone, catchUpMinutes: 60 },
        readTools: [ref("github", "search_pull_requests"), ref("github", "list_review_comments")],
        actionTools: [ref("github", "create_issue_comment")],
        limits,
        language: "en",
        prompt:
          "Look at the open pull requests I authored.\n\n- New review comments since my last reply: report them and draft a reply.\n- Failing checks: report which ones.\n",
      },
      fileErrors: [],
      toolProblems: [],
      lastRun: null,
      running: false,
      nextDueAt: at(42),
      filePath: "~/Cronbird/automations/my-pull-requests.md",
    },
    {
      id: "unanswered-mentions",
      automation: {
        id: "unanswered-mentions",
        name: "Unanswered mentions",
        description: "Questions in chat that mention me and have no reply from me.",
        enabled: true,
        provider: "codex-cli",
        model: "",
        schedule: { cron: "30 9 * * 1-5", timeZone: localZone, catchUpMinutes: 120 },
        readTools: [ref("chat", "search_mentions"), ref("chat", "get_thread")],
        actionTools: [ref("chat", "post_reply")],
        limits,
        language: "en",
        prompt:
          "Find mentions of me from the last day that I have not answered. Draft a short reply.",
      },
      fileErrors: [],
      toolProblems: [],
      lastRun: null,
      running: false,
      nextDueAt: at(60 * 15),
      filePath: "~/Cronbird/automations/unanswered-mentions.md",
    },
    {
      id: "broken-builds",
      automation: {
        id: "broken-builds",
        name: "Broken builds",
        description: "Failing CI on the main branch.",
        enabled: true,
        provider: "claude-cli",
        model: "",
        schedule: { cron: "0 8 * * *", timeZone: localZone, catchUpMinutes: 60 },
        readTools: [ref("github", "get_pull_request")],
        actionTools: [ref("github", "add_labels")],
        limits,
        language: "en",
        prompt: "Check the latest runs on main. Report each failing job once.",
      },
      fileErrors: [],
      toolProblems: [{ tool: "github/add_labels", problem: "needs-review" }],
      lastRun: null,
      running: false,
      nextDueAt: at(60 * 13),
      filePath: "~/Cronbird/automations/broken-builds.md",
    },
    {
      id: "weekly-digest",
      automation: null,
      fileErrors: ['schedule.cron: expected five fields, got four ("0 9 * 1")'],
      toolProblems: [],
      lastRun: null,
      running: false,
      nextDueAt: null,
      filePath: "~/Cronbird/automations/weekly-digest.md",
    },
  ];

  const runs: Mutable<RunView>[] = [];
  const addRun = (r: Partial<RunView> & Pick<RunView, "automationId" | "status" | "startedAt">) => {
    const run: Mutable<RunView> = {
      id: nextId("run"),
      trigger: "schedule",
      provider: "claude-cli",
      itemCount: 0,
      toolCallCount: 0,
      warnings: [],
      note: "",
      logTail: "",
      calls: [],
      items: [],
      ...r,
    };
    runs.unshift(run);
    return run;
  };

  const r1 = addRun({
    automationId: "my-pull-requests",
    status: "succeeded",
    startedAt: at(-18),
    finishedAt: at(-17),
    itemCount: 3,
    toolCallCount: 2,
    costUsd: 0.041,
    note: "Three open pull requests have something new.",
    warnings: [
      ...Array.from(
        { length: 6 },
        (_, i) =>
          `item ${i + 1} (github:acme/webhooks#${480 + i}): link to a host that is not allowed was dropped: https://ci.example.org/build/${i + 1}`,
      ),
      "item 3 (github:acme/webhooks#482): duplicate subject, dropped",
      "item 2 (github:acme/webhooks#481): action tool github/merge_pull_request is not allowed for this automation",
      "item 3 (github:acme/webhooks#482): precondition github/get_pull_request was not read with these arguments in this run",
    ],
    logTail: "[gateway] 2 read calls\n[runner] submit_items: 3 items\n[runner] exit 0",
  });
  const r2 = addRun({
    automationId: "unanswered-mentions",
    provider: "codex-cli",
    status: "succeeded",
    startedAt: at(-50),
    finishedAt: at(-49),
    itemCount: 2,
    toolCallCount: 3,
  });
  addRun({
    automationId: "broken-builds",
    status: "failed",
    startedAt: at(-60 * 3),
    finishedAt: at(-60 * 3 + 1),
    error: "claude exited with code 1: usage limit reached, try again later",
    logTail: "Error: usage limit reached\n    at run (cli.js:1:1)",
    warnings: ["github/add_labels changed since you reviewed it and was not offered."],
  });
  r1.calls = [
    {
      id: "c1",
      runId: r1.id,
      tool: ref("github", "search_pull_requests"),
      args: { author: "@me", state: "open" },
      ok: true,
      resultSignature: "s1",
      durationMs: 840,
      at: at(-18),
    },
    {
      id: "c2",
      runId: r1.id,
      tool: ref("github", "list_review_comments"),
      args: { owner: "acme", repo: "webhooks", pull_number: 482 },
      ok: true,
      resultSignature: "s2",
      durationMs: 410,
      at: at(-18),
    },
  ];

  const item = (
    p: Pick<InboxItem, "id" | "automationId" | "runId" | "subject" | "title" | "reason" | "tone"> &
      Partial<InboxItem>,
  ): InboxItem => ({ body: "", links: [], signature: `sig-${p.id}`, createdAt: at(-20), ...p });

  const items: InboxItem[] = [
    item({
      id: "i1",
      automationId: "my-pull-requests",
      runId: r1.id,
      subject: "acme/webhooks#482",
      title: "#482 Add retry with backoff to webhook delivery",
      reason: "2 new review comments from mreyes since your last push.",
      tone: "wait",
      body: "mreyes: “Should the retry budget be per endpoint rather than global? A single slow receiver could starve the others.”\n\nmreyes: “Nit: the jitter constant deserves a comment.”",
      links: [{ label: "acme/webhooks#482", url: "https://github.com/acme/webhooks/pull/482" }],
      createdAt: at(-17),
    }),
    item({
      id: "i2",
      automationId: "my-pull-requests",
      runId: r1.id,
      subject: "acme/parser#477",
      title: "#477 Bump tokenizer to 3.2",
      reason: "CI is failing: 3 tests in tokenizer.spec.ts.",
      body: "- Keeps empty lines between blocks\n- Reads nested lists\n- Handles Windows line endings",
      tone: "fail",
      links: [
        { label: "Pull request", url: "https://github.com/acme/parser/pull/477" },
        { label: "Failing job", url: "https://github.com/acme/parser/actions/runs/9921" },
      ],
      createdAt: at(-17),
    }),
    item({
      id: "i3",
      automationId: "my-pull-requests",
      runId: r1.id,
      subject: "acme/docs#470",
      title: "#470 Clarify the config reference",
      reason: "Approved by two reviewers and ready to merge.",
      tone: "info",
      links: [{ label: "acme/docs#470", url: "https://github.com/acme/docs/pull/470" }],
      createdAt: at(-60 * 26),
    }),
    item({
      id: "i4",
      automationId: "unanswered-mentions",
      runId: r2.id,
      subject: "chat:C024/1733650000.1",
      title: "Dana asked when the 2.4 release goes out",
      reason: "Mentioned you in #team-web 3 hours ago; no reply from you yet.",
      tone: "wait",
      body: "Dana: “@you do we still plan to ship 2.4 this week? Support wants to tell the customers waiting on the export fix.”\n\nSam: “I think it depends on the migration review.”",
      links: [{ label: "Open thread", url: "https://chat.example.com/archives/C024/p1733650000" }],
      createdAt: at(-49),
    }),
    item({
      id: "i5",
      automationId: "unanswered-mentions",
      runId: r2.id,
      subject: "chat:C099/1733600000.4",
      title: "Weekly sync notes mention you",
      reason: "You were listed as owner of the on-call handbook update.",
      tone: "info",
      createdAt: at(-60 * 5),
    }),
  ];
  const attentionItems: InboxItem[] = [
    item({
      id: "i6",
      automationId: "unanswered-mentions",
      runId: r2.id,
      subject: "chat:C011/1733500000.2",
      title: "Lee asked about rotating the staging keys",
      reason: "Your approved reply was not sent: the thread changed.",
      tone: "wait",
      createdAt: at(-60 * 20),
    }),
    item({
      id: "i7",
      automationId: "my-pull-requests",
      runId: r1.id,
      subject: "acme/webhooks#468",
      title: "#468 Thank the reviewer",
      reason: "The comment may or may not have been posted.",
      tone: "fail",
      createdAt: at(-60 * 30),
    }),
  ];
  const marks = new Map<string, { signature: string; mark: InboxMark }>([
    ["acme/docs#470", { signature: "sig-i3", mark: "done" }],
  ]);
  /** Failed runs taken off the list: automation id to run id. */
  const hidden = new Map<string, string>();
  /** Unknown actions the user checked by hand. */
  const checked = new Set<string>();

  const actions: Mutable<Action>[] = [
    {
      id: "a1",
      itemId: "i1",
      runId: r1.id,
      label: "Reply to the review",
      tool: ref("github", "create_issue_comment"),
      args: {
        owner: "acme",
        repo: "webhooks",
        issue_number: 482,
        body: "Good point. I'll make the retry budget per endpoint and add a comment on the jitter constant.",
      },
      editable: ["body"],
      precondition: {
        tool: ref("github", "list_review_comments"),
        args: { owner: "acme", repo: "webhooks", pull_number: 482 },
        signature: "s2",
      },
      state: "proposed",
      createdAt: at(-17),
    },
    {
      id: "a2",
      itemId: "i4",
      runId: r2.id,
      label: "Reply in the thread",
      tool: ref("chat", "post_reply"),
      args: {
        channel: "C024",
        thread_ts: "1733650000.1",
        text: "Yes, 2.4 is planned for Thursday once the migration review is done. I'll post here when it's out.",
        unfurl_links: false,
      },
      editable: ["text", "unfurl_links"],
      state: "proposed",
      createdAt: at(-49),
    },
    {
      id: "a3",
      itemId: "i6",
      runId: r2.id,
      label: "Reply in the thread",
      tool: ref("chat", "post_reply"),
      args: {
        channel: "C011",
        thread_ts: "1733500000.2",
        text: "I'll rotate them tomorrow morning.",
      },
      editable: ["text"],
      state: "stale",
      createdAt: at(-60 * 20),
      approvedAt: at(-60 * 19),
    },
    {
      id: "a4",
      itemId: "i7",
      runId: r1.id,
      label: "Comment on the pull request",
      tool: ref("github", "create_issue_comment"),
      args: {
        owner: "acme",
        repo: "webhooks",
        issue_number: 468,
        body: "Thanks for the thorough review!",
      },
      editable: ["body"],
      state: "unknown",
      createdAt: at(-60 * 30),
      approvedAt: at(-60 * 29),
      finishedAt: at(-60 * 29),
      error: "The connection closed after the request was sent.",
    },
  ];
  const logs: ActionLogEntry[] = [
    { id: "l1", actionId: "a3", at: at(-60 * 19), event: "approved", detail: "" },
    {
      id: "l2",
      actionId: "a3",
      at: at(-60 * 19),
      event: "stale",
      detail: "chat/get_thread result changed",
    },
    { id: "l3", actionId: "a4", at: at(-60 * 29), event: "approved", detail: "" },
    { id: "l4", actionId: "a4", at: at(-60 * 29), event: "executing", detail: "" },
    {
      id: "l5",
      actionId: "a4",
      at: at(-60 * 29),
      event: "unknown",
      detail: "The connection closed after the request was sent.",
    },
  ];
  const log = (actionId: string, event: string, detail = "") =>
    logs.push({ id: nextId("log"), actionId, at: new Date().toISOString(), event, detail });

  const undo: Mutable<UndoEntry>[] = [
    {
      id: "u1",
      title: "Turn branch protection on main back on",
      note: "Turned off to test the merge flow.",
      due: at(-60 * 2),
      createdAt: at(-60 * 24),
    },
    {
      id: "u2",
      title: "Remove the test webhook from staging",
      note: "",
      due: at(60 * 24 * 2),
      createdAt: at(-60 * 5),
    },
  ];

  const templates: TemplateView[] = [
    {
      id: "pr-reviews",
      name: "Review comments on my pull requests",
      description:
        "New comments and failing checks on pull requests you opened, with reply drafts.",
      needs: ["GitHub"],
      prompt:
        "Look at my open pull requests. Report new review comments and failing checks. Draft replies.",
      // The built-in templates' schedules, so the editor shows them as presets.
      schedule: { cron: "0 9-17/2 * * 1-5", timeZone: "", catchUpMinutes: 60 },
      suggestedReadTools: ["search_pull_requests", "list_review_comments"],
      suggestedActionTools: ["create_issue_comment"],
    },
    {
      id: "mentions",
      name: "Unanswered mentions",
      description: "Messages that mention you and have no reply, with a draft.",
      needs: ["Chat"],
      prompt:
        "Find mentions of me from the last day that I have not answered. Draft a short reply.",
      schedule: { cron: "0 9-18 * * 1-5", timeZone: "", catchUpMinutes: 120 },
      suggestedReadTools: ["search_mentions", "get_thread"],
      suggestedActionTools: ["post_reply"],
    },
    {
      id: "assigned-issues",
      name: "Issues assigned to me",
      description: "New or changed issues assigned to you.",
      needs: ["Issue tracker"],
      prompt: "List issues assigned to me that are new or changed since yesterday.",
      schedule: { cron: "0 9 * * 1-5", timeZone: "", catchUpMinutes: 60 },
      suggestedReadTools: [],
      suggestedActionTools: [],
    },
    {
      id: "morning-summary",
      name: "Morning summary",
      description: "One item with what changed overnight across your tools.",
      needs: ["GitHub", "Chat"],
      prompt: "Summarise what changed overnight that I should know about. One item.",
      schedule: { cron: "0 8 * * *", timeZone: "", catchUpMinutes: 180 },
      suggestedReadTools: ["search_pull_requests", "search_mentions"],
      suggestedActionTools: [],
    },
  ];

  // `?heavy`: a realistic, crowded account, to see how screens hold up once
  // real data arrives. Tests use the light default.
  if (options.heavy) {
    const long = (s: string) =>
      `${s} Use this tool when you need to look up the current state before acting; results are paginated (default 30 per page, maximum 100) and sorted by most recently updated unless you pass a sort parameter.`;
    const ghRead: [string, string][] = [
      ["get_me", "Get details of the authenticated GitHub user."],
      ["list_pull_requests", long("List pull requests in a GitHub repository.")],
      [
        "search_pull_requests",
        long("Search for pull requests across GitHub repositories using the search syntax."),
      ],
      [
        "pull_request_read",
        long(
          "Get information on a specific pull request: details, diff, status, files, review comments or reviews.",
        ),
      ],
      [
        "issue_read",
        long("Get information about a specific issue: details, comments, sub-issues or labels."),
      ],
      ["list_issues", long("List issues in a GitHub repository.")],
      [
        "search_issues",
        long("Search for issues in GitHub repositories using issues search syntax."),
      ],
      [
        "search_code",
        long(
          "Fast and precise code search across ALL GitHub repositories using GitHub's native search engine.",
        ),
      ],
      [
        "search_repositories",
        "Find GitHub repositories by name, description, readme, topics or other metadata.",
      ],
      ["search_users", "Find GitHub users by username, real name, or other profile information."],
      ["get_file_contents", "Get the contents of a file or directory from a GitHub repository."],
      ["list_commits", long("Get list of commits of a branch in a GitHub repository.")],
      ["get_commit", "Get details for a commit from a GitHub repository."],
      ["list_branches", "List branches in a GitHub repository."],
      ["list_tags", "List git tags in a GitHub repository."],
      ["get_tag", "Get details about a specific git tag in a GitHub repository."],
      ["list_releases", "List releases in a GitHub repository."],
      ["get_latest_release", "Get the latest release in a GitHub repository."],
      [
        "list_notifications",
        long(
          "Lists all GitHub notifications for the authenticated user, including unread notifications, mentions, review requests, assignments, and updates on issues or pull requests.",
        ),
      ],
      ["get_notification_details", "Get detailed information for a specific GitHub notification."],
      ["get_label", "Get a specific label from a repository."],
      ["list_workflows", "List workflows in a repository."],
      ["list_workflow_runs", long("List workflow runs for a specific workflow.")],
      ["get_workflow_run", "Get details of a specific workflow run."],
      [
        "get_job_logs",
        "Download logs for a specific workflow job or efficiently get all failed job logs for a workflow run.",
      ],
      ["list_code_scanning_alerts", "List code scanning alerts in a GitHub repository."],
      ["list_discussions", "List discussions for a repository or organisation."],
      ["get_teams", "Get details of the teams the user is a member of."],
    ];
    const ghWrite: [string, string][] = [
      [
        "create_repository",
        "Create a new GitHub repository in your account or specified organization.",
      ],
      ["fork_repository", "Fork a GitHub repository to your account or specified organization."],
      ["create_branch", "Create a new branch in a GitHub repository."],
      [
        "create_or_update_file",
        "Create or update a single file in a GitHub repository. If updating, you must provide the SHA of the file you want to update.",
      ],
      ["delete_file", "Delete a file from a GitHub repository."],
      ["push_files", "Push multiple files to a GitHub repository in a single commit."],
      ["create_pull_request", "Create a new pull request in a GitHub repository."],
      ["update_pull_request", "Update an existing pull request in a GitHub repository."],
      ["merge_pull_request", "Merge a pull request in a GitHub repository."],
      [
        "update_pull_request_branch",
        "Update the branch of a pull request with the latest changes from the base branch.",
      ],
      ["pull_request_review_write", "Create, submit or delete a review on a pull request."],
      ["request_copilot_review", "Request a GitHub Copilot code review for a pull request."],
      ["issue_write", "Create a new or update an existing issue in a GitHub repository."],
      [
        "add_issue_comment",
        "Add a comment to a specific issue in a GitHub repository. Use this tool to add comments to pull requests as well.",
      ],
      ["run_workflow", "Run an Actions workflow by workflow ID or filename."],
      ["rerun_failed_jobs", "Re-run only the failed jobs in a workflow run."],
      ["dismiss_notification", "Dismiss a notification by marking it as read or done."],
      ["create_gist", "Create a new gist."],
    ];
    const onRead = new Set([
      "search_pull_requests",
      "pull_request_read",
      "list_notifications",
      "issue_read",
      "list_workflow_runs",
    ]);
    const ghTools = [
      ...ghRead.map(([n, d]) =>
        tool(n, d, onRead.has(n) ? "read" : "blocked", n === "get_job_logs" ? "new" : "ok", true),
      ),
      ...ghWrite.map(([n, d]) =>
        tool(
          n,
          d,
          n === "add_issue_comment" ? "write" : "blocked",
          n === "pull_request_review_write" ? "changed" : "ok",
        ),
      ),
    ];
    const gh = integrations[0];
    if (gh) {
      integrations[0] = {
        ...gh,
        integration: { ...gh.integration, tools: ghTools },
        connection: { state: "connected", toolCount: ghTools.length },
        usedBy: [
          "My pull requests",
          "Broken builds",
          "Review requests",
          "Release notes draft",
          "Stale issues",
        ],
      };
    }
    const linearTools = [
      [
        "list_issues",
        "List issues in the user's Linear workspace, filtered by assignee, team, state, label or project.",
        "read",
      ],
      [
        "get_issue",
        "Retrieve a Linear issue by ID, with its description, comments, attachments and sub-issues.",
        "read",
      ],
      ["list_my_issues", "List issues assigned to the current user.", "read"],
      ["list_projects", "List projects in the workspace.", "blocked"],
      ["get_project", "Retrieve details of a specific project.", "blocked"],
      ["list_teams", "List teams in the workspace.", "blocked"],
      ["list_comments", "List comments for a specific Linear issue.", "read"],
      ["list_cycles", "List cycles for a team.", "blocked"],
      [
        "search_documentation",
        "Search Linear's documentation to learn about features and usage.",
        "blocked",
      ],
      ["create_issue", "Create a new Linear issue.", "blocked"],
      ["update_issue", "Update an existing Linear issue.", "blocked"],
      ["create_comment", "Create a comment on a specific Linear issue.", "write"],
      ["create_project", "Create a new project in Linear.", "blocked"],
      ["update_project", "Update an existing Linear project.", "blocked"],
    ] as const;
    integrations.push(
      {
        integration: {
          id: "linear",
          name: "Linear",
          transport: { type: "http", url: "https://mcp.linear.app/mcp" },
          tools: linearTools.map(([n, d, c]) =>
            tool(
              n,
              d,
              c,
              "ok",
              ![
                "create_issue",
                "update_issue",
                "create_comment",
                "create_project",
                "update_project",
              ].includes(n),
            ),
          ),
          allowedLinkHosts: ["linear.app"],
          createdAt: at(-60 * 24 * 8),
        },
        connection: { state: "connected", toolCount: linearTools.length },
        usedBy: ["Issues assigned to me", "Sprint check-in"],
      },
      {
        integration: {
          id: "sentry",
          name: "Sentry",
          transport: { type: "http", url: "https://mcp.sentry.dev/mcp" },
          tools: [],
          allowedLinkHosts: ["sentry.io"],
          createdAt: at(-60 * 24 * 2),
        },
        connection: {
          state: "error",
          error:
            "HTTP 401 Unauthorized: the access token expired or was revoked (invalid_token). Sign in again to refresh it. Request id 7f3a9c1e-22b4-4d1f-9a0e-5b6c7d8e9f01",
        },
        usedBy: ["New production errors"],
      },
      // Notion: reads are on, the change tools are Off until a card allows them.
      {
        integration: {
          id: "notion",
          name: "Notion",
          transport: { type: "http", url: "https://mcp.notion.com/mcp" },
          tools: [
            tool("notion-search", "Search the Notion workspace and connected sources.", "read"),
            tool("notion-fetch", "Retrieve a Notion page or database by URL or ID.", "read"),
            tool(
              "notion-create-pages",
              "Create one or more Notion pages with properties and content.",
              "write",
            ),
            tool("notion-update-page", "Update a Notion page's properties or content.", "blocked"),
            {
              ...tool("notion-move-pages", "Move pages to a new parent.", "blocked"),
              annotations: { readOnlyHint: false, destructiveHint: true },
            },
            tool("notion-delete-page", "Move a Notion page to the trash.", "blocked"),
          ],
          allowedLinkHosts: ["notion.so", "notion.site"],
          createdAt: at(-60 * 24 * 4),
        },
        connection: { state: "connected", toolCount: 6 },
        usedBy: ["Notion note: What is Claude Duet?"],
      },
      // Connected twice from the catalog before it showed "Added"; not checked
      // yet, so the Apps list checks it on open.
      {
        integration: {
          id: "github-2",
          name: "GitHub",
          transport: { type: "http", url: "https://api.githubcopilot.com/mcp/" },
          tools: ghTools.map((x) => ({ ...x, reviewedHash: null, class: "blocked" as const })),
          allowedLinkHosts: ["github.com"],
          createdAt: at(-60 * 24),
        },
        connection: { state: "unknown" },
        usedBy: [],
      },
    );

    const heavyAutomations: [string, string, string, string, string, string][] = [
      [
        "review-requests",
        "Review requests",
        "Pull requests where my review is requested and that have been waiting for more than a day, oldest first, with the size of the change and who is blocked on it.",
        "0 9,14 * * 1-5",
        "github",
        "search_pull_requests",
      ],
      [
        "release-notes-draft",
        "Release notes draft",
        "Every Friday afternoon, collect merged pull requests since the last release and draft release notes grouped by area.",
        "0 16 * * 5",
        "github",
        "pull_request_read",
      ],
      [
        "stale-issues",
        "Stale issues",
        "Open issues without activity for 30 days in the repositories I maintain.",
        "0 10 * * 1",
        "github",
        "issue_read",
      ],
      [
        "issues-assigned",
        "Issues assigned to me",
        "New or changed Linear issues assigned to me since yesterday.",
        "0 9 * * 1-5",
        "linear",
        "list_my_issues",
      ],
      [
        "sprint-check-in",
        "Sprint check-in",
        "Issues in the current cycle that are still in progress two days before the cycle ends.",
        "0 11 * * 3",
        "linear",
        "list_issues",
      ],
      [
        "new-production-errors",
        "New production errors",
        "New Sentry issues in production with more than 10 events in the last hour.",
        "*/30 * * * *",
        "sentry",
        "search_issues",
      ],
      [
        "notifications-digest",
        "Notifications digest",
        "Summarise unread GitHub notifications into one item with the five that need me most.",
        "0 8 * * *",
        "github",
        "list_notifications",
      ],
    ];
    for (const [id, name, description, cron, integrationId, t] of heavyAutomations) {
      automations.push({
        id,
        automation: {
          id,
          name,
          description,
          enabled: id !== "stale-issues",
          provider: id === "sprint-check-in" ? "codex-cli" : "claude-cli",
          model: "",
          schedule: { cron, timeZone: localZone, catchUpMinutes: 60 },
          readTools: [ref(integrationId, t)],
          actionTools: integrationId === "github" ? [ref("github", "add_issue_comment")] : [],
          limits,
          language: "en",
          prompt: `${description}\n\nFor each one, say in one sentence why it matters and what I should do next. Skip anything I already handled. Draft a short comment where it would help.`,
        },
        fileErrors: [],
        toolProblems:
          integrationId === "sentry" ? [{ tool: `sentry/${t}`, problem: "missing-tool" }] : [],
        lastRun: null,
        running: false,
        nextDueAt: at(30 + automations.length * 37),
        filePath: `~/Cronbird/automations/${id}.md`,
      });
    }

    const longError =
      'claude exited with code 1: API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}} after 3 retries. The model provider is temporarily overloaded; the run stopped before it could submit items. Last tool call: github/search_pull_requests (is:open review-requested:@me sort:updated-asc) returned 87 results across 4 pages.';
    const longLog = Array.from({ length: 60 }, (_, i) =>
      i % 7 === 6
        ? `[gateway] call ${i}: github/pull_request_read {"owner":"acme","repo":"webhooks","pullNumber":${400 + i},"method":"get_review_comments"} -> ok (${200 + i * 13} ms, 14.2 kB)`
        : `[runner] ${new Date(base - (60 - i) * 1000).toISOString()} step ${i}: thinking… considering pull request acme/webhooks#${400 + i} (updated ${i} hours ago)`,
    ).join("\n");
    const ids = ["my-pull-requests", ...heavyAutomations.map((a) => a[0])];
    for (let i = 41; i >= 0; i--) {
      // Oldest first: addRun puts each new run on top.
      const automationId = ids[i % ids.length] ?? "my-pull-requests";
      const failed = i % 5 === 2;
      const run = addRun({
        automationId,
        trigger: i % 9 === 4 ? "manual" : i % 11 === 7 ? "dry-run" : "schedule",
        status: failed ? "failed" : i === 20 ? "cancelled" : "succeeded",
        startedAt: at(-90 - i * 95),
        finishedAt: at(-88 - i * 95),
        itemCount: failed ? 0 : (i * 7) % 6,
        toolCallCount: 3 + ((i * 5) % 17),
        costUsd: 0.02 + ((i * 13) % 40) / 100,
        ...(failed
          ? {
              error:
                i % 2
                  ? longError
                  : "codex exited with code 2: not logged in. Run `codex login` and try again.",
            }
          : {}),
        note: failed
          ? ""
          : "Found a few pull requests that changed since the last run; two need a reply and one has failing checks that block the release.",
        warnings: failed
          ? []
          : Array.from(
              { length: i % 4 },
              (_, w) =>
                `item ${w + 1} (github:acme/webhooks#${500 + w}): link to a host that is not allowed was dropped: https://ci.example.org/very/long/path/build/${w + 1}?ref=refs/heads/main`,
            ),
        logTail: longLog,
      });
      run.calls = Array.from({ length: 3 + ((i * 5) % 17) }, (_, c) => ({
        id: `hc-${i}-${c}`,
        runId: run.id,
        tool: ref("github", c % 3 ? "pull_request_read" : "search_pull_requests"),
        args:
          c % 3
            ? {
                owner: "acme",
                repo: "webhooks",
                pullNumber: 400 + c,
                method: "get_review_comments",
                perPage: 100,
                page: 1,
              }
            : {
                query: "is:open is:pr review-requested:@me archived:false sort:updated-asc",
                perPage: 50,
              },
        ok: c !== 4,
        ...(c === 4
          ? { error: "HTTP 404: Not Found (https://api.github.com/repos/acme/webhooks/pulls/404)" }
          : {}),
        resultSignature: `hs-${i}-${c}`,
        durationMs: 180 + c * 37,
        at: at(-90 - i * 95),
      }));
    }

    const titles = [
      "#512 Migrate the billing webhooks from the legacy queue to the new event bus with exactly-once delivery",
      "#509 Fix flaky timeout in the export integration tests on Windows runners",
      "Priya asked whether the Q1 roadmap review can move to Thursday afternoon because of the offsite",
      "ENG-2231 Customers on the EU region see duplicated invoices after the December plan change",
      "#505 Add dark mode tokens to the design system and update every component that hard-codes colors",
      "Release 2.5 is blocked on two failing checks in the parser package",
    ];
    const reasons = [
      "Waiting for your review for 3 days; two other reviewers already approved and the author asked you directly in a comment yesterday evening.",
      "CI failed on the last two pushes: 4 tests in export.spec.ts time out after 30 seconds on windows-latest only.",
      "Mentioned you in #product-planning 2 hours ago and nobody has answered yet.",
      "Assigned to you as urgent; 14 customers reported it to support since this morning.",
    ];
    for (let i = 0; i < 32; i++) {
      const automationId = ids[i % ids.length] ?? "my-pull-requests";
      const id = `h-item-${i}`;
      items.push(
        item({
          id,
          automationId,
          runId: runs[i % runs.length]?.id ?? r1.id,
          subject: `heavy:${i}`,
          title: titles[i % titles.length] ?? "",
          reason: reasons[i % reasons.length] ?? "",
          tone: i % 4 === 1 ? "fail" : i % 3 === 0 ? "wait" : "info",
          body:
            i % 2 === 0
              ? "mreyes: “I think the retry budget should be per endpoint instead of global, otherwise a single slow receiver can starve every other endpoint during an incident. Could we also add a metric for it?”\n\nakim: “+1, and please document the jitter constant. I had to read the original RFC to understand why it is 0.37.”\n\nmreyes: “Also, the migration in 0042_add_retry_columns.sql is not reversible; can you add a down step?”"
              : "",
          links: Array.from({ length: (i % 4) + 1 }, (_, l) => ({
            label:
              l === 0
                ? `acme/webhooks#${512 - i}`
                : (["Failing job", "Design doc", "Support ticket"][l - 1] ?? "Link"),
            url: `https://github.com/acme/webhooks/pull/${512 - i}`,
          })),
          createdAt: at(-30 - i * 47),
        }),
      );
      const n = i % 3 === 0 ? 3 : i % 3 === 1 ? 1 : 0;
      for (let k = 0; k < n; k++) {
        actions.push({
          id: `h-act-${i}-${k}`,
          itemId: id,
          runId: runs[i % runs.length]?.id ?? r1.id,
          label:
            ["Reply to the review", "Re-run the failed jobs", "Add the needs-triage label"][k] ??
            "Act",
          tool: ref(
            "github",
            ["add_issue_comment", "rerun_failed_jobs", "issue_write"][k] ?? "add_issue_comment",
          ),
          args: {
            owner: "acme",
            repo: "webhooks",
            issue_number: 512 - i,
            body: "Thanks, good catch. I'll make the retry budget per endpoint, add a metric for dropped deliveries, document the jitter constant (0.37 comes from the decorrelated jitter paper) and add a down step to 0042_add_retry_columns.sql. I'll push the changes later today and ping you for another look.",
          },
          editable: ["body"],
          state: "proposed",
          createdAt: at(-30 - i * 47),
        });
      }
    }

    // A one-off Notion note the assistant set up; its draft waits for approval.
    const tomorrow = new Date(base + 24 * 3600_000);
    automations.push({
      id: "notion-note",
      automation: {
        id: "notion-note",
        name: "Notion note: What is Claude Duet?",
        description: "Drafts a short Notion note; it is created only after you approve it.",
        enabled: true,
        provider: "claude-cli",
        model: "",
        schedule: {
          cron: `0 10 ${tomorrow.getDate()} ${tomorrow.getMonth() + 1} *`,
          timeZone: localZone,
          catchUpMinutes: 120,
        },
        readTools: [ref("notion", "notion-search")],
        actionTools: [ref("notion", "notion-create-pages")],
        limits,
        language: "en",
        prompt:
          'Draft a short Notion page titled "What is Claude Duet?" that explains it in a few sentences. Propose it with notion-create-pages so I can approve it.',
      },
      fileErrors: [],
      toolProblems: [],
      lastRun: null,
      running: false,
      nextDueAt: `${tomorrow.toISOString().slice(0, 11)}10:00:00.000Z`,
      filePath: "~/Cronbird/automations/notion-note.md",
    });
    const noteRun = addRun({
      automationId: "notion-note",
      trigger: "manual",
      status: "succeeded",
      startedAt: at(-12),
      finishedAt: at(-11),
      itemCount: 1,
      toolCallCount: 2,
      costUsd: 0.04,
    });
    items.unshift(
      item({
        id: "notion-item",
        automationId: "notion-note",
        runId: noteRun.id,
        subject: "notion:new-page:claude-duet",
        title: "New page: What is Claude Duet?",
        reason: "A short note is drafted. It is created in Notion once you approve it.",
        tone: "wait",
        createdAt: at(-11),
      }),
    );
    actions.unshift({
      id: "notion-act",
      itemId: "notion-item",
      runId: noteRun.id,
      label: "Create the page in Notion",
      tool: ref("notion", "notion-create-pages"),
      args: {
        pages: [
          {
            properties: { title: "What is Claude Duet?" },
            content:
              "Claude Duet is a way of working where two Claude sessions pair on one task: one writes, the other reviews.\n\n- The writer proposes a change.\n- The reviewer checks it and asks questions.\n- You approve what is kept.",
          },
        ],
        parent: { page_id: "1f2e3d4c5b6a" },
      },
      editable: ["pages"],
      state: "proposed",
      createdAt: at(-11),
    });
  }

  // `?demo=jira`: one connected app and one morning automation that lists the
  // tasks QA sent back, with a short reading of their comments. All fictional.
  if (options.demo === "jira") {
    const tr = options.language === "tr";
    integrations.length = 0;
    automations.length = 0;
    runs.length = 0;
    items.length = 0;
    attentionItems.length = 0;
    actions.length = 0;
    undo.length = 0;
    integrations.push({
      integration: {
        id: "atlassian",
        name: "Atlassian",
        transport: { type: "http", url: "https://mcp.atlassian.com/v1/mcp" },
        tools: [
          tool("searchJiraIssuesUsingJql", "Search Jira issues with JQL.", "read"),
          tool("getJiraIssue", "Get a Jira issue with its comments.", "read"),
          tool("addCommentToJiraIssue", "Add a comment to a Jira issue.", "blocked"),
          tool("transitionJiraIssue", "Move a Jira issue to another status.", "blocked"),
        ],
        allowedLinkHosts: ["example.atlassian.net"],
        createdAt: at(-60 * 24 * 3),
      },
      connection: { state: "connected", toolCount: 4 },
      usedBy: [tr ? "QA'den dönenler" : "Returned from QA"],
    });
    automations.push({
      id: "qa-returns",
      automation: {
        id: "qa-returns",
        name: tr ? "QA'den dönenler" : "Returned from QA",
        description: tr
          ? "QA'den geri dönen task'ları listeler ve yorumlarını özetler."
          : "Lists the tasks QA sent back and sums up their comments.",
        enabled: true,
        provider: "claude-cli",
        model: "",
        schedule: { cron: "0 9 * * *", timeZone: localZone, catchUpMinutes: 120 },
        readTools: [ref("atlassian", "searchJiraIssuesUsingJql"), ref("atlassian", "getJiraIssue")],
        actionTools: [],
        limits,
        language: tr ? "tr" : "en",
        prompt: tr
          ? "QA'den bana geri dönen Jira task'larını listele. Her birinin yorumlarını oku ve neden döndüğünü bir cümleyle söyle."
          : "List the Jira tasks QA sent back to me. Read the comments on each and say in one sentence why it came back.",
      },
      fileErrors: [],
      toolProblems: [],
      lastRun: null,
      running: false,
      nextDueAt: at(60 * 24),
      filePath: "~/Cronbird/automations/qa-returns.md",
    });
    const qaRun = addRun({
      automationId: "qa-returns",
      status: "succeeded",
      startedAt: at(-3),
      finishedAt: at(-2),
      itemCount: 4,
      toolCallCount: 5,
      costUsd: 0.06,
    });
    const returned: [string, string, string, string, InboxItem["tone"]][] = tr
      ? [
          [
            "TODO-142",
            "Sepet toplamı indirimden sonra yanlış",
            "Tekrarlayan hata: QA aynı adımlarla üçüncü kez geri gönderdi.",
            "QA: “İndirim kodu girilince toplam yine eski fiyatı gösteriyor. Geçen hafta da aynısını yazmıştım.”\n\nQA: “Web'de düzelmiş, mobilde devam ediyor.”\n\nÖzet: düzeltme yalnızca web'e gitmiş. Mobildeki hesaplama ayrı bir yerde duruyor.",
            "fail",
          ],
          [
            "TODO-138",
            "Profil fotoğrafı yüklenince döndürülüyor",
            "Tekrar adımları eksik: QA hatayı yeniden üretemedi.",
            "QA: “Bende olmuyor. Hangi cihaz, hangi dosya?”\n\nÖzet: cihaz ve örnek dosya yazılmamış. Bunlar eklenince yeniden test edilecek.",
            "wait",
          ],
          [
            "TODO-131",
            "Boş liste ekranı",
            "Tasarım bekleniyor: metin ve görsel henüz gelmedi.",
            "QA: “Ekran tasarımdaki gibi değil, ama tasarımın son hali de yok.”\n\nTasarım: “Hafta içinde paylaşıyorum.”\n\nÖzet: kod tarafında yapılacak bir şey yok, tasarım bekleniyor.",
            "info",
          ],
          [
            "TODO-127",
            "Bildirim ayarları kaydedilmiyor",
            "Yeni bulgu: kaydet düğmesi çevrimdışıyken sessizce başarısız oluyor.",
            "QA: “İnternet yokken kaydet'e basınca hiçbir uyarı çıkmıyor, ayar da kaybolup gidiyor.”\n\nÖzet: asıl hata düzelmiş. Bu, çevrimdışı durum için yeni bir istek.",
            "wait",
          ],
        ]
      : [
          [
            "TODO-142",
            "Cart total is wrong after a discount",
            "Repeated bug: QA sent it back a third time with the same steps.",
            "QA: “With a discount code the total still shows the old price. I wrote the same thing last week.”\n\nQA: “Fixed on web, still there on mobile.”\n\nSummary: the fix only reached web. Mobile calculates the total in a separate place.",
            "fail",
          ],
          [
            "TODO-138",
            "Profile photo is rotated after upload",
            "Missing repro steps: QA could not reproduce it.",
            "QA: “Works for me. Which device, which file?”\n\nSummary: the device and a sample file are not written down. It will be tested again once they are added.",
            "wait",
          ],
          [
            "TODO-131",
            "Empty list screen",
            "Waiting on design: the copy and the artwork have not arrived.",
            "QA: “The screen does not match the design, but there is no final design either.”\n\nDesign: “I will share it this week.”\n\nSummary: nothing to do in code; waiting on design.",
            "info",
          ],
          [
            "TODO-127",
            "Notification settings are not saved",
            "New finding: Save fails silently while offline.",
            "QA: “Offline, pressing Save shows no warning and the setting is simply lost.”\n\nSummary: the original bug is fixed. This is a new request for the offline case.",
            "wait",
          ],
        ];
    returned.forEach(([key, title, reason, body, tone], i) => {
      items.push(
        item({
          id: `qa-${key}`,
          automationId: "qa-returns",
          runId: qaRun.id,
          subject: `jira:${key}`,
          title: `${key} ${title}`,
          reason,
          body,
          tone,
          links: [{ label: key, url: `https://example.atlassian.net/browse/${key}` }],
          createdAt: at(-2 - i),
        }),
      );
    });
  }

  // `?demo=<name>` from `./demos`: the apps, automations and inbox of one
  // everyday use. All fictional.
  let demo: Demo | null = null;
  /** With `&fresh`: the automation the assistant has yet to create. */
  let demoPending: DemoAutomation | null = null;
  /** What the app answers once a demo change is approved. */
  const demoResults = new Map<string, string>();
  const demoInput = (a: DemoAutomation, tr: boolean): AutomationInput => ({
    name: a.name,
    description: a.description,
    enabled: true,
    provider: "claude-cli",
    model: "",
    schedule: { cron: a.cron, timeZone: localZone, catchUpMinutes: 120 },
    readTools: a.reads.map(([app, name]) => ref(app, name)),
    actionTools: [],
    limits,
    language: tr ? "tr" : "en",
    prompt: a.prompt,
  });
  /** The latest run of a demo automation and what it left in the inbox. */
  const demoRun = (a: DemoAutomation, automationId: string) => {
    const newest = Math.min(...a.items.map((i) => i.minutesAgo));
    const run = addRun({
      automationId,
      status: "succeeded",
      startedAt: at(-newest - 1),
      finishedAt: at(-newest),
      itemCount: a.items.length,
      toolCallCount: a.reads.length + a.items.length,
      costUsd: 0.05,
    });
    for (const i of a.items) {
      const id = `demo-${i.subject}`;
      items.push(
        item({
          id,
          automationId,
          runId: run.id,
          subject: i.subject,
          title: i.title,
          reason: i.reason,
          body: i.body,
          tone: i.tone,
          links: [...i.links],
          createdAt: at(-i.minutesAgo),
        }),
      );
      if (!i.action) continue;
      const actionId = `${id}-action`;
      actions.push({
        id: actionId,
        itemId: id,
        runId: run.id,
        label: i.action.label,
        tool: ref(i.action.tool[0], i.action.tool[1]),
        args: { ...i.action.args },
        editable: [...i.action.editable],
        state: "proposed",
        createdAt: at(-i.minutesAgo),
      });
      demoResults.set(actionId, i.action.result);
    }
  };
  if (options.demo && options.demo !== "jira") {
    const tr = options.language === "tr";
    demo = demoData(options.demo, tr);
    integrations.length = 0;
    automations.length = 0;
    runs.length = 0;
    items.length = 0;
    attentionItems.length = 0;
    actions.length = 0;
    undo.length = 0;
    const waiting = options.demoFresh
      ? demo.automations.find((a) => a.id === demo?.drafted)
      : undefined;
    demoPending = waiting ?? null;
    // A build with Cronbird's own OAuth client: one-click sign-in (ADR 16).
    if (demo.builtInClients) signIn.builtIn = [...demo.builtInClients];
    const existing = demo.automations.filter((a) => a !== waiting);
    for (const app of demo.apps) {
      // Left for the user to connect from the catalog.
      if (options.demoFresh && demo.connectFirst?.includes(app.id)) continue;
      const users = existing.filter((a) => [...a.reads, ...a.asks].some(([id]) => id === app.id));
      // A change tool is on ("asks first") only once an automation that uses it exists.
      const asked = new Set(
        existing.flatMap((a) => a.asks.filter(([id]) => id === app.id).map(([, name]) => name)),
      );
      integrations.push({
        integration: {
          id: app.id,
          name: app.name,
          transport: { type: "http", url: app.url },
          tools: app.tools.map(([name, description, cls]) =>
            // Just connected: every tool off and new, like a real first sign-in.
            demo?.toolsOff?.includes(app.id)
              ? tool(name, description, "blocked", "new", cls === "read")
              : tool(
                  name,
                  description,
                  cls === "read" ? "read" : asked.has(name) ? "write" : "blocked",
                ),
          ),
          allowedLinkHosts: [...app.hosts],
          createdAt: at(-60 * 24 * 6),
        },
        connection: { state: "connected", toolCount: app.tools.length },
        usedBy: users.map((a) => a.name),
      });
    }
    for (const a of existing) {
      automations.push({
        id: a.id,
        automation: {
          ...demoInput(a, tr),
          id: a.id,
          actionTools: a.asks.map(([app, name]) => ref(app, name)),
        },
        fileErrors: [],
        toolProblems: [],
        lastRun: null,
        running: false,
        nextDueAt: null,
        filePath: `~/Cronbird/automations/${a.id}.md`,
      });
      // An automation that has not run yet has nothing in the inbox.
      if (a.items.length > 0) demoRun(a, a.id);
    }
  }

  // A demo shows a computer with only Claude installed, so its settings stay plain.
  const providers = (): ProviderInfo[] => [
    {
      kind: "claude-cli",
      status: { state: "ready", version: "2.1.3", path: "/usr/local/bin/claude" },
    },
    ...(demo
      ? []
      : [
          {
            kind: "codex-cli" as const,
            status: {
              state: "ready" as const,
              version: "0.71.0",
              warning: "Newer than the tested range.",
            },
          },
        ]),
    {
      kind: "openai-api",
      status: openAiKey
        ? { state: "ready", version: "api" }
        : { state: "needs-setup", hint: "Add an API key." },
      hasKey: openAiKey,
    },
  ];

  const summary = (run: RunView): RunSummary => {
    const { warnings: _w, note: _n, logTail: _l, calls: _c, items: _i, ...rest } = run;
    return rest;
  };
  const refreshLastRuns = () => {
    for (const a of automations) {
      const latest = runs.find((r) => r.automationId === a.id && r.trigger !== "dry-run");
      a.lastRun = latest ? summary(latest) : null;
      a.running = runs.some((r) => r.automationId === a.id && r.status === "running");
    }
  };
  refreshLastRuns();

  const automationName = (id: string) =>
    automations.find((a) => a.id === id)?.automation?.name ?? id;
  const markOf = (i: InboxItem): InboxMark | null => {
    const m = marks.get(i.subject);
    return m?.signature === i.signature ? m.mark : null;
  };
  const tomorrow = () => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9).toISOString();
  };
  const entry = (i: InboxItem): InboxEntryView => {
    const mark = markOf(i);
    return {
      item: i,
      automationName: automationName(i.automationId),
      actions: actions.filter((a) => a.itemId === i.id),
      seen: mark !== null && mark !== "read",
      ...(mark === "read" || mark === "done" ? { mark } : {}),
      ...(mark === "tomorrow" ? { mark: "later" as const, until: tomorrow() } : {}),
    };
  };

  const findAction = (id: string) => {
    const action = actions.find((a) => a.id === id);
    if (!action) throw new Error(`No action ${id}`);
    return action;
  };
  const integrationView = (id: string) => {
    const view = integrations.find((v) => v.integration.id === id);
    if (!view) throw new Error(`No integration ${id}`);
    return view;
  };

  const startRun = (id: string, trigger: "manual" | "dry-run") => {
    const view = automations.find((a) => a.id === id);
    if (!view?.automation) return wait({ error: "This automation has file problems." } as const);
    const run = addRun({
      automationId: id,
      trigger,
      provider: view.automation.provider,
      status: "running",
      startedAt: new Date().toISOString(),
      logTail: "[runner] starting…",
    });
    refreshLastRuns();
    emit("runs", "automations");
    later(runMs, () => {
      if (run.status !== "running") return;
      run.status = "succeeded";
      run.finishedAt = new Date().toISOString();
      run.costUsd = 0.023;
      run.toolCallCount = 1;
      run.note = "Checked your open pull requests: one is waiting for your review.";
      run.logTail = "[gateway] 1 read call\n[runner] submit_items: 1 item\n[runner] exit 0";
      run.calls = [
        {
          id: nextId("call"),
          runId: run.id,
          tool: view.automation?.readTools[0] ?? ref("github", "search_pull_requests"),
          args: { query: "is:open author:@me" },
          ok: true,
          resultSignature: "s9",
          durationMs: 620,
          at: new Date().toISOString(),
        },
      ];
      const found = item({
        id: nextId("item"),
        automationId: id,
        runId: run.id,
        subject: `dry:${run.id}`,
        title: "#491 Speed up the export job",
        reason: "Waiting for your review for 2 days.",
        tone: "wait",
        links: [{ label: "acme/export#491", url: "https://github.com/acme/export/pull/491" }],
        createdAt: new Date().toISOString(),
      });
      run.items = [{ item: found, automationName: automationName(id), actions: [], seen: false }];
      run.itemCount = 1;
      refreshLastRuns();
      emit("runs", "automations");
    });
    return wait({ runId: run.id } as const);
  };

  const validateCron = (cron: string): string | null => {
    const fields = cron.trim().split(/\s+/);
    if (fields.length !== 5) return `Expected five fields, got ${fields.length}.`;
    const ok = /^(\*|\d+(-\d+)?)(\/\d+)?(,(\d+(-\d+)?))*$/;
    const bad = fields.find((f) => !ok.test(f));
    return bad ? `“${bad}” is not a valid cron field.` : null;
  };

  /** Next times matching a simple cron, in local time. Good enough for a preview. */
  const nextRuns = (cron: string, count: number): string[] => {
    const fields = cron.trim().split(/\s+/);
    const matcher = (field: string, value: number) =>
      field.split(",").some((part) => {
        const [range = "*", stepText] = part.split("/");
        const step = stepText ? Number(stepText) : 1;
        if (range === "*") return value % step === 0;
        const [lo, hi] = range.split("-").map(Number);
        const from = lo ?? 0;
        const to = hi ?? from;
        return value >= from && value <= to && (value - from) % step === 0;
      });
    const out: string[] = [];
    const d = new Date(Date.now());
    d.setSeconds(0, 0);
    for (let i = 0; i < 60 * 24 * 14 && out.length < count; i++) {
      d.setMinutes(d.getMinutes() + 1);
      const [m, h, dom, mon, dow] = fields as [string, string, string, string, string];
      if (
        matcher(m, d.getMinutes()) &&
        matcher(h, d.getHours()) &&
        matcher(dom, d.getDate()) &&
        matcher(mon, d.getMonth() + 1) &&
        matcher(dow, d.getDay())
      ) {
        out.push(d.toISOString());
      }
    }
    return out;
  };

  /**
   * A stand-in for the AI behind the assistant: a few phrases map to an
   * answer, a change or a command on the sample data; anything else drafts a
   * new automation like describe-it did.
   */
  const mockAssistant = (messages: readonly ChatMessage[]): AssistantResult => {
    const last = (messages.at(-1)?.text ?? "").toLowerCase();
    const target =
      automations.find(
        (a) => a.automation && last.includes(a.automation.name.toLowerCase().split(" ")[1] ?? "-"),
      ) ?? automations[0];
    const automation = target?.automation;
    if (demo) {
      const reply = demoReply(demo, last);
      if (reply) return reply;
    }
    if (/waiting|today|bugün|bekliyor|what happened|ne oldu/.test(last)) {
      const first = items[0];
      const tr = /bugün|bekliyor|ne oldu/.test(last);
      return {
        kind: "answer",
        text: tr
          ? `${items.length} öğe seni bekliyor. En önemlisi: ${first?.title ?? "-"}.`
          : `${items.length} items are waiting for you. First: ${first?.title ?? "-"}.`,
        links: [
          ...(first ? [{ kind: "inbox" as const, id: first.id, label: first.title }] : []),
          ...(automation
            ? [{ kind: "automation" as const, id: automation.id, label: automation.name }]
            : []),
        ],
      };
    }
    const write = mockWriteRequest(messages.at(-1)?.text ?? "");
    if (write) return write;
    if (automation && /only|sadece|change|değiştir|instead/.test(last)) {
      const { id, ...before } = automation;
      const hour = /(\d{1,2})/.exec(last)?.[1] ?? "10";
      const monday = /monday|pazartesi/.test(last);
      const after = {
        ...before,
        schedule: {
          ...before.schedule,
          cron: `0 ${Number(hour) % 24} * * ${monday ? "1" : "*"}`,
        },
      };
      return {
        kind: "update",
        automationId: id,
        before,
        after,
        version: mockVersion(before),
        summary: monday ? "Only on Mondays." : "A new time.",
        dropped: [],
        writeTools: [],
      };
    }
    const commands = [
      ["delete", /delete|sil\b|kaldır/],
      ["pause", /pause|duraklat|durdur/],
      ["resume", /resume|devam/],
      ["testRun", /test/],
      ["runNow", /run now|şimdi çalıştır/],
    ] as const;
    for (const [kind, pattern] of commands) {
      if (automation && pattern.test(last)) {
        return { kind, automationId: automation.id, name: automation.name, summary: "" };
      }
    }
    const draft = mockDraft(messages, settings.defaultTimeZone, settings.defaultProvider);
    return draft.kind === "draft" ? { ...draft, kind: "create" } : draft;
  };

  /**
   * In a demo from `./demos`: the day's answer with links into the inbox, or
   * the card of the automation the demo is about.
   */
  const demoReply = (d: Demo, last: string): AssistantResult | null => {
    if (d.answer && /waiting|today|bugün|bekliyor/.test(last)) {
      return {
        kind: "answer",
        text: d.answer.text,
        links: d.answer.subjects.flatMap((subject) => {
          const found = items.find((i) => i.subject === subject);
          return found ? [{ kind: "inbox" as const, id: found.id, label: found.title }] : [];
        }),
      };
    }
    const drafted = d.automations.find((a) => a.id === d.drafted);
    if (!drafted) return null;
    // Like the main process: only read tools that are on stay in the draft; an
    // app without them is listed as missing, and the card asks to turn them on.
    const isOn = ([app, name]: DemoToolRef) =>
      integrations
        .find((v) => v.integration.id === app)
        ?.integration.tools.some(
          (t) => t.name === name && t.class === "read" && t.reviewedHash === t.hash,
        ) ?? false;
    const missing: DraftMissing[] = [];
    for (const app of new Set(drafted.reads.filter((r) => !isOn(r)).map(([id]) => id))) {
      const view = integrations.find((v) => v.integration.id === app);
      const name = view?.integration.name ?? d.apps.find((a) => a.id === app)?.name ?? app;
      // Like the main process: where the demo prepares changes, the pick offers them.
      const changes = drafted.asks.some(([a]) => a === app) ? { changes: true } : {};
      missing.push(
        view
          ? { kind: "no-read-tools", integrationId: app, name, ...changes }
          : { kind: "not-connected", name, ...changes },
      );
    }
    const off = new Set(missing.map((m) => (m.kind === "no-read-tools" ? m.integrationId : "")));
    const draft = demoInput(drafted, settings.language === "tr");
    return {
      kind: "create",
      draft:
        missing.length > 0
          ? { ...draft, readTools: draft.readTools.filter((r) => isOn([r.integrationId, r.tool])) }
          : draft,
      summary: drafted.description,
      missing,
      dropped: [],
      // An app whose tools are still to be picked brings its change tool with the pick.
      writeTools: drafted.asks
        .filter(([app]) => !off.has(app))
        .map(([app, name]) => ref(app, name)),
    };
  };

  /**
   * A request to write something (a Notion note, a review comment on a PR):
   * a one-off draft whose change tool the card offers to allow, like the
   * main process does with the tools the integration really has.
   */
  const mockWriteRequest = (said: string): AssistantResult | null => {
    const text = said.toLocaleLowerCase("tr");
    const tr = /[çğıöşü]|oluştur|hazırla|incele/.test(text);
    const notion = /notion/.test(text) && /oluştur|create|not\b|note|sayfa|page/.test(text);
    const review =
      /\bpr\b|pull request|#\d+/.test(text) && /review|incele|yorum|comment/.test(text);
    if (!notion && !review) return null;
    const integrationId = notion ? "notion" : "github";
    const view = integrations.find((v) => v.integration.id === integrationId);
    const tools = view?.integration.tools ?? [];
    const isOn = (name: string) =>
      tools.some((t) => t.name === name && t.class === "read" && t.reviewedHash === t.hash);
    const readTools = (
      notion ? ["notion-search"] : ["pull_request_read", "get_pull_request", "list_review_comments"]
    )
      .filter(isOn)
      .map((name) => ref(integrationId, name));
    const wanted = notion
      ? ["notion-create-pages"]
      : ["add_issue_comment", "create_issue_comment", "pull_request_review_write"];
    const allowed = new Set(writeCandidates(tools).map((t) => t.name));
    const writeTools = wanted.filter((n) => allowed.has(n)).map((n) => ref(integrationId, n));
    const title = /"([^"]{1,80})"|“([^”]{1,80})”/.exec(said);
    const quoted = title?.[1] ?? title?.[2];
    const pr = /#(\d+)/.exec(text)?.[1] ?? "512";
    const tomorrow = new Date(Date.now() + 24 * 3600_000);
    const name = notion
      ? tr
        ? `Notion notu: ${quoted ?? "Kısa not"}`
        : `Notion note: ${quoted ?? "Short note"}`
      : tr
        ? `PR #${pr} incelemesi`
        : `Review PR #${pr}`;
    const summary = notion
      ? tr
        ? "Kısa bir Notion sayfası taslağı hazırlar; sen onaylayınca oluşturulur. “Şimdi çalıştır” ile hemen hazırlanır."
        : "Drafts a short Notion page; it is created once you approve it. “Run now” prepares it right away."
      : tr
        ? "PR'ı okuyup bir inceleme yorumu taslağı hazırlar; sen onaylayınca gönderilir."
        : "Reads the PR and drafts a review comment; it is posted once you approve it.";
    const draft: AutomationInput = {
      name,
      description: summary,
      enabled: readTools.length > 0,
      provider: settings.defaultProvider,
      model: "",
      schedule: {
        cron: `0 10 ${tomorrow.getDate()} ${tomorrow.getMonth() + 1} *`,
        timeZone: settings.defaultTimeZone,
        catchUpMinutes: 120,
      },
      readTools,
      actionTools: [],
      limits: { timeoutSeconds: 600, maxBudgetUsd: 1, maxItems: 50, maxToolCalls: 60 },
      language: tr ? "tr" : "en",
      prompt: notion
        ? `Draft a short Notion page titled "${quoted ?? "Note"}" and propose it with notion-create-pages for approval.`
        : `Read pull request #${pr}, then draft one review comment and propose it for approval.`,
    };
    return {
      kind: "create",
      draft,
      summary,
      missing: view ? [] : [{ kind: "not-connected", name: notion ? "Notion" : "GitHub" }],
      dropped: [],
      writeTools,
    };
  };

  const api: MockApi = {
    outcomes: new Map(),
    opened: [],
    signIn,

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    inbox: {
      get: () =>
        wait({
          entries: items.filter((i) => markOf(i) !== "deleted").map(entry),
          attention: attentionItems
            .filter((i) =>
              actions.some(
                (a) =>
                  a.itemId === i.id &&
                  (["approved", "executing", "failed", "stale"].includes(a.state) ||
                    (a.state === "unknown" && !checked.has(a.id))),
              ),
            )
            .map((i) => {
              const current = items.find(
                (c) => c.automationId === i.automationId && c.subject === i.subject,
              );
              return current ? { ...entry(i), replacedBy: current.id } : entry(i);
            }),
          failing: automations
            .filter((a) => a.lastRun?.status === "failed" && hidden.get(a.id) !== a.lastRun.id)
            .map((a) => ({
              automationId: a.id,
              name: a.automation?.name ?? a.id,
              error: a.lastRun?.error ?? "",
            })),
          undoDue: undo.filter((u) => !u.doneAt && Date.parse(u.due) <= Date.now()),
        }),
      async mark(subject, signature, mark) {
        marks.set(subject, { signature, mark });
        emit("inbox");
        await wait(undefined);
      },
      async unmark(subject) {
        marks.delete(subject);
        emit("inbox");
        await wait(undefined);
      },
      async hideFailure(id, hide) {
        const run = automations.find((a) => a.id === id)?.lastRun;
        if (hide && run) hidden.set(id, run.id);
        else hidden.delete(id);
        emit("inbox");
        await wait(undefined);
      },
    },

    actions: {
      async approve(actionId, edits) {
        const action = findAction(actionId);
        if (action.state !== "proposed")
          throw new Error(`cannot approve an action that is ${action.state}`);
        const notEditable = Object.keys(edits).filter((k) => !action.editable.includes(k));
        if (notEditable.length > 0) throw new Error(`not editable: ${notEditable.join(", ")}`);
        action.args = { ...action.args, ...(edits as Action["args"]) };
        action.state = "executing";
        action.approvedAt = new Date().toISOString();
        log(
          actionId,
          "approved",
          Object.keys(edits).length ? `edited: ${Object.keys(edits).join(", ")}` : "",
        );
        emit("inbox");
        await wait(undefined, executeMs);
        const outcome = api.outcomes.get(actionId) ?? "done";
        action.finishedAt = new Date().toISOString();
        if (outcome === "done") {
          action.state = "done";
          // Sent: the item is dealt with, as in the real app.
          const item = items.find((i) => i.id === action.itemId);
          if (item) marks.set(item.subject, { signature: item.signature, mark: "done" });
          // Like a real server: JSON with a link to what was made.
          action.result =
            demoResults.get(actionId) ??
            (action.tool.integrationId === "notion"
              ? JSON.stringify({
                  pages: [
                    { id: "2c1b0a99", url: "https://www.notion.so/What-is-Claude-Duet-2c1b0a99" },
                  ],
                })
              : action.tool.integrationId === "github"
                ? JSON.stringify({
                    id: 2_481_993_201,
                    html_url: `https://github.com/acme/webhooks/pull/${String(action.args.issue_number ?? 512)}#issuecomment-2481993201`,
                  })
                : "Comment posted.");
        } else if (outcome === "stale") {
          action.state = "stale";
        } else if (outcome === "failed") {
          action.state = "failed";
          action.error = "403 Forbidden: the token lacks the write scope.";
        } else {
          action.state = "unknown";
          action.error = "The connection closed after the request was sent.";
        }
        log(actionId, action.state, action.error ?? action.result ?? "");
        emit("inbox");
        return { ...action };
      },
      async dismiss(actionId) {
        const action = findAction(actionId);
        action.state = "dismissed";
        log(actionId, "dismissed");
        emit("inbox");
        return wait({ ...action });
      },
      async retry(actionId) {
        const action = findAction(actionId);
        if (action.state !== "failed") throw new Error("only a failed action can be retried");
        action.state = "proposed";
        delete action.error;
        delete action.finishedAt;
        delete action.approvedAt;
        log(actionId, "reset");
        emit("inbox");
        return wait({ ...action });
      },
      async markChecked(actionId) {
        const action = findAction(actionId);
        if (action.state !== "unknown") throw new Error(`This action is already ${action.state}.`);
        checked.add(actionId);
        log(actionId, "checked");
        emit("inbox");
        await wait(undefined);
      },
      log: (actionId) => wait(logs.filter((l) => l.actionId === actionId)),
    },

    automations: {
      list: () => wait(automations.map((a) => ({ ...a }))),
      get: (id) => wait(automations.find((a) => a.id === id) ?? null),
      async save(input: AutomationInput, id?: string, expectedVersion?: string) {
        if (expectedVersion !== undefined) {
          const current = automations.find((a) => a.id === id)?.automation;
          const { id: _id, ...rest } = current ?? { id: "" };
          if (!current || mockVersion(rest) !== expectedVersion) {
            return wait({
              ok: false,
              conflict: true,
              errors: ["This automation changed after you saw this card. Ask again."],
            } as const);
          }
        }
        const errors: string[] = [];
        if (!input.name.trim()) errors.push("name: required");
        if (!input.prompt.trim()) errors.push("prompt: required");
        const cronError = validateCron(input.schedule.cron);
        if (cronError) errors.push(`schedule.cron: ${cronError}`);
        if (errors.length > 0) return wait({ ok: false, errors } as const);
        const newId =
          id ??
          (input.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 63) ||
            nextId("automation"));
        const automation = { ...input, id: newId };
        const existing = automations.find((a) => a.id === newId);
        if (existing) existing.automation = automation;
        else {
          automations.push({
            id: newId,
            automation,
            fileErrors: [],
            toolProblems: [],
            lastRun: null,
            running: false,
            nextDueAt: nextRuns(input.schedule.cron, 1)[0] ?? null,
            filePath: `~/Cronbird/automations/${newId}.md`,
          });
        }
        if (demoPending) {
          // The demo skips the wait: the first run's items are in the inbox right away.
          demoRun(demoPending, newId);
          demoPending = null;
          refreshLastRuns();
          emit("inbox", "runs");
        }
        emit("automations");
        return wait({ ok: true, id: newId } as const);
      },
      async remove(id) {
        const i = automations.findIndex((a) => a.id === id);
        if (i >= 0) automations.splice(i, 1);
        emit("automations");
        await wait(undefined);
      },
      async setEnabled(id, enabled) {
        const a = automations.find((x) => x.id === id);
        if (a?.automation) a.automation = { ...a.automation, enabled };
        emit("automations");
        await wait(undefined);
      },
      runNow: (id) => startRun(id, "manual"),
      dryRun: (id) => startRun(id, "dry-run"),
      async cancelRun(runId) {
        const run = runs.find((r) => r.id === runId);
        if (run && run.status === "running") {
          run.status = "cancelled";
          run.finishedAt = new Date().toISOString();
          refreshLastRuns();
          emit("runs", "automations");
        }
        await wait(undefined);
      },
      previewSchedule(cron, timeZone): Promise<SchedulePreview> {
        const error = validateCron(cron);
        if (error) return wait({ ok: false, error, next: [] });
        try {
          new Intl.DateTimeFormat("en", { timeZone });
        } catch {
          return wait({ ok: false, error: `Unknown time zone “${timeZone}”.`, next: [] });
        }
        return wait({ ok: true, next: nextRuns(cron, 3) });
      },
      openFolder: () => wait(undefined),
    },

    assistant: {
      async ask(messages) {
        const gen = ++draftSeq;
        const result = mockAssistant(messages);
        await wait(undefined, latency * 6);
        return gen === draftSeq ? result : { kind: "cancelled" };
      },
      async cancel() {
        draftSeq++;
        await wait(undefined);
      },
      async pickReadTools(integrationId, automation) {
        const view = integrationView(integrationId);
        // Like the main process: read-only, not destructive, not "asks first".
        const candidates = view.integration.tools.filter(
          (t) => onClass(t) === "read" && !(t.class === "write" && t.reviewedHash === t.hash),
        );
        const tools = candidates
          .slice(0, candidates.length <= 3 ? 3 : 2)
          .map((t) => ({ name: t.name, description: t.description }));
        // A draft that prepares a change also gets one change tool, never a destructive one.
        const changes =
          automation.changes === true || /draft|propose|tasla[kğ]/i.test(automation.prompt)
            ? writeCandidates(view.integration.tools)
                .slice(0, 1)
                .map((t) => ({ name: t.name, description: t.description }))
            : [];
        return wait({ kind: "tools" as const, tools, writeTools: changes }, latency * 3);
      },
    },

    runs: {
      list: (automationId) =>
        wait(runs.filter((r) => !automationId || r.automationId === automationId).map(summary)),
      get: (runId) => wait(runs.find((r) => r.id === runId) ?? null),
    },

    integrations: {
      list: () => wait(integrations.map((v) => ({ ...v, integration: { ...v.integration } }))),
      async save(input: IntegrationInput) {
        if (!SLUG.test(input.id))
          return wait({ ok: false, error: "id: not a valid slug" } as const);
        const existing = integrations.find((v) => v.integration.id === input.id);
        if (existing && input.isNew) {
          return wait({
            ok: false,
            error: `An integration with the id "${input.id}" already exists.`,
          } as const);
        }
        const transport =
          input.transport.type === "stdio"
            ? { ...input.transport, secretEnv: Object.keys(input.transport.secretEnv) }
            : {
                type: "http" as const,
                url: input.transport.url,
                secretHeaders: Object.keys(input.transport.secretHeaders ?? {}),
                ...(input.transport.auth ? { auth: input.transport.auth } : {}),
                // Like the main process: the id stays, the secret goes to the keychain.
                ...(input.transport.oauthClient
                  ? {
                      oauthClient:
                        "builtIn" in input.transport.oauthClient
                          ? { clientId: "cronbird.apps.googleusercontent.com", builtIn: true }
                          : { clientId: input.transport.oauthClient.clientId },
                    }
                  : {}),
              };
        if (existing) {
          // Like the main process: a different server needs its secrets again
          // and starts with no reviewed tools.
          const old = existing.integration.transport;
          const sameServer =
            old.type === "http" && transport.type === "http"
              ? old.url === transport.url
              : old.type === "stdio" && transport.type === "stdio"
                ? old.command === transport.command &&
                  JSON.stringify(old.args) === JSON.stringify(transport.args)
                : false;
          const values =
            input.transport.type === "stdio"
              ? input.transport.secretEnv
              : (input.transport.secretHeaders ?? {});
          const missing = Object.keys(values).filter((n) => values[n] === "");
          if (!sameServer && missing.length > 0) {
            return wait({
              ok: false,
              error: `The server changed, so enter the value of ${missing.join(", ")} again.`,
            } as const);
          }
          existing.integration = {
            ...existing.integration,
            name: input.name,
            transport,
            allowedLinkHosts: input.allowedLinkHosts,
            tools: sameServer ? existing.integration.tools : [],
          };
          if (!sameServer) existing.connection = { state: "unknown" };
        } else {
          integrations.push({
            integration: {
              id: input.id,
              name: input.name,
              transport,
              tools: [],
              allowedLinkHosts: input.allowedLinkHosts,
              createdAt: new Date().toISOString(),
            },
            connection: { state: "unknown" },
            usedBy: [],
          });
        }
        emit("integrations");
        return wait({ ok: true } as const);
      },
      async remove(id) {
        const i = integrations.findIndex((v) => v.integration.id === id);
        if (i >= 0) integrations.splice(i, 1);
        emit("integrations");
        await wait(undefined);
      },
      async refresh(id) {
        const view = integrationView(id);
        await wait(undefined, latency * 3);
        if (view.connection.state === "needs-auth") return { ...view };
        const tr = view.integration.transport;
        // A demo app connected from the catalog brings the demo's own tools, all off and new.
        const demoApp =
          tr.type === "http" ? demo?.apps.find((app) => app.url === tr.url) : undefined;
        if (view.integration.tools.length === 0 && demoApp) {
          view.integration = {
            ...view.integration,
            tools: demoApp.tools.map(([name, description, cls]) =>
              tool(name, description, "blocked", "new", cls === "read"),
            ),
          };
        } else if (view.integration.tools.length === 0 && tr.type === "http" && tr.oauthClient) {
          // Gmail's server: reads marked read-only, sends and drafts not.
          const read = (name: string, description: string) => ({
            ...tool(name, description, "blocked", "new"),
            annotations: { readOnlyHint: true },
          });
          view.integration = {
            ...view.integration,
            tools: [
              read("search_threads", "Searches the user's mail threads."),
              read("get_thread", "Gets one thread with its messages."),
              read("list_labels", "Lists the user's labels."),
              tool("reply", "Replies to a message.", "blocked", "new"),
              tool("create_draft", "Creates a new draft email.", "blocked", "new"),
              tool("send_message", "Sends an email.", "blocked", "new"),
            ],
          };
        } else if (view.integration.tools.length === 0) {
          view.integration = {
            ...view.integration,
            tools: [
              {
                ...tool("list_items", "List items you can see.", "blocked", "new"),
                annotations: { readOnlyHint: true, title: "List items" },
              },
              {
                ...tool("get_item", "Read one item with its comments.", "blocked", "new"),
                annotations: { readOnlyHint: true },
              },
              tool("add_comment", "Add a comment to an item.", "blocked", "new"),
            ],
          };
        }
        view.connection = { state: "connected", toolCount: view.integration.tools.length };
        emit("integrations");
        return { ...view };
      },
      async authorize(id) {
        const view = integrationView(id);
        try {
          await browser(id);
        } catch (error) {
          view.connection = { state: "needs-auth" };
          emit("integrations");
          throw error;
        }
        view.connection = { state: "unknown" };
        return api.integrations.refresh(id);
      },
      async cancelSignIn(id) {
        waiting.get(id)?.(new Error("authorization cancelled"));
        await wait(undefined);
      },
      githubOptions: () => wait({ ...signIn.github }),
      builtInClients: () => wait([...signIn.builtIn]),
      async githubDeviceStart(id) {
        integrationView(id);
        return wait({
          userCode: "WDJB-MJHT",
          verificationUri: "https://github.com/login/device",
          expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
        });
      },
      async githubDeviceFinish(id) {
        const view = integrationView(id);
        try {
          await browser(id);
        } catch (error) {
          view.connection = { state: "needs-auth" };
          emit("integrations");
          throw error;
        }
        view.connection = { state: "unknown" };
        return api.integrations.refresh(id);
      },
      async setToolOn(id, toolName, on) {
        const view = integrationView(id);
        view.integration = {
          ...view.integration,
          tools: view.integration.tools.map((t) =>
            t.name === toolName
              ? { ...t, class: on ? onClass(t) : "blocked", reviewedHash: t.hash }
              : t,
          ),
        };
        emit("integrations", "automations");
        await wait(undefined);
      },
      async enableReadTools(id, names) {
        const view = integrationView(id);
        const on: string[] = [];
        view.integration = {
          ...view.integration,
          tools: view.integration.tools.map((t) => {
            const asksFirst = t.class === "write" && t.reviewedHash === t.hash;
            if (!names.includes(t.name) || onClass(t) !== "read" || asksFirst) return t;
            on.push(t.name);
            return { ...t, class: "read" as const, reviewedHash: t.hash };
          }),
        };
        emit("integrations", "automations");
        return wait(on);
      },
      async enableWriteTools(id, names) {
        const view = integrationView(id);
        const allowed = new Set(writeCandidates(view.integration.tools).map((t) => t.name));
        const on: string[] = [];
        view.integration = {
          ...view.integration,
          tools: view.integration.tools.map((t) => {
            if (!names.includes(t.name) || !allowed.has(t.name)) return t;
            on.push(t.name);
            return { ...t, class: "write" as const, reviewedHash: t.hash };
          }),
        };
        emit("integrations", "automations");
        return wait(on);
      },
      async setAllToolsOn(id, on) {
        const view = integrationView(id);
        view.integration = {
          ...view.integration,
          tools: view.integration.tools.map((t) => ({
            ...t,
            class: on ? onClass(t) : "blocked",
            reviewedHash: t.hash,
          })),
        };
        emit("integrations", "automations");
        await wait(undefined);
      },
      async classify(id, toolName, cls) {
        const view = integrationView(id);
        view.integration = {
          ...view.integration,
          tools: view.integration.tools.map((t) =>
            t.name === toolName ? { ...t, class: cls, reviewedHash: t.hash } : t,
          ),
        };
        emit("integrations", "automations");
        await wait(undefined);
      },
      async setAllowedHosts(id, hosts) {
        const view = integrationView(id);
        view.integration = { ...view.integration, allowedLinkHosts: [...hosts] };
        emit("integrations");
        await wait(undefined);
      },
      // Demo apps "connected in Claude Code" (ADR 18), generic names only.
      async claudeCodeApps() {
        if (settings.defaultProvider !== "claude-cli") {
          return wait({ state: "other-provider" as const, servers: [] as const });
        }
        const usedBy = (name: string) =>
          integrations.find(
            (v) =>
              v.integration.transport.type === "claude-code" &&
              v.integration.transport.server === name,
          )?.integration.id ?? null;
        return wait(
          {
            state: "ready" as const,
            servers: MOCK_CLAUDE_CODE_SERVERS.map((server) => ({
              server,
              integrationId: usedBy(server.name),
            })),
          },
          latency * 4,
        );
      },
      async addClaudeCodeApp(name) {
        const server: ClaudeCodeServer | undefined = MOCK_CLAUDE_CODE_SERVERS.find(
          (s) => s.name === name,
        );
        if (!server?.usable || server.kind === "stdio" || server.kind === "plugin") {
          throw new Error(`${name} cannot be used from Cronbird.`);
        }
        const existing = integrations.find(
          (v) =>
            v.integration.transport.type === "claude-code" &&
            v.integration.transport.server === name,
        );
        if (existing) return wait(existing as IntegrationView);
        const base = name
          .replace(/^claude\.ai\s+/i, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-");
        const id = integrations.some((v) => v.integration.id === base) ? `${base}-claude` : base;
        const names = MOCK_CLAUDE_CODE_TOOLS[name] ?? [];
        const view: Mutable<IntegrationView> = {
          integration: {
            id,
            name: name === "slack" ? "Slack" : name.replace(/^claude\.ai\s+/i, ""),
            transport: {
              type: "claude-code",
              server: name,
              kind: server.kind as "http" | "sse" | "claudeai",
              url: server.url,
            },
            tools: names.map((n) => {
              const read = /^(slack_)?(read|get|list|search)/.test(n) && !/upload/.test(n);
              return { ...tool(n, "", read ? "read" : "blocked", read ? "ok" : "new", read) };
            }),
            allowedLinkHosts: name === "slack" ? ["slack.com"] : [],
            createdAt: new Date().toISOString(),
          },
          connection: { state: "connected", toolCount: names.length },
          usedBy: [],
        };
        integrations.push(view);
        emit("integrations");
        return wait(view as IntegrationView, latency * 6);
      },
    },

    providers: {
      status: () => wait(providers()),
      async setOpenAiKey(key) {
        if (key !== null && !key.startsWith("sk-")) {
          throw new Error("That does not look like an OpenAI API key (they start with sk-).");
        }
        openAiKey = key !== null && key.length > 0;
        emit("providers");
        await wait(undefined);
      },
    },

    templates: {
      // Like the app: names and descriptions follow the language setting.
      list: () =>
        wait(
          resolveLocale(settings.language, navigator.languages) === "tr"
            ? templates.map((tpl) => ({ ...tpl, ...TEMPLATES_TR[tpl.id] }))
            : templates,
        ),
    },

    handoff: {
      async draft(itemId) {
        const found = items.find((i) => i.id === itemId);
        if (!found) throw new Error("This item is gone.");
        return wait({
          itemId,
          title: found.title,
          prompt: `Please look into this and propose a fix in this worktree.\n\nTask: ${found.title}\nWhy: ${found.reason}`,
          repoPath: (ownProject[found.automationId] ?? defaultProject) || null,
          targets: [
            { id: "t3", available: true, detail: "~/.t3/bin/t3" },
            { id: "claude", available: true, detail: "~/.local/bin/claude" },
            { id: "copy", available: true },
          ],
        });
      },
      async start(request) {
        if (request.target !== "copy" && !request.repoPath) {
          return wait({ ok: false, error: "Choose the repository folder." });
        }
        return wait(
          { ok: true, message: request.target === "copy" ? "copied" : "thread-1" },
          latency * 3,
        );
      },
    },

    projects: {
      get: () => wait({ projects, defaultPath: defaultProject, byAutomation: { ...ownProject } }),
      async add() {
        const path = "/Users/me/work/docs";
        if (!projects.some((p) => p.path === path))
          projects.push({ path, name: "docs", folder: "~/work" });
        emit("settings");
        return wait({ added: [path] });
      },
      async choose(path, automationId) {
        if (automationId === undefined) defaultProject = path;
        else ownProject[automationId] = path ?? "";
        emit("settings");
        await wait(undefined);
      },
      async followDefault(automationId) {
        delete ownProject[automationId];
        emit("settings");
        await wait(undefined);
      },
    },

    undo: {
      list: () => wait(undo.map((u) => ({ ...u }))),
      async add(e) {
        undo.push({ ...e, id: nextId("undo"), createdAt: new Date().toISOString() });
        emit("undo", "inbox");
        await wait(undefined);
      },
      async complete(id) {
        const u = undo.find((x) => x.id === id);
        if (u) u.doneAt = new Date().toISOString();
        emit("undo", "inbox");
        await wait(undefined);
      },
      async remove(id) {
        const i = undo.findIndex((x) => x.id === id);
        if (i >= 0) undo.splice(i, 1);
        emit("undo", "inbox");
        await wait(undefined);
      },
    },

    settings: {
      get: () => wait(settings),
      async update(patch) {
        settings = { ...settings, ...patch };
        if (patch.updateChecks === false) updateState = { state: "disabled" };
        if (patch.updateChecks === true) updateState = { state: "idle" };
        emit("settings", "automations");
        return wait(settings);
      },
    },

    app: {
      info: () =>
        wait({
          version: "0.1.0-dev",
          platform: "browser",
          automationsDir: "~/Cronbird/automations",
          dataDir: "~/Library/Application Support/Cronbird",
        }),
      async openExternal(url) {
        api.opened.push(url);
        await wait(undefined);
      },
      updateState: () => wait(updateState),
      async checkForUpdates() {
        if (!settings.updateChecks) return wait({ state: "disabled" } as const);
        updateState = { state: "none" };
        emit("settings");
        return wait(updateState, latency * 4);
      },
      installUpdate: () => wait(undefined),
    },
  };

  refreshLastRuns();
  return api;
}

/**
 * A stand-in for the AI in "describe it": a time and a known topic make a
 * draft, otherwise it asks when. Only uses the sample read tools that are on.
 */
function mockDraft(
  messages: readonly ChatMessage[],
  timeZone: string,
  provider: Settings["defaultProvider"],
):
  | { readonly kind: "question"; readonly text: string }
  | (Omit<Extract<AssistantResult, { kind: "create" }>, "kind"> & { readonly kind: "draft" }) {
  const text = messages
    .filter((m) => m.role === "user")
    .map((m) => m.text)
    .join(" ")
    .toLowerCase();
  const tr = /[çğıöşü]|her |sabah|bak/.test(text);
  const hours = [...text.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(pm|am|'?d[ae])?/g)];
  const last = hours.at(-1);
  if (!last) {
    return {
      kind: "question",
      text: tr
        ? "Ne zaman çalışsın? Örn: her sabah 9'da."
        : "When should it run? E.g. every morning at 9.",
    };
  }
  let hour = Number(last[1]) % 24;
  if (last[3] === "pm" && hour < 12) hour += 12;
  const minute = Number(last[2] ?? 0);
  const dow = /friday|cuma/.test(text) ? "5" : /weekday|hafta içi/.test(text) ? "1-5" : "*";
  const linear = /linear/.test(text);
  const chat = /mention|chat|bahset/.test(text);
  const readTools = linear
    ? []
    : chat
      ? [{ integrationId: "chat", tool: "search_mentions" }]
      : [
          { integrationId: "github", tool: "search_pull_requests" },
          { integrationId: "github", tool: "list_review_comments" },
        ];
  const summary = linear
    ? tr
      ? "Yanıtlanmamış Linear bahsetmelerini özetler"
      : "Summarizes unanswered Linear mentions"
    : chat
      ? tr
        ? "Yanıtlanmamış bahsetmeleri kontrol eder"
        : "Checks unanswered mentions"
      : tr
        ? "Açık PR'larıma gelen yeni yorumları kontrol eder"
        : "Checks new comments on my open pull requests";
  const draft: AutomationInput = {
    name: linear ? "Linear mentions" : chat ? "Unanswered mentions" : "New PR comments",
    description: summary,
    enabled: readTools.length > 0,
    provider,
    model: "",
    schedule: { cron: `${minute} ${hour} * * ${dow}`, timeZone, catchUpMinutes: 120 },
    readTools,
    actionTools: [],
    limits: { timeoutSeconds: 600, maxBudgetUsd: 1, maxItems: 50, maxToolCalls: 60 },
    language: tr ? "tr" : "en",
    prompt: `${summary}.`,
  };
  return {
    kind: "draft",
    draft,
    summary,
    missing: linear ? [{ kind: "not-connected", name: "Linear" }] : [],
    dropped: [],
    writeTools: [],
  };
}

/** Stands in for core's automationVersion (no node:crypto in the browser). */
export function mockVersion(automation: object): string {
  return JSON.stringify(automation);
}

/** True for the name of a demo in `./demos`. */
export function isDemoName(name: string | null): name is DemoName {
  return name !== null && (DEMO_NAMES as readonly string[]).includes(name);
}
