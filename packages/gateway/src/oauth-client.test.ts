import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Server as McpServer } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import { integration, memoryOAuthStorage } from "../test/helpers.js";
import { NeedsAuthError } from "./classify.js";
import { StoredOAuthProvider, withAuthorizationParams } from "./oauth.js";
import { UpstreamPool } from "./upstream.js";

const CLIENT_ID = "1234-abc.apps.googleusercontent.com";
const CLIENT_SECRET = "GOCSPX-test-secret";

async function body(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString();
}

/**
 * Like Gmail's server: initialize and tools/list answer without a token, a
 * tool call needs one, and the authorization server has no registration
 * endpoint and only confidential client authentication.
 */
async function gmailLikeServer() {
  const seen = { register: 0, tokenAuth: [] as string[], tokenBodies: [] as URLSearchParams[] };
  let base = "";
  const transports = new Map<string, StreamableHTTPServerTransport>();
  const makeServer = () => {
    const server = new McpServer({ name: "mail", version: "1" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: [
        {
          name: "search_threads",
          inputSchema: { type: "object" as const },
          annotations: { readOnlyHint: true },
        },
        { name: "send_message", inputSchema: { type: "object" as const } },
      ],
    }));
    server.setRequestHandler(CallToolRequestSchema, (req) => ({
      content: [{ type: "text", text: `called ${req.params.name}` }],
    }));
    return server;
  };
  const http: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", base);
    const json = (status: number, value: unknown, headers: Record<string, string> = {}) =>
      res
        .writeHead(status, { "content-type": "application/json", ...headers })
        .end(JSON.stringify(value));
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp") {
      return json(200, { resource: `${base}/mcp`, authorization_servers: [base] });
    }
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return json(200, {
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
      });
    }
    if (url.pathname === "/register") {
      seen.register++;
      return json(404, {});
    }
    if (url.pathname === "/token") {
      seen.tokenAuth.push(req.headers.authorization ?? "");
      const params = new URLSearchParams(await body(req));
      seen.tokenBodies.push(params);
      const basic = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`;
      if (req.headers.authorization !== basic) return json(401, { error: "invalid_client" });
      if (params.get("code") !== "the-code" || !params.get("code_verifier")) {
        return json(400, { error: "invalid_grant" });
      }
      return json(200, {
        access_token: "tok-1",
        token_type: "Bearer",
        refresh_token: "refresh-1",
        expires_in: 3600,
      });
    }
    if (url.pathname !== "/mcp") return json(404, {});
    const raw = await body(req);
    const message = raw ? JSON.parse(raw) : undefined;
    if (message?.method === "tools/call" && req.headers.authorization !== "Bearer tok-1") {
      return json(401, message, {
        "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`,
      });
    }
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
    await transport.handleRequest(req, res, message);
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  return {
    url: `${base}/mcp`,
    seen,
    close: () =>
      new Promise<void>((r) => {
        http.close(() => r());
        http.closeAllConnections();
      }),
  };
}

