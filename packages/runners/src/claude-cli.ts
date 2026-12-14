import { tmpdir } from "node:os";
import type {
  ClaudeCodeServerSpec,
  CompleteRequest,
  CompleteResult,
  ProviderStatus,
  Runner,
  RunnerResult,
  RunRequest,
  RunUsage,
  StreamToolResult,
  StreamToolUse,
} from "@cronbird/core";
import { type HookPolicy, startHookGate } from "./claude-hooks.js";
import {
  type CliInfo,
  completeFailure,
  detectCli,
  exitDescription,
  invalidRequest,
  locate,
  processFailure,
  validateModel,
  validateRequest,
  withEmptyDir,
} from "./cli-common.js";
import type { RunnerDeps } from "./deps.js";
import { buildChildEnv } from "./env.js";
import { writePrivateFile } from "./files.js";
import { clip, lastLine, parseJsonObject } from "./format.js";
import { runProcess } from "./process.js";
import { SUPPORTED_VERSIONS } from "./versions.js";

const INFO = {
  name: "claude",
  displayName: "Claude Code",
  range: SUPPORTED_VERSIONS["claude-cli"],
  installHint:
    "Install Claude Code (https://code.claude.com) and sign in by running `claude` once in a terminal.",
  signIn: {
    args: ["auth", "status"],
    parse: (stdout: string) => {
      try {
        const v = (JSON.parse(stdout) as { loggedIn?: unknown }).loggedIn;
        return typeof v === "boolean" ? v : null;
      } catch {
        return null;
      }
    },
    hint: "Claude Code is not signed in. Run `claude` once in a terminal and sign in.",
  },
} as const satisfies CliInfo;

export const CLAUDE_MCP_CONFIG_FILE = "cronbird-mcp.json";
export const CLAUDE_HOOK_SETTINGS_FILE = "cronbird-hooks.json";

/**
 * The hook policy of a scheduled run: gateway tools pass (the gateway checks
 * them), the Claude Code apps' allowed read tools pass up to the run's limit,
 * anything else is denied. Each read is reported with its answer, so an
 * action's precondition can point at it.
 */
export function runPolicy(request: RunRequest): HookPolicy {
  const spec = request.claudeCode;
  const reads = new Set(spec?.readTools ?? []);
  const gatewayPrefix = `mcp__${request.gateway.serverName}__`;
  let calls = 0;
  return {
    preToolUse(name) {
      if (name.startsWith(gatewayPrefix)) return null;
      if (!reads.has(name)) return `${name} is not allowed in this run.`;
      if (calls >= (spec?.maxCalls ?? 0)) return "This run reached its limit of tool calls.";
      calls++;
      return null;
    },
    postToolUse(name, input, response) {
      if (reads.has(name)) spec?.onCall({ tool: name, args: input, ok: true, response });
    },
    postToolUseFailure(name, input, error) {
      if (reads.has(name)) spec?.onCall({ tool: name, args: input, ok: false, error });
    },
  };
}

/** Claude Code exposes MCP tools to the model as `mcp__<server>__<tool>`. */
export function claudeToolName(serverName: string, tool: string): string {
  return `mcp__${serverName}__${tool}`;
}

/**
 * The `--mcp-config` file: the gateway, with the run's bearer token, and the
 * remote servers connected in Claude Code that the run reads (name, type and
 * URL only: Claude Code finds its own sign-in for them; ADR 18).
 */
export function claudeMcpConfig(request: RunRequest): string {
  const servers: Record<string, unknown> = {};
  for (const s of request.claudeCode?.servers ?? []) {
    if (s.kind !== "claudeai") servers[s.name] = { type: s.kind, url: s.url };
  }
  servers[request.gateway.serverName] = {
    type: "http",
    url: request.gateway.url,
    headers: { Authorization: `Bearer ${request.gateway.token}` },
  };
  return `${JSON.stringify({ mcpServers: servers }, null, 2)}\n`;
}

