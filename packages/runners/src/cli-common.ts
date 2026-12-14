import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type {
  CompleteResult,
  ProviderStatus,
  RunnerResult,
  RunRequest,
  RunUsage,
} from "@cronbird/core";
import { isPlainUrl, serverKey } from "@cronbird/core";
import type { RunnerDeps } from "./deps.js";
import { findExecutable } from "./find-executable.js";
import { type ProcessResult, runProcess } from "./process.js";
import { checkVersion, formatVersion, parseVersion } from "./versions.js";

export const VERSION_TIMEOUT_MS = 10_000;

export interface CliInfo {
  readonly name: string;
  readonly displayName: string;
  readonly range: { readonly min: string; readonly testedMax?: string };
  readonly installHint: string;
  /**
   * Asks the CLI whether the user is signed in. Reads only a yes/no from the
   * CLI's own status command; Cronbird never touches the credentials.
   */
  readonly signIn?: {
    readonly args: readonly string[];
    /** true / false, or null when the answer is unclear (treated as signed in). */
    parse(stdout: string, exitCode: number | null): boolean | null;
    readonly hint: string;
  };
}

export function locate(deps: RunnerDeps, name: string): Promise<string | null> {
  return deps.findExecutable ? deps.findExecutable(name) : findExecutable(name, deps.env);
}

/** Finds the CLI and checks its version. Runs `--version` only; never a model call. */
export async function detectCli(
  deps: RunnerDeps,
  info: CliInfo,
  env: NodeJS.ProcessEnv,
  cwd: string,
): Promise<ProviderStatus> {
  const executable = await locate(deps, info.name);
  if (!executable) return { state: "missing", hint: info.installHint };
  let output = "";
  const result = await runProcess({
    command: executable,
    args: ["--version"],
    cwd,
    env,
    timeoutMs: VERSION_TIMEOUT_MS,
    secrets: [],
    onLog: (line) => {
      output += `${line}\n`;
    },
  });
  const version = parseVersion(output);
  if (result.exitCode !== 0 || !version) {
    return {
      state: "missing",
      hint: `${info.displayName} was found at ${executable} but \`${info.name} --version\` did not work${
        result.timedOut ? " (timed out)" : ""
      }. Reinstall it and try again.`,
    };
  }
  const text = formatVersion(version);
  const check = checkVersion(version, info.range, info.displayName);
  if (!check.ok) return { state: "unsupported", version: text, hint: check.hint };
  if (info.signIn) {
    let status = "";
    const r = await runProcess({
      command: executable,
      args: [...info.signIn.args],
      cwd,
      env,
      timeoutMs: VERSION_TIMEOUT_MS,
      secrets: [],
      onStdoutLine: (line) => {
        if (status.length < 8192) status += `${line}\n`;
      },
    });
    // `codex login status` answers on stderr. Read in memory only, never
    // logged: in API-key mode it prints a masked key.
    const answer = `${status}\n${(r.stderr ?? "").slice(0, 8192)}`;
    if (!r.spawnError && !r.timedOut && info.signIn.parse(answer, r.exitCode) === false) {
      return { state: "needs-setup", hint: info.signIn.hint };
    }
  }
  return {
    state: "ready",
    version: text,
    path: executable,
    ...(check.warning !== undefined ? { warning: check.warning } : {}),
  };
}

/** Maps a process that did not finish normally to a result, or null if it did. */
export function processFailure(
  proc: ProcessResult,
  name: string,
  usage: RunUsage | undefined,
): RunnerResult | null {
  const extra = usage ? { usage } : {};
  if (proc.aborted) {
    return {
      ok: false,
      reason: "cancelled",
      error: "The run was cancelled.",
      logTail: proc.logTail,
      ...extra,
    };
  }
  if (proc.timedOut) {
    return {
      ok: false,
      reason: "timeout",
      error: "The run hit its time limit.",
      logTail: proc.logTail,
      ...extra,
    };
  }
  if (proc.spawnError) {
    return {
      ok: false,
      reason: "error",
      error: `Could not start ${name}: ${proc.spawnError.message}`,
      logTail: proc.logTail,
      ...extra,
    };
  }
  return null;
}

export function exitDescription(proc: ProcessResult): string {
  return proc.signal ? `killed by ${proc.signal}` : `exit code ${proc.exitCode}`;
}

export function validateRequest(
  request: RunRequest,
  opts: { readonly claudeCode?: boolean } = {},
): string | null {
  if (!request.prompt.trim()) return "The prompt is empty.";
  if (request.claudeCode) {
    if (!opts.claudeCode) return "Apps connected in Claude Code need Claude Code as the AI.";
    const invalid = validateClaudeCodeSpec(request.claudeCode, request.gateway.serverName);
    if (invalid) return invalid;
  }
  if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+\//.test(request.gateway.url)) {
    return "The gateway must listen on loopback.";
  }
  const model = validateModel(request.model);
  if (model) return model;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(request.gateway.serverName)) {
    return `Invalid gateway server name: ${request.gateway.serverName}`;
  }
  for (const tool of request.gateway.toolNames) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(tool)) return `Invalid gateway tool name: ${tool}`;
  }
  return null;
}

export function invalidRequest(error: string): RunnerResult {
  return { ok: false, reason: "error", error, logTail: "" };
}

export function validateModel(model: string): string | null {
  if (model && !/^[A-Za-z0-9._:/@[\]-]{1,128}$/.test(model)) return `Invalid model name: ${model}`;
  return null;
}

/** A failed run result as a failed answer. */
export function completeFailure(result: RunnerResult): CompleteResult {
  return result.ok
    ? { ok: false, reason: "error", error: "No answer." }
    : { ok: false, reason: result.reason, error: result.error };
}

/** Runs `fn` in a new empty private directory, removed afterwards. */
export async function withEmptyDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), "cronbird-chat-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}

/** Names and URLs of a run's Claude Code apps, before they reach a command line or file. */
export function validateClaudeCodeSpec(
  spec: NonNullable<RunRequest["claudeCode"]>,
  gatewayName: string,
): string | null {
  for (const server of spec.servers) {
    if (!server.name || server.name.length > 100 || /[\r\n]/.test(server.name)) {
      return `Invalid Claude Code server name: ${server.name}`;
    }
    if (serverKey(server.name) === gatewayName) {
      return `A Claude Code server may not be called ${gatewayName}.`;
    }
    if (server.kind !== "claudeai" && !isPlainUrl(server.url)) {
      return `Invalid Claude Code server URL for ${server.name}.`;
    }
  }
  for (const tool of spec.readTools) {
    if (!/^mcp__[A-Za-z0-9_-]{1,100}__[A-Za-z0-9_-]{1,64}$/.test(tool)) {
      return `Invalid Claude Code tool name: ${tool}`;
    }
  }
  return null;
}
