#!/usr/bin/env node
// A small chat service as an MCP server over stdio, for end-to-end tests.
// read_thread returns a thread; post_reply appends a reply and records it in
// the file named by the first argument, so the test can check what was really sent.
import { appendFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const sentFile = process.argv[2];
const thread = {
  id: "T1",
  messages: [{ id: "m1", from: "Ada", text: "Can you look at the release notes?" }],
};
const server = new McpServer({ name: "e2e-chat", version: "1.0.0" });

server.registerTool(
  "read_thread",
  {
    description: "Read a chat thread.",
    inputSchema: { thread: z.string() },
    annotations: { readOnlyHint: true },
  },
  async ({ thread: id }) => ({
    content: [{ type: "text", text: JSON.stringify(id === thread.id ? thread : null) }],
  }),
);

server.registerTool(
  "post_reply",
  {
    description: "Post a reply in a thread.",
    inputSchema: { thread: z.string(), text: z.string() },
    annotations: { readOnlyHint: false },
  },
  async ({ thread: id, text }) => {
    if (sentFile) appendFileSync(sentFile, `${JSON.stringify({ id, text })}\n`);
    thread.messages.push({ id: `m${thread.messages.length + 1}`, from: "me", text });
    return { content: [{ type: "text", text: "posted" }] };
  },
);

await server.connect(new StdioServerTransport());
