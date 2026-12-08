import { readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CODEX_DISABLED_FEATURES, CODEX_TOKEN_ENV, CodexCliRunner } from "../src/codex-cli.js";
import type { RunnerDeps } from "../src/deps.js";
import { type FakeGateway, READ_TOOL, startFakeGateway } from "./fake-gateway.js";
import { makeRequest, makeShim, readRecord, removeDir, tempDir } from "./helpers.js";

let gateway: FakeGateway;
let binDir: string;
let workDir: string;
let recordFile: string;

beforeEach(async () => {
  gateway = await startFakeGateway();
  binDir = await tempDir("cronbird-bin-");
  workDir = await tempDir("cronbird-work-");
  recordFile = path.join(binDir, "record.json");
});

afterEach(async () => {
  await gateway.close();
  await removeDir(binDir);
  await removeDir(workDir);
});

async function runner(env: Record<string, string> = {}, baseEnv: NodeJS.ProcessEnv = process.env) {
  const shim = await makeShim(binDir, "codex", "fake-codex.mjs", {
    FAKE_RECORD_FILE: recordFile,
    ...env,
  });
  const deps: RunnerDeps = {
    env: baseEnv,
    getOpenAiKey: async () => "sk-cronbird-stored-key-123456",
    findExecutable: async (name) => (name === "codex" ? shim : null),
  };
  return new CodexCliRunner(deps);
}

/** The values of every `-c` override. */
function overrides(argv: string[]): string[] {
  return argv.flatMap((a, i) => (argv[i - 1] === "-c" ? [a] : []));
}

