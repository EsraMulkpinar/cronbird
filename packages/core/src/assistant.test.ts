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
import { enableReadTools, enableWriteTools, writeToolCandidates } from "./tools.js";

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
  it("has the user's data, without secrets or URLs", () => {
    const prompt = buildAssistantPrompt([{ role: "user", text: "what is waiting?" }], context());
    expect(prompt).toContain('id "pr-checks"');
    expect(prompt).toContain('id "item-1"');
    expect(prompt).toContain('id "run-1"');
    expect(prompt).toContain("error: Not signed in.");
    expect(prompt).toContain("github/search_pull_requests");
    expect(prompt).toContain("Available to connect (not connected): Linear, Notion");
    expect(prompt).toContain('Changes it can prepare for approval (for "writeTools"):');
    expect(prompt).toContain("  - github/create_comment:");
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
    expect(en).toContain("every change waits for the user's approval in the inbox");
  });

  it("never lists destructive or changed tools as changes", () => {
    const ctx = context({
      integrations: draftIntegrations([
        {
          ...github,
          tools: [
            ...github.tools,
            tool("delete_branch", "blocked"),
            tool("close_issue", "blocked", { destructiveHint: true }),
            { ...tool("update_issue", "write"), hash: "new" },
          ],
        },
      ]),
    });
    const prompt = buildAssistantPrompt([{ role: "user", text: "x" }], ctx);
    expect(prompt).toContain("github/merge");
    expect(prompt).not.toContain("delete_branch");
    expect(prompt).not.toContain("close_issue");
    expect(prompt).not.toContain("update_issue");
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
      scope: "acme/web",
    });
    if (!result.ok || result.reply.kind !== "create") throw new Error("expected a create");
    expect(result.reply.draft.readTools).toEqual([
      { integrationId: "github", tool: "search_pull_requests" },
    ]);
    expect(result.reply.draft.actionTools).toEqual([]);
    expect(result.reply.dropped).toEqual(["github/create_comment", "github/merge"]);
  });

  it("reads the change tools a create needs, checked like read tools, never as actions yet", () => {
    const ctx = context({
      integrations: draftIntegrations([
        { ...github, tools: [...github.tools, tool("delete_file", "blocked")] },
      ]),
    });
    const result = parse(
      {
        kind: "create",
        name: "Review PR #42",
        summary: "Prepares a review comment",
        cron: "0 10 13 12 *",
        instructions: "Prepare a review comment on PR #42 as a draft.",
        readTools: ["github/search_pull_requests"],
        writeTools: [
          "github/create_comment",
          "github/delete_file",
          "github/search_pull_requests",
          "github/invented",
          "github/create_comment",
        ],
        scope: "acme/web",
      },
      ctx,
    );
    if (!result.ok || result.reply.kind !== "create") throw new Error("expected a create");
    expect(result.reply.writeTools).toEqual([{ integrationId: "github", tool: "create_comment" }]);
    expect(result.reply.draft.actionTools).toEqual([]);
    expect(result.reply.dropped).toEqual([
      "github/delete_file",
      "github/search_pull_requests",
      "github/invented",
    ]);
    expect(result.reply.missing).toEqual([]);
    expect(JSON.parse(replyAsMessage(result.reply)).writeTools).toEqual(["github/create_comment"]);
  });

  describe("scope", () => {
    const prReview = {
      kind: "create",
      name: "Review PRs",
      summary: "Reviews pull requests",
      cron: "0 9 * * 1-5",
      instructions: "Review the open pull requests and prepare a review.",
      readTools: ["github/search_pull_requests"],
      writeTools: ["github/create_comment"],
    };

    it("asks which repository when a PR automation names none", () => {
      for (const scope of [undefined, null, "", "all", "all repositories", "*", "acme/*", "acme"]) {
        const result = parse({ ...prReview, ...(scope === undefined ? {} : { scope }) });
        expect(result).toMatchObject({
          ok: true,
          reply: { kind: "question", text: expect.stringMatching(/owner\/name/) },
        });
      }
    });

    it("asks in Turkish, also when GitHub is not connected yet", () => {
      const result = parse(
        { ...prReview, readTools: [], writeTools: [], needs: ["GitHub"] },
        context({ language: "tr" }),
      );
      expect(result).toMatchObject({
        ok: true,
        reply: { kind: "question", text: expect.stringMatching(/Hangi depoda/) },
      });
    });

    it("names the repository in the instructions and limits every search to it", () => {
      const result = parse({ ...prReview, scope: "acme/web" });
      if (!result.ok || result.reply.kind !== "create") throw new Error("expected a create");
      expect(result.reply.draft.prompt).toContain("Work only in acme/web");
      expect(result.reply.draft.prompt).toContain("repo:acme/web");
    });

    it("asks for a project for issue work outside code hosts, by the words", () => {
      const result = parse({
        kind: "create",
        name: "Triage",
        summary: "Triages issues",
        cron: "0 9 * * *",
        instructions: "Look at new issues and suggest labels.",
        needs: ["Linear"],
      });
      expect(result).toMatchObject({ ok: true, reply: { kind: "question" } });
      const scoped = parse({
        kind: "create",
        name: "Triage",
        summary: "Triages issues",
        cron: "0 9 * * *",
        instructions: "Look at new issues and suggest labels.",
        needs: ["Linear"],
        scope: "Mobile team",
      });
      if (!scoped.ok || scoped.reply.kind !== "create") throw new Error("expected a create");
      expect(scoped.reply.draft.prompt).toContain("Work only in Mobile team");
    });

    it("leaves other automations alone", () => {
      const result = parse({
        kind: "create",
        name: "Notes",
        summary: "Summarizes notes",
        cron: "0 9 * * *",
        instructions: "Summarize yesterday's notes.",
        needs: ["Notion"],
      });
      if (!result.ok || result.reply.kind !== "create") throw new Error("expected a create");
      expect(result.reply.draft.prompt).toBe("Summarize yesterday's notes.");
    });

    it("marks an app to connect where it prepares changes, so the pick offers them", () => {
      const result = parse(
        {
          ...prReview,
          readTools: [],
          writeTools: ["gitlab/create_note"],
          needs: ["GitHub", "GitLab", "Notion"],
          changesIn: ["github"],
          scope: "acme/web",
        },
        context({ integrations: [] }),
      );
      if (!result.ok || result.reply.kind !== "create") throw new Error("expected a create");
      expect(result.reply.missing).toEqual([
        { kind: "not-connected", name: "GitHub", changes: true },
        { kind: "not-connected", name: "GitLab", changes: true },
        { kind: "not-connected", name: "Notion" },
      ]);
    });

    it("is part of the prompt contract", () => {
      const prompt = buildAssistantPrompt([{ role: "user", text: "x" }], context());
      expect(prompt).toContain('"scope"');
      expect(prompt).toMatch(/Never "all repositories"/);
    });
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
    expect(result.reply.writeTools).toEqual([]);
  });

  it("adds change tools with an update, never removes or duplicates them", () => {
    const result = parse({
      kind: "update",
      automationId: "pr-checks",
      summary: "Also merge",
      writeTools: ["github/create_comment", "github/merge", "github/search_pull_requests"],
    });
    if (!result.ok || result.reply.kind !== "update") throw new Error("expected an update");
    expect(result.reply.writeTools).toEqual([{ integrationId: "github", tool: "merge" }]);
    expect(result.reply.after.actionTools).toEqual([
      { integrationId: "github", tool: "create_comment" },
      { integrationId: "github", tool: "merge" },
    ]);
    expect(result.reply.dropped).toEqual(["github/search_pull_requests"]);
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
    ).toEqual({ ok: true, tools: ["list_issues"], writeTools: [] });
    expect(parseToolPick("no", candidates).ok).toBe(false);
    const prompt = buildToolPickPrompt({ name: "Issues", prompt: "Mine" }, "GitHub", candidates);
    expect(prompt).toContain("- get_me:");
    expect(prompt).not.toContain("create_issue");
    expect(prompt).not.toContain("writeTools");
  });

  it("offers change tools only as asks first, never destructive, read or changed ones", () => {
    const tools = [
      ...fresh.tools,
      tool("add_comment", "blocked", { readOnlyHint: false }),
      tool("remove_label", "blocked"),
      { ...tool("update_issue", "write"), hash: "new" },
    ];
    // search_code is read-only but the user set it to "asks first".
    expect(writeToolCandidates(tools).map((t) => t.name)).toEqual([
      "create_issue",
      "search_code",
      "add_comment",
    ]);
    const { integration, enabled } = enableWriteTools({ ...fresh, tools }, [
      "create_issue",
      "add_comment",
      "list_issues",
      "delete_repo",
      "remove_label",
      "update_issue",
    ]);
    expect(enabled).toEqual(["create_issue", "add_comment"]);
    const cls = Object.fromEntries(integration.tools.map((t) => [t.name, t.class]));
    expect(cls).toMatchObject({
      create_issue: "write",
      add_comment: "write",
      list_issues: "blocked",
      delete_repo: "blocked",
      remove_label: "blocked",
      update_issue: "write",
      search_code: "write",
    });
    // The changed tool stays Off: its reviewed hash is not the new one.
    expect(integration.tools.find((t) => t.name === "update_issue")?.reviewedHash).toBe("h");
  });

  it("picks change tools only from the change candidates", () => {
    const reads = readToolCandidates(fresh.tools);
    const writes = writeToolCandidates(fresh.tools);
    expect(
      parseToolPick(
        '{"tools":["list_issues"],"writeTools":["create_issue","delete_repo","list_issues"]}',
        reads,
        writes,
      ),
    ).toEqual({ ok: true, tools: ["list_issues"], writeTools: ["create_issue"] });
    const prompt = buildToolPickPrompt(
      { name: "Issue", prompt: "Open one" },
      "GitHub",
      reads,
      writes,
    );
    expect(prompt).toContain("- create_issue:");
    expect(prompt).not.toContain("delete_repo");
    expect(prompt).toContain('"writeTools"');
    expect(prompt).toContain("Only when the instructions ask");
    // The card asked for changes there: the pick must offer them.
    const asked = buildToolPickPrompt(
      { name: "Issue", prompt: "Look at issues", changes: true },
      "GitHub",
      reads,
      writes,
    );
    expect(asked).toContain("The user asked this automation to prepare changes in GitHub");
  });
});
