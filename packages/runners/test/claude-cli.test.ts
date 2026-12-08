import { stat } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLAUDE_MCP_CONFIG_FILE, ClaudeCliRunner } from "../src/claude-cli.js";
import type { RunnerDeps } from "../src/deps.js";
import { type FakeGateway, READ_TOOL, startFakeGateway } from "./fake-gateway.js";
import {
  isAlive,
  isWindows,
  makeRequest,
  makeShim,
  readRecord,
  removeDir,
  tempDir,
  waitFor,
} from "./helpers.js";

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
  const shim = await makeShim(binDir, "claude", "fake-claude.mjs", {
    FAKE_RECORD_FILE: recordFile,
    ...env,
  });
  const deps: RunnerDeps = {
    env: baseEnv,
    getOpenAiKey: async () => null,
    findExecutable: async (name) => (name === "claude" ? shim : null),
  };
  return new ClaudeCliRunner(deps);
}

describe("ClaudeCliRunner.run", () => {
  it("runs hardened: gateway only, no built-in tools, no settings, secrets off argv", async () => {
    const r = await runner();
    const request = makeRequest(gateway.endpoint, workDir, { model: "sonnet", maxBudgetUsd: 0.25 });
    const result = await r.run(request);

    expect(result).toMatchObject({
      ok: true,
      usage: { costUsd: 0.0123, inputTokens: 1110, outputTokens: 50 },
    });
    const rec = await readRecord(recordFile);
    const argv = rec.argv;
    const value = (flag: string) => argv[argv.indexOf(flag) + 1];

    for (const flag of [
      "-p",
      "--strict-mcp-config",
      "--restricted",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--verbose",
    ]) {
      expect(argv).toContain(flag);
    }
    expect(value("--output-format")).toBe("stream-json");
    expect(value("--tools")).toBe("");
    expect(value("--setting-sources")).toBe("");
    expect(value("--permission-mode")).toBe("dontAsk");
    expect(value("--permission-prompts")).toBe("none");
    expect(value("--max-budget-usd")).toBe("0.25");
    expect(value("--model")).toBe("sonnet");
    expect(value("--allowedTools")?.split(",")).toEqual([
      `mcp__cronbird__${READ_TOOL}`,
      "mcp__cronbird__submit_items",
    ]);
    expect(argv).not.toContain("--dangerously-skip-permissions");
    expect(argv).not.toContain("--bare");
    expect(argv).not.toContain("--safe-mode");

    // The token and the prompt never appear on the command line.
    expect(argv.join(" ")).not.toContain(gateway.endpoint.token);
    expect(argv.join(" ")).not.toContain("Check open pull requests");
    expect(rec.stdin).toBe(request.prompt);

    // Runs in the empty work dir, with the MCP config there, readable by the user only.
    expect(await realpath(rec.cwd)).toBe(await realpath(workDir));
    const configPath = value("--mcp-config");
    expect(configPath).toBe(path.join(workDir, CLAUDE_MCP_CONFIG_FILE));
    if (!isWindows) expect((await stat(configPath as string)).mode & 0o777).toBe(0o600);

    // The fake CLI reached the gateway with the token from the config file.
    expect(gateway.calls.map((c) => c.tool)).toEqual([READ_TOOL, "submit_items"]);
    expect(gateway.rejected).toBe(0);
    expect(result.logTail).toContain("tool call: mcp__cronbird__submit_items");
    expect(result.logTail).toContain("result: success");
  });

  it("passes on only the environment the CLI needs", async () => {
    const r = await runner(
      {},
      {
        ...process.env,
        CRONBIRD_SECRET: "app-secret-value",
        NODE_OPTIONS: "--require /tmp/evil.js",
        ANTHROPIC_BASE_URL: "https://proxy.example",
        CLAUDECODE: "1",
      },
    );
    await r.run(makeRequest(gateway.endpoint, workDir));
    const { env } = await readRecord(recordFile);
    expect(env.CRONBIRD_SECRET).toBeUndefined();
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect(env.CLAUDECODE).toBeUndefined();
    expect(env.ANTHROPIC_BASE_URL).toBe("https://proxy.example");
    expect(env.DISABLE_AUTOUPDATER).toBe("1");
    expect(Object.values(env).join("\n")).not.toContain(gateway.endpoint.token);
  });

  it("streams readable log lines without the token", async () => {
    const lines: string[] = [];
    const r = await runner({ FAKE_MODE: "leak" });
    const result = await r.run(
      makeRequest(gateway.endpoint, workDir, { onLog: (l) => lines.push(l) }),
    );
    expect(result.ok).toBe(true);
    expect(lines.some((l) => l.includes("debug: using Bearer [redacted]"))).toBe(true);
    expect(lines.join("\n")).not.toContain(gateway.endpoint.token);
    expect(result.logTail).toContain("[redacted]");
    expect(result.logTail).not.toContain(gateway.endpoint.token);
  });

  it("maps a sign-in failure to auth", async () => {
    const result = await (await runner({ FAKE_MODE: "auth" })).run(
      makeRequest(gateway.endpoint, workDir),
    );
    expect(result).toMatchObject({ ok: false, reason: "auth" });
  });

  it("maps a budget stop to budget, with usage", async () => {
    const result = await (await runner({ FAKE_MODE: "budget" })).run(
      makeRequest(gateway.endpoint, workDir),
    );
    expect(result).toMatchObject({ ok: false, reason: "budget", usage: { costUsd: 0.51 } });
  });

  it("maps a crash to exit with the error output", async () => {
    const result = await (await runner({ FAKE_MODE: "crash" })).run(
      makeRequest(gateway.endpoint, workDir),
    );
    expect(result).toMatchObject({ ok: false, reason: "exit" });
    if (!result.ok) expect(result.error).toContain("something broke");
  });

  it("kills the whole process tree at the time limit", async () => {
    const pidFile = path.join(binDir, "child.pid");
    const r = await runner({ FAKE_MODE: "hang", FAKE_CHILD_PID_FILE: pidFile });
    const started = Date.now();
    const result = await r.run(makeRequest(gateway.endpoint, workDir, { timeoutMs: 1500 }));
    expect(result).toMatchObject({ ok: false, reason: "timeout" });
    expect(Date.now() - started).toBeLessThan(10_000);
    const childPid = Number(
      await import("node:fs/promises").then((fs) => fs.readFile(pidFile, "utf8")),
    );
    await waitFor(() => !isAlive(childPid));
  }, 20_000);

  it("stops when the run is cancelled", async () => {
    const controller = new AbortController();
    const r = await runner({ FAKE_MODE: "hang" });
    const pending = r.run(makeRequest(gateway.endpoint, workDir, { signal: controller.signal }));
    setTimeout(() => controller.abort(), 500);
    expect(await pending).toMatchObject({ ok: false, reason: "cancelled" });
  }, 20_000);

  it("refuses a gateway that is not on loopback", async () => {
    const r = await runner();
    const result = await r.run(
      makeRequest({ ...gateway.endpoint, url: "http://example.com:80/mcp" }, workDir),
    );
    expect(result).toMatchObject({ ok: false, reason: "error" });
  });
});