describe("CodexCliRunner.run", () => {
  it("runs hardened: gateway only, no shell or web search, user config ignored", async () => {
    const r = await runner();
    const request = makeRequest(gateway.endpoint, workDir, { model: "gpt-5-codex" });
    const result = await r.run(request);

    expect(result).toMatchObject({ ok: true, usage: { inputTokens: 1200, outputTokens: 90 } });
    const rec = await readRecord(recordFile);
    const argv = rec.argv;
    const value = (flag: string) => argv[argv.indexOf(flag) + 1];

    expect(argv[0]).toBe("exec");
    for (const flag of [
      "--json",
      "--ephemeral",
      "--ignore-user-config",
      "--ignore-rules",
      "--skip-git-repo-check",
    ]) {
      expect(argv).toContain(flag);
    }
    expect(value("--sandbox")).toBe("read-only");
    expect(value("--cd")).toBe(workDir);
    expect(value("--model")).toBe("gpt-5-codex");
    expect(argv.at(-1)).toBe("-");
    const disabled = argv.flatMap((a, i) => (argv[i - 1] === "--disable" ? [a] : []));
    expect(disabled).toEqual([...CODEX_DISABLED_FEATURES]);
    expect(disabled).toContain("shell_tool");
    expect(disabled).toContain("unified_exec");
    const cfg = overrides(argv);
    expect(cfg).toContain('approval_policy="never"');
    expect(cfg).toContain('web_search="disabled"');
    expect(cfg).toContain("project_doc_max_bytes=0");
    const servers = cfg.filter((c) => c.startsWith("mcp_servers."));
    expect(servers).toHaveLength(1);
    expect(servers[0]).toContain(`mcp_servers.cronbird={url="${gateway.endpoint.url}"`);
    expect(servers[0]).toContain(`bearer_token_env_var="${CODEX_TOKEN_ENV}"`);
    expect(servers[0]).toContain(`enabled_tools=["${READ_TOOL}","submit_items"]`);
    expect(servers[0]).toContain("required=true");
    expect(argv).not.toContain("--dangerously-bypass-approvals-and-sandbox");

    // Token in the child's environment only; never on argv, never on disk.
    expect(argv.join(" ")).not.toContain(gateway.endpoint.token);
    expect(rec.env[CODEX_TOKEN_ENV]).toBe(gateway.endpoint.token);
    expect(await readdir(workDir)).toEqual([]);
    // The prompt arrives on stdin.
    expect(argv.join(" ")).not.toContain("Check open pull requests");
    expect(rec.stdin).toBe(request.prompt);
    expect(await realpath(rec.cwd)).toBe(await realpath(workDir));

    expect(gateway.calls.map((c) => c.tool)).toEqual([READ_TOOL, "submit_items"]);
    expect(gateway.rejected).toBe(0);
    expect(result.logTail).toContain(`tool call: cronbird/submit_items`);
  });

  it("does not hand Cronbird's stored OpenAI key or the app's secrets to codex", async () => {
    const r = await runner(
      {},
      { ...process.env, CRONBIRD_SECRET: "app-secret-value", CODEX_HOME: "/home/me/.codex" },
    );
    await r.run(makeRequest(gateway.endpoint, workDir));
    const { env } = await readRecord(recordFile);
    expect(env.CRONBIRD_SECRET).toBeUndefined();
    expect(env.CODEX_HOME).toBe("/home/me/.codex");
    expect(Object.values(env).join("\n")).not.toContain("sk-cronbird-stored-key-123456");
  });

  it("redacts the token from logs", async () => {
    const lines: string[] = [];
    const r = await runner({ FAKE_MODE: "leak" });
    const result = await r.run(
      makeRequest(gateway.endpoint, workDir, { onLog: (l) => lines.push(l) }),
    );
    expect(result.ok).toBe(true);
    expect(lines.join("\n")).toContain("debug: bearer [redacted]");
    expect(lines.join("\n")).not.toContain(gateway.endpoint.token);
    expect(result.logTail).not.toContain(gateway.endpoint.token);
  });

  it("maps a 401 to auth", async () => {
    const result = await (await runner({ FAKE_MODE: "auth" })).run(
      makeRequest(gateway.endpoint, workDir),
    );
    expect(result).toMatchObject({ ok: false, reason: "auth" });
  });

  it("maps a usage limit to budget", async () => {
    const result = await (await runner({ FAKE_MODE: "budget" })).run(
      makeRequest(gateway.endpoint, workDir),
    );
    expect(result).toMatchObject({ ok: false, reason: "budget" });
  });

  it("maps a crash to exit", async () => {
    const result = await (await runner({ FAKE_MODE: "crash" })).run(
      makeRequest(gateway.endpoint, workDir),
    );
    expect(result).toMatchObject({ ok: false, reason: "exit" });
    if (!result.ok) expect(result.error).toContain("panicked");
  });

  it("kills a hanging run at the time limit", async () => {
    const result = await (await runner({ FAKE_MODE: "hang" })).run(
      makeRequest(gateway.endpoint, workDir, { timeoutMs: 1000 }),
    );
    expect(result).toMatchObject({ ok: false, reason: "timeout" });
  }, 20_000);

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    const pending = (await runner({ FAKE_MODE: "hang" })).run(
      makeRequest(gateway.endpoint, workDir, { signal: controller.signal }),
    );
    setTimeout(() => controller.abort(), 300);
    expect(await pending).toMatchObject({ ok: false, reason: "cancelled" });
  }, 20_000);
});

describe("CodexCliRunner.detect", () => {
  it("asks the CLI's own status command whether the user is signed in", async () => {
    const status = await (await runner({ FAKE_LOGGED_IN: "0" })).detect();
    expect(status).toMatchObject({ state: "needs-setup" });
  });

  it("is ready at the tested version", async () => {
    expect(await (await runner({ FAKE_VERSION: "0.174.0" })).detect()).toMatchObject({
      state: "ready",
      version: "0.174.0",
    });
  });

  it("warns above the tested range", async () => {
    const status = await (await runner({ FAKE_VERSION: "0.180.2" })).detect();
    expect(status).toMatchObject({ state: "ready", version: "0.180.2" });
    expect(status).toHaveProperty("warning");
  });

  it("is unsupported below the minimum", async () => {
    expect(await (await runner({ FAKE_VERSION: "0.98.0" })).detect()).toMatchObject({
      state: "unsupported",
    });
  });
});
