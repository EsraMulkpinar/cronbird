import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ClaudeCodeCallReport, ClaudeCodeServerSpec } from "@cronbird/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildClaudeArgs, claudeMcpConfig, runPolicy } from "../src/claude-cli.js";
import {
  buildCallArgs,
  buildToolListArgs,
  ClaudeCodeApps,
  callPrompt,
  TOOL_LIST_MODEL,
} from "../src/claude-code-apps.js";
import { handle, startHookGate } from "../src/claude-hooks.js";
import type { RunnerDeps } from "../src/deps.js";
import { isWindows, makeRequest, makeShim, removeDir, tempDir } from "./helpers.js";

const chat: ClaudeCodeServerSpec = {
  name: "chat",
  kind: "http",
  url: "https://mcp.example.com/mcp",
};
const mail: ClaudeCodeServerSpec = {
  name: "claude.ai Mail",
  kind: "claudeai",
  url: "https://mail.example.com/mcp",
};
const valueAfter = (args: readonly string[], flag: string) => args[args.indexOf(flag) + 1];

describe("command lines", () => {
  it("lists tools without a model call and without the user's setup", () => {
    const args = buildToolListArgs(chat, "/w/mcp.json");
    expect(valueAfter(args, "--model")).toBe(TOOL_LIST_MODEL);
    expect(args).toContain("--strict-mcp-config");
    expect(valueAfter(args, "--mcp-config")).toBe("/w/mcp.json");
    expect(valueAfter(args, "--setting-sources")).toBe("");
    expect(valueAfter(args, "--tools")).toBe("");
    expect(args).not.toContain("--allowedTools");
  });

  it("an approved call allows exactly one tool, with Cronbird's hook", () => {
    const args = buildCallArgs(chat, "mcp__chat__send_message", "/w/mcp.json", "/w/hooks.json");
    expect(valueAfter(args, "--allowedTools")).toBe("mcp__chat__send_message");
    expect(valueAfter(args, "--settings")).toBe("/w/hooks.json");
    expect(valueAfter(args, "--permission-mode")).toBe("dontAsk");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--restricted");
    expect(args).not.toContain("--dangerously-skip-permissions");
  });

  it("claude.ai connectors cannot be named in a config file, so strict mode is left out", () => {
    const args = buildCallArgs(mail, "mcp__claude_ai_Mail__create_draft", "/w/m.json", "/w/h.json");
    expect(args).not.toContain("--strict-mcp-config");
    expect(args).not.toContain("--mcp-config");
    expect(valueAfter(args, "--setting-sources")).toBe("");
  });

  it("the prompt carries the approved arguments as JSON", () => {
    expect(callPrompt("mcp__chat__send_message", { text: "Hi" }).split("\n")[1]).toBe(
      '{"text":"Hi"}',
    );
  });

  it("a scheduled run allows the gateway plus the allowed reads, with the hook", () => {
    const request = {
      ...makeRequest(
        {
          url: "http://127.0.0.1:1/mcp",
          token: "t",
          serverName: "cronbird",
          toolNames: ["submit_items"],
        },
        "/w",
      ),
      claudeCode: {
        servers: [chat],
        readTools: ["mcp__chat__read_channel"],
        maxCalls: 5,
        onCall: () => undefined,
      },
    };
    const args = buildClaudeArgs(request, "/w/mcp.json", "/w/hooks.json");
    expect(valueAfter(args, "--allowedTools")).toBe(
      "mcp__cronbird__submit_items,mcp__chat__read_channel",
    );
    expect(args).toContain("--strict-mcp-config");
    expect(valueAfter(args, "--settings")).toBe("/w/hooks.json");
    const config = JSON.parse(claudeMcpConfig(request)) as { mcpServers: Record<string, unknown> };
    // Name, type and URL only: Claude Code uses its own sign-in for it.
    expect(config.mcpServers.chat).toEqual({ type: "http", url: "https://mcp.example.com/mcp" });
    expect(Object.keys(config.mcpServers)).toEqual(["chat", "cronbird"]);

    const withMail = { ...request, claudeCode: { ...request.claudeCode, servers: [chat, mail] } };
    expect(buildClaudeArgs(withMail, "/w/mcp.json")).not.toContain("--strict-mcp-config");
    expect(Object.keys(JSON.parse(claudeMcpConfig(withMail)).mcpServers)).toEqual([
      "chat",
      "cronbird",
    ]);
  });
});

