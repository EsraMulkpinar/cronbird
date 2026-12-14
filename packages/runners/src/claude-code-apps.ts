import {
  type ClaudeCodeServer,
  type ClaudeCodeServerSpec,
  checkApprovedCall,
  claudeCodeToolName,
  parseClaudeMcpList,
  responseText,
  sameToolCall,
  serverKey,
  type ToolArgs,
  toolsOfServer,
} from "@cronbird/core";
import {
  CLAUDE_HOOK_SETTINGS_FILE,
  CLAUDE_MCP_CONFIG_FILE,
  ClaudeStreamParser,
  claudeCodeMcpConfig,
  claudeEnv,
  claudeOutcome,
  needsClaudeAiConnectors,
} from "./claude-cli.js";
import { startHookGate } from "./claude-hooks.js";
import { validateClaudeCodeSpec, withEmptyDir } from "./cli-common.js";
import type { RunnerDeps } from "./deps.js";
import { writePrivateFile } from "./files.js";
import { findExecutable } from "./find-executable.js";
import { runProcess } from "./process.js";

/**
 * Apps the user connected in Claude Code itself (ADR 18): list them, list a
 * server's tools, and make one approved call. Every step runs the user's own
 * `claude`; Cronbird never reads Claude Code's credentials or configuration
 * files, only what `claude mcp list` prints and the stream of a run.
 */

/** No model has this name, so the tool-listing start makes no model call (cost 0). */
export const TOOL_LIST_MODEL = "cronbird-tool-list-only";
export const LIST_TIMEOUT_MS = 45_000;
/** Spending cap of one approved call or precondition read. */
export const CALL_BUDGET_USD = 0.25;

const CALL_SYSTEM_PROMPT =
  "You make exactly one tool call that the user already approved in Cronbird, with exactly " +
  "the arguments given, and nothing else. You never choose, change or add arguments, and " +
  "you never call any other tool. If the call is refused or fails, do not try again.";

export type ClaudeCodeToolList =
  | {
      readonly ok: true;
      readonly tools: readonly string[];
      /** The server's state in the run's `init` event, e.g. "connected", "failed", "needs-auth". */
      readonly status: string;
    }
  | { readonly ok: false; readonly error: string };

export type ClaudeCodeCallOutcome =
  | { readonly ok: true; readonly text: string; readonly response: unknown }
  | { readonly ok: false; readonly definite: boolean; readonly error: string };

export interface ClaudeCodeCallRequest {
  readonly server: ClaudeCodeServerSpec;
  readonly tool: string;
  readonly args: ToolArgs;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

/** The arguments of the start that only lists a server's tools. */
export function buildToolListArgs(server: ClaudeCodeServerSpec, mcpConfigPath: string): string[] {
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    ...mcpServerArgs([server], mcpConfigPath),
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
    "--max-budget-usd",
    "0.01",
    "--model",
    TOOL_LIST_MODEL,
  ];
}

/**
 * The arguments of one approved call: only `fullName` is allowed, Cronbird's
 * hook denies any other call and any other arguments, and nothing else of the
 * user's setup (settings, hooks, plugins, other servers) is loaded.
 */
export function buildCallArgs(
  server: ClaudeCodeServerSpec,
  fullName: string,
  mcpConfigPath: string,
  hookSettingsPath: string,
): string[] {
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    ...mcpServerArgs([server], mcpConfigPath),
    "--tools",
    "",
    "--allowedTools",
    fullName,
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    "--setting-sources",
    "",
    "--restricted",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--settings",
    hookSettingsPath,
    "--system-prompt",
    CALL_SYSTEM_PROMPT,
    "--max-budget-usd",
    String(CALL_BUDGET_USD),
  ];
}

/** The prompt of one approved call. */
export function callPrompt(fullName: string, args: ToolArgs): string {
  return `Call the tool ${fullName} once, with exactly these arguments (JSON):
${JSON.stringify(args)}
Do not change, add or leave out anything. Do not call any other tool. Then reply "done".`;
}

function mcpServerArgs(servers: readonly ClaudeCodeServerSpec[], path: string): string[] {
  // claude.ai connectors come from the account and cannot be named in a config file.
  return needsClaudeAiConnectors(servers) ? [] : ["--strict-mcp-config", "--mcp-config", path];
}

export class ClaudeCodeApps {
  constructor(private readonly deps: RunnerDeps) {}

  private locate(): Promise<string | null> {
    return this.deps.findExecutable
      ? this.deps.findExecutable("claude")
      : findExecutable("claude", this.deps.env);
  }

  /** `claude mcp list`: names, endpoints and states. Never a model call. */
  async listServers(signal?: AbortSignal): Promise<ClaudeCodeServer[]> {
    const executable = await this.locate();
    if (!executable) throw new Error("Claude Code is not installed.");
    return withEmptyDir(async (dir) => {
      let out = "";
      const proc = await runProcess({
        command: executable,
        args: ["mcp", "list"],
        cwd: dir,
        env: claudeEnv(this.deps, executable),
        timeoutMs: LIST_TIMEOUT_MS,
        ...(signal ? { signal } : {}),
        secrets: [],
        onStdoutLine: (line) => {
          if (out.length < 256 * 1024) out += `${line}\n`;
        },
        formatStdoutLine: () => null,
      });
      if (proc.spawnError) throw new Error(`Could not start claude: ${proc.spawnError.message}`);
      if (proc.timedOut) throw new Error("`claude mcp list` took too long.");
      if (proc.exitCode !== 0) {
        throw new Error(`\`claude mcp list\` failed (exit code ${proc.exitCode}).`);
      }
      return parseClaudeMcpList(out);
    });
  }