/** The `--mcp-config` file of servers connected in Claude Code (no gateway). */
export function claudeCodeMcpConfig(servers: readonly ClaudeCodeServerSpec[]): string {
  const mcpServers: Record<string, unknown> = {};
  for (const s of servers) {
    if (s.kind !== "claudeai") mcpServers[s.name] = { type: s.kind, url: s.url };
  }
  return `${JSON.stringify({ mcpServers }, null, 2)}\n`;
}

/**
 * `--strict-mcp-config` loads only the `--mcp-config` servers. claude.ai
 * connectors cannot be named there, so a run that reads one leaves it out:
 * then Claude Code also loads the user's claude.ai connectors (user, project
 * and plugin servers stay off with `--setting-sources ""`), and the allowlist
 * and Cronbird's hook still deny every tool not allowed.
 */
export function needsClaudeAiConnectors(servers: readonly ClaudeCodeServerSpec[] | undefined) {
  return (servers ?? []).some((s) => s.kind === "claudeai");
}

/**
 * The command line of a run. The prompt goes to stdin and the token stays in
 * the 0600 config file, so neither shows up in a process list.
 */
export function buildClaudeArgs(
  request: RunRequest,
  mcpConfigPath: string,
  hookSettingsPath?: string,
): string[] {
  const allowed = [
    ...request.gateway.toolNames.map((t) => claudeToolName(request.gateway.serverName, t)),
    ...(request.claudeCode?.readTools ?? []),
  ];
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    // Only the gateway (and the Claude Code apps the run reads); the user's
    // other MCP servers (user, project, plugin) are not loaded.
    ...(needsClaudeAiConnectors(request.claudeCode?.servers) ? [] : ["--strict-mcp-config"]),
    "--mcp-config",
    mcpConfigPath,
    // No built-in tools at all: no shell, file, web or agent tools.
    "--tools",
    "",
    // One value, comma separated (several values stop the launch since 2.1.333).
    "--allowedTools",
    allowed.join(","),
    // Anything not allowed above is denied, and nobody is asked.
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    // No user, project or local settings files: no hooks, permission rules,
    // env, enabled plugins, and no project CLAUDE.md (checked with 2.1.339).
    // Not --bare: it turns off OAuth/keychain, i.e. the user's own sign-in.
    // Not --safe-mode: in 2.1.339 it also drops the --mcp-config server.
    "--setting-sources",
    "",
    // Removes code-running tools and WebFetch even if a future version adds
    // one to the default set, and confines file tools to the (empty) work dir.
    "--restricted",
    // No skills or slash commands.
    "--disable-slash-commands",
    "--no-session-persistence",
    "--max-budget-usd",
    formatBudget(request.maxBudgetUsd),
  ];
  // Cronbird's hook: checks every call to a Claude Code app (ADR 18).
  if (hookSettingsPath) args.push("--settings", hookSettingsPath);
  if (request.model) args.push("--model", request.model);
  return args;
}

/** Spending cap of one chat-draft answer. */
export const COMPLETE_BUDGET_USD = 0.5;

/**
 * The command line of a text-only answer: no MCP server at all
 * (`--strict-mcp-config` without `--mcp-config`), no built-in tools, no
 * settings, skills or session file. One JSON result on stdout.
 */
export function buildClaudeCompleteArgs(request: CompleteRequest): string[] {
  const args = [
    "-p",
    "--output-format",
    "json",
    "--strict-mcp-config",
    "--tools",
    "",
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    "--setting-sources",
    "",
    "--restricted",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--system-prompt",
    request.system,
    "--max-budget-usd",
    formatBudget(COMPLETE_BUDGET_USD),
  ];
  if (request.model) args.push("--model", request.model);
  return args;
}

function formatBudget(usd: number): string {
  const value = Number.isFinite(usd) && usd > 0 ? usd : 0.01;
  return String(Math.round(value * 10_000) / 10_000);
}