describe("run hook policy", () => {
  it("lets gateway tools and allowed reads through, up to the limit, and reports reads", () => {
    const calls: ClaudeCodeCallReport[] = [];
    const policy = runPolicy({
      ...makeRequest(
        { url: "http://127.0.0.1:1/mcp", token: "t", serverName: "cronbird", toolNames: [] },
        "/w",
      ),
      claudeCode: {
        servers: [chat],
        readTools: ["mcp__chat__read_channel"],
        maxCalls: 1,
        onCall: (c) => calls.push(c),
      },
    });
    expect(policy.preToolUse("mcp__cronbird__submit_items", {})).toBeNull();
    expect(policy.preToolUse("mcp__chat__send_message", {})).toMatch(/not allowed/);
    expect(policy.preToolUse("Bash", {})).toMatch(/not allowed/);
    expect(policy.preToolUse("mcp__chat__read_channel", { c: 1 })).toBeNull();
    expect(policy.preToolUse("mcp__chat__read_channel", { c: 2 })).toMatch(/limit/);
    policy.postToolUse?.("mcp__chat__read_channel", { c: 1 }, [{ type: "text", text: "x" }]);
    policy.postToolUse?.("mcp__cronbird__submit_items", {}, "ok");
    policy.postToolUseFailure?.("mcp__chat__read_channel", { c: 3 }, "boom");
    expect(calls).toEqual([
      {
        tool: "mcp__chat__read_channel",
        args: { c: 1 },
        ok: true,
        response: [{ type: "text", text: "x" }],
      },
      { tool: "mcp__chat__read_channel", args: { c: 3 }, ok: false, error: "boom" },
    ]);
  });

  it("answers hook events in Claude Code's format", () => {
    const policy = { preToolUse: (name: string) => (name === "ok" ? null : "no") };
    expect(handle(policy, { hook_event_name: "PreToolUse", tool_name: "ok" })).toEqual({});
    expect(handle(policy, { hook_event_name: "PreToolUse", tool_name: "bad" })).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: "no",
      },
    });
    expect(handle(policy, { hook_event_name: "PreToolUse" })).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny" },
    });
    expect(handle(policy, null)).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny" },
    });
  });

  it("serves the hook only on its secret path, on loopback", async () => {
    const gate = await startHookGate({ preToolUse: () => "no" });
    try {
      const settings = JSON.parse(gate.settings) as {
        hooks: Record<string, { hooks: { type: string; url: string }[] }[]>;
      };
      const url = settings.hooks.PreToolUse?.[0]?.hooks[0]?.url ?? "";
      expect(Object.keys(settings.hooks)).toEqual([
        "PreToolUse",
        "PostToolUse",
        "PostToolUseFailure",
      ]);
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/hook\/[A-Za-z0-9_-]{32}$/);
      const body = JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "x" });
      const res = await fetch(url, { method: "POST", body });
      expect(await res.json()).toMatchObject({
        hookSpecificOutput: { permissionDecision: "deny" },
      });
      const wrong = await fetch(new URL("/hook/guess", url), { method: "POST", body });
      expect(wrong.status).toBe(404);
    } finally {
      await gate.close();
    }
  });
});

describe.skipIf(isWindows)("ClaudeCodeApps with a fake claude", () => {
  let binDir: string;
  let recordFile: string;

  beforeEach(async () => {
    binDir = await tempDir("cronbird-apps-");
    recordFile = path.join(binDir, "record.json");
  });
  afterEach(async () => {
    await removeDir(binDir);
  });

  async function apps(mode = "exact") {
    const shim = await makeShim(binDir, "claude", "fake-claude-apps.mjs", {
      FAKE_CALL_MODE: mode,
      FAKE_RECORD_FILE: recordFile,
    });
    const deps: RunnerDeps = {
      env: process.env,
      getOpenAiKey: async () => null,
      findExecutable: async (name) => (name === "claude" ? shim : null),
    };
    return new ClaudeCodeApps(deps);
  }

  it("lists servers from `claude mcp list`", async () => {
    const servers = await (await apps()).listServers();
    expect(servers.map((s) => [s.name, s.kind, s.usable])).toEqual([
      ["chat", "http", true],
      ["claude.ai Mail", "claudeai", true],
      ["notes", "stdio", false],
    ]);
  });

  it("lists a server's tools from init and stops there", async () => {
    const started = Date.now();
    const result = await (await apps()).listTools(chat);
    expect(result).toEqual({
      ok: true,
      tools: ["read_channel", "send_message"],
      status: "connected",
    });
    expect(Date.now() - started).toBeLessThan(8000);
  });

  const call = {
    server: chat,
    tool: "send_message",
    args: { channel: "C1", text: "Hi" },
    timeoutMs: 20_000,
  };

  it("makes the approved call once and verifies it", async () => {
    const result = await (await apps("exact")).callTool(call);
    expect(result).toEqual({
      ok: true,
      text: 'sent {"channel":"C1","text":"Hi"}',
      response: [{ type: "text", text: 'sent {"channel":"C1","text":"Hi"}' }],
    });
    const rec = JSON.parse(await readFile(recordFile, "utf8")) as { argv: string[] };
    expect(valueAfter(rec.argv, "--allowedTools")).toBe("mcp__chat__send_message");
  });

  it("refuses other arguments before they are sent", async () => {
    const result = await (await apps("altered")).callTool(call);
    expect(result).toMatchObject({ ok: false, definite: true });
  });

  it("refuses a second call", async () => {
    const result = await (await apps("twice")).callTool(call);
    expect(result).toMatchObject({ ok: true });
  });

  it("reports nothing sent when no call was made", async () => {
    expect(await (await apps("none")).callTool(call)).toMatchObject({ ok: false, definite: true });
  });

  it("without the hook, still checks the output against the approved payload", async () => {
    expect(await (await apps("hookless")).callTool(call)).toMatchObject({ ok: true });
    expect(await (await apps("hookless-altered")).callTool(call)).toMatchObject({
      ok: false,
      definite: false,
    });
  });
});
