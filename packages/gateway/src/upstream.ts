import { randomBytes } from "node:crypto";
import type { DiscoveredTool, Integration, ToolAnnotations } from "@cronbird/core";
import { canonicalJson } from "@cronbird/core";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { type CallToolResult, CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  isAuthError,
  isConnectionError,
  NeedsAuthError,
  responseErrorIsDefinite,
  sendFailureIsDefinite,
} from "./classify.js";
import { stdioEnv } from "./env.js";
import { type OAuthStorage, type PreRegisteredClient, StoredOAuthProvider } from "./oauth.js";
import { startRedirectServer } from "./redirect-server.js";
import { errorMessage, resultText } from "./result.js";

export type UpstreamCallOutcome =
  | { readonly ok: true; readonly result: CallToolResult; readonly text: string }
  | {
      readonly ok: false;
      /** True only when the request certainly did not take effect. */
      readonly definite: boolean;
      readonly error: string;
    };

export type UpstreamStatus =
  | { readonly state: "unknown" }
  | { readonly state: "connecting" }
  | { readonly state: "connected" }
  | { readonly state: "needs-auth" }
  | { readonly state: "error"; readonly error: string };

export interface CallOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs: number;
}

export interface UpstreamPoolOptions {
  readonly clientInfo: { readonly name: string; readonly version: string };
  /** Values for a stdio integration's secretEnv names (from the OS keychain). */
  resolveSecretEnv(
    integrationId: string,
    names: readonly string[],
  ): Promise<Record<string, string>>;
  /** Persists OAuth client registration and tokens for HTTP integrations. */
  readonly oauthStorage: OAuthStorage;
  /**
   * The secret of an integration's pre-registered OAuth client, if it has one:
   * the user's own from the OS keychain, or the build's for a built-in client.
   */
  oauthClientSecret?(integration: Integration): Promise<string | null>;
  /** Opens the authorization URL in the user's browser. */
  openBrowser(url: string): Promise<void>;
  /**
   * Header values worked out when connecting (e.g. a token read from another
   * program), sent like secret headers: only to the server's own origin, and
   * never stored or logged.
   */
  dynamicHeaders?(integration: Integration): Promise<Record<string, string>>;
  log?(line: string): void;
  /** How long connecting (spawn or HTTP handshake) may take. Default 30 s. */
  readonly connectTimeoutMs?: number;
}

interface Connection {
  readonly key: string;
  readonly client: Client;
  readonly transport: Transport;
  /** Send failures by request params object, to tell "never sent" from "sent, then lost". */
  readonly sendErrors: WeakMap<object, unknown>;
  closed: boolean;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 30_000;
const MAX_TOOL_PAGES = 100;

/**
 * Cronbird's own MCP client connections to the user's servers. Connects lazily,
 * reconnects lazily after a connection dropped, and never retries a call.
 */
export class UpstreamPool {
  private readonly connections = new Map<string, Connection>();
  private readonly pending = new Map<string, Promise<Connection>>();
  private readonly states = new Map<string, UpstreamStatus>();

  constructor(private readonly options: UpstreamPoolOptions) {}

  async listTools(integration: Integration): Promise<DiscoveredTool[]> {
    const conn = await this.connect(integration);
    const tools: DiscoveredTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_TOOL_PAGES; page++) {
      const result = await conn.client
        .listTools(cursor === undefined ? {} : { cursor })
        .catch((error: unknown) => {
          this.afterError(integration.id, conn, error, false);
          throw error;
        });
      for (const tool of result.tools) {
        const annotations = pickAnnotations(tool.annotations);
        tools.push({
          name: tool.name,
          description: tool.description ?? "",
          inputSchema: tool.inputSchema,
          ...(annotations ? { annotations } : {}),
        });
      }
      cursor = result.nextCursor;
      if (cursor === undefined) break;
    }
    return tools;
  }

