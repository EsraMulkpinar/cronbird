import { describe, expect, it } from "vitest";
import {
  checkApprovedCall,
  classifyToolName,
  claudeCodeIntegrationId,
  claudeCodeReadAllowlist,
  claudeCodeToolName,
  isPlainUrl,
  nameAnnotations,
  parseClaudeMcpList,
  responseText,
  sameToolCall,
  serverKey,
  signatureOfHookResponse,
  toolsOfServer,
} from "./claude-code.js";
import type { Integration, IntegrationTool } from "./domain.js";
import { classifyTool } from "./tools.js";

const LIST = `Checking MCP server health…

claude.ai Mail: https://mail.example.com/mcp/v1 - ✔ Connected
claude.ai Calendar: https://calendar.example.com/mcp - ! Needs authentication
plugin:acme:tools: https://tools.example.com/mcp (HTTP) - ✔ Connected
chat: https://mcp.example.com/mcp (HTTP) - ✔ Connected
events: https://events.example.com/sse (SSE) - ✘ Failed to connect — ENOTFOUND: getaddrinfo ENOTFOUND events.example.com
keyed: https://api.example.com/mcp?api_key=abc (HTTP) - ✔ Connected
notes: npx -y notes-server --dir /tmp - ✔ Connected
cronbird: https://other.example.com/mcp (HTTP) - ✔ Connected
`;

describe("parseClaudeMcpList", () => {
  const servers = parseClaudeMcpList(LIST);
  const by = (name: string) => servers.find((s) => s.name === name);

  it("reads names with spaces and colons, kinds, endpoints and states", () => {
    expect(servers.map((s) => s.name)).toEqual([
      "claude.ai Mail",
      "claude.ai Calendar",
      "plugin:acme:tools",
      "chat",
      "events",
      "keyed",
      "notes",
      "cronbird",
    ]);
    expect(by("claude.ai Mail")).toEqual({
      name: "claude.ai Mail",
      kind: "claudeai",
      url: "https://mail.example.com/mcp/v1",
      status: "connected",
      usable: true,
    });
    expect(by("claude.ai Calendar")?.status).toBe("needs-auth");
    expect(by("chat")).toMatchObject({ kind: "http", url: "https://mcp.example.com/mcp" });
    expect(by("events")).toMatchObject({ kind: "sse", status: "failed", usable: true });
  });

  it("offers only remote servers and claude.ai connectors", () => {
    expect(by("chat")?.usable).toBe(true);
    // A local command: its command line and environment are not Cronbird's to copy.
    expect(by("notes")).toMatchObject({ kind: "stdio", url: "", usable: false });
    expect(by("plugin:acme:tools")).toMatchObject({ kind: "plugin", usable: false });
    // A URL that may carry a key is never kept.
    expect(by("keyed")?.usable).toBe(false);
    // Would clash with Cronbird's own gateway in the run's MCP configuration.
    expect(by("cronbird")?.usable).toBe(false);
  });

  it("ignores lines that are not servers", () => {
    expect(parseClaudeMcpList("No MCP servers configured. Use `claude mcp add`.\n")).toEqual([]);
  });
});

describe("tool names", () => {
  it("uses Claude Code's server key", () => {
    expect(serverKey("claude.ai Mail")).toBe("claude_ai_Mail");
    expect(serverKey("plugin:acme:tools")).toBe("plugin_acme_tools");
    expect(claudeCodeToolName("chat", "read_channel")).toBe("mcp__chat__read_channel");
    expect(claudeCodeToolName("claude.ai Mail", "get_thread")).toBe(
      "mcp__claude_ai_Mail__get_thread",
    );
  });

  it("finds a server's tools in the init list", () => {
    const init = ["Read", "mcp__chat__read_channel", "mcp__chat__send_message", "mcp__chatter__x"];
    expect(toolsOfServer(init, "chat")).toEqual(["read_channel", "send_message"]);
  });
});

