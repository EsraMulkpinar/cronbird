import {
  type Automation,
  classifyTool,
  DEFAULT_LIMITS,
  type Integration,
  nameAnnotations,
  type Runner,
  type RunnerResult,
  type RunRequest,
  reconcileTools,
  signatureOfHookResponse,
  type ToolCall,
  type ToolRef,
} from "@cronbird/core";
import { Store } from "@cronbird/store";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GatewayLike, GatewaySessionLike } from "./run-service.js";
import { RunService } from "./run-service.js";

type Spec = Parameters<GatewayLike["openSession"]>[0];

const [readTool, writeTool, blockedTool] = reconcileTools(
  [],
  [
    { name: "read_thread", description: "Read", inputSchema: {} },
    { name: "post", description: "Post", inputSchema: {} },
    { name: "delete_all", description: "Delete", inputSchema: {} },
  ],
);
const integration: Integration = {
  id: "chat",
  name: "Chat",
  transport: { type: "http", url: "https://mcp.example.com" },
  tools: [
    classifyTool(readTool as never, "read"),
    classifyTool(writeTool as never, "write"),
    blockedTool as never,
  ],
  allowedLinkHosts: ["chat.example.com"],
  createdAt: "2026-01-01T00:00:00Z",
};

const automation: Automation = {
  id: "mentions",
  name: "Mentions",
  description: "",
  enabled: true,
  provider: "claude-cli",
  model: "",
  schedule: { cron: "0 9 * * *", timeZone: "UTC", catchUpMinutes: 0 },
  readTools: [{ integrationId: "chat", tool: "read_thread" }],
  actionTools: [{ integrationId: "chat", tool: "post" }],
  limits: DEFAULT_LIMITS,
  language: "en",
  prompt: "Find mentions.",
};

let store: Store;
let lastSpec: Spec | null;
let closed: boolean;
let notified: number;
let behaviour: (spec: Spec, request: RunRequest) => Promise<RunnerResult>;

const gateway: GatewayLike = {
  openSession(spec) {
    lastSpec = spec;
    closed = false;
    const names = new Map<string, ToolRef>([["chat__read_thread", spec.tools[0]?.ref as ToolRef]]);
    let submitted = false;
    const session: GatewaySessionLike = {
      url: "http://127.0.0.1:1/mcp",
      token: "t",
      serverName: "cronbird",
      toolNames: ["chat__read_thread", "submit_items"],
      gatewayNames: names,
      tools: [{ name: "chat__read_thread", description: "Read" }],
      get submitted() {
        return submitted;
      },
      close() {
        closed = true;
        submitted = true;
      },
    };
    return session;
  },
};

const runner: Runner = {
  kind: "claude-cli",
  detect: async () => ({ state: "ready", version: "2.1.0" }),
  run: async (request) => behaviour(lastSpec as Spec, request),
  complete: async () => ({ ok: false, reason: "error", error: "not used" }),
};

function service() {
  return new RunService({
    store,
    gateway,
    runnerFor: () => runner,
    integrations: () => [integration],
    changed: () => {},
    notify: (_a, n) => {
      notified += n;
    },
  });
}

const call: ToolCall = {
  id: "c1",
  runId: "",
  tool: { integrationId: "chat", tool: "read_thread" },
  args: { thread: "T1" },
  ok: true,
  resultSignature: "sig",
  durationMs: 1,
  at: "2026-01-01T09:00:00Z",
};

const submission = {
  items: [
    {
      subject: "chat:T1",
      title: "Question from Ada",
      reason: "Unanswered for 2 hours",
      facts: { last: "m1" },
      actions: [
        {
          label: "Reply",
          tool: "chat/post",
          args: { thread: "T1", text: "Looking" },
          editable: ["text"],
          precondition: { tool: "chat__read_thread", args: { thread: "T1" } },
        },
      ],
    },
  ],
};