  /**
   * Calls a tool once. `definite: false` means the call may have taken effect;
   * the caller must not send it again on its own.
   */
  async callTool(
    integration: Integration,
    tool: string,
    args: Record<string, unknown>,
    opts: CallOptions,
  ): Promise<UpstreamCallOutcome> {
    if (opts.signal?.aborted) return { ok: false, definite: true, error: "cancelled" };
    let conn: Connection;
    try {
      conn = await this.connect(integration, opts.signal);
    } catch (error) {
      // Nothing was sent: the connection was never made.
      return { ok: false, definite: true, error: `could not connect: ${errorMessage(error)}` };
    }
    if (opts.signal?.aborted) return { ok: false, definite: true, error: "cancelled" };

    // A fresh object per call, so a failed send can be found again by identity.
    const params = { name: tool, arguments: args };
    try {
      const result = await conn.client.request(
        { method: "tools/call", params },
        CallToolResultSchema,
        { timeout: opts.timeoutMs, maxTotalTimeout: opts.timeoutMs, ...signalOption(opts.signal) },
      );
      const text = resultText(result);
      if (result.isError) {
        return { ok: false, definite: true, error: text || "the tool reported an error" };
      }
      return { ok: true, result, text };
    } catch (error) {
      const sendError = conn.sendErrors.get(params);
      this.afterError(integration.id, conn, sendError ?? error, sendError !== undefined);
      const definite =
        sendError !== undefined ? sendFailureIsDefinite(sendError) : responseErrorIsDefinite(error);
      return { ok: false, definite, error: errorMessage(sendError ?? error) };
    }
  }