describe("classifyToolName", () => {
  it.each([
    "slack_read_channel",
    "slack_read_thread",
    "slack_search_public_and_private",
    "slack_list_user_channels",
    "slack_get_reactions",
    "getIssue",
    "list-items",
    "search_threads",
    "get_thread",
    "fetch",
    "query_database",
  ])("%s is a read", (name) => {
    expect(classifyToolName(name)).toBe("read");
    expect(nameAnnotations(name)).toEqual({ readOnlyHint: true });
  });

  it.each([
    "slack_send_message",
    "slack_send_message_draft",
    "slack_schedule_message",
    "slack_create_canvas",
    "slack_update_list_record",
    "slack_add_reaction",
    // A read verb does not help when the name also says it changes something.
    "slack_get_file_upload_url",
    "read_and_delete",
    "createIssue",
    "run_query",
    // No read verb: unsure, so a write.
    "translate_review",
    "resolve_entities",
    "do_thing",
    "",
  ])("%s is a write", (name) => {
    expect(classifyToolName(name)).toBe("write");
    expect(nameAnnotations(name)).toEqual({ readOnlyHint: false });
  });
});

function ccIntegration(tools: readonly IntegrationTool[]): Integration {
  return {
    id: "chat",
    name: "Chat",
    transport: { type: "claude-code", server: "chat", kind: "http", url: "https://x.example/mcp" },
    tools,
    allowedLinkHosts: [],
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function tool(name: string, cls: "read" | "write" | "blocked"): IntegrationTool {
  return classifyTool(
    {
      name,
      description: "",
      inputSchema: null,
      class: "blocked",
      hash: `h-${name}`,
      reviewedHash: null,
    },
    cls,
  );
}

describe("claudeCodeReadAllowlist", () => {
  it("allows only wanted tools that are read and named like a read", () => {
    const integration = ccIntegration([
      tool("read_channel", "read"),
      tool("search", "read"),
      // The user set a write to read in the details panel: still never callable in a run.
      tool("send_message", "read"),
      tool("list_users", "blocked"),
      tool("get_thread", "write"),
    ]);
    const allowed = claudeCodeReadAllowlist(integration, [
      "read_channel",
      "send_message",
      "list_users",
      "get_thread",
    ]);
    expect(allowed).toEqual([
      {
        integrationId: "chat",
        server: "chat",
        tool: "read_channel",
        fullName: "mcp__chat__read_channel",
      },
    ]);
  });

  it("skips a tool the server changed since the user looked", () => {
    const changed = { ...tool("read_channel", "read"), hash: "h-new" };
    expect(claudeCodeReadAllowlist(ccIntegration([changed]), ["read_channel"])).toEqual([]);
  });

  it("is empty for other integrations", () => {
    const other: Integration = {
      ...ccIntegration([tool("read_channel", "read")]),
      transport: { type: "http", url: "https://x.example/mcp" },
    };
    expect(claudeCodeReadAllowlist(other, ["read_channel"])).toEqual([]);
  });
});

describe("approved call verification", () => {
  const expected = { name: "mcp__chat__send_message", args: { channel: "C1", text: "Hi" } };

  it("matches name and input exactly, key order aside", () => {
    expect(
      sameToolCall(expected, { name: expected.name, input: { text: "Hi", channel: "C1" } }),
    ).toBe(true);
    expect(
      sameToolCall(expected, { name: expected.name, input: { channel: "C1", text: "Hi!" } }),
    ).toBe(false);
    expect(
      sameToolCall(expected, {
        name: expected.name,
        input: { channel: "C1", text: "Hi", thread_ts: "1" },
      }),
    ).toBe(false);
    expect(sameToolCall(expected, { name: "mcp__chat__other", input: expected.args })).toBe(false);
    expect(sameToolCall(expected, { name: expected.name, input: [expected.args] })).toBe(false);
  });

  const use = (id: string, input: unknown, name = expected.name) => ({ id, name, input });
  const ok = (id: string, text = "sent") => ({ toolUseId: id, isError: false, text });
  const err = (id: string, text = "denied") => ({ toolUseId: id, isError: true, text });

  it("accepts exactly one matching call that was answered", () => {
    expect(
      checkApprovedCall(expected, [use("a", { text: "Hi", channel: "C1" })], [ok("a")], 1),
    ).toEqual({ ok: true, text: "sent" });
  });

  it("nothing was sent when the hook let nothing through", () => {
    expect(checkApprovedCall(expected, [], [], 0)).toMatchObject({ ok: false, definite: true });
    // The model changed the text; the hook refused it.
    expect(
      checkApprovedCall(expected, [use("a", { channel: "C1", text: "Hello" })], [err("a")], 0),
    ).toMatchObject({ ok: false, definite: true });
  });

  it("is unknown when a call with other arguments ran", () => {
    expect(
      checkApprovedCall(expected, [use("a", { channel: "C2", text: "Hi" })], [ok("a")], 1),
    ).toMatchObject({ ok: false, definite: false });
    expect(
      checkApprovedCall(
        expected,
        [use("a", expected.args), use("b", {}, "mcp__chat__delete")],
        [ok("a"), ok("b")],
        1,
      ),
    ).toMatchObject({ ok: false, definite: false });
  });

  it("is unknown when the call went out twice", () => {
    expect(
      checkApprovedCall(
        expected,
        [use("a", expected.args), use("b", expected.args)],
        [ok("a"), ok("b")],
        2,
      ),
    ).toMatchObject({
      ok: false,
      definite: false,
      error: expect.stringContaining("more than once"),
    });
    // The second one was refused by the hook: one call went out, which is fine.
    expect(
      checkApprovedCall(
        expected,
        [use("a", expected.args), use("b", expected.args)],
        [ok("a"), err("b")],
        1,
      ),
    ).toEqual({ ok: true, text: "sent" });
  });

  it("is unknown when the call went out but no answer or an error came back", () => {
    expect(checkApprovedCall(expected, [use("a", expected.args)], [], 1)).toMatchObject({
      ok: false,
      definite: false,
    });
    expect(
      checkApprovedCall(expected, [use("a", expected.args)], [err("a", "channel_not_found")], 1),
    ).toEqual({ ok: false, definite: false, error: "channel_not_found" });
  });

  it("does not call it definite when the hook did not report a call the stream shows", () => {
    expect(checkApprovedCall(expected, [use("a", expected.args)], [err("a")], 0)).toMatchObject({
      ok: false,
      definite: false,
    });
  });
});

describe("helpers", () => {
  it("signs hook responses by value", () => {
    const a = [{ type: "text", text: "x" }];
    expect(signatureOfHookResponse(a)).toBe(signatureOfHookResponse([{ text: "x", type: "text" }]));
    expect(signatureOfHookResponse(a)).not.toBe(
      signatureOfHookResponse([{ type: "text", text: "y" }]),
    );
    expect(signatureOfHookResponse(undefined)).toBe(signatureOfHookResponse(null));
  });

  it("renders a response as text", () => {
    expect(
      responseText([
        { type: "text", text: "a" },
        { type: "text", text: "b" },
      ]),
    ).toBe("a\nb");
    expect(responseText({ content: [{ type: "text", text: "c" }] })).toBe("c");
    expect(responseText("plain")).toBe("plain");
    expect(responseText("x".repeat(10), 5)).toBe("xx...");
  });

  it("checks URLs that may be kept", () => {
    expect(isPlainUrl("https://mcp.example.com/mcp")).toBe(true);
    expect(isPlainUrl("https://mcp.example.com/mcp?key=1")).toBe(false);
    expect(isPlainUrl("https://user:pw@mcp.example.com/mcp")).toBe(false);
    expect(isPlainUrl("http://mcp.example.com/mcp")).toBe(false);
  });

  it("makes integration ids", () => {
    expect(claudeCodeIntegrationId("claude.ai Mail", [])).toBe("mail");
    expect(claudeCodeIntegrationId("chat", ["chat"])).toBe("chat-claude");
    expect(claudeCodeIntegrationId("chat", ["chat", "chat-claude"])).toBe("chat-claude-2");
    expect(claudeCodeIntegrationId("!!!", [])).toBe("app");
  });
});
