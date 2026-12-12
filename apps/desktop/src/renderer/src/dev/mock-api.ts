/**
 * An in-memory `CronbirdApi` with generic sample data, for running the window in
 * a plain browser (`pnpm dev:web`) and for tests. Never installed when the
 * preload bridge exists. Nothing here talks to the network.
 */

import type { ActionLogEntry } from "@cronbird/core/types";
import type {
  Action,
  AssistantResult,
  AutomationInput,
  AutomationView,
  ChatMessage,
  CronbirdApi,
  InboxEntryView,
  InboxItem,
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
  };
}

const iso = (base: number, minutes: number) => new Date(base + minutes * 60_000).toISOString();

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Like core's onClass: read only for read-only, non-destructive tools. */
const onClass = (t: {
  readonly annotations?: { readonly readOnlyHint?: boolean; readonly destructiveHint?: boolean };
}): "read" | "write" =>
  t.annotations?.readOnlyHint === true && t.annotations.destructiveHint !== true ? "read" : "write";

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
    language: "system",
    theme: options.theme ?? "system",
    updateChecks: true,
    launchAtLogin: false,
    notifications: true,
    defaultProvider: "claude-cli",
    defaultTimeZone: localZone,
    onboardingDone: options.onboardingDone ?? true,
    paused: false,
  };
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
  const seen = new Map<string, string>([["acme/docs#470", "sig-i3"]]);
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

  const providers = (): ProviderInfo[] => [
    {
      kind: "claude-cli",
      status: { state: "ready", version: "2.1.3", path: "/usr/local/bin/claude" },
    },
    {
      kind: "codex-cli",
      status: { state: "ready", version: "0.71.0", warning: "Newer than the tested range." },
    },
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
  const entry = (i: InboxItem): InboxEntryView => ({
    item: i,
    automationName: automationName(i.automationId),
    actions: actions.filter((a) => a.itemId === i.id),
    seen: seen.get(i.subject) === i.signature,
  });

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
      run.note = trigger === "dry-run" ? "Dry run: nothing was added to the inbox." : "";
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
          entries: items.map(entry),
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
            .filter((a) => a.lastRun?.status === "failed")
            .map((a) => ({
              automationId: a.id,
              name: a.automation?.name ?? a.id,
              error: a.lastRun?.error ?? "",
            })),
          undoDue: undo.filter((u) => !u.doneAt && Date.parse(u.due) <= Date.now()),
        }),
      async markSeen(subject, signature) {
        seen.set(subject, signature);
        emit("inbox");
        await wait(undefined);
      },
      async unmarkSeen(subject) {
        seen.delete(subject);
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
          action.result = "Comment posted.";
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
      async pickReadTools(integrationId) {
        const view = integrationView(integrationId);
        // Like the main process: read-only, not destructive, not "asks first".
        const candidates = view.integration.tools.filter(
          (t) => onClass(t) === "read" && !(t.class === "write" && t.reviewedHash === t.hash),
        );
        const tools = candidates
          .slice(0, candidates.length <= 3 ? 3 : 2)
          .map((t) => ({ name: t.name, description: t.description }));
        return wait({ kind: "tools" as const, tools }, latency * 3);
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
        if (view.integration.tools.length === 0) {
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

    templates: { list: () => wait(templates) },

    handoff: {
      async draft(itemId) {
        const found = items.find((i) => i.id === itemId);
        if (!found) throw new Error("This item is gone.");
        return wait({
          itemId,
          title: found.title,
          prompt: `Please look into this and propose a fix in this worktree.\n\nTask: ${found.title}\nWhy: ${found.reason}`,
          repoPath: null,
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
      chooseFolder: () => wait("/Users/me/code/app"),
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
  };
}

/** Stands in for core's automationVersion (no node:crypto in the browser). */
export function mockVersion(automation: object): string {
  return JSON.stringify(automation);
}