  /**
   * Interactive OAuth sign-in for an HTTP integration: opens the browser and waits
   * (at most five minutes) for the redirect to a loopback port. Resolves once
   * connected. Aborting `signal` stops waiting ("authorization cancelled").
   */
  async authorize(integration: Integration, signal?: AbortSignal): Promise<void> {
    const transport = integration.transport;
    if (transport.type !== "http") throw new Error("only HTTP integrations use OAuth");
    if (signal?.aborted) throw new Error("authorization cancelled");
    await this.disconnect(integration.id);

    let stored = await this.options.oauthStorage.load(integration.id);
    const preferredPort = stored?.redirectUrl ? Number(new URL(stored.redirectUrl).port) : 0;
    const state = randomBytes(24).toString("base64url");
    // A vendor that wants the exact redirect URL registered gets the same port every time.
    const fixedPort = transport.oauthClient?.redirectPort;
    let redirect: Awaited<ReturnType<typeof startRedirectServer>>;
    try {
      redirect = await startRedirectServer({
        state,
        ...(fixedPort ? { fixedPort } : { preferredPort }),
      });
    } catch (error) {
      this.states.set(integration.id, { state: "error", error: errorMessage(error) });
      throw error;
    }
    const onAbort = () => redirect.close();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      if (stored && stored.redirectUrl !== redirect.redirectUrl) {
        // The client was registered with another redirect URL; register again.
        const { clientInformation: _c, tokens: _t, redirectUrl: _r, ...rest } = stored;
        stored = rest;
      }
      const ownClient = await this.preRegisteredClient(integration);
      if (ownClient && stored) {
        // Signing in again with the user's own client starts from fresh tokens.
        const { tokens: _t, ...rest } = stored;
        stored = rest;
      }
      const provider = new StoredOAuthProvider({
        integrationId: integration.id,
        clientName: this.options.clientInfo.name,
        storage: this.options.oauthStorage,
        initial: stored,
        ...(ownClient ? { client: ownClient } : {}),
        ...(transport.oauthClient?.scope ? { scope: transport.oauthClient.scope } : {}),
        interactive: {
          redirectUrl: redirect.redirectUrl,
          state,
          openBrowser: (url) => this.options.openBrowser(url.toString()),
        },
      });
      this.states.set(integration.id, { state: "connecting" });
      if (ownClient) {
        // Some servers (Gmail's) answer initialize and tools/list without a
        // token and ask for one only on a tool call, so the sign-in is started
        // here rather than waiting for a 401.
        const serverUrl = new URL(transport.url);
        const result = await auth(provider, { serverUrl });
        if (signal?.aborted) throw new Error("authorization cancelled");
        if (result === "REDIRECT") {
          const code = await redirect.code;
          await auth(provider, { serverUrl, authorizationCode: code });
          this.log(`${integration.id}: authorized`);
        }
        await this.connect(integration);
        return;
      }
      const first = this.httpTransport(
        transport.url,
        provider,
        await this.secretHeaders(integration),
      );
      const client = this.newClient();
      let needsSignIn = false;
      try {
        await client.connect(first);
      } catch (error) {
        if (!isAuthError(error)) throw error;
        needsSignIn = true;
      } finally {
        // Background connections never use the interactive provider.
        await client.close().catch(() => undefined);
      }
      if (signal?.aborted) throw new Error("authorization cancelled");
      if (needsSignIn) {
        const code = await redirect.code;
        await first.finishAuth(code);
        this.log(`${integration.id}: authorized`);
      }
      await this.connect(integration);
    } catch (error) {
      // Cancelled, timed out or refused in the browser: still not signed in.
      const message = errorMessage(error);
      this.states.set(
        integration.id,
        message.startsWith("authorization ")
          ? { state: "needs-auth" }
          : { state: "error", error: message },
      );
      throw error;
    } finally {
      signal?.removeEventListener("abort", onAbort);
      redirect.close();
    }
  }

  status(integrationId: string): UpstreamStatus {
    return this.states.get(integrationId) ?? { state: "unknown" };
  }

  async disconnect(integrationId: string): Promise<void> {
    const conn = this.connections.get(integrationId);
    this.connections.delete(integrationId);
    this.states.delete(integrationId);
    if (conn) {
      conn.closed = true;
      await conn.client.close().catch(() => undefined);
    }
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.connections.keys()].map((id) => this.disconnect(id)));
  }

  private async connect(integration: Integration, signal?: AbortSignal): Promise<Connection> {
    const key = canonicalJson(integration.transport);
    const existing = this.connections.get(integration.id);
    if (existing && !existing.closed && existing.key === key) return existing;
    if (existing) await this.disconnect(integration.id);

    let pending = this.pending.get(integration.id);
    if (!pending) {
      pending = this.open(integration, key).finally(() => this.pending.delete(integration.id));
      this.pending.set(integration.id, pending);
    }
    if (!signal) return pending;
    return Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true });
      }),
    ]);
  }

  private async open(integration: Integration, key: string): Promise<Connection> {
    this.states.set(integration.id, { state: "connecting" });
    const client = this.newClient();
    let transport: Transport;
    try {
      transport = await this.createTransport(integration);
    } catch (error) {
      this.states.set(
        integration.id,
        error instanceof NeedsAuthError
          ? { state: "needs-auth" }
          : { state: "error", error: errorMessage(error) },
      );
      throw error;
    }
    const sendErrors = trackSendErrors(transport);
    const timeoutMs = this.options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        client.connect(transport, { timeout: timeoutMs }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("timed out connecting")), timeoutMs);
        }),
      ]);
    } catch (error) {
      await client.close().catch(() => undefined);
      this.states.set(
        integration.id,
        isAuthError(error)
          ? { state: "needs-auth" }
          : { state: "error", error: errorMessage(error) },
      );
      throw isAuthError(error) && !(error instanceof NeedsAuthError) ? new NeedsAuthError() : error;
    } finally {
      clearTimeout(timer);
    }
    return this.adopt(integration, client, transport, key, sendErrors);
  }

  private adopt(
    integration: Integration,
    client: Client,
    transport: Transport,
    key: string,
    sendErrors: WeakMap<object, unknown>,
  ): Connection {
    const conn: Connection = { key, client, transport, sendErrors, closed: false };
    client.onclose = () => {
      if (conn.closed) return;
      conn.closed = true;
      if (this.connections.get(integration.id) === conn) {
        this.connections.delete(integration.id);
        this.states.set(integration.id, { state: "error", error: "connection closed" });
      }
    };
    this.connections.set(integration.id, conn);
    this.states.set(integration.id, { state: "connected" });
    this.log(`${integration.id}: connected`);
    return conn;
  }

  /** Drops a connection that a failure showed to be unusable; the next call reconnects. */
  private afterError(
    integrationId: string,
    conn: Connection,
    error: unknown,
    sendFailed: boolean,
  ): void {
    const auth = isAuthError(error);
    if (!auth && !sendFailed && !isConnectionError(error)) return;
    if (this.connections.get(integrationId) === conn) this.connections.delete(integrationId);
    conn.closed = true;
    this.states.set(
      integrationId,
      auth ? { state: "needs-auth" } : { state: "error", error: errorMessage(error) },
    );
    void conn.client.close().catch(() => undefined);
  }

  private async createTransport(integration: Integration): Promise<Transport> {
    const t = integration.transport;
    if (t.type === "stdio") {
      const resolved =
        t.secretEnv.length > 0
          ? await this.options.resolveSecretEnv(integration.id, t.secretEnv)
          : {};
      const secrets: Record<string, string> = {};
      for (const name of t.secretEnv) {
        const value = resolved[name];
        if (value === undefined) throw new Error(`missing secret ${name}`);
        secrets[name] = value;
      }
      const transport = new StdioClientTransport({
        command: t.command,
        args: [...t.args],
        env: stdioEnv(secrets),
        stderr: "pipe",
      });
      transport.stderr?.on("data", (chunk: Buffer) => {
        for (const line of chunk.toString("utf8").split(/\r?\n/)) {
          if (line.trim() !== "") this.log(`${integration.id} stderr: ${line}`);
        }
      });
      return transport;
    }
    if (t.type === "claude-code") {
      // Only Claude Code talks to these, with its own sign-in (ADR 18).
      throw new Error("this app is used through Claude Code; Cronbird does not connect to it");
    }
    const stored = await this.options.oauthStorage.load(integration.id);
    const client = await this.preRegisteredClient(integration);
    // Not signed in yet: say so, even where the server would list its tools anyway.
    if (client && !stored?.tokens) throw new NeedsAuthError();
    const provider = new StoredOAuthProvider({
      integrationId: integration.id,
      clientName: this.options.clientInfo.name,
      storage: this.options.oauthStorage,
      initial: stored,
      ...(client ? { client } : {}),
      ...(t.oauthClient?.scope ? { scope: t.oauthClient.scope } : {}),
    });
    return this.httpTransport(t.url, provider, await this.secretHeaders(integration));
  }

  /** The pre-registered OAuth client for an integration that has one (the user's or built in). */
  private async preRegisteredClient(
    integration: Integration,
  ): Promise<PreRegisteredClient | undefined> {
    const t = integration.transport;
    if (t.type !== "http" || !t.oauthClient) return undefined;
    const secret = (await this.options.oauthClientSecret?.(integration)) ?? null;
    return { client_id: t.oauthClient.clientId, ...(secret ? { client_secret: secret } : {}) };
  }

  /** Header values for an HTTP integration's secretHeaders (from the OS keychain). */
  private async secretHeaders(integration: Integration): Promise<Record<string, string>> {
    const t = integration.transport;
    if (t.type !== "http") return {};
    const dynamic = (await this.options.dynamicHeaders?.(integration)) ?? {};
    if (!t.secretHeaders?.length) return { ...dynamic };
    const resolved = await this.options.resolveSecretEnv(integration.id, t.secretHeaders);
    const headers: Record<string, string> = { ...dynamic };
    for (const name of t.secretHeaders) {
      const value = resolved[name];
      if (value === undefined || value === "") throw new Error(`missing secret header ${name}`);
      headers[name] = value;
    }
    return headers;
  }

  private httpTransport(
    url: string,
    provider: StoredOAuthProvider,
    headers: Record<string, string> = {},
  ): StreamableHTTPClientTransport {
    const origin = new URL(url).origin;
    return new StreamableHTTPClientTransport(new URL(url), {
      authProvider: provider,
      // Secret headers go only to the server itself, never to an OAuth or
      // metadata host on another origin that the SDK may also fetch from.
      ...(Object.keys(headers).length > 0
        ? {
            fetch: originLockedFetch(origin, headers),
          }
        : {}),
      // Do not keep retrying a dropped stream in the background.
      reconnectionOptions: {
        maxReconnectionDelay: 30_000,
        initialReconnectionDelay: 1_000,
        reconnectionDelayGrowFactor: 1.5,
        maxRetries: 0,
      },
    });
  }

  private newClient(): Client {
    return new Client(
      { name: this.options.clientInfo.name, version: this.options.clientInfo.version },
      { capabilities: {} },
    );
  }

  private log(line: string): void {
    this.options.log?.(line);
  }
}

