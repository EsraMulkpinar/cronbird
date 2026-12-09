import { tmpdir } from "node:os";
import type {
  CompleteRequest,
  CompleteResult,
  ProviderStatus,
  Runner,
  RunnerResult,
  RunRequest,
  RunUsage,
} from "@cronbird/core";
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
import { clip, lastLine, parseJsonObject } from "./format.js";
import { runProcess } from "./process.js";
import { SUPPORTED_VERSIONS } from "./versions.js";

const INFO = {
  name: "codex",
  displayName: "Codex CLI",
  range: SUPPORTED_VERSIONS["codex-cli"],
  installHint:
    "Install the Codex CLI (https://developers.openai.com/codex/cli) and sign in by running `codex` once in a terminal.",
  signIn: {
    args: ["login", "status"],
    parse: (output: string, exitCode: number | null) =>
      /not logged in/i.test(output) ? false : exitCode === 0 ? true : null,
    hint: "The Codex CLI is not signed in. Run `codex login` in a terminal.",
  },
} as const satisfies CliInfo;

/** The child's environment variable Codex reads the gateway token from. */
export const CODEX_TOKEN_ENV = "CRONBIRD_GATEWAY_TOKEN";

/**
 * Codex features that are on by default and give the agent something beyond
 * the gateway: a shell, images, sub-agents, apps/connectors, plugins, hooks,
 * a browser, computer use. `codex exec` rejects unknown feature names, so this
 * list is tied to the supported version range.
 */
export const CODEX_DISABLED_FEATURES = [
  "shell_tool",
  "unified_exec",
  "view_image",
  "image_generation",
  "multi_agent",
  "apps",
  "plugins",
  "remote_plugin",
  "hooks",
  "browser_use",
  "in_app_browser",
  "computer_use",
  "tool_suggest",
  "goals",
  "sleep_tool",
  "skill_mcp_dependency_install",
] as const;

/** A TOML basic string. JSON string escapes are valid TOML. */
function toml(value: string): string {
  return JSON.stringify(value);
}

/**
 * The command line of a run (sources: `codex exec --help` and codex-rs of
 * 0.174.0, `exec/src/cli.rs`, `config/src/mcp_types.rs`,
 * `core/src/tools/spec_plan.rs`).
 *
 * - `--ignore-user-config` skips `$CODEX_HOME/config.toml`, so the user's own
 *   MCP servers, profiles, providers and project trust are not loaded, while
 *   sign-in still comes from `CODEX_HOME`. (`-c mcp_servers={}` would not
 *   help: `-c` merges into the user's tables.)
 * - The gateway token is read by Codex from an environment variable
 *   (`bearer_token_env_var`); it is never on the command line or on disk.
 * - The prompt is read from stdin (`-`).
 * - Codex has no spending cap; `maxBudgetUsd` cannot be enforced here.
 */
export function buildCodexArgs(request: RunRequest): string[] {
  const g = request.gateway;
  const server = [
    `url=${toml(g.url)}`,
    `bearer_token_env_var=${toml(CODEX_TOKEN_ENV)}`,
    `enabled_tools=[${g.toolNames.map(toml).join(",")}]`,
    // Fail the run instead of starting the turn without the gateway.
    "required=true",
    "startup_timeout_sec=30",
    "tool_timeout_sec=120",
    // Under approval_policy=never an MCP call that needs approval is refused;
    // the gateway's tools are all safe to call (they only read or submit).
    `default_tools_approval_mode="approve"`,
  ].join(",");
  const args = [...hardenedArgs(request.workDir), "-c", `mcp_servers.${g.serverName}={${server}}`];
  if (request.model) args.push("--model", request.model);
  args.push("-");
  return args;
}

/** Flags every Codex call shares: no user config, read-only sandbox, no extras. */
function hardenedArgs(workDir: string): string[] {
  return [
    "exec",
    "--json",
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    "--skip-git-repo-check",
    "--sandbox",
    "read-only",
    "--cd",
    workDir,
    "-c",
    `approval_policy="never"`,
    "-c",
    `web_search="disabled"`,
    // No AGENTS.md from the work dir (it is empty, but be explicit).
    "-c",
    "project_doc_max_bytes=0",
    "-c",
    "skills.include_instructions=false",
    "-c",
    "skills.bundled.enabled=false",
    ...CODEX_DISABLED_FEATURES.flatMap((f) => ["--disable", f]),
  ];
}

