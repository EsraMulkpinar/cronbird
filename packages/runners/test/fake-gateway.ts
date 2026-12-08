import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { GatewayEndpoint } from "@cronbird/core";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

export interface GatewayCall {
  readonly tool: string;
  readonly args: unknown;
}

export interface FakeGateway {
  readonly endpoint: GatewayEndpoint;
  readonly calls: GatewayCall[];
  /** Requests turned away for a missing or wrong bearer token. */
  readonly rejected: number;
  /** Requests with the right token. */
  readonly accepted: number;
  close(): Promise<void>;
}

export const READ_TOOL = "github_list_prs";

/**
 * A stand-in for the Cronbird gateway: Streamable HTTP MCP on 127.0.0.1 with a
 * bearer check, one read tool and `submit_items`.
 */
export async function startFakeGateway(): Promise<FakeGateway> {
  const token = randomBytes(24).toString("hex");
  const calls: GatewayCall[] = [];
  let rejected = 0;
  let accepted = 0;

  const newServer = () => {
    const server = new McpServer({ name: "cronbird", version: "0.0.0" });
    server.registerTool(
      READ_TOOL,
      {
        description: "Lists open pull requests of a repository.",
        inputSchema: { repo: z.string() },
      },
      async (args) => {
        calls.push({ tool: READ_TOOL, args });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify([{ number: 12, title: "Fix login", repo: args.repo }]),
            },
          ],
        };
      },
    );
    server.registerTool(
      "submit_items",
      {
        description: "Report what needs the user. Call exactly once.",
        inputSchema: {
          items: z.array(
            z.object({ subject: z.string(), title: z.string(), reason: z.string() }).passthrough(),
          ),
          note: z.string().optional(),
        },
      },
      async (args) => {
        calls.push({ tool: "submit_items", args });
        return { content: [{ type: "text", text: `Accepted ${args.items.length} item(s).` }] };
      },
    );
    return server;
  };

  const http: Server = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      rejected++;
      res.writeHead(401, { "Content-Type": "application/json" }).end('{"error":"unauthorized"}');
      return;
    }
    accepted++;
    // Stateless (no session id generator): a fresh server and transport per request.
    const server = newServer();
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res);
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address() as AddressInfo;

  return {
    endpoint: {
      url: `http://127.0.0.1:${port}/mcp`,
      token,
      serverName: "cronbird",
      toolNames: [READ_TOOL, "submit_items"],
    },
    calls,
    get rejected() {
      return rejected;
    },
    get accepted() {
      return accepted;
    },
    close: () =>
      new Promise<void>((resolve) => {
        http.closeAllConnections();
        http.close(() => resolve());
      }),
  };
}
