import { request } from "node:http";
import type { Integration, IntegrationTool, ToolClass } from "@cronbird/core";
import { classifyTool, hashTool } from "@cronbird/core";
import type { OAuthStorage, StoredOAuth } from "../src/oauth.js";

export function tool(name: string, cls: ToolClass, description = `${name} tool`): IntegrationTool {
  const discovered = {
    name,
    description,
    inputSchema: { type: "object", properties: { id: { type: "string" } } },
  };
  return classifyTool(
    { ...discovered, hash: hashTool(discovered), class: "blocked", reviewedHash: null },
    cls,
  );
}

export function integration(
  id: string,
  tools: readonly IntegrationTool[],
  transport: Integration["transport"] = { type: "stdio", command: "true", args: [], secretEnv: [] },
): Integration {
  return {
    id,
    name: id.charAt(0).toUpperCase() + id.slice(1),
    transport,
    tools,
    allowedLinkHosts: [],
    createdAt: "2026-01-01T00:00:00Z",
  };
}

export function memoryOAuthStorage(): OAuthStorage & { data: Map<string, StoredOAuth> } {
  const data = new Map<string, StoredOAuth>();
  return {
    data,
    load: async (id) => data.get(id) ?? null,
    save: async (id, value) => {
      data.set(id, value);
    },
    clear: async (id) => {
      data.delete(id);
    },
  };
}

export interface RawResponse {
  readonly status: number;
  readonly body: string;
}

/** A plain HTTP request, so tests control every header (Host, Origin, Authorization). */
export function rawRequest(
  port: number,
  options: { method?: string; path?: string; headers?: Record<string, string>; body?: string },
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method: options.method ?? "POST",
        path: options.path ?? "/mcp",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...options.headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

export const INITIALIZE = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1.0.0" },
  },
});
