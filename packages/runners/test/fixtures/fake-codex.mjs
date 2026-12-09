#!/usr/bin/env node
// A stand-in for the `codex` CLI in tests. It records how it was started,
// then behaves like `codex exec --json ... -`: reads the gateway from the
// `-c mcp_servers.<name>={...}` override, takes the bearer token from the
// environment variable named by `bearer_token_env_var` (as the real CLI does),
// calls one tool and submit_items, and prints JSONL events.
//
// Controlled by environment variables the test shim sets:
//   FAKE_RECORD_FILE  where to write {argv, env, cwd, stdin}
//   FAKE_MODE         ok | auth | budget | hang | crash | leak
//   FAKE_VERSION      what --version prints
import { readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const argv = process.argv.slice(2);
const mode = process.env.FAKE_MODE ?? "ok";

if (argv.includes("--version")) {
  process.stdout.write(`codex-cli ${process.env.FAKE_VERSION ?? "0.174.0"}\n`);
  process.exit(0);
}

if (argv[0] === "login" && argv[1] === "status") {
  const ok = process.env.FAKE_LOGGED_IN !== "0";
  process.stderr.write(ok ? "Logged in using ChatGPT\n" : "Not logged in\n");
  process.exit(ok ? 0 : 1);
}

const stdin = argv.at(-1) === "-" ? readFileSync(0, "utf8") : "";
if (process.env.FAKE_RECORD_FILE) {
  writeFileSync(
    process.env.FAKE_RECORD_FILE,
    JSON.stringify({ argv, env: process.env, cwd: process.cwd(), stdin }, null, 2),
  );
}

const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
emit({ type: "thread.started", thread_id: "0199a000-0000-7000-8000-000000000000" });
emit({ type: "turn.started" });

if (mode === "crash") {
  process.stderr.write("thread 'main' panicked: something broke\n");
  process.exit(101);
}
if (mode === "hang") {
  process.on("SIGTERM", () => {});
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}
if (mode === "auth") {
  const msg =
    "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses";
  emit({ type: "error", message: msg });
  emit({ type: "turn.failed", error: { message: msg } });
  process.exit(1);
}
if (mode === "budget") {
  const msg = "You've hit your usage limit. Try again later.";
  emit({ type: "error", message: msg });
  emit({ type: "turn.failed", error: { message: msg } });
  process.exit(1);
}

// Text-only answer: no MCP server configured.
if (!argv.some((a) => a.startsWith("mcp_servers."))) {
  emit({
    type: "item.completed",
    item: {
      id: "item_0",
      type: "agent_message",
      text: process.env.FAKE_REPLY ?? '{"kind":"question","text":"When should it run?"}',
    },
  });
  emit({ type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5 } });
  process.exit(0);
}

// -c mcp_servers.<name>={url="...",bearer_token_env_var="...",enabled_tools=[...],...}
const override = argv.find((a) => a.startsWith("mcp_servers."));
const name = /^mcp_servers\.([^=]+)=/.exec(override)[1];
const str = (key) => JSON.parse(new RegExp(`${key}=("(?:[^"\\\\]|\\\\.)*")`).exec(override)[1]);
const url = str("url");
const tokenVar = str("bearer_token_env_var");
const enabled = JSON.parse(/enabled_tools=(\[[^\]]*\])/.exec(override)[1]);
const token = process.env[tokenVar];

const client = new Client({ name: "fake-codex", version: "0.0.0" });
await client.connect(
  new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }),
);
if (mode === "leak") {
  process.stdout.write(`debug: bearer ${token}\n`);
  process.stderr.write(`debug: bearer ${token}\n`);
}

let n = 0;
const callTool = async (tool, args) => {
  const id = `item_${n++}`;
  emit({
    type: "item.started",
    item: { id, type: "mcp_tool_call", server: name, tool, arguments: args, status: "in_progress" },
  });
  const result = await client.callTool({ name: tool, arguments: args });
  emit({
    type: "item.completed",
    item: {
      id,
      type: "mcp_tool_call",
      server: name,
      tool,
      arguments: args,
      result: { content: result.content },
      status: "completed",
    },
  });
};

const readTool = enabled.find((t) => t !== "submit_items");
if (readTool) await callTool(readTool, { repo: "acme/app" });
await callTool("submit_items", {
  items: [
    { subject: "github:acme/app#12", title: "Review PR 12", reason: "Waiting for your review" },
  ],
});
emit({
  type: "item.completed",
  item: { id: `item_${n++}`, type: "agent_message", text: "Submitted 1 item." },
});
emit({
  type: "turn.completed",
  usage: {
    input_tokens: 1200,
    cached_input_tokens: 800,
    output_tokens: 90,
    reasoning_output_tokens: 40,
  },
});
await client.close();
