#!/usr/bin/env node
// A stand-in for the `claude` CLI in tests. It records how it was started,
// then behaves like `claude -p --output-format stream-json --verbose`:
// connects to the MCP server from --mcp-config, calls one tool and
// submit_items, and prints stream-json events.
//
// Controlled by environment variables the test shim sets:
//   FAKE_RECORD_FILE  where to write {argv, env, cwd, stdin}
//   FAKE_MODE         ok | auth | budget | hang | crash | leak | no-submit
//   FAKE_VERSION      what --version prints
//   FAKE_CHILD_PID_FILE  in hang mode, where to write a grandchild's pid
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const argv = process.argv.slice(2);
const mode = process.env.FAKE_MODE ?? "ok";

if (argv.includes("--version")) {
  process.stdout.write(`${process.env.FAKE_VERSION ?? "2.1.339"} (Claude Code)\n`);
  process.exit(0);
}

if (argv[0] === "auth" && argv[1] === "status") {
  process.stdout.write(
    `${JSON.stringify({ loggedIn: process.env.FAKE_LOGGED_IN !== "0" }, null, 2)}\n`,
  );
  process.exit(process.env.FAKE_LOGGED_IN === "0" ? 1 : 0);
}

const stdin = await readStdin();
if (process.env.FAKE_RECORD_FILE) {
  writeFileSync(
    process.env.FAKE_RECORD_FILE,
    JSON.stringify({ argv, env: process.env, cwd: process.cwd(), stdin }, null, 2),
  );
}

// Text-only answer (`-p --output-format json`): one result object.
if (argv[argv.indexOf("--output-format") + 1] === "json") {
  const reply = process.env.FAKE_REPLY ?? '{"kind":"question","text":"When should it run?"}';
  const failed = mode === "auth";
  process.stdout.write(
    `${JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: failed,
      result: failed ? "Invalid API key · Please run /login" : reply,
      total_cost_usd: 0.002,
      usage: { input_tokens: 10, output_tokens: 5 },
    })}\n`,
  );
  process.exit(failed ? 1 : 0);
}

const session = "00000000-0000-4000-8000-000000000000";
const emit = (event) =>
  process.stdout.write(`${JSON.stringify({ ...event, session_id: session })}\n`);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

const allowed = (flag("--allowedTools") ?? "").split(",").filter(Boolean);
emit({
  type: "system",
  subtype: "init",
  cwd: process.cwd(),
  tools: allowed,
  mcp_servers: [{ name: "cronbird", status: "connected" }],
  model: flag("--model") ?? "claude-fake-1",
  permissionMode: flag("--permission-mode"),
  claude_code_version: process.env.FAKE_VERSION ?? "2.1.339",
});

if (mode === "crash") {
  process.stderr.write("Error: something broke inside the CLI\n");
  process.exit(3);
}

if (mode === "hang") {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  if (process.env.FAKE_CHILD_PID_FILE)
    writeFileSync(process.env.FAKE_CHILD_PID_FILE, String(child.pid));
  process.on("SIGTERM", () => {}); // Ignore the polite signal; only SIGKILL works.
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}

if (mode === "auth") {
  emit({
    type: "assistant",
    message: {
      model: "<synthetic>",
      role: "assistant",
      content: [{ type: "text", text: "Invalid API key · Please run /login" }],
    },
    error: "authentication_failed",
  });
  emit({
    type: "result",
    subtype: "success",
    is_error: true,
    result: "Invalid API key · Please run /login",
    api_error_status: 401,
    api_error_type: "authentication_error",
    total_cost_usd: 0,
    usage: { input_tokens: 0, output_tokens: 0 },
  });
  process.exit(1);
}

// Connect to the gateway exactly as the real CLI would: from the config file.
const config = JSON.parse(readFileSync(flag("--mcp-config"), "utf8"));
const [serverName, server] = Object.entries(config.mcpServers)[0];
const prefix = `mcp__${serverName}__`;
const client = new Client({ name: "fake-claude", version: "0.0.0" });
await client.connect(
  new StreamableHTTPClientTransport(new URL(server.url), {
    requestInit: { headers: server.headers ?? {} },
  }),
);

if (mode === "leak") {
  // A CLI that prints the secret it was given, to test redaction.
  const header = server.headers.Authorization;
  process.stdout.write(`debug: using ${header}\n`);
  process.stderr.write(`debug: header ${header}\n`);
}

const readTool = allowed.map((t) => t.slice(prefix.length)).find((t) => t !== "submit_items");
let toolId = 0;
const callTool = async (name, args) => {
  const id = `toolu_${++toolId}`;
  emit({
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "tool_use", id, name: prefix + name, input: args }],
    },
  });
  const result = await client.callTool({ name, arguments: args });
  emit({
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: id,
          content: result.content?.[0]?.text ?? "",
          is_error: result.isError ?? false,
        },
      ],
    },
  });
};

if (readTool) await callTool(readTool, { repo: "acme/app" });

if (mode === "budget") {
  emit({
    type: "result",
    subtype: "error_max_budget_usd",
    is_error: true,
    errors: [`Reached maximum budget ($${flag("--max-budget-usd")})`],
    total_cost_usd: 0.51,
    usage: {
      input_tokens: 1000,
      output_tokens: 200,
      cache_read_input_tokens: 500,
      cache_creation_input_tokens: 0,
    },
  });
  await client.close();
  process.exit(1);
}

if (mode !== "no-submit") {
  await callTool("submit_items", {
    items: [
      { subject: "github:acme/app#12", title: "Review PR 12", reason: "Waiting for your review" },
    ],
  });
}
emit({
  type: "assistant",
  message: { role: "assistant", content: [{ type: "text", text: "Submitted 1 item." }] },
});
emit({
  type: "result",
  subtype: "success",
  is_error: false,
  result: "Submitted 1 item.",
  num_turns: 3,
  total_cost_usd: 0.0123,
  usage: {
    input_tokens: 10,
    cache_creation_input_tokens: 100,
    cache_read_input_tokens: 1000,
    output_tokens: 50,
  },
});
await client.close();

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => {
      data += c;
    });
    process.stdin.on("end", () => resolve(data));
  });
}
