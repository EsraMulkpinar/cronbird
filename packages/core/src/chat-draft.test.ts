import { describe, expect, it } from "vitest";
import {
  buildDraftPrompt,
  type DraftContext,
  draftAsMessage,
  draftIntegrations,
  extractJsonObject,
  normalizeCron,
  parseDraftReply,
} from "./chat-draft.js";
import type { Integration, IntegrationTool } from "./domain.js";

function tool(name: string, cls: IntegrationTool["class"], changed = false): IntegrationTool {
  return {
    name,
    description: `${name} description`,
    inputSchema: {},
    class: cls,
    hash: "h2",
    reviewedHash: changed ? "h1" : "h2",
  };
}

const integrations: Integration[] = [
  {
    id: "github",
    name: "GitHub",
    transport: { type: "http", url: "https://api.githubcopilot.com/mcp/" },
    tools: [
      tool("search_pull_requests", "read"),
      tool("list_review_comments", "read"),
      tool("create_comment", "write"),
      tool("merge", "blocked"),
      tool("get_diff", "read", true),
    ],
    allowedLinkHosts: ["github.com"],
    createdAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "chat",
    name: "Team chat",
    transport: { type: "stdio", command: "chat-mcp", args: [], secretEnv: ["CHAT_TOKEN"] },
    tools: [tool("search_mentions", "blocked")],
    allowedLinkHosts: [],
    createdAt: "2026-01-01T00:00:00Z",
  },
];

const ctx: DraftContext = {
  now: new Date("2026-12-09T08:00:00Z"),
  timeZone: "Europe/Istanbul",
  language: "tr",
  provider: "claude-cli",
  integrations: draftIntegrations(integrations),
  templates: [
    {
      id: "pr-review-comments",
      name: "Review comments",
      description: "Comments waiting on my PRs.",
      cron: "0 9-18 * * 1-5",
      prompt: "Find my pull requests with unanswered review comments.",
      readTools: ["github/search_pull_requests"],
    },
  ],
};

const draft = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    kind: "draft",
    name: "PR yorumları",
    summary: "Açık PR'larıma gelen yeni yorumları kontrol eder",
    cron: "0 9 * * 1-5",
    timeZone: "Europe/Istanbul",
    instructions: "Find new review comments on my open pull requests.",
    readTools: ["github/search_pull_requests", "github/list_review_comments"],
    ...extra,
  });

describe("draftIntegrations", () => {
  it("lists only read tools that are on and unchanged, without secrets", () => {
    const [gh, chat] = draftIntegrations(integrations);
    expect(gh?.readTools.map((t) => t.name)).toEqual([
      "search_pull_requests",
      "list_review_comments",
    ]);
    expect(chat?.readTools).toEqual([]);
    expect(JSON.stringify(draftIntegrations(integrations))).not.toMatch(/CHAT_TOKEN|githubcopilot/);
  });
});

describe("buildDraftPrompt", () => {
  it("has the context, the language and the conversation, but no write or Off tools", () => {
    const prompt = buildDraftPrompt(
      [{ role: "user", text: "her sabah 9'da PR'larıma gelen yorumlara bak" }],
      ctx,
    );
    expect(prompt).toContain("Europe/Istanbul");
    expect(prompt).toContain("Wednesday, 9 December 2026");
    expect(prompt).toContain("in Turkish");
    expect(prompt).toContain("github/search_pull_requests");
    expect(prompt).toContain("pr-review-comments");
    expect(prompt).toContain("(no read tools turned on)");
    expect(prompt).toContain("User: her sabah 9'da PR'larıma gelen yorumlara bak");
    expect(prompt).toContain("22,0,2,4,6");
    for (const hidden of ["create_comment", "merge", "get_diff", "search_mentions"])
      expect(prompt).not.toContain(hidden);
  });

  it("adds the previous error on a retry", () => {
    const prompt = buildDraftPrompt([{ role: "user", text: "x" }], ctx, "cron: bad");
    expect(prompt).toContain("could not be used: cron: bad");
  });
});