/**
 * Wraps `transport.send` to remember which requests failed to send, keyed by
 * their params object. The SDK rejects the request with the same error either
 * way; only this tells "never delivered" apart from "delivered, answer lost".
 */
function trackSendErrors(transport: Transport): WeakMap<object, unknown> {
  const errors = new WeakMap<object, unknown>();
  const send = transport.send.bind(transport);
  transport.send = async (message, options) => {
    try {
      await send(message, options);
    } catch (error) {
      if ("method" in message && "id" in message && typeof message.params === "object") {
        errors.set(message.params, error);
      }
      throw error;
    }
  };
  return errors;
}

/**
 * A fetch that adds `headers` only to requests for `origin`. Redirects are
 * followed by hand and only within that origin, so a secret header never
 * travels to another host behind a redirect.
 */
export function originLockedFetch(
  origin: string,
  headers: Readonly<Record<string, string>>,
  base: typeof fetch = fetch,
): (input: string | URL, init?: RequestInit) => Promise<Response> {
  return async (input, init) => {
    let url = new URL(String(input));
    if (url.origin !== origin) return base(input, init);
    let request: RequestInit = { ...init };
    for (let hops = 0; ; hops++) {
      const merged = new Headers(request.headers);
      for (const [name, value] of Object.entries(headers)) merged.set(name, value);
      const response = await base(url, { ...request, headers: merged, redirect: "manual" });
      const location = response.headers.get("location");
      if (response.status < 300 || response.status > 399 || location === null) return response;
      const next = new URL(location, url);
      if (next.origin !== origin) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`${origin} redirected to another host; not following.`);
      }
      if (hops >= 5) throw new Error(`${origin} redirected too many times.`);
      await response.body?.cancel().catch(() => undefined);
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) && request.method === "POST")
      ) {
        const { body: _body, ...rest } = request;
        request = { ...rest, method: "GET" };
      }
      url = next;
    }
  };
}

/** Keeps only the known annotation fields with the right types. */
function pickAnnotations(raw: unknown): ToolAnnotations | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  const a = raw as Record<string, unknown>;
  const out: { -readonly [K in keyof ToolAnnotations]: ToolAnnotations[K] } = {};
  if (typeof a.title === "string" && a.title.trim() !== "")
    out.title = a.title.trim().slice(0, 120);
  for (const key of [
    "readOnlyHint",
    "destructiveHint",
    "idempotentHint",
    "openWorldHint",
  ] as const) {
    if (typeof a[key] === "boolean") out[key] = a[key];
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function signalOption(signal: AbortSignal | undefined): { signal?: AbortSignal } {
  return signal ? { signal } : {};
}
