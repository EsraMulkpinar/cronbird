/**
 * The Cronbird domain model.
 *
 * An Automation runs on a Schedule with a Provider. The agent may only call the
 * read tools it was granted. What it finds becomes InboxItems; anything that
 * would change the outside world is proposed as an Action and runs only after
 * the user approves it (see approval.ts).
 */

/** How the agent is run. Cronbird never reads or stores subscription tokens. */
export type ProviderKind =
  /** The user's own `claude` CLI, signed in with their own account. */
  | "claude-cli"
  /** The user's own `codex` CLI, signed in with their own account. */
  | "codex-cli"
  /** An OpenAI API key the user stored in the OS keychain. */
  | "openai-api";

export const PROVIDER_KINDS: readonly ProviderKind[] = ["claude-cli", "codex-cli", "openai-api"];

/**
 * Every tool of a newly connected integration starts as `blocked`.
 * The user decides which tools are `read` (the agent may call them during a run)
 * and which are `write` (only ever called by Cronbird itself, after an approval).
 */
export type ToolClass = "read" | "write" | "blocked";

/**
 * Hints a server gives about a tool (MCP `ToolAnnotations`). Untrusted: they
 * only pick the class a tool gets when the user turns it on, and the user
 * sees and can change that class.
 */
export interface ToolAnnotations {
  readonly title?: string;
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

export interface IntegrationTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: unknown;
  readonly annotations?: ToolAnnotations;
  readonly class: ToolClass;
  /** Hash of the tool's name, description, schema and annotations as the server reports it now. */
  readonly hash: string;
  /**
   * Hash the user classified. When it differs from `hash`, the server changed the
   * tool and it is treated as `blocked` until the user looks again.
   */
  readonly reviewedHash: string | null;
}

export type IntegrationTransport =
  | {
      readonly type: "stdio";
      readonly command: string;
      readonly args: readonly string[];
      /** Names of environment variables whose values live in the keychain. */
      readonly secretEnv: readonly string[];
    }
  | {
      readonly type: "http";
      readonly url: string;
      /**
       * Names of request headers (e.g. Authorization) whose values live in the
       * OS keychain, for servers that take a token instead of OAuth.
       */
      readonly secretHeaders?: readonly string[];
      /**
       * How a server without standard MCP sign-in gets its token. Unset: MCP
       * OAuth. "github-device": GitHub's device flow, token in the keychain.
       * "gh-cli": read from the GitHub CLI at connection time, never stored.
       */
      readonly auth?: "github-device" | "gh-cli";
      /**
       * An OAuth client the user registered with the server's authorization
       * server, for servers without Dynamic Client Registration. The client
       * secret, if any, lives in the OS keychain; only the id is stored here.
       */
      readonly oauthClient?: {
        readonly clientId: string;
        /** Scopes to ask for, space-separated; unset: what the server advertises. */
        readonly scope?: string;
        /**
         * Cronbird's own client from this build (ADR 16): its secret comes from
         * the build, not the keychain.
         */
        readonly builtIn?: boolean;
        /**
         * Fixed loopback port for the redirect (`http://localhost:<port>/callback`),
         * for vendors that accept only the exact redirect URL registered with
         * the client (ADR 17). Unset: a random `127.0.0.1` port.
         */
        readonly redirectPort?: number;
      };
    }
  | {
      /**
       * A server the user connected in Claude Code itself (ADR 18). Only Claude
       * Code talks to it, with its own sign-in; Cronbird never holds a
       * credential for it and the gateway never connects to it.
       */
      readonly type: "claude-code";
      /** The server's name in Claude Code (`claude mcp list`). */
      readonly server: string;
      /** "claudeai": a claude.ai connector; otherwise how Claude Code reaches `url`. */
      readonly kind: "http" | "sse" | "claudeai";
      /** The endpoint, without query or user info; informational for claude.ai connectors. */
      readonly url: string;
    };

/** An MCP server the user connected. */
export interface Integration {
  /** Short slug, used in tool references: `<integration>/<tool>`. */
  readonly id: string;
  readonly name: string;
  readonly transport: IntegrationTransport;
  readonly tools: readonly IntegrationTool[];
  /** Hosts that links from this integration may point to. */
  readonly allowedLinkHosts: readonly string[];
  readonly createdAt: string;
}

export interface ToolRef {
  readonly integrationId: string;
  readonly tool: string;
}

export interface Schedule {
  /** Five-field cron expression. */
  readonly cron: string;
  /** IANA time zone, e.g. "Europe/Istanbul". */
  readonly timeZone: string;
  /**
   * A run missed while the computer slept or the app was closed is run once on
   * start-up if it is at most this old. 0 turns catch-up off.
   */
  readonly catchUpMinutes: number;
}

