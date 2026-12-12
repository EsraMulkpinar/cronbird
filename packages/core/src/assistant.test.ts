import { describe, expect, it } from "vitest";
import {
  ASSISTANT_LIMITS,
  type AssistantContext,
  automationVersion,
  buildAssistantPrompt,
  buildToolPickPrompt,
  parseAssistantReply,
  parseToolPick,
  readToolCandidates,
  replyAsMessage,
} from "./assistant.js";
import { DEFAULT_LIMITS } from "./automation-file.js";
import { draftIntegrations } from "./chat-draft.js";
import type { Automation, Integration, IntegrationTool } from "./domain.js";
import { enableReadTools } from "./tools.js";

function tool(
  name: string,
  cls: IntegrationTool["class"],
  annotations?: IntegrationTool["annotations"],
): IntegrationTool {
  return {
    name,
    description: `${name} description`,
    inputSchema: {},
    class: cls,
    hash: "h",
    reviewedHash: "h",
    ...(annotations ? { annotations } : {}),
  };
}

const github: Integration = {
  id: "github",
  name: "GitHub",
  transport: {
    type: "http",
    url: "https://api.githubcopilot.com/mcp/",
    secretHeaders: ["Authorization"],
  },
  tools: [
    tool("search_pull_requests", "read"),
    tool("list_review_comments", "read"),
    tool("create_comment", "write"),
    tool("merge", "blocked"),
  ],
  allowedLinkHosts: ["github.com"],
  createdAt: "2026-01-01T00:00:00Z",
};

const prChecks: Automation = {
  id: "pr-checks",
  name: "PR checks",
  description: "",
  enabled: true,
  provider: "claude-cli",
  model: "",
  schedule: { cron: "0 9 * * *", timeZone: "Europe/Istanbul", catchUpMinutes: 60 },
  readTools: [{ integrationId: "github", tool: "search_pull_requests" }],
  actionTools: [{ integrationId: "github", tool: "create_comment" }],
  limits: { ...DEFAULT_LIMITS, maxBudgetUsd: 0.5 },
  language: "en",
  prompt: "Check comments on my pull requests.",
};

function context(extra: Partial<AssistantContext> = {}): AssistantContext {
  return {
    now: new Date("2026-12-09T08:00:00Z"),
    timeZone: "Europe/Istanbul",
    language: "en",
    provider: "claude-cli",
    integrations: draftIntegrations([github]),
    templates: [],
    automations: [prChecks],
    notConnected: ["Linear", "Notion"],
    inbox: [
      {
        id: "item-1",
        title: "Review requested on #42",
        automationId: "pr-checks",
        automationName: "PR checks",
        summary: "Ali asked for your review.",
        state: "new",
      },
    ],
    runs: [
      {
        id: "run-1",
        automationId: "pr-checks",
        automationName: "PR checks",
        status: "failed",
        trigger: "schedule",
        startedAt: "2026-12-08T21:00:00Z",
        error: "Not signed in.",
      },
    ],
    ...extra,
  };
}

const parse = (value: unknown, ctx = context()) => parseAssistantReply(JSON.stringify(value), ctx);