/**
 * A text-only answer: the same hardening as a run, and no MCP server at all
 * (`--ignore-user-config` drops the user's, and none is added). Codex has no
 * separate system prompt in `exec`, so it is put in front of the prompt.
 */
export function buildCodexCompleteArgs(request: CompleteRequest, workDir: string): string[] {
  const args = hardenedArgs(workDir);
  if (request.model) args.push("--model", request.model);
  args.push("-");
  return args;
}

/** Runs the user's own `codex` CLI, signed in with their own account. */
export class CodexCliRunner implements Runner {
  readonly kind = "codex-cli" as const;

  constructor(private readonly deps: RunnerDeps) {}

  private env(executable?: string, token?: string): NodeJS.ProcessEnv {
    return buildChildEnv(this.deps.env, {
      // CODEX_HOME locates the user's own sign-in; OPENAI_* is whatever the
      // user exported for their Codex setup. Passed on, never read.
      prefixes: ["CODEX_", "OPENAI_"],
      ...(token ? { set: { [CODEX_TOKEN_ENV]: token } } : {}),
      ...(executable ? { executable } : {}),
    });
  }

  detect(): Promise<ProviderStatus> {
    return detectCli(this.deps, INFO, this.env(), tmpdir());
  }

  async run(request: RunRequest): Promise<RunnerResult> {
    const invalid = validateRequest(request);
    if (invalid) return invalidRequest(invalid);
    const executable = await locate(this.deps, INFO.name);
    if (!executable) return invalidRequest(INFO.installHint);

    const parser = new CodexEventParser();
    const proc = await runProcess({
      command: executable,
      args: buildCodexArgs(request),
      cwd: request.workDir,
      env: this.env(executable, request.gateway.token),
      stdin: request.prompt,
      timeoutMs: request.timeoutMs,
      signal: request.signal,
      secrets: [request.gateway.token],
      onStdoutLine: (line) => parser.push(line),
      formatStdoutLine: (line) => parser.describe(line),
      ...(request.onLog ? { onLog: request.onLog } : {}),
    });

    const usage = parser.usage();
    const failure = processFailure(proc, "codex", usage);
    if (failure) return failure;
    return codexOutcome(parser, proc.exitCode, exitDescription(proc), proc.stderr, proc.logTail);
  }

  async complete(request: CompleteRequest): Promise<CompleteResult> {
    const invalid = validateModel(request.model);
    if (invalid) return { ok: false, reason: "error", error: invalid };
    const executable = await locate(this.deps, INFO.name);
    if (!executable) return { ok: false, reason: "error", error: INFO.installHint };
    return withEmptyDir(async (dir) => {
      const parser = new CodexEventParser();
      const proc = await runProcess({
        command: executable,
        args: buildCodexCompleteArgs(request, dir),
        cwd: dir,
        env: this.env(executable),
        stdin: `${request.system}\n\n${request.prompt}`,
        timeoutMs: request.timeoutMs,
        signal: request.signal,
        secrets: [],
        onStdoutLine: (line) => parser.push(line),
        formatStdoutLine: () => null,
      });
      const failure = processFailure(proc, "codex", undefined);
      if (failure) return completeFailure(failure);
      const outcome = codexOutcome(parser, proc.exitCode, exitDescription(proc), proc.stderr, "");
      if (!outcome.ok) return completeFailure(outcome);
      if (parser.sawToolUse) {
        return { ok: false, reason: "error", error: "Codex used a tool in a text-only answer." };
      }
      const usage = parser.usage();
      return { ok: true, text: parser.lastMessage ?? "", ...(usage ? { usage } : {}) };
    });
  }
}

const AUTH_TEXT =
  /\b401\b|unauthori[sz]ed|not logged in|log ?in again|authentication|invalid api key|token (?:has )?expired/i;
const BUDGET_TEXT = /usage limit|insufficient_quota|quota|billing|out of credits/i;