export interface RunLimits {
  /** The run is stopped after this many seconds. */
  readonly timeoutSeconds: number;
  /** Passed to providers that support a spending cap. */
  readonly maxBudgetUsd: number;
  /** At most this many inbox items per run. */
  readonly maxItems: number;
  /** At most this many read-tool calls per run. */
  readonly maxToolCalls: number;
}

export interface Automation {
  /** Slug, equal to the file name without `.md`. */
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly provider: ProviderKind;
  /** Model name passed to the provider; empty means the provider's default. */
  readonly model: string;
  readonly schedule: Schedule;
  /** Tools the agent may call during a run. Each must be classified `read`. */
  readonly readTools: readonly ToolRef[];
  /** Tools the agent may propose as actions. Each must be classified `write`. */
  readonly actionTools: readonly ToolRef[];
  readonly limits: RunLimits;
  /** Language the agent writes titles, reasons and drafts in (BCP 47). */
  readonly language: string;
  /** The instructions, Markdown. */
  readonly prompt: string;
}

export type RunTrigger = "schedule" | "catch-up" | "manual" | "dry-run";
export type RunStatus = "running" | "succeeded" | "failed" | "cancelled";

export interface RunUsage {
  readonly costUsd?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

export interface Run {
  readonly id: string;
  readonly automationId: string;
  readonly trigger: RunTrigger;
  readonly status: RunStatus;
  readonly provider: ProviderKind;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly error?: string;
  readonly itemCount: number;
  readonly toolCallCount: number;
  readonly usage?: RunUsage;
  /** Last lines of the provider's output, for diagnosing a failed run. */
  readonly logTail?: string;
}

/** A read-tool call the agent made through the gateway during a run. */
export interface ToolCall {
  readonly id: string;
  readonly runId: string;
  readonly tool: ToolRef;
  readonly args: { readonly [key: string]: unknown };
  readonly ok: boolean;
  /** Signature of the result, used as a precondition for actions. */
  readonly resultSignature: string | null;
  readonly error?: string;
  readonly durationMs: number;
  readonly at: string;
}

export type ItemTone = "fail" | "wait" | "info" | "busy";

export interface Link {
  readonly label: string;
  readonly url: string;
}

export interface InboxItem {
  readonly id: string;
  readonly automationId: string;
  readonly runId: string;
  /**
   * Stable id of the thing the item is about (a pull request, a thread, an
   * issue), so the same subject found by a later run replaces the earlier row.
   */
  readonly subject: string;
  readonly title: string;
  /** Why the item is in the inbox, in one sentence. */
  readonly reason: string;
  /** Optional longer text: a summary or a draft. Shown as plain text. */
  readonly body: string;
  readonly tone: ItemTone;
  readonly links: readonly Link[];
  /** Changes whenever the facts behind the item change. See inbox.ts. */
  readonly signature: string;
  readonly createdAt: string;
}

/**
 * What the user did with an inbox item. "read" only says it was opened; the
 * others take it out of what waits: done, deleted, or later (until `until`).
 */
export type ItemMark = "read" | "done" | "later" | "deleted";

/** A mark on an item. It holds until the item's signature changes. */
export interface Snooze {
  readonly subject: string;
  readonly signature: string;
  readonly at: string;
  readonly mark: ItemMark;
  /** Only for "later": when the item comes back. */
  readonly until?: string;
}

/** A temporary change the user made while testing, to be undone later. */
export interface UndoEntry {
  readonly id: string;
  readonly title: string;
  readonly note: string;
  readonly due: string;
  readonly createdAt: string;
  readonly doneAt?: string;
}

/** Audit record: who approved what, and what happened. */
export interface ActionLogEntry {
  readonly id: string;
  readonly actionId: string;
  readonly at: string;
  readonly event: string;
  readonly detail: string;
}

/** Why an automation's tool cannot be used right now. */
export interface ToolProblem {
  readonly tool: string;
  readonly problem:
    | "missing-integration"
    | "missing-tool"
    | "needs-review"
    | "not-read"
    | "not-write";
}

export function toolRefKey(ref: ToolRef): string {
  return `${ref.integrationId}/${ref.tool}`;
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function isSlug(value: string): boolean {
  return SLUG.test(value);
}

export function parseToolRef(value: string): ToolRef | null {
  const slash = value.indexOf("/");
  if (slash <= 0 || slash === value.length - 1) return null;
  const integrationId = value.slice(0, slash);
  const tool = value.slice(slash + 1);
  if (!isSlug(integrationId) || tool.includes("/")) return null;
  return { integrationId, tool };
}
