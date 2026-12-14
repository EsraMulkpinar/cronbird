import type { ProviderKind, RunUsage } from "./domain.js";

/**
 * One interface for every way of running the agent. A runner starts the
 * provider, points it at the gateway and waits. It never sees integration
 * credentials, and the agent's findings do not come back through the runner:
 * they arrive at the gateway's `submit_items` tool.
 */
export interface Runner {
  readonly kind: ProviderKind;
  /** Is the provider installed and usable? Must not start a model call. */
  detect(): Promise<ProviderStatus>;
  run(request: RunRequest): Promise<RunnerResult>;
  /**
   * One text answer with no tools at all: no MCP servers, no shell, file or
   * web tools. Used to draft an automation from a chat message.
   */
  complete(request: CompleteRequest): Promise<CompleteResult>;
}

export interface CompleteRequest {
  /** Fixed instructions; never holds user data. */
  readonly system: string;
  readonly prompt: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

export type CompleteResult =
  | { readonly ok: true; readonly text: string; readonly usage?: RunUsage }
  | {
      readonly ok: false;
      readonly error: string;
      readonly reason: "timeout" | "cancelled" | "exit" | "auth" | "budget" | "error";
    };

export type ProviderStatus =
  | {
      readonly state: "ready";
      readonly version: string;
      readonly path?: string;
      /** Set when the version is outside the range Cronbird was tested with. */
      readonly warning?: string;
    }
  | { readonly state: "missing"; readonly hint: string }
  | { readonly state: "unsupported"; readonly version: string; readonly hint: string }
  | { readonly state: "needs-setup"; readonly hint: string };

export interface GatewayEndpoint {
  /** Streamable HTTP MCP endpoint on 127.0.0.1. */
  readonly url: string;
  /** Bearer token valid for this run only. */
  readonly token: string;
  /** Name the gateway server is registered under in the provider's MCP config. */
  readonly serverName: string;
  /** Tool names as the provider will see them (with its own prefix if any). */
  readonly toolNames: readonly string[];
}

export interface RunRequest {
  readonly runId: string;
  readonly prompt: string;
  readonly model: string;
  readonly gateway: GatewayEndpoint;
  readonly timeoutMs: number;
  readonly maxBudgetUsd: number;
  /** An empty directory the provider runs in; deleted after the run. */
  readonly workDir: string;
  readonly signal: AbortSignal;
  /** Receives the provider's output lines as they come, for the run log. */
  readonly onLog?: (line: string) => void;
  /**
   * Apps the user connected in Claude Code that this run may read (ADR 18).
   * Only the Claude Code runner supports them; the others refuse such a run.
   */
  readonly claudeCode?: ClaudeCodeRunSpec;
}

/** A server connected in Claude Code, as a run's MCP configuration names it. */
export interface ClaudeCodeServerSpec {
  /** Its name in Claude Code. */
  readonly name: string;
  readonly kind: "http" | "sse" | "claudeai";
  /** Endpoint (http, sse); Claude Code finds its own stored sign-in for it. */
  readonly url: string;
}

export interface ClaudeCodeRunSpec {
  readonly servers: readonly ClaudeCodeServerSpec[];
  /**
   * `mcp__<server>__<tool>` names the run may call. Every other tool of those
   * servers is denied (not allowed, and refused by Cronbird's hook).
   */
  readonly readTools: readonly string[];
  /** At most this many calls to those tools. */
  readonly maxCalls: number;
  /** Each call to one of `readTools`, as Claude Code's hooks report it. */
  onCall(call: ClaudeCodeCallReport): void;
}

export interface ClaudeCodeCallReport {
  /** `mcp__<server>__<tool>` */
  readonly tool: string;
  readonly args: unknown;
  readonly ok: boolean;
  /** The tool's answer as the PostToolUse hook reports it. */
  readonly response?: unknown;
  readonly error?: string;
}

export type RunnerResult =
  | { readonly ok: true; readonly usage?: RunUsage; readonly logTail: string }
  | {
      readonly ok: false;
      readonly error: string;
      readonly reason: "timeout" | "cancelled" | "exit" | "auth" | "budget" | "error";
      readonly logTail: string;
      readonly usage?: RunUsage;
    };