/** The environment of every `claude` process Cronbird starts. */
export function claudeEnv(deps: RunnerDeps, executable?: string): NodeJS.ProcessEnv {
  return buildChildEnv(deps.env, {
    // Whatever the user exported for their own Claude Code setup (API key
    // users, Bedrock/Vertex, a custom config dir). Passed on, never read.
    prefixes: ["ANTHROPIC_", "CLAUDE_CODE_", "AWS_", "CLOUD_ML_", "VERTEX_"],
    names: ["CLAUDE_CONFIG_DIR", "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_CLOUD_PROJECT"],
    // Set when Cronbird itself was started from inside Claude Code.
    drop: ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT"],
    // A scheduled run should not update the CLI under the user's feet, and
    // should not send the CLI's own telemetry or error reports either: Cronbird
    // collects nothing and does not let a run phone home for it.
    // MCP_CONNECTION_NONBLOCKING=0: connect every MCP server before the first
    // turn. Otherwise claude.ai connectors may still be connecting when the
    // model starts (or when `init` lists the tools), and their tools are missing.
    set: {
      DISABLE_AUTOUPDATER: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      MCP_CONNECTION_NONBLOCKING: "0",
    },
    ...(executable ? { executable } : {}),
  });
}

/** Runs the user's own `claude` CLI, signed in with their own account. */
export class ClaudeCliRunner implements Runner {
  readonly kind = "claude-cli" as const;

  constructor(private readonly deps: RunnerDeps) {}

  private env(executable?: string): NodeJS.ProcessEnv {
    return claudeEnv(this.deps, executable);
  }

  detect(): Promise<ProviderStatus> {
    return detectCli(this.deps, INFO, this.env(), tmpdir());
  }

  async run(request: RunRequest): Promise<RunnerResult> {
    const invalid = validateRequest(request, { claudeCode: true });
    if (invalid) return invalidRequest(invalid);
    const executable = await locate(this.deps, INFO.name);
    if (!executable) return invalidRequest(INFO.installHint);

    const configPath = await writePrivateFile(
      request.workDir,
      CLAUDE_MCP_CONFIG_FILE,
      claudeMcpConfig(request),
    );
    const gate = request.claudeCode ? await startHookGate(runPolicy(request)) : null;
    try {
      const settingsPath = gate
        ? await writePrivateFile(request.workDir, CLAUDE_HOOK_SETTINGS_FILE, gate.settings)
        : undefined;
      return await this.#run(request, executable, configPath, settingsPath);
    } finally {
      await gate?.close();
    }
  }

  async #run(
    request: RunRequest,
    executable: string,
    configPath: string,
    settingsPath: string | undefined,
  ): Promise<RunnerResult> {
    const parser = new ClaudeStreamParser();
    const proc = await runProcess({
      command: executable,
      args: buildClaudeArgs(request, configPath, settingsPath),
      cwd: request.workDir,
      env: this.env(executable),
      stdin: request.prompt,
      timeoutMs: request.timeoutMs,
      signal: request.signal,
      secrets: [request.gateway.token],
      onStdoutLine: (line) => parser.push(line),
      formatStdoutLine: (line) => parser.describe(line),
      ...(request.onLog ? { onLog: request.onLog } : {}),
    });

    const usage = parser.usage();
    const failure = processFailure(proc, "claude", usage);
    if (failure) return failure;
    return claudeOutcome(parser, proc.exitCode, exitDescription(proc), proc.stderr, proc.logTail);
  }

  async complete(request: CompleteRequest): Promise<CompleteResult> {
    const invalid = validateModel(request.model);
    if (invalid) return { ok: false, reason: "error", error: invalid };
    const executable = await locate(this.deps, INFO.name);
    if (!executable) return { ok: false, reason: "error", error: INFO.installHint };
    return withEmptyDir(async (dir) => {
      const parser = new ClaudeStreamParser();
      const proc = await runProcess({
        command: executable,
        args: buildClaudeCompleteArgs(request),
        cwd: dir,
        env: this.env(executable),
        stdin: request.prompt,
        timeoutMs: request.timeoutMs,
        signal: request.signal,
        secrets: [],
        onStdoutLine: (line) => parser.push(line),
        formatStdoutLine: () => null,
      });
      const failure = processFailure(proc, "claude", undefined);
      if (failure) return completeFailure(failure);
      const outcome = claudeOutcome(parser, proc.exitCode, exitDescription(proc), proc.stderr, "");
      if (!outcome.ok) return completeFailure(outcome);
      const usage = parser.usage();
      return { ok: true, text: parser.result?.result ?? "", ...(usage ? { usage } : {}) };
    });
  }
}