describe("ClaudeCliRunner.detect", () => {
  it("asks the CLI's own status command whether the user is signed in", async () => {
    const status = await (await runner({ FAKE_LOGGED_IN: "0" })).detect();
    expect(status).toMatchObject({ state: "needs-setup" });
  });

  it("is ready within the tested range", async () => {
    const status = await (await runner({ FAKE_VERSION: "2.1.300" })).detect();
    expect(status).toMatchObject({ state: "ready", version: "2.1.300" });
    expect(status).not.toHaveProperty("warning");
  });

  it("warns above the tested range", async () => {
    const status = await (await runner({ FAKE_VERSION: "9.0.0" })).detect();
    expect(status).toMatchObject({ state: "ready", version: "9.0.0" });
    expect(status).toHaveProperty("warning");
  });

  it("is unsupported below the minimum", async () => {
    const status = await (await runner({ FAKE_VERSION: "1.0.0" })).detect();
    expect(status).toMatchObject({ state: "unsupported", version: "1.0.0" });
  });

  it("is missing when not installed", async () => {
    const r = new ClaudeCliRunner({
      env: process.env,
      getOpenAiKey: async () => null,
      findExecutable: async () => null,
    });
    expect(await r.detect()).toMatchObject({ state: "missing" });
  });
});

async function realpath(p: string): Promise<string> {
  const fs = await import("node:fs/promises");
  return fs.realpath(p);
}
