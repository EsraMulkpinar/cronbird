#!/usr/bin/env node
// Stands in for the `claude` CLI in end-to-end tests: connects to the
// gateway from --mcp-config, reads thread T1 and submits one item with a
// reply action, like a well-behaved agent would.
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const argv = process.argv.slice(2);
if (argv.includes("--version")) {
  process.stdout.write("2.1.339 (Claude Code)\n");
  process.exit(0);
}
if (argv[0] === "auth") {
  process.stdout.write('{"loggedIn": true}\n');
  process.exit(0);
}
const flag = (name) => argv[argv.indexOf(name) + 1];
let prompt = "";
for await (const chunk of process.stdin) prompt += chunk;
const out = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

// A text-only call (the assistant, or picking read tools): no MCP config.
if (!argv.includes("--mcp-config")) {
  const reply = prompt.includes("Pick the few read tools")
    ? { tools: ["read_thread"] }
    : {
        kind: "create",
        name: "Chat mentions",
        summary: "Finds questions nobody answered.",
        cron: "0 9 * * 1-5",
        instructions: "Find unanswered questions in my chat threads.",
        readTools: [],
        needs: ["Chat"],
      };
  out({ type: "result", subtype: "success", is_error: false, result: JSON.stringify(reply) });
  process.exit(0);
}
const config = JSON.parse(readFileSync(flag("--mcp-config"), "utf8"));
const [, server] = Object.entries(config.mcpServers)[0];
const client = new Client({ name: "fake-claude", version: "0" });
await client.connect(
  new StreamableHTTPClientTransport(new URL(server.url), {
    requestInit: { headers: server.headers },
  }),
);
const { tools } = await client.listTools();
const read = tools.find((t) => t.name.endsWith("read_thread"));
await client.callTool({ name: read.name, arguments: { thread: "T1" } });
const result = await client.callTool({
  name: "submit_items",
  arguments: {
    items: [
      {
        subject: "chat:T1",
        title: "Ada asked about the release notes",
        reason: "Unanswered for 2 hours",
        body: "Ada: Can you look at the release notes?",
        facts: { last: "m1" },
        links: [{ label: "Thread", url: "https://chat.example.com/T1" }],
        actions: [
          {
            label: "Reply in thread",
            tool: "chat/post_reply",
            args: { thread: "T1", text: "Looking now." },
            editable: ["text"],
            precondition: { tool: read.name, args: { thread: "T1" } },
          },
        ],
      },
    ],
  },
});
out({ type: "system", subtype: "init", tools: [] });
out({
  type: "result",
  subtype: "success",
  is_error: Boolean(result.isError),
  result: result.content?.[0]?.text ?? "",
  total_cost_usd: 0.001,
  usage: { input_tokens: 1, output_tokens: 1 },
});
await client.close();
