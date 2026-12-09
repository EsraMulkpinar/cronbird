import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { CompleteRequest } from "@cronbird/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClaudeCliRunner } from "../src/claude-cli.js";
import { CodexCliRunner } from "../src/codex-cli.js";
import type { RunnerDeps } from "../src/deps.js";
import { OpenAiApiRunner } from "../src/openai-api.js";
import { makeShim, readRecord, removeDir, tempDir } from "./helpers.js";

const KEY = "sk-test-0123456789abcdefghijklmnop"; // gitleaks:allow (fake key)
const REPLY = '{"kind":"question","text":"When?"}';

let binDir: string;
let recordFile: string;

beforeEach(async () => {
  binDir = await tempDir("cronbird-bin-");
  recordFile = path.join(binDir, "record.json");
});

afterEach(async () => {
  await removeDir(binDir);
});

function request(extra: Partial<CompleteRequest> = {}): CompleteRequest {
  return {
    system: "Reply with JSON.",
    prompt: "Every morning check my pull requests.",
    model: "",
    timeoutMs: 20_000,
    signal: new AbortController().signal,
    ...extra,
  };
}

async function deps(name: string, script: string, env: Record<string, string> = {}) {
  const shim = await makeShim(binDir, name, script, {
    FAKE_RECORD_FILE: recordFile,
    FAKE_REPLY: REPLY,
    ...env,
  });
  return {
    env: process.env,
    getOpenAiKey: async () => null,
    findExecutable: async (n: string) => (n === name ? shim : null),
  } satisfies RunnerDeps;
}

describe("text-only answers", () => {
  it("claude: no MCP server, no tools, no settings; prompt on stdin", async () => {
    const r = new ClaudeCliRunner(await deps("claude", "fake-claude.mjs"));
    const result = await r.complete(request({ model: "sonnet" }));
    expect(result).toMatchObject({ ok: true, text: REPLY, usage: { costUsd: 0.002 } });
    const rec = await readRecord(recordFile);
    const argv = rec.argv;
    const after = (flag: string) => argv[argv.indexOf(flag) + 1];
    expect(after("--output-format")).toBe("json");
    expect(argv).toContain("--strict-mcp-config");
    expect(argv).not.toContain("--mcp-config");
    expect(after("--tools")).toBe("");
    expect(after("--setting-sources")).toBe("");
    expect(argv).toContain("--restricted");
    expect(argv).toContain("--disable-slash-commands");
    expect(argv).toContain("--no-session-persistence");
    expect(argv).not.toContain("--allowedTools");
    expect(after("--system-prompt")).toBe("Reply with JSON.");
    expect(after("--model")).toBe("sonnet");
    expect(argv.join(" ")).not.toContain("pull requests");
    expect(rec.stdin).toBe("Every morning check my pull requests.");
  });

  it("claude: a sign-in problem is reported as auth", async () => {
    const r = new ClaudeCliRunner(await deps("claude", "fake-claude.mjs", { FAKE_MODE: "auth" }));
    expect(await r.complete(request())).toMatchObject({ ok: false, reason: "auth" });
  });

  it("codex: read-only sandbox, no user config and no MCP server", async () => {
    const r = new CodexCliRunner(await deps("codex", "fake-codex.mjs"));
    const result = await r.complete(request());
    expect(result).toMatchObject({ ok: true, text: REPLY });
    const rec = await readRecord(recordFile);
    const argv = rec.argv;
    expect(argv.slice(0, 2)).toEqual(["exec", "--json"]);
    expect(argv).toContain("--ignore-user-config");
    expect(argv[argv.indexOf("--sandbox") + 1]).toBe("read-only");
    expect(argv).toContain(`web_search="disabled"`);
    expect(argv).toContain("shell_tool");
    expect(argv.some((a) => a.startsWith("mcp_servers."))).toBe(false);
    expect(argv.at(-1)).toBe("-");
    expect(rec.stdin).toBe("Reply with JSON.\n\nEvery morning check my pull requests.");
  });

  it("openai: one request with no tools and JSON output", async () => {
    let body: Record<string, unknown> = {};
    const server = createServer((req, res) => {
      let data = "";
      req.on("data", (c) => {
        data += c;
      });
      req.on("end", () => {
        body = JSON.parse(data);
        res.writeHead(200, { "Content-Type": "application/json" }).end(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: REPLY } }],
            usage: { prompt_tokens: 100, completion_tokens: 10 },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const r = new OpenAiApiRunner({
        env: {},
        getOpenAiKey: async () => KEY,
        openAiBaseUrl: `http://127.0.0.1:${port}/v1`,
      });
      expect(await r.complete(request())).toMatchObject({ ok: true, text: REPLY });
      expect(body.tools).toBeUndefined();
      expect(body.response_format).toEqual({ type: "json_object" });
      expect(body.messages).toEqual([
        { role: "system", content: "Reply with JSON." },
        { role: "user", content: "Every morning check my pull requests." },
      ]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("openai: no key means auth", async () => {
    const r = new OpenAiApiRunner({ env: {}, getOpenAiKey: async () => null });
    expect(await r.complete(request())).toMatchObject({ ok: false, reason: "auth" });
  });
});
