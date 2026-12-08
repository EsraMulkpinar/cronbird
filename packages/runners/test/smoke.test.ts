/**
 * Smoke tests against the real CLIs. They make real model calls on the
 * developer's own account, so they never run in CI; opt in locally:
 *
 *   CRONBIRD_SMOKE_CLAUDE=1 pnpm vitest run packages/runners/test/smoke.test.ts
 *   CRONBIRD_SMOKE_CODEX=1 pnpm vitest run packages/runners/test/smoke.test.ts
 *
 * CRONBIRD_SMOKE_CODEX may also be the path of a codex binary to use.
 *
 * CRONBIRD_SMOKE_MODEL picks the model (default: the CLI's own default).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClaudeCliRunner } from "../src/claude-cli.js";
import { CodexCliRunner } from "../src/codex-cli.js";
import type { RunnerDeps } from "../src/deps.js";
import { type FakeGateway, READ_TOOL, startFakeGateway } from "./fake-gateway.js";
import { makeRequest, removeDir, tempDir } from "./helpers.js";

const PROMPT = `Call the ${READ_TOOL} tool with repo "acme/app". Then call submit_items with one
item per pull request it returned (subject "github:acme/app#<number>", a short title and
reason). Then stop. Do not do anything else.`;

let gateway: FakeGateway;
let workDir: string;

beforeEach(async () => {
  gateway = await startFakeGateway();
  workDir = await tempDir("cronbird-smoke-");
});

afterEach(async () => {
  await gateway.close();
  await removeDir(workDir);
});

const deps: RunnerDeps = { env: process.env, getOpenAiKey: async () => null };
const model = process.env.CRONBIRD_SMOKE_MODEL ?? "";

describe.skipIf(!process.env.CRONBIRD_SMOKE_CLAUDE)("real claude CLI", () => {
  it("calls the gateway and submits", async () => {
    const runner = new ClaudeCliRunner(deps);
    const status = await runner.detect();
    expect(status.state).toBe("ready");
    const lines: string[] = [];
    const result = await runner.run(
      makeRequest(gateway.endpoint, workDir, {
        prompt: PROMPT,
        model,
        timeoutMs: 180_000,
        onLog: (l) => lines.push(l),
      }),
    );
    console.warn(lines.join("\n"));
    console.warn(JSON.stringify(result.ok ? result.usage : result, null, 2));
    expect(result.ok).toBe(true);
    expect(gateway.calls.map((c) => c.tool)).toEqual([READ_TOOL, "submit_items"]);
  }, 200_000);
});

describe.skipIf(!process.env.CRONBIRD_SMOKE_CODEX)("real codex CLI", () => {
  it("calls the gateway and submits", async () => {
    const bin = process.env.CRONBIRD_SMOKE_CODEX ?? "";
    const runner = new CodexCliRunner(
      bin.includes("codex") ? { ...deps, findExecutable: async () => bin } : deps,
    );
    const lines: string[] = [];
    const result = await runner.run(
      makeRequest(gateway.endpoint, workDir, {
        prompt: PROMPT,
        model,
        timeoutMs: 180_000,
        onLog: (l) => lines.push(l),
      }),
    );
    console.warn(lines.join("\n"));
    console.warn(JSON.stringify(result, null, 2));
    console.warn(`gateway requests: ${gateway.accepted} accepted, ${gateway.rejected} rejected`);
    expect(result.ok).toBe(true);
    expect(gateway.calls.map((c) => c.tool)).toEqual([READ_TOOL, "submit_items"]);
  }, 200_000);
});
