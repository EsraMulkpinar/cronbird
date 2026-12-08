import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import type { Integration } from "@cronbird/core";
import { Server as McpServer } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { integration, memoryOAuthStorage } from "../test/helpers.js";
import { NeedsAuthError } from "./classify.js";
import { signatureOfResult } from "./result.js";
import { originLockedFetch, UpstreamPool } from "./upstream.js";

const FIXTURE = fileURLToPath(new URL("../test/fixtures/stdio-server.mjs", import.meta.url));

function stdio(id = "fixture", secretEnv: readonly string[] = ["API_TOKEN"]): Integration {
  return integration(id, [], {
    type: "stdio",
    command: process.execPath,
    args: [FIXTURE],
    secretEnv,
  });
}

function newPool(
  log: string[] = [],
  opened: string[] = [],
  dynamicHeaders?: (i: Integration) => Promise<Record<string, string>>,
) {
  return new UpstreamPool({
    ...(dynamicHeaders ? { dynamicHeaders } : {}),
    clientInfo: { name: "cronbird-test", version: "0.0.0" },
    resolveSecretEnv: async (_id, names) =>
      Object.fromEntries(names.map((n) => [n, `secret-for-${n}`])),
    oauthStorage: memoryOAuthStorage(),
    openBrowser: async (url) => {
      opened.push(url);
    },
    log: (line) => log.push(line),
    connectTimeoutMs: 10_000,
  });
}

describe("UpstreamPool over stdio", () => {
  let pool: UpstreamPool;
  const log: string[] = [];

  beforeAll(() => {
    process.env.CRONBIRD_TEST_LEAK = "must-not-leak";
    pool = newPool(log);
  });

  afterAll(async () => {
    delete process.env.CRONBIRD_TEST_LEAK;
    await pool.closeAll();
  });

  it("lists tools, connecting lazily", async () => {
    const tools = await pool.listTools(stdio());
    expect(tools.map((t) => t.name)).toEqual(["env", "echo", "fail", "die", "slow"]);
    expect(tools[1]?.description).toBe("Echoes the message.");
    expect(pool.status("fixture")).toEqual({ state: "connected" });
  });

  it("starts the server with a minimal environment plus its secrets", async () => {
    const outcome = await pool.callTool(stdio(), "env", {}, { timeoutMs: 5000 });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const firstBlock = outcome.result.content[0];
    const env = JSON.parse(firstBlock?.type === "text" ? firstBlock.text : "{}") as Record<
      string,
      string
    >;
    expect(env.API_TOKEN).toBe("secret-for-API_TOKEN");
    expect(env.CRONBIRD_TEST_LEAK).toBeUndefined();
    expect(env.PATH).toBe(process.env.PATH);
    const allowed = new Set([
      "PATH",
      "HOME",
      "USERPROFILE",
      "APPDATA",
      "LOCALAPPDATA",
      "SystemRoot",
      "TEMP",
      "TMP",
      "LANG",
      "API_TOKEN",
      // libuv adds these system variables to every child on Windows.
      ...(process.platform === "win32"
        ? [
            "HOMEDRIVE",
            "HOMEPATH",
            "LOGONSERVER",
            "SYSTEMDRIVE",
            "SYSTEMROOT",
            "USERDOMAIN",
            "USERNAME",
            "WINDIR",
          ]
        : []),
    ]);
    // macOS adds __CF_USER_TEXT_ENCODING to every process it starts.
    const extra = Object.keys(env).filter((k) => !allowed.has(k) && !k.startsWith("__CF"));
    expect(extra).toEqual([]);
  });

  it("returns results with a short text and forwards stderr to the log", async () => {
    const outcome = await pool.callTool(stdio(), "echo", { message: "hi" }, { timeoutMs: 5000 });
    expect(outcome).toMatchObject({ ok: true, text: "echo: hi" });
    if (outcome.ok) {
      expect(signatureOfResult(outcome.result)).toMatch(/^[0-9a-f]{16}$/);
    }
    await waitFor(() => log.some((l) => l.includes("fixture stderr: echo called")));
  });

  it("classifies a tool error as definite", async () => {
    const outcome = await pool.callTool(stdio(), "fail", {}, { timeoutMs: 5000 });
    expect(outcome).toEqual({ ok: false, definite: true, error: "permission denied" });
  });

  it("classifies a timeout as not definite", async () => {
    const outcome = await pool.callTool(stdio(), "slow", {}, { timeoutMs: 100 });
    expect(outcome).toMatchObject({ ok: false, definite: false });
  });

  it("classifies an abort mid-call as not definite, and an abort before sending as definite", async () => {
    const controller = new AbortController();
    const pending = pool.callTool(
      stdio(),
      "slow",
      {},
      {
        timeoutMs: 5000,
        signal: controller.signal,
      },
    );
    setTimeout(() => controller.abort(), 50);
    expect(await pending).toMatchObject({ ok: false, definite: false });
    expect(
      await pool.callTool(
        stdio(),
        "echo",
        { message: "x" },
        {
          timeoutMs: 5000,
          signal: AbortSignal.abort(),
        },
      ),
    ).toMatchObject({ ok: false, definite: true });
  });

  it("classifies a server that dies mid-call as not definite, then reconnects on the next call", async () => {
    const before = await pool.callTool(stdio(), "echo", { message: "a" }, { timeoutMs: 5000 });
    const died = await pool.callTool(stdio(), "die", {}, { timeoutMs: 5000 });
    expect(died).toMatchObject({ ok: false, definite: false });
    expect(pool.status("fixture").state).toBe("error");

    const after = await pool.callTool(stdio(), "echo", { message: "b" }, { timeoutMs: 5000 });
    expect(after.ok).toBe(true);
    const pid = (o: typeof before) => (o.ok ? (o.result.structuredContent?.pid as number) : 0);
    expect(pid(after)).not.toBe(pid(before));
    // The new process starts counting again: the call that died was not re-sent.
    expect(after.ok && after.result.structuredContent?.calls).toBe(1);
  });

  it("fails definitely when the server cannot be started", async () => {
    const broken = integration("broken", [], {
      type: "stdio",
      command: "/nonexistent/cronbird-test-binary",
      args: [],
      secretEnv: [],
    });
    const outcome = await pool.callTool(broken, "echo", {}, { timeoutMs: 2000 });
    expect(outcome).toMatchObject({ ok: false, definite: true });
    expect(pool.status("broken").state).toBe("error");
  });

  it("fails definitely when a secret is missing", async () => {
    const p = new UpstreamPool({
      clientInfo: { name: "t", version: "0" },
      resolveSecretEnv: async () => ({}),
      oauthStorage: memoryOAuthStorage(),
      openBrowser: async () => undefined,
    });
    const outcome = await p.callTool(stdio("nosecret"), "echo", {}, { timeoutMs: 2000 });
    expect(outcome).toMatchObject({ ok: false, definite: true, error: /missing secret API_TOKEN/ });
    await p.closeAll();
  });

  it("disconnects", async () => {
    await pool.listTools(stdio());
    await pool.disconnect("fixture");
    expect(pool.status("fixture")).toEqual({ state: "unknown" });
  });
});