describe("buildAssistantPrompt", () => {
  it("has the user's data, without secrets, URLs or write tools", () => {
    const prompt = buildAssistantPrompt([{ role: "user", text: "what is waiting?" }], context());
    expect(prompt).toContain('id "pr-checks"');
    expect(prompt).toContain('id "item-1"');
    expect(prompt).toContain('id "run-1"');
    expect(prompt).toContain("error: Not signed in.");
    expect(prompt).toContain("github/search_pull_requests");
    expect(prompt).toContain("Available to connect (not connected): Linear, Notion");
    expect(prompt).not.toContain("create_comment");
    expect(prompt).not.toContain("githubcopilot");
    expect(prompt).not.toContain("Authorization");
  });

  it("caps counts and lengths", () => {
    const many = Array.from({ length: 100 }, (_, i) => ({
      ...prChecks,
      id: `a-${i}`,
      prompt: "x".repeat(5000),
    }));
    const inbox = Array.from({ length: 100 }, (_, i) => ({
      id: `item-${i}`,
      title: "T",
      automationId: "a-0",
      automationName: "A",
      summary: "y".repeat(5000),
      state: "new",
    }));
    const runs = Array.from({ length: 100 }, (_, i) => ({
      id: `run-${i}`,
      automationId: "a-0",
      automationName: "A",
      status: "failed",
      trigger: "schedule",
      startedAt: "2026-12-08T21:00:00Z",
      error: "e".repeat(5000),
    }));
    const messages = Array.from({ length: 40 }, (_, i) => ({
      role: i % 2 ? ("assistant" as const) : ("user" as const),
      text: `m${i} ${"z".repeat(10_000)}`,
    }));
    messages.push({ role: "user", text: "last" });
    const prompt = buildAssistantPrompt(messages, context({ automations: many, inbox, runs }));
    expect(prompt.match(/id "a-/g)).toHaveLength(ASSISTANT_LIMITS.automations);
    expect(prompt.match(/id "item-/g)).toHaveLength(ASSISTANT_LIMITS.inbox);
    expect(prompt.match(/id "run-/g)).toHaveLength(ASSISTANT_LIMITS.runs);
    expect(prompt).toContain("(and 60 more not shown)");
    expect(prompt).not.toMatch(/x{301}/);
    expect(prompt).not.toMatch(/y{201}/);
    expect(prompt).not.toMatch(/e{161}/);
    expect(prompt).not.toMatch(/z{2001}/);
    expect(prompt).not.toContain("m0 ");
    expect(prompt).toContain("User: last");
    expect(prompt.length).toBeLessThan(120_000);
  });

  it("asks for Turkish in Turkish", () => {
    const prompt = buildAssistantPrompt([{ role: "user", text: "x" }], context({ language: "tr" }));
    expect(prompt).toContain("Write every text value in Turkish.");
    expect(prompt).toContain('Address the user as "sen"');
    expect(prompt).toContain('name the "Uygulamalar" screen');
    const en = buildAssistantPrompt([{ role: "user", text: "x" }], context());
    expect(en).not.toContain('"sen"');
    expect(en).toContain('name the "Apps" screen');
    expect(en).toContain("approves it in the inbox before anything is written");
  });
});

describe("parseAssistantReply", () => {
  it("reads a question", () => {
    expect(parse({ kind: "question", text: "Which one?" })).toEqual({
      ok: true,
      reply: { kind: "question", text: "Which one?" },
    });
  });

  it("keeps only links to real ids, labelled from Cronbird's data", () => {
    const result = parse({
      kind: "answer",
      text: "One review waits.",
      links: [
        { type: "inbox", id: "item-1" },
        { type: "inbox", id: "item-404" },
        { type: "automation", id: "pr-checks" },
        { type: "automation", id: "item-1" },
        { type: "run", id: "run-1" },
        { type: "run", id: "run-1" },
      ],
    });
    expect(result).toMatchObject({
      ok: true,
      reply: {
        kind: "answer",
        links: [
          { kind: "inbox", id: "item-1", label: "Review requested on #42" },
          { kind: "automation", id: "pr-checks", label: "PR checks" },
          { kind: "run", id: "run-1", label: expect.stringMatching(/^PR checks · /) },
        ],
      },
    });
  });

  it("reads a create, only with On read tools and no actions", () => {
    const result = parse({
      kind: "create",
      name: "PR comments",
      summary: "Checks comments",
      cron: "0 9 * * 1-5",
      instructions: "Look.",
      readTools: ["github/search_pull_requests", "github/create_comment", "github/merge"],
      actionTools: ["github/create_comment"],
    });
    if (!result.ok || result.reply.kind !== "create") throw new Error("expected a create");
    expect(result.reply.draft.readTools).toEqual([
      { integrationId: "github", tool: "search_pull_requests" },
    ]);
    expect(result.reply.draft.actionTools).toEqual([]);
    expect(result.reply.dropped).toEqual(["github/create_comment", "github/merge"]);
  });

  it("still understands the describe-it draft shape", () => {
    const result = parse({
      kind: "draft",
      name: "N",
      summary: "S",
      cron: "0 9 * * *",
      instructions: "I",
      needs: ["Linear"],
    });
    expect(result).toMatchObject({
      ok: true,
      reply: {
        kind: "create",
        draft: { enabled: false },
        missing: [{ kind: "not-connected", name: "Linear" }],
      },
    });
  });

  it("reads an update: only the changed fields, never actions, limits or approvals", () => {
    const result = parse({
      kind: "update",
      automationId: "pr-checks",
      summary: "Only Mondays at 10",
      cron: "0 10 * * 1",
      actionTools: [],
      limits: { maxBudgetUsd: 100 },
      provider: "openai-api",
      enabled: false,
    });
    if (!result.ok || result.reply.kind !== "update") throw new Error("expected an update");
    const { before, after } = result.reply;
    expect(before.schedule.cron).toBe("0 9 * * *");
    expect(after.schedule.cron).toBe("0 10 * * 1");
    expect(after.actionTools).toEqual(prChecks.actionTools);
    expect(after.limits).toEqual(prChecks.limits);
    expect(after.provider).toBe("claude-cli");
    expect(after.enabled).toBe(true);
    expect(after.readTools).toEqual(prChecks.readTools);
  });

  it("stamps an update with the automation's version", () => {
    const result = parse({
      kind: "update",
      automationId: "pr-checks",
      summary: "Only Mondays at 10",
      cron: "0 10 * * 1",
    });
    if (!result.ok || result.reply.kind !== "update") throw new Error("expected an update");
    expect(result.reply.version).toBe(automationVersion(prChecks));
    expect(automationVersion(result.reply.before)).toBe(automationVersion(prChecks));
    expect(automationVersion(result.reply.after)).not.toBe(automationVersion(prChecks));
    // Key order does not matter; any saved field does.
    const { name, ...rest } = prChecks;
    expect(automationVersion({ ...rest, name })).toBe(automationVersion(prChecks));
    expect(automationVersion({ ...prChecks, prompt: `${prChecks.prompt}!` })).not.toBe(
      automationVersion(prChecks),
    );
  });

  it("turns an update off when it would leave no read tool", () => {
    const result = parse({
      kind: "update",
      automationId: "pr-checks",
      summary: "Use the merge tool",
      readTools: ["github/merge", "github/create_comment"],
    });
    if (!result.ok || result.reply.kind !== "update") throw new Error("expected an update");
    expect(result.reply.after.readTools).toEqual([]);
    expect(result.reply.after.enabled).toBe(false);
    expect(result.reply.dropped).toEqual(["github/merge", "github/create_comment"]);
  });

  it("refuses updates to unknown ids, bad schedules and no-ops", () => {
    expect(
      parse({ kind: "update", automationId: "nope", summary: "s", cron: "0 1 * * *" }),
    ).toEqual({ ok: false, error: 'unknown automationId "nope"' });
    expect(
      parse({ kind: "update", automationId: "pr-checks", summary: "s", cron: "sometimes" }).ok,
    ).toBe(false);
    expect(
      parse({ kind: "update", automationId: "pr-checks", summary: "s", cron: "0 9 * * *" }),
    ).toEqual({ ok: false, error: "the update changes nothing" });
  });

  it("reads commands for existing automations only", () => {
    for (const kind of ["pause", "resume", "runNow", "testRun", "delete"]) {
      expect(parse({ kind, automationId: "pr-checks", summary: "s" })).toEqual({
        ok: true,
        reply: { kind, automationId: "pr-checks", name: "PR checks", summary: "s" },
      });
      expect(parse({ kind, automationId: "other" }).ok).toBe(false);
    }
  });

  it("will not resume an automation without read tools", () => {
    const ctx = context({ automations: [{ ...prChecks, enabled: false, readTools: [] }] });
    expect(parse({ kind: "resume", automationId: "pr-checks" }, ctx).ok).toBe(false);
  });

  it("refuses unknown kinds and text that is not JSON", () => {
    expect(parse({ kind: "enableTool", tool: "github/merge" }).ok).toBe(false);
    expect(parseAssistantReply("Sure!", context()).ok).toBe(false);
  });

  it("writes replies back as short messages", () => {
    const result = parse({ kind: "pause", automationId: "pr-checks", summary: "Pause it" });
    if (!result.ok) throw new Error("expected a reply");
    expect(JSON.parse(replyAsMessage(result.reply))).toEqual({
      kind: "pause",
      automationId: "pr-checks",
      summary: "Pause it",
    });
  });
});

describe("read tools after a connect", () => {
  const fresh: Integration = {
    ...github,
    id: "gh2",
    tools: [
      { ...tool("list_issues", "blocked", { readOnlyHint: true }), reviewedHash: null },
      tool("get_me", "blocked", { readOnlyHint: true }),
      tool("delete_repo", "blocked", { readOnlyHint: true, destructiveHint: true }),
      tool("create_issue", "blocked"),
      tool("search_code", "write", { readOnlyHint: true }),
    ],
  };

  it("offers only read-only, non-destructive tools the user has not set to ask first", () => {
    expect(readToolCandidates(fresh.tools).map((t) => t.name)).toEqual(["list_issues", "get_me"]);
  });

  it("turns on only those, as read, whatever names it is given", () => {
    const { integration, enabled } = enableReadTools(fresh, [
      "list_issues",
      "delete_repo",
      "create_issue",
      "search_code",
      "missing",
    ]);
    expect(enabled).toEqual(["list_issues"]);
    expect(integration.tools.map((t) => [t.name, t.class])).toEqual([
      ["list_issues", "read"],
      ["get_me", "blocked"],
      ["delete_repo", "blocked"],
      ["create_issue", "blocked"],
      ["search_code", "write"],
    ]);
    expect(integration.tools[0]?.reviewedHash).toBe("h");
  });

  it("parses the model's pick against the candidates", () => {
    const candidates = readToolCandidates(fresh.tools);
    expect(
      parseToolPick('{"tools":["list_issues","create_issue","list_issues","x"]}', candidates),
    ).toEqual({ ok: true, tools: ["list_issues"] });
    expect(parseToolPick("no", candidates).ok).toBe(false);
    const prompt = buildToolPickPrompt({ name: "Issues", prompt: "Mine" }, "GitHub", candidates);
    expect(prompt).toContain("- get_me:");
    expect(prompt).not.toContain("create_issue");
  });
});