describe("pre-registered OAuth client", () => {
  const cleanup: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const c of cleanup.splice(0)) await c();
  });

  function setup(url: string, secret: string | null = CLIENT_SECRET) {
    const storage = memoryOAuthStorage();
    const opened: URL[] = [];
    const pool = new UpstreamPool({
      clientInfo: { name: "cronbird-test", version: "0.0.0" },
      resolveSecretEnv: async () => ({}),
      oauthStorage: storage,
      oauthClientSecret: async () => secret,
      openBrowser: async (raw) => {
        const authUrl = new URL(raw);
        opened.push(authUrl);
        // The user approves in the browser, which follows the loopback redirect.
        const back = new URL(authUrl.searchParams.get("redirect_uri") ?? "");
        back.searchParams.set("code", "the-code");
        back.searchParams.set("state", authUrl.searchParams.get("state") ?? "");
        setTimeout(() => void fetch(back).catch(() => undefined), 10);
      },
      connectTimeoutMs: 10_000,
    });
    const mail = integration("mail", [], {
      type: "http",
      url,
      oauthClient: { clientId: CLIENT_ID, scope: "mail.read mail.compose" },
    });
    return { storage, opened, pool, mail };
  }

  it("needs sign-in before the first one, even though the server lists tools", async () => {
    const server = await gmailLikeServer();
    const { pool, mail, opened } = setup(server.url);
    cleanup.push(server.close, () => pool.closeAll());
    await expect(pool.listTools(mail)).rejects.toBeInstanceOf(NeedsAuthError);
    expect(pool.status("mail")).toEqual({ state: "needs-auth" });
    expect(opened).toHaveLength(0);
  });

  it("signs in with the user's client and PKCE, without registering, and calls tools", async () => {
    const server = await gmailLikeServer();
    const { pool, mail, opened, storage } = setup(server.url);
    cleanup.push(server.close, () => pool.closeAll());

    await pool.authorize(mail);

    expect(server.seen.register).toBe(0);
    expect(opened).toHaveLength(1);
    const authUrl = opened[0] as URL;
    expect(authUrl.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(authUrl.searchParams.get("scope")).toBe("mail.read mail.compose");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("redirect_uri")).toMatch(
      /^http:\/\/127\.0\.0\.1:\d+\/callback$/,
    );
    // The secret goes only to the token endpoint, never into the browser URL.
    expect(authUrl.toString()).not.toContain(CLIENT_SECRET);
    expect(server.seen.tokenBodies[0]?.get("code_verifier")).toBeTruthy();

    // Tokens are stored; the client and its secret are not.
    const stored = storage.data.get("mail");
    expect(stored?.tokens?.access_token).toBe("tok-1");
    expect(JSON.stringify(stored)).not.toContain(CLIENT_SECRET);

    const outcome = await pool.callTool(mail, "search_threads", {}, { timeoutMs: 5000 });
    expect(outcome).toMatchObject({ ok: true, text: "called search_threads" });
  });

  it("reports a wrong secret as a failed sign-in", async () => {
    const server = await gmailLikeServer();
    const { pool, mail } = setup(server.url, "wrong");
    cleanup.push(server.close, () => pool.closeAll());
    await expect(pool.authorize(mail)).rejects.toThrow();
    expect(server.seen.register).toBe(0);
    expect(pool.status("mail").state).not.toBe("connected");
  });
});

describe("StoredOAuthProvider with a pre-registered client", () => {
  it("returns the client without signing in and never stores it", async () => {
    const storage = memoryOAuthStorage();
    const provider = new StoredOAuthProvider({
      integrationId: "x",
      clientName: "Cronbird",
      storage,
      initial: null,
      client: { client_id: "id", client_secret: "s" },
    });
    expect(provider.clientInformation()).toEqual({ client_id: "id", client_secret: "s" });
    await provider.saveClientInformation({ client_id: "other" });
    expect(storage.data.has("x")).toBe(false);
    expect(provider.clientInformation()).toEqual({ client_id: "id", client_secret: "s" });
  });

  it("leaves out an empty secret", () => {
    const provider = new StoredOAuthProvider({
      integrationId: "x",
      clientName: "Cronbird",
      storage: memoryOAuthStorage(),
      initial: null,
      client: { client_id: "id" },
    });
    expect(provider.clientInformation()).toEqual({ client_id: "id" });
  });
});

describe("withAuthorizationParams", () => {
  it("sets the scope and asks Google for a refresh token", () => {
    const google = withAuthorizationParams(
      new URL("https://accounts.google.com/o/oauth2/v2/auth?scope=everything&client_id=c"),
      "a b",
    );
    expect(google.searchParams.get("scope")).toBe("a b");
    expect(google.searchParams.get("access_type")).toBe("offline");
    expect(google.searchParams.get("prompt")).toBe("consent");
    expect(google.searchParams.get("client_id")).toBe("c");
  });

  it("leaves other servers' URLs alone", () => {
    const other = withAuthorizationParams(new URL("https://auth.example/authorize?scope=x"));
    expect(other.searchParams.get("scope")).toBe("x");
    expect(other.searchParams.has("access_type")).toBe(false);
  });
});