interface ClaudeResultEvent {
  readonly type: "result";
  readonly subtype?: string;
  readonly is_error?: boolean;
  readonly result?: string;
  readonly errors?: readonly string[];
  readonly total_cost_usd?: number;
  readonly api_error_status?: number;
  readonly api_error_type?: string;
  readonly usage?: {
    readonly input_tokens?: number;
    readonly output_tokens?: number;
    readonly cache_creation_input_tokens?: number;
    readonly cache_read_input_tokens?: number;
  };
}

const AUTH_TEXT =
  /not logged in|please run \/login|invalid api key|authentication|oauth token|unauthori[sz]ed|credentials? (?:has )?expired/i;

/** Reads the `--output-format stream-json` events of a run. */
export class ClaudeStreamParser {
  result: ClaudeResultEvent | null = null;
  /** `error` of an assistant message, e.g. "authentication_failed". */
  assistantError: string | null = null;
  toolCalls: string[] = [];
  /** Every tool call in the stream, with its input. */
  toolUses: StreamToolUse[] = [];
  toolResults: StreamToolResult[] = [];
  /** The `init` event's tool names and MCP server states. */
  init: { tools: readonly unknown[]; servers: readonly unknown[] } | null = null;

  push(line: string): void {
    const event = parseJsonObject(line);
    if (!event) return;
    if (event.type === "result") this.result = event as unknown as ClaudeResultEvent;
    if (event.type === "system" && event.subtype === "init") {
      this.init = {
        tools: Array.isArray(event.tools) ? event.tools : [],
        servers: Array.isArray(event.mcp_servers) ? event.mcp_servers : [],
      };
    }
    if (event.type === "assistant") {
      if (typeof event.error === "string") this.assistantError = event.error;
      for (const block of contentBlocks(event)) {
        if (block.type === "tool_use" && typeof block.name === "string") {
          this.toolCalls.push(block.name);
          this.toolUses.push({
            id: typeof block.id === "string" ? block.id : "",
            name: block.name,
            input: block.input,
          });
        }
      }
    }
    if (event.type === "user") {
      for (const block of contentBlocks(event)) {
        if (block.type === "tool_result" && typeof block.tool_use_id === "string") {
          this.toolResults.push({
            toolUseId: block.tool_use_id,
            isError: block.is_error === true,
            text: toolResultText(block.content),
          });
        }
      }
    }
  }