describe("parseDraftReply", () => {
  it("reads a question", () => {
    expect(parseDraftReply('{"kind":"question","text":"Ne zaman?"}', ctx)).toEqual({
      ok: true,
      reply: { kind: "question", text: "Ne zaman?" },
    });
  });

  it("turns a draft into an automation the editor would accept", () => {
    const r = parseDraftReply(`\`\`\`json\n${draft()}\n\`\`\``, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok || r.reply.kind !== "draft") throw new Error("expected a draft");
    expect(r.reply.draft).toMatchObject({
      name: "PR yorumları",
      enabled: true,
      provider: "claude-cli",
      language: "tr",
      schedule: { cron: "0 9 * * 1-5", timeZone: "Europe/Istanbul" },
      readTools: [
        { integrationId: "github", tool: "search_pull_requests" },
        { integrationId: "github", tool: "list_review_comments" },
      ],
      actionTools: [],
    });
    expect(r.reply.missing).toEqual([]);
    expect(r.reply.dropped).toEqual([]);
  });

  it("drops write, Off, changed and invented tools and never takes actions", () => {
    const r = parseDraftReply(
      draft({
        readTools: [
          "github/search_pull_requests",
          "github/create_comment",
          "github/merge",
          "github/get_diff",
          "jira/search",
          "chat/search_mentions",
        ],
        actionTools: ["github/create_comment"],
        tools: { actions: ["github/merge"] },
      }),
      ctx,
    );
    if (!r.ok || r.reply.kind !== "draft") throw new Error("expected a draft");
    expect(r.reply.draft.readTools).toEqual([
      { integrationId: "github", tool: "search_pull_requests" },
    ]);
    expect(r.reply.draft.actionTools).toEqual([]);
    expect(r.reply.dropped).toEqual([
      "github/create_comment",
      "github/merge",
      "github/get_diff",
      "jira/search",
      "chat/search_mentions",
    ]);
    // Chat is connected but has no read tool on: the card offers to fix that.
    expect(r.reply.missing).toEqual([
      { kind: "no-read-tools", integrationId: "chat", name: "Team chat" },
    ]);
  });

  it("flags missing integrations and saves a draft without read tools turned off", () => {
    const r = parseDraftReply(draft({ readTools: [], needs: ["Linear", "Team chat"] }), ctx);
    if (!r.ok || r.reply.kind !== "draft") throw new Error("expected a draft");
    expect(r.reply.draft.enabled).toBe(false);
    expect(r.reply.missing).toEqual([
      { kind: "not-connected", name: "Linear" },
      { kind: "no-read-tools", integrationId: "chat", name: "Team chat" },
    ]);
  });

  it("falls back to the user's time zone and fixes windows past midnight", () => {
    const r = parseDraftReply(draft({ timeZone: "Mars/Base", cron: "0 22-6/2 * * *" }), ctx);
    if (!r.ok || r.reply.kind !== "draft") throw new Error("expected a draft");
    expect(r.reply.draft.schedule).toMatchObject({
      cron: "0 22,0,2,4,6 * * *",
      timeZone: "Europe/Istanbul",
    });
  });

  it("refuses what the contract does not allow", () => {
    expect(parseDraftReply("Sure! Here it is.", ctx)).toMatchObject({ ok: false });
    expect(parseDraftReply('{"kind":"run","command":"rm -rf /"}', ctx)).toMatchObject({
      ok: false,
    });
    expect(parseDraftReply(draft({ cron: "every morning" }), ctx)).toMatchObject({ ok: false });
    expect(parseDraftReply(draft({ name: "" }), ctx)).toMatchObject({ ok: false });
    expect(parseDraftReply(draft({ instructions: "x".repeat(20_001) }), ctx)).toMatchObject({
      ok: false,
    });
  });
});

describe("helpers", () => {
  it("normalizeCron only rewrites wrapping hour ranges", () => {
    expect(normalizeCron("0 9-17/2 * * 1-5")).toBe("0 9-17/2 * * 1-5");
    expect(normalizeCron("30 23-1 * * *")).toBe("30 23,0,1 * * *");
    expect(normalizeCron(" 0  9 * * * ")).toBe("0 9 * * *");
  });

  it("extractJsonObject ignores text around one object", () => {
    expect(extractJsonObject('Here: {"a":1} done')).toEqual({ a: 1 });
    expect(extractJsonObject("[1,2]")).toBeNull();
    expect(extractJsonObject("{oops}")).toBeNull();
  });

  it("draftAsMessage round-trips through the parser", () => {
    const first = parseDraftReply(draft(), ctx);
    if (!first.ok || first.reply.kind !== "draft") throw new Error("expected a draft");
    const again = parseDraftReply(draftAsMessage(first.reply.draft, first.reply.summary), ctx);
    expect(again).toEqual(first);
  });
});
