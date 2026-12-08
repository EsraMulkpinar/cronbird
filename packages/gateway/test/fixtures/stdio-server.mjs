// A tiny MCP server over stdio for the UpstreamPool tests.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "fixture", version: "1.0.0" });
let calls = 0;

const text = (value) => ({ content: [{ type: "text", text: value }] });

server.registerTool(
  "env",
  { description: "Returns the environment the server was started with." },
  async () => text(JSON.stringify(process.env)),
);

server.registerTool(
  "echo",
  { description: "Echoes the message.", inputSchema: { message: z.string() } },
  async ({ message }) => {
    calls++;
    process.stderr.write(`echo called ${calls}\n`);
    return { ...text(`echo: ${message}`), structuredContent: { message, calls, pid: process.pid } };
  },
);

server.registerTool("fail", { description: "Always reports an error." }, async () => ({
  isError: true,
  content: [{ type: "text", text: "permission denied" }],
}));

server.registerTool("die", { description: "Exits without answering." }, async () => {
  process.exit(1);
});

server.registerTool("slow", { description: "Never answers in time." }, async () => {
  await new Promise((resolve) => setTimeout(resolve, 60_000));
  return text("late");
});

await server.connect(new StdioServerTransport());