async function finished(svc: RunService, runId: string) {
  for (let i = 0; i < 100 && svc.runningIds().length > 0; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
  return store.getRun(runId);
}

beforeEach(() => {
  store = new Store(":memory:");
  lastSpec = null;
  closed = false;
  notified = 0;
});
afterEach(() => store.close());

describe("RunService", () => {
  it("runs, stores the submission in the inbox and notifies", async () => {
    behaviour = async (spec, request) => {
      expect(request.prompt).toContain("Find mentions.");
      expect(request.gateway.toolNames).toEqual(["chat__read_thread", "submit_items"]);
      const logged = { ...call, runId: request.runId };
      spec.onCall(logged);
      await spec.onSubmit(submission, [logged]);
      return { ok: true, logTail: "done" };
    };
    const svc = service();
    const started = await svc.start(automation, "manual");
    if (!("runId" in started)) throw new Error(started.error);
    const run = await finished(svc, started.runId);
    expect(run).toMatchObject({ status: "succeeded", itemCount: 1, toolCallCount: 1 });
    const [entry] = store.inbox();
    expect(entry?.item.title).toBe("Question from Ada");
    expect(entry?.actions[0]?.precondition?.signature).toBe("sig");
    expect(notified).toBe(1);
    expect(closed).toBe(true);
  });

  it("only gives the gateway the automation's read tools", async () => {
    behaviour = async () => ({ ok: true, logTail: "" });
    const svc = service();
    const started = await svc.start(automation, "manual");
    await finished(svc, (started as { runId: string }).runId);
    expect(lastSpec?.tools.map((t) => t.ref.tool)).toEqual(["read_thread"]);
  });

  it("fails a run that never submitted", async () => {
    behaviour = async () => ({ ok: true, logTail: "" });
    const svc = service();
    const started = await svc.start(automation, "manual");
    const run = await finished(svc, (started as { runId: string }).runId);
    expect(run?.status).toBe("failed");
    expect(run?.error).toMatch(/submit_items/);
    expect(store.inbox()).toEqual([]);
  });

  it("keeps dry-run items out of the inbox", async () => {
    behaviour = async (spec, request) => {
      const logged = { ...call, runId: request.runId };
      await spec.onSubmit(submission, [logged]);
      return { ok: true, logTail: "" };
    };
    const svc = service();
    const started = await svc.start(automation, "dry-run");
    const runId = (started as { runId: string }).runId;
    await finished(svc, runId);
    expect(store.inbox()).toEqual([]);
    expect(store.listRunItems(runId)).toHaveLength(1);
    expect(notified).toBe(0);
  });

  it("refuses to start when a tool is not classified for its use", async () => {
    const svc = service();
    const result = await svc.start(
      { ...automation, readTools: [{ integrationId: "chat", tool: "delete_all" }] },
      "manual",
    );
    expect(result).toMatchObject({ error: expect.stringMatching(/needs-review/) });
    expect(lastSpec).toBeNull();
  });

  it("does not start the same automation twice while the first start is checking", async () => {
    behaviour = async () => ({ ok: false, reason: "error", error: "x", logTail: "" });
    const svc = service();
    const [first, second] = await Promise.all([
      svc.start(automation, "manual"),
      svc.start(automation, "schedule"),
    ]);
    expect(first).toHaveProperty("runId");
    expect(second).toEqual({ error: "This automation is already running." });
    await finished(svc, (first as { runId: string }).runId);
  });

  it("records a provider failure", async () => {
    behaviour = async () => ({ ok: false, reason: "auth", error: "not logged in", logTail: "" });
    const svc = service();
    const started = await svc.start(automation, "schedule");
    const run = await finished(svc, (started as { runId: string }).runId);
    expect(run).toMatchObject({ status: "failed", error: expect.stringMatching(/signed in/) });
  });

  it("cancels a run and discards its submission", async () => {
    behaviour = (spec, request) =>
      new Promise((resolve) => {
        void spec.onSubmit({ items: [] }, []);
        request.signal.addEventListener("abort", () =>
          resolve({ ok: false, reason: "cancelled", error: "aborted", logTail: "" }),
        );
      });
    const svc = service();
    const started = await svc.start(automation, "manual");
    const runId = (started as { runId: string }).runId;
    expect(svc.isRunning("mentions")).toBe(true);
    expect((await svc.start(automation, "manual")) as unknown).toEqual({
      error: "This automation is already running.",
    });
    svc.cancel(runId);
    const run = await finished(svc, runId);
    expect(run?.status).toBe("cancelled");
  });
});

describe("RunService with an app connected in Claude Code", () => {
  const ccTools = reconcileTools(
    [],
    ["read_thread", "send_message"].map((name) => ({
      name,
      description: "",
      inputSchema: null,
      annotations: nameAnnotations(name),
    })),
  );
  const cc: Integration = {
    id: "slack",
    name: "Slack",
    transport: {
      type: "claude-code",
      server: "slack",
      kind: "http",
      url: "https://mcp.example.com/mcp",
    },
    tools: [classifyTool(ccTools[0] as never, "read"), classifyTool(ccTools[1] as never, "write")],
    allowedLinkHosts: [],
    createdAt: "2026-01-01T00:00:00Z",
  };
  const ccAutomation: Automation = {
    ...automation,
    readTools: [{ integrationId: "slack", tool: "read_thread" }],
    actionTools: [{ integrationId: "slack", tool: "send_message" }],
  };
  const ccService = () =>
    new RunService({
      store,
      gateway,
      runnerFor: () => runner,
      integrations: () => [integration, cc],
      changed: () => {},
    });

  it("reads through Claude Code, not the gateway, and keeps the hook's read as precondition", async () => {
    const response = [{ type: "text", text: "thread T1" }];
    behaviour = async (spec, request) => {
      expect(spec.tools).toEqual([]);
      expect(request.claudeCode?.servers).toEqual([
        { name: "slack", kind: "http", url: "https://mcp.example.com/mcp" },
      ]);
      expect(request.claudeCode?.readTools).toEqual(["mcp__slack__read_thread"]);
      expect(request.prompt).toContain("mcp__slack__read_thread");
      request.claudeCode?.onCall({
        tool: "mcp__slack__read_thread",
        args: { thread: "T1" },
        ok: true,
        response,
      });
      await spec.onSubmit(
        {
          items: [
            {
              ...submission.items[0],
              actions: [
                {
                  label: "Reply",
                  tool: "slack/send_message",
                  args: { thread: "T1", text: "Looking" },
                  editable: ["text"],
                  precondition: { tool: "mcp__slack__read_thread", args: { thread: "T1" } },
                },
              ],
            },
          ],
        },
        [],
      );
      return { ok: true, logTail: "" };
    };
    const svc = ccService();
    const started = await svc.start(ccAutomation, "manual");
    if (!("runId" in started)) throw new Error(started.error);
    const run = await finished(svc, started.runId);
    expect(run).toMatchObject({ status: "succeeded", itemCount: 1, toolCallCount: 1 });
    const action = store.inbox()[0]?.actions[0];
    expect(action?.tool).toEqual({ integrationId: "slack", tool: "send_message" });
    expect(action?.precondition?.signature).toBe(signatureOfHookResponse(response));
  });

  it("refuses such a run with another provider", async () => {
    const result = await ccService().start({ ...ccAutomation, provider: "codex-cli" }, "manual");
    expect(result).toMatchObject({ error: expect.stringMatching(/needs Claude Code/) });
  });

  it("never allows a write-named tool, even one set to read", async () => {
    const forced: Integration = {
      ...cc,
      tools: [classifyTool(ccTools[1] as never, "read")],
    };
    behaviour = async () => ({ ok: true, logTail: "" });
    const svc = new RunService({
      store,
      gateway,
      runnerFor: () => runner,
      integrations: () => [forced],
      changed: () => {},
    });
    const started = await svc.start(
      {
        ...ccAutomation,
        readTools: [{ integrationId: "slack", tool: "send_message" }],
        actionTools: [],
      },
      "manual",
    );
    const run = await finished(svc, (started as { runId: string }).runId);
    expect(run).toMatchObject({
      status: "failed",
      error: expect.stringMatching(/not a read tool/),
    });
  });
});
