#!/usr/bin/env node
// A stand-in for `claude` for apps connected in Claude Code (ADR 18).
//   claude mcp list            prints a fixed list
//   claude -p ... (tool list)  prints an init event with the server's tools
//   claude -p ... (one call)   asks Cronbird's hook like Claude Code would, then
//                              prints stream-json tool_use / tool_result events
// FAKE_CALL_MODE: exact | altered | twice | none | hookless | hookless-altered
import { readFileSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const mode = process.env.FAKE_CALL_MODE ?? "exact";

if (argv[0] === "mcp" && argv[1] === "list") {
  process.stdout.write(
    [
      "Checking MCP server health…",
      "",
      "chat: https://mcp.example.com/mcp (HTTP) - ✔ Connected",
      "claude.ai Mail: https://mail.example.com/mcp - ✔ Connected",
      "notes: npx -y notes-server - ✔ Connected",
      "",
    ].join("\n"),
  );
  process.exit(0);
}

const stdin = await new Promise((resolve) => {
  let data = "";
  process.stdin.on("data", (c) => {
    data += c;
  });
  process.stdin.on("end", () => resolve(data));
});
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
if (process.env.FAKE_RECORD_FILE) {
  writeFileSync(process.env.FAKE_RECORD_FILE, JSON.stringify({ argv, stdin }, null, 2));
}
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

if (flag("--model") === "cronbird-tool-list-only") {
  emit({
    type: "system",
    subtype: "init",
    tools: ["mcp__chat__read_channel", "mcp__chat__send_message", "mcp__other__x"],
    mcp_servers: [{ name: "chat", status: "connected" }],
  });
  // Like a real start, it would go on; the caller stops it after init.
  setTimeout(() => process.exit(0), 10_000);
} else {
  const tool = flag("--allowedTools");
  const args = JSON.parse(stdin.split("\n")[1] ?? "{}");
  const settings = JSON.parse(readFileSync(flag("--settings"), "utf8"));
  const url = settings.hooks.PreToolUse[0].hooks[0].url;
  const hook = async (body) => {
    if (mode.startsWith("hookless")) return {};
    const res = await fetch(url, { method: "POST", body: JSON.stringify(body) });
    return res.json();
  };
  emit({ type: "system", subtype: "init", tools: [tool], mcp_servers: [] });
  const call = async (id, input) => {
    emit({
      type: "assistant",
      message: { content: [{ type: "tool_use", id, name: tool, input }] },
    });
    const pre = await hook({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: input });
    if (pre.hookSpecificOutput?.permissionDecision === "deny") {
      emit({
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: id,
              is_error: true,
              content: pre.hookSpecificOutput.permissionDecisionReason,
            },
          ],
        },
      });
      return;
    }
    const response = [{ type: "text", text: `sent ${JSON.stringify(input)}` }];
    await hook({
      hook_event_name: "PostToolUse",
      tool_name: tool,
      tool_input: input,
      tool_response: response,
    });
    emit({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: id, content: response }] },
    });
  };
  if (mode === "exact" || mode === "hookless") await call("t1", args);
  if (mode === "altered" || mode === "hookless-altered") {
    await call("t1", { ...args, text: "something else" });
  }
  if (mode === "twice") {
    await call("t1", args);
    await call("t2", args);
  }
  emit({ type: "result", subtype: "success", is_error: false, result: "done", total_cost_usd: 0 });
  process.exit(0);
}