/** Reads the `codex exec --json` JSONL events. */
export class CodexEventParser {
  turnCompleted = false;
  turnFailed: string | null = null;
  lastError: string | null = null;
  /** Text of the last agent message. */
  lastMessage: string | null = null;
  /** Any tool or command item at all (a text-only answer must have none). */
  sawToolUse = false;
  private input = 0;
  private output = 0;
  private sawUsage = false;

  push(line: string): void {
    const event = parseJsonObject(line);
    if (!event) return;
    switch (event.type) {
      case "turn.completed": {
        this.turnCompleted = true;
        const u = event.usage as Record<string, unknown> | undefined;
        if (u) {
          this.sawUsage = true;
          this.input += num(u.input_tokens);
          this.output += num(u.output_tokens);
        }
        break;
      }
      case "turn.failed":
        this.turnFailed = errorMessage(event.error) ?? "The turn failed.";
        break;
      case "error":
        if (typeof event.message === "string") this.lastError = event.message;
        break;
      case "item.completed": {
        const item = (event.item ?? {}) as Record<string, unknown>;
        if (item.type === "agent_message" && typeof item.text === "string")
          this.lastMessage = item.text;
        else if (
          ["mcp_tool_call", "command_execution", "file_change", "web_search"].includes(
            String(item.type),
          )
        )
          this.sawToolUse = true;
        break;
      }
    }
  }

  describe(line: string): string | null {
    const event = parseJsonObject(line);
    if (!event) return line;
    switch (event.type) {
      case "thread.started":
        return "codex started";
      case "turn.completed":
        return "turn completed";
      case "turn.failed":
        return `turn failed: ${clip(errorMessage(event.error) ?? "", 500)}`;
      case "error":
        return `error: ${clip(String(event.message ?? ""), 500)}`;
      case "item.completed": {
        const item = (event.item ?? {}) as Record<string, unknown>;
        switch (item.type) {
          case "agent_message":
            return `assistant: ${clip(String(item.text ?? ""), 500)}`;
          case "mcp_tool_call": {
            const err = errorMessage(item.error);
            return `tool call: ${String(item.server)}/${String(item.tool)} ${clip(JSON.stringify(item.arguments ?? {}), 300)} -> ${
              err ? `error: ${clip(err, 300)}` : String(item.status ?? "done")
            }`;
          }
          case "error":
            return `error: ${clip(String(item.message ?? ""), 500)}`;
          case "command_execution":
          case "file_change":
          case "web_search":
            // Should never happen with the flags above; make it visible if it does.
            return `warning: unexpected built-in tool use (${String(item.type)})`;
          default:
            return null;
        }
      }
      default:
        return null;
    }
  }

  usage(): RunUsage | undefined {
    if (!this.sawUsage) return undefined;
    return { inputTokens: this.input, outputTokens: this.output };
  }
}

export function codexOutcome(
  parser: CodexEventParser,
  exitCode: number | null,
  exit: string,
  stderr: string,
  logTail: string,
): RunnerResult {
  const usage = parser.usage();
  const extra = usage ? { usage } : {};
  if (exitCode === 0 && parser.turnCompleted && !parser.turnFailed)
    return { ok: true, logTail, ...extra };

  const message = parser.turnFailed ?? parser.lastError ?? lastLine(stderr);
  if (AUTH_TEXT.test(message)) {
    return {
      ok: false,
      reason: "auth",
      error: `Codex is not signed in or its sign-in expired (${clip(message, 300)}). Run \`codex login\` in a terminal.`,
      logTail,
      ...extra,
    };
  }
  if (BUDGET_TEXT.test(message)) {
    return { ok: false, reason: "budget", error: clip(message, 500), logTail, ...extra };
  }
  if (parser.turnFailed)
    return { ok: false, reason: "error", error: clip(message, 500), logTail, ...extra };
  return {
    ok: false,
    reason: "exit",
    error: `Codex stopped without finishing the turn (${exit})${message ? `: ${clip(message, 500)}` : "."}`,
    logTail,
    ...extra,
  };
}

function errorMessage(error: unknown): string | null {
  if (
    error &&
    typeof error === "object" &&
    typeof (error as { message?: unknown }).message === "string"
  ) {
    return (error as { message: string }).message;
  }
  return null;
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}
