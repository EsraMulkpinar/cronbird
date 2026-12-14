/**
 * Apps connected in Claude Code itself (docs/adr/0018-apps-connected-in-claude-code.md).
 * Cronbird keeps their name, endpoint and tool names; Claude Code keeps the
 * sign-in. The gateway's MCP pool never connects to them: listing tools and
 * approved calls go through the user's `claude` (packages/runners ClaudeCodeApps).
 */
import {
  type ClaudeCodeServer,
  type ClaudeCodeServerSpec,
  type DiscoveredTool,
  type Integration,
  nameAnnotations,
  type ToolArgs,
} from "@cronbird/core";
import type { ConnectionState } from "../shared/api.js";
import type { UpstreamLike } from "./app-core.js";

/** What the app needs from packages/runners ClaudeCodeApps. */
export interface ClaudeCodeAppsLike {
  listServers(): Promise<ClaudeCodeServer[]>;
  listTools(
    server: ClaudeCodeServerSpec,
  ): Promise<
    | { readonly ok: true; readonly tools: readonly string[]; readonly status: string }
    | { readonly ok: false; readonly error: string }
  >;
  callTool(request: {
    readonly server: ClaudeCodeServerSpec;
    readonly tool: string;
    readonly args: ToolArgs;
    readonly timeoutMs: number;
  }): Promise<
    | { readonly ok: true; readonly text: string; readonly response: unknown }
    | { readonly ok: false; readonly definite: boolean; readonly error: string }
  >;
}

/** The server a Claude Code integration stands for, or null for any other integration. */
export function serverSpecOf(integration: Integration): ClaudeCodeServerSpec | null {
  const t = integration.transport;
  return t.type === "claude-code" ? { name: t.server, kind: t.kind, url: t.url } : null;
}

/** Tool names as Cronbird records them: no description or schema, the class from the name. */
export function discoveredFromNames(names: readonly string[]): DiscoveredTool[] {
  return names.map((name) => ({
    name,
    description: "",
    inputSchema: null,
    annotations: nameAnnotations(name),
  }));
}

/**
 * The upstream the app uses: Claude Code integrations are listed through
 * Claude Code and never connected to; every other integration goes to `inner`.
 */
export function withClaudeCode(inner: UpstreamLike, apps: ClaudeCodeAppsLike): UpstreamLike {
  const states = new Map<string, ConnectionState>();
  return {
    async listTools(integration) {
      const spec = serverSpecOf(integration);
      if (!spec) return inner.listTools(integration);
      const result = await apps.listTools(spec);
      if (!result.ok) {
        states.set(integration.id, { state: "error", error: result.error });
        throw new Error(result.error);
      }
      if (result.status === "needs-auth") {
        states.set(integration.id, { state: "needs-auth" });
        throw new Error("Claude Code needs a new sign-in for this app.");
      }
      if (result.status !== "connected") {
        const error = `Claude Code could not connect to it (${result.status}).`;
        states.set(integration.id, { state: "error", error });
        throw new Error(error);
      }
      states.set(integration.id, { state: "connected", toolCount: result.tools.length });
      return discoveredFromNames(result.tools);
    },
    async authorize(integration, signal) {
      if (!serverSpecOf(integration)) return inner.authorize(integration, signal);
      throw new Error("Sign in to this app in Claude Code: run `claude` in a terminal, then /mcp.");
    },
    status(integrationId) {
      return states.get(integrationId) ?? inner.status(integrationId);
    },
    async disconnect(integrationId) {
      states.delete(integrationId);
      await inner.disconnect(integrationId);
    },
  };
}