  /**
   * A server's tool names, from the `init` event of a start whose model does
   * not exist: Claude Code connects the server, reports its tools, and stops
   * before any model call. The process is ended as soon as `init` arrives.
   */
  async listTools(server: ClaudeCodeServerSpec, signal?: AbortSignal): Promise<ClaudeCodeToolList> {
    const invalid = validateClaudeCodeSpec(
      { servers: [server], readTools: [], maxCalls: 0, onCall: () => undefined },
      "cronbird",
    );
    if (invalid) return { ok: false, error: invalid };
    const executable = await this.locate();
    if (!executable) return { ok: false, error: "Claude Code is not installed." };
    return withEmptyDir(async (dir) => {
      const config = await writePrivateFile(
        dir,
        CLAUDE_MCP_CONFIG_FILE,
        claudeCodeMcpConfig([server]),
      );
      const parser = new ClaudeStreamParser();
      const stop = new AbortController();
      const onAbort = () => stop.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        await runProcess({
          command: executable,
          args: buildToolListArgs(server, config),
          cwd: dir,
          env: claudeEnv(this.deps, executable),
          stdin: "List your tools.",
          timeoutMs: LIST_TIMEOUT_MS,
          signal: stop.signal,
          secrets: [],
          onStdoutLine: (line) => {
            parser.push(line);
            if (parser.init) stop.abort();
          },
          formatStdoutLine: () => null,
        });
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }
      if (!parser.init) {
        return { ok: false, error: "Claude Code did not start; is it signed in?" };
      }
      const key = serverKey(server.name);
      const state = parser.init.servers.find(
        (s): s is { name: string; status?: unknown } =>
          !!s && typeof s === "object" && serverKey(String((s as { name?: unknown }).name)) === key,
      );
      return {
        ok: true,
        tools: toolsOfServer(parser.init.tools, server.name),
        status: typeof state?.status === "string" ? state.status : "missing",
      };
    });
  }

  /**
   * Makes one approved call through Claude Code: a read before a write (the
   * precondition) or the write itself. Only that tool is allowed; Cronbird's
   * hook lets through one call with exactly `args` and denies anything else;
   * afterwards the stream is checked against the approved payload again
   * (`checkApprovedCall`). Never retried.
   */
  async callTool(request: ClaudeCodeCallRequest): Promise<ClaudeCodeCallOutcome> {
    const { server, tool, args } = request;
    const fullName = claudeCodeToolName(server.name, tool);
    const invalid = validateClaudeCodeSpec(
      { servers: [server], readTools: [fullName], maxCalls: 1, onCall: () => undefined },
      "cronbird",
    );
    if (invalid) return { ok: false, definite: true, error: invalid };
    const executable = await this.locate();
    if (!executable) return { ok: false, definite: true, error: "Claude Code is not installed." };

    const expected = { name: fullName, args };
    let allowed = 0;
    let response: { value: unknown } | null = null;
    let failure: string | null = null;
    const gate = await startHookGate({
      preToolUse(name, input) {
        if (allowed > 0) return "The approved call was already made; no other call is allowed.";
        if (!sameToolCall(expected, { name, input })) {
          return `Only ${fullName} with exactly the approved arguments is allowed.`;
        }
        allowed++;
        return null;
      },
      postToolUse(name, _input, value) {
        if (name === fullName && response === null) response = { value };
      },
      postToolUseFailure(name, _input, error) {
        if (name === fullName) failure = error;
      },
    });
    try {
      return await withEmptyDir(async (dir) => {
        const config = await writePrivateFile(
          dir,
          CLAUDE_MCP_CONFIG_FILE,
          claudeCodeMcpConfig([server]),
        );
        const settings = await writePrivateFile(dir, CLAUDE_HOOK_SETTINGS_FILE, gate.settings);
        const parser = new ClaudeStreamParser();
        const proc = await runProcess({
          command: executable,
          args: buildCallArgs(server, fullName, config, settings),
          cwd: dir,
          env: claudeEnv(this.deps, executable),
          stdin: callPrompt(fullName, args),
          timeoutMs: request.timeoutMs,
          ...(request.signal ? { signal: request.signal } : {}),
          secrets: [],
          onStdoutLine: (line) => parser.push(line),
          formatStdoutLine: () => null,
        });
        const check = checkApprovedCall(expected, parser.toolUses, parser.toolResults, allowed);
        if (check.ok) {
          const captured = response as { value: unknown } | null;
          return {
            ok: true,
            text: check.text || (captured ? responseText(captured.value) : ""),
            response: captured ? captured.value : check.text,
          };
        }
        if (!check.definite) {
          return { ok: false, definite: false, error: failure ?? check.error };
        }
        // Nothing was sent: say why Claude Code did not make the call.
        const outcome = claudeOutcome(
          parser,
          proc.exitCode,
          proc.signal ? `killed by ${proc.signal}` : `exit code ${proc.exitCode}`,
          proc.stderr,
          "",
        );
        const why = proc.timedOut
          ? "it took too long"
          : proc.aborted
            ? "it was cancelled"
            : !outcome.ok
              ? outcome.error
              : "";
        return { ok: false, definite: true, error: why ? `${check.error} (${why})` : check.error };
      });
    } finally {
      await gate.close();
    }
  }
}