  /** A short line for the run log; null for events not worth showing. */
  describe(line: string): string | null {
    const event = parseJsonObject(line);
    if (!event) return line;
    switch (event.type) {
      case "system":
        if (event.subtype === "init") {
          const tools = Array.isArray(event.tools) ? event.tools.join(", ") : "";
          const version =
            typeof event.claude_code_version === "string" ? ` ${event.claude_code_version}` : "";
          const model =
            typeof event.model === "string" && event.model ? `, model ${event.model}` : "";
          return `claude${version} started${model}${tools ? `, tools: ${tools}` : ""}`;
        }
        return null;
      case "assistant": {
        const parts: string[] = [];
        for (const block of contentBlocks(event)) {
          if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
            parts.push(`assistant: ${clip(block.text, 500)}`);
          } else if (block.type === "tool_use") {
            parts.push(
              `tool call: ${String(block.name)} ${clip(JSON.stringify(block.input ?? {}), 300)}`,
            );
          }
        }
        return parts.length > 0 ? parts.join("\n") : null;
      }
      case "user": {
        const parts: string[] = [];
        for (const block of contentBlocks(event)) {
          if (block.type === "tool_result") {
            const text = toolResultText(block.content);
            parts.push(`tool result${block.is_error ? " (error)" : ""}: ${clip(text, 300)}`);
          }
        }
        return parts.length > 0 ? parts.join("\n") : null;
      }
      case "result": {
        const cost =
          typeof event.total_cost_usd === "number"
            ? ` cost $${event.total_cost_usd.toFixed(4)}`
            : "";
        const text = typeof event.result === "string" ? ` ${clip(event.result, 500)}` : "";
        return `result: ${String(event.subtype ?? "")}${event.is_error ? " (error)" : ""}${cost}${text}`;
      }
      default:
        return null;
    }
  }

  usage(): RunUsage | undefined {
    const r = this.result;
    if (!r) return undefined;
    const u = r.usage;
    const input =
      u?.input_tokens !== undefined
        ? (u.input_tokens ?? 0) +
          (u.cache_creation_input_tokens ?? 0) +
          (u.cache_read_input_tokens ?? 0)
        : undefined;
    return {
      ...(typeof r.total_cost_usd === "number" ? { costUsd: r.total_cost_usd } : {}),
      ...(input !== undefined ? { inputTokens: input } : {}),
      ...(typeof u?.output_tokens === "number" ? { outputTokens: u.output_tokens } : {}),
    };
  }
}

export function claudeOutcome(
  parser: ClaudeStreamParser,
  exitCode: number | null,
  exit: string,
  stderr: string,
  logTail: string,
): RunnerResult {
  const r = parser.result;
  const usage = parser.usage();
  const extra = usage ? { usage } : {};
  if (r && !r.is_error && exitCode === 0) return { ok: true, logTail, ...extra };

  const message = r
    ? [r.result, ...(r.errors ?? [])]
        .filter((s): s is string => typeof s === "string" && s.length > 0)
        .join("; ")
    : lastLine(stderr);
  if (r?.subtype === "error_max_budget_usd") {
    return {
      ok: false,
      reason: "budget",
      error: message || "The run reached its budget.",
      logTail,
      ...extra,
    };
  }
  const auth =
    r?.api_error_status === 401 ||
    r?.api_error_status === 403 ||
    r?.api_error_type === "authentication_error" ||
    parser.assistantError === "authentication_failed" ||
    AUTH_TEXT.test(message);
  if (auth) {
    return {
      ok: false,
      reason: "auth",
      error: `Claude Code is not signed in or its sign-in expired (${message || exit}). Run \`claude\` in a terminal and sign in.`,
      logTail,
      ...extra,
    };
  }
  if (r) {
    return {
      ok: false,
      reason: "error",
      error: message || `Claude Code reported ${r.subtype ?? "an error"}.`,
      logTail,
      ...extra,
    };
  }
  return {
    ok: false,
    reason: "exit",
    error: `Claude Code stopped without a result (${exit})${message ? `: ${message}` : "."}`,
    logTail,
    ...extra,
  };
}

type Json = Record<string, unknown>;

function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c: Json) =>
        c?.type === "text" && typeof c.text === "string" ? c.text : JSON.stringify(c),
      )
      .join(" ");
  }
  return JSON.stringify(content ?? "");
}

function contentBlocks(event: Json): Json[] {
  const message = event.message as Json | undefined;
  const content = message?.content;
  return Array.isArray(content)
    ? (content.filter((b) => b && typeof b === "object") as Json[])
    : [];
}