/** A Streamable HTTP MCP server on loopback; `auth` makes every request fail with 401. */
async function httpServer(
  options: { auth?: boolean; pageSize?: number; requireHeader?: [string, string] } = {},
) {
  const transports = new Map<string, StreamableHTTPServerTransport>();
  const makeServer = () => {
    const server = new McpServer(
      { name: "http-fixture", version: "1" },
      { capabilities: { tools: {} } },
    );
    const names = Array.from({ length: 5 }, (_, i) => `tool_${i}`);
    const size = options.pageSize ?? 2;
    server.setRequestHandler(ListToolsRequestSchema, (req) => {
      const start = Number(req.params?.cursor ?? 0);
      const page = names.slice(start, start + size);
      return {
        tools: page.map((name) => ({
          name,
          inputSchema: { type: "object" as const },
          ...(name === "tool_0"
            ? { annotations: { readOnlyHint: true, title: "Tool zero", bogus: 1 } }
            : {}),
        })),
        ...(start + size < names.length ? { nextCursor: String(start + size) } : {}),
      };
    });
    server.setRequestHandler(CallToolRequestSchema, (req) => ({
      content: [{ type: "text", text: `called ${req.params.name}` }],
    }));
    return server;
  };
  const http: Server = createServer(async (req, res) => {
    const required = options.requireHeader;
    if (options.auth || (required && req.headers[required[0].toLowerCase()] !== required[1])) {
      res.writeHead(401, { "www-authenticate": "Bearer" }).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
    const id = req.headers["mcp-session-id"];
    let transport = typeof id === "string" ? transports.get(id) : undefined;
    if (!transport) {
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        enableJsonResponse: true,
        onsessioninitialized: (sid) => {
          if (transport) transports.set(sid, transport);
        },
      });
      await makeServer().connect(transport);
    }
    await transport.handleRequest(req, res, body);
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const port = (http.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    close: () =>
      new Promise<void>((r) => {
        http.close(() => r());
        http.closeAllConnections();
      }),
  };
}

describe("UpstreamPool over HTTP", () => {
  const cleanup: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const c of cleanup.splice(0)) await c();
  });

  it("connects without auth when the server needs none, and paginates tools/list", async () => {
    const server = await httpServer();
    const pool = newPool();
    cleanup.push(server.close, () => pool.closeAll());
    const i = integration("remote", [], { type: "http", url: server.url });
    const tools = await pool.listTools(i);
    expect(tools.map((t) => t.name)).toEqual(["tool_0", "tool_1", "tool_2", "tool_3", "tool_4"]);
    // Only known annotation fields are kept.
    expect(tools[0]?.annotations).toEqual({ readOnlyHint: true, title: "Tool zero" });
    expect(tools[1]?.annotations).toBeUndefined();
    expect(await pool.callTool(i, "tool_1", {}, { timeoutMs: 5000 })).toMatchObject({
      ok: true,
      text: "called tool_1",
    });
  });

  it("reports needs-auth without opening a browser when a server wants OAuth", async () => {
    const server = await httpServer({ auth: true });
    const opened: string[] = [];
    const pool = newPool([], opened);
    cleanup.push(server.close, () => pool.closeAll());
    const i = integration("secured", [], { type: "http", url: server.url });
    await expect(pool.listTools(i)).rejects.toBeInstanceOf(NeedsAuthError);
    expect(pool.status("secured")).toEqual({ state: "needs-auth" });
    const outcome = await pool.callTool(i, "tool_1", {}, { timeoutMs: 5000 });
    expect(outcome).toMatchObject({ ok: false, definite: true });
    expect(opened).toEqual([]);
  });

  it("sends secret headers from the keychain to servers that take a token", async () => {
    const server = await httpServer({
      requireHeader: ["Authorization", "secret-for-Authorization"],
    });
    const pool = newPool();
    cleanup.push(server.close, () => pool.closeAll());
    const i = integration("token", [], {
      type: "http",
      url: server.url,
      secretHeaders: ["Authorization"],
    });
    expect(await pool.listTools(i)).toHaveLength(5);
  });

  it("sends dynamic headers worked out at connection time", async () => {
    const server = await httpServer({ requireHeader: ["Authorization", "Bearer from-cli"] });
    const seen: string[] = [];
    const pool = newPool([], [], async (i) => {
      seen.push(i.id);
      return { Authorization: "Bearer from-cli" };
    });
    cleanup.push(server.close, () => pool.closeAll());
    const i = integration("cli", [], { type: "http", url: server.url });
    expect(await pool.listTools(i)).toHaveLength(5);
    expect(seen).toEqual(["cli"]);
  });

  it("never takes secret headers along on a redirect to another origin", async () => {
    const got: (string | undefined)[] = [];
    const other: Server = createServer((req, res) => {
      got.push(req.headers["x-api-key"] as string | undefined);
      res.end("{}");
    });
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    const otherUrl = `http://127.0.0.1:${(other.address() as { port: number }).port}`;
    const home: Server = createServer((req, res) => {
      got.push(`home:${req.url}:${String(req.headers["x-api-key"])}`);
      if (req.url === "/same") res.writeHead(307, { location: "/mcp" }).end();
      else if (req.url === "/away") res.writeHead(307, { location: `${otherUrl}/x` }).end();
      else res.end("{}");
    });
    await new Promise<void>((r) => home.listen(0, "127.0.0.1", r));
    cleanup.push(
      () => new Promise<void>((r) => other.close(() => r())),
      () => new Promise<void>((r) => home.close(() => r())),
    );
    const homeUrl = `http://127.0.0.1:${(home.address() as { port: number }).port}`;
    const f = originLockedFetch(new URL(homeUrl).origin, { "X-Api-Key": "s3cret" });
    expect((await f(`${homeUrl}/same`, { method: "POST", body: "{}" })).status).toBe(200);
    await expect(f(`${homeUrl}/away`, { method: "POST", body: "{}" })).rejects.toThrow(
      "redirected to another host",
    );
    expect(got).toEqual(["home:/same:s3cret", "home:/mcp:s3cret", "home:/away:s3cret"]);
  });

  it("stops waiting for the browser when the sign-in is cancelled", async () => {
    const server = await httpServer({ auth: true });
    const pool = newPool();
    cleanup.push(server.close, () => pool.closeAll());
    const i = integration("cancel", [], { type: "http", url: server.url });
    const controller = new AbortController();
    controller.abort();
    await expect(pool.authorize(i, controller.signal)).rejects.toThrow("authorization cancelled");
  });

  it("fails definitely when nothing listens", async () => {
    const server = await httpServer();
    await server.close();
    const pool = newPool();
    cleanup.push(() => pool.closeAll());
    const i = integration("gone", [], { type: "http", url: server.url });
    expect(await pool.callTool(i, "tool_1", {}, { timeoutMs: 5000 })).toMatchObject({
      ok: false,
      definite: true,
    });
  });

  it("refuses to authorize a stdio integration", async () => {
    const pool = newPool();
    await expect(pool.authorize(stdio())).rejects.toThrow(/only HTTP/);
  });
});

async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}
