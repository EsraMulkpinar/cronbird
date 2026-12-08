import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RunnerDeps } from "../src/deps.js";
import { OPENAI_DEFAULT_MODEL, OpenAiApiRunner } from "../src/openai-api.js";
import { type FakeGateway, READ_TOOL, startFakeGateway } from "./fake-gateway.js";
import { makeRequest, removeDir, tempDir } from "./helpers.js";

const KEY = "sk-test-0123456789abcdefghijklmnop"; // gitleaks:allow (fake key)

interface FakeReply {
  readonly status?: number;
  readonly body: unknown;
  readonly delayMs?: number;
}

interface RecordedRequest {
  readonly path: string;
  readonly authorization: string | undefined;
  readonly body: {
    model: string;
    messages: { role: string; content: string | null; tool_call_id?: string }[];
    tools: { type: string; function: { name: string } }[];
  };
}

/** A loopback stand-in for the OpenAI Chat Completions endpoint. */
async function startFakeOpenAi(reply: (turn: number, req: RecordedRequest) => FakeReply) {
  const requests: RecordedRequest[] = [];
  const server: Server = createServer((req, res) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
    });
    req.on("end", () => {
      const recorded: RecordedRequest = {
        path: req.url ?? "",
        authorization: req.headers.authorization,
        body: JSON.parse(data),
      };
      requests.push(recorded);
      const r = reply(requests.length, recorded);
      const send = () =>
        res
          .writeHead(r.status ?? 200, { "Content-Type": "application/json" })
          .end(JSON.stringify(r.body));
      if (r.delayMs) setTimeout(send, r.delayMs);
      else send();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function toolCall(id: string, name: string, args: unknown) {
  return {
    choices: [
      {
        finish_reason: "tool_calls",
        message: {
          role: "assistant",
          content: null,
          tool_calls: [
            { id, type: "function", function: { name, arguments: JSON.stringify(args) } },
          ],
        },
      },
    ],
    usage: { prompt_tokens: 1000, completion_tokens: 100 },
  };
}

function text(content: string) {
  return {
    choices: [{ finish_reason: "stop", message: { role: "assistant", content } }],
    usage: { prompt_tokens: 500, completion_tokens: 20 },
  };
}

const SUBMIT_ARGS = {
  items: [{ subject: "github:acme/app#12", title: "Review PR 12", reason: "Waiting for you" }],
};

let gateway: FakeGateway;
let workDir: string;
let openai: Awaited<ReturnType<typeof startFakeOpenAi>> | undefined;

beforeEach(async () => {
  gateway = await startFakeGateway();
  workDir = await tempDir("cronbird-work-");
});

afterEach(async () => {
  await gateway.close();
  await openai?.close();
  openai = undefined;
  await removeDir(workDir);
});

function makeRunner(baseUrl: string, maxTurns?: number, key: string | null = KEY) {
  const deps: RunnerDeps = {
    env: {},
    getOpenAiKey: async () => key,
    openAiBaseUrl: baseUrl,
  };
  return new OpenAiApiRunner(deps, maxTurns !== undefined ? { maxTurns } : {});
}

describe("OpenAiApiRunner.run", () => {
  it("loops over gateway tool calls until submit_items succeeds", async () => {
    openai = await startFakeOpenAi((turn) => ({
      body:
        turn === 1
          ? toolCall("call_1", READ_TOOL, { repo: "acme/app" })
          : toolCall("call_2", "submit_items", SUBMIT_ARGS),
    }));
    const lines: string[] = [];
    const result = await makeRunner(openai.baseUrl).run(
      makeRequest(gateway.endpoint, workDir, { onLog: (l) => lines.push(l) }),
    );

    expect(result).toMatchObject({ ok: true, usage: { inputTokens: 2000, outputTokens: 200 } });
    if (result.ok) expect(result.usage?.costUsd).toBeCloseTo((2000 * 1.25 + 200 * 10) / 1e6);
    expect(gateway.calls.map((c) => c.tool)).toEqual([READ_TOOL, "submit_items"]);
    expect(gateway.rejected).toBe(0);

    const [first, second] = openai.requests;
    expect(first?.path).toBe("/v1/chat/completions");
    expect(first?.authorization).toBe(`Bearer ${KEY}`);
    expect(first?.body.model).toBe(OPENAI_DEFAULT_MODEL);
    expect(first?.body.tools.map((t) => t.function.name).sort()).toEqual(
      [READ_TOOL, "submit_items"].sort(),
    );
    expect(first?.body.messages[0]).toMatchObject({ role: "user" });
    // The tool result went back to the model.
    const toolMsg = second?.body.messages.find((m) => m.role === "tool");
    expect(toolMsg).toMatchObject({ tool_call_id: "call_1" });
    expect(toolMsg?.content).toContain("Fix login");

    const all = [result.logTail, ...lines].join("\n");
    expect(all).not.toContain(KEY);
    expect(all).not.toContain(gateway.endpoint.token);
  });

  it("only offers and runs the tools the run allows", async () => {
    openai = await startFakeOpenAi((turn) => ({
      body:
        turn === 1
          ? toolCall("call_1", "delete_repo", {})
          : toolCall("call_2", "submit_items", SUBMIT_ARGS),
    }));
    const endpoint = { ...gateway.endpoint, toolNames: ["submit_items"] };
    const result = await makeRunner(openai.baseUrl).run(makeRequest(endpoint, workDir));
    expect(result.ok).toBe(true);
    expect(openai.requests[0]?.body.tools.map((t) => t.function.name)).toEqual(["submit_items"]);
    expect(gateway.calls.map((c) => c.tool)).toEqual(["submit_items"]);
    const toolMsg = openai.requests[1]?.body.messages.find((m) => m.role === "tool");
    expect(toolMsg?.content).toContain("no tool named delete_repo");
  });

  it("stops at the turn limit", async () => {
    openai = await startFakeOpenAi(() => ({
      body: toolCall("call_x", READ_TOOL, { repo: "acme/app" }),
    }));
    const result = await makeRunner(openai.baseUrl, 3).run(makeRequest(gateway.endpoint, workDir));
    expect(result).toMatchObject({ ok: false, reason: "error" });
    if (!result.ok) expect(result.error).toContain("3 turns");
    expect(openai.requests).toHaveLength(3);
  });

  it("nudges once when the model stops without submitting", async () => {
    openai = await startFakeOpenAi((turn) => ({
      body: turn === 1 ? text("All done.") : toolCall("call_2", "submit_items", { items: [] }),
    }));
    const result = await makeRunner(openai.baseUrl).run(makeRequest(gateway.endpoint, workDir));
    expect(result.ok).toBe(true);
    expect(openai.requests[1]?.body.messages.at(-1)?.content).toContain("submit_items");
    expect(gateway.calls.map((c) => c.tool)).toEqual(["submit_items"]);
  });

  it("maps 401 to auth without leaking the key", async () => {
    openai = await startFakeOpenAi(() => ({
      status: 401,
      body: { error: { message: `Incorrect API key provided: ${KEY}`, code: "invalid_api_key" } },
    }));
    const result = await makeRunner(openai.baseUrl).run(makeRequest(gateway.endpoint, workDir));
    expect(result).toMatchObject({ ok: false, reason: "auth" });
    if (!result.ok) expect(result.error).not.toContain(KEY);
    expect(result.logTail).not.toContain(KEY);
  });

  it("maps an exhausted quota to budget", async () => {
    openai = await startFakeOpenAi(() => ({
      status: 429,
      body: { error: { message: "You exceeded your current quota.", code: "insufficient_quota" } },
    }));
    const result = await makeRunner(openai.baseUrl).run(makeRequest(gateway.endpoint, workDir));
    expect(result).toMatchObject({ ok: false, reason: "budget" });
  });

  it("stops at the budget", async () => {
    openai = await startFakeOpenAi(() => ({
      body: {
        ...toolCall("call_x", READ_TOOL, { repo: "acme/app" }),
        usage: { prompt_tokens: 1_000_000, completion_tokens: 0 },
      },
    }));
    const result = await makeRunner(openai.baseUrl).run(
      makeRequest(gateway.endpoint, workDir, { maxBudgetUsd: 1 }),
    );
    expect(result).toMatchObject({ ok: false, reason: "budget" });
    expect(openai.requests).toHaveLength(1);
  });

  it("budgets a model without a known price as an expensive one", async () => {
    openai = await startFakeOpenAi(() => ({
      body: {
        ...toolCall("call_x", READ_TOOL, { repo: "acme/app" }),
        usage: { prompt_tokens: 100_000, completion_tokens: 0 },
      },
    }));
    const result = await makeRunner(openai.baseUrl).run(
      makeRequest(gateway.endpoint, workDir, { maxBudgetUsd: 1, model: "gpt-future-pro" }),
    );
    expect(result).toMatchObject({ ok: false, reason: "budget" });
  });

  it("fails as auth without a stored key", async () => {
    const result = await makeRunner("http://127.0.0.1:9/v1", undefined, null).run(
      makeRequest(gateway.endpoint, workDir),
    );
    expect(result).toMatchObject({ ok: false, reason: "auth" });
  });

  it("stops at the time limit", async () => {
    openai = await startFakeOpenAi(() => ({ body: text("late"), delayMs: 5000 }));
    const started = Date.now();
    const result = await makeRunner(openai.baseUrl).run(
      makeRequest(gateway.endpoint, workDir, { timeoutMs: 300 }),
    );
    expect(result).toMatchObject({ ok: false, reason: "timeout" });
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("stops when cancelled", async () => {
    openai = await startFakeOpenAi(() => ({ body: text("late"), delayMs: 5000 }));
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const result = await makeRunner(openai.baseUrl).run(
      makeRequest(gateway.endpoint, workDir, { signal: controller.signal }),
    );
    expect(result).toMatchObject({ ok: false, reason: "cancelled" });
  });
});

describe("OpenAiApiRunner.detect", () => {
  it("is ready with a stored key, without a network call", async () => {
    // An unreachable base URL: detect must not touch it.
    expect(await makeRunner("http://127.0.0.1:9/v1").detect()).toMatchObject({ state: "ready" });
  });

  it("needs setup without a key", async () => {
    expect(await makeRunner("http://127.0.0.1:9/v1", undefined, null).detect()).toMatchObject({
      state: "needs-setup",
    });
  });
});
