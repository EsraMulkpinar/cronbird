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

export interface Provider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly label: string;
}

/**
 * Every tool of a newly connected integration starts as `blocked`.
 * The user decides which tools are `read` (the agent may call them during a run)
 * and which are `write` (only ever called by Cronbird itself, after an approval).
 */
export type ToolClass = "read" | "write" | "blocked";

export interface IntegrationTool {
  readonly name: string;
  readonly class: ToolClass;
  /** Hash of the tool's name, description and schema when the user classified it. */
  readonly reviewedHash: string;
}

export type IntegrationTransport =
  | { readonly type: "stdio"; readonly command: string; readonly args: readonly string[] }
  | { readonly type: "http"; readonly url: string };

/** An MCP server the user connected. */
export interface Integration {
  readonly id: string;
  readonly name: string;
  readonly transport: IntegrationTransport;
  readonly tools: readonly IntegrationTool[];
  /** Hosts that links from this integration may point to. */
  readonly allowedLinkHosts: readonly string[];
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

export interface Automation {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly prompt: string;
  readonly providerId: string;
  readonly schedule: Schedule;
  /** Tools the agent may call during a run. Each must be classified `read`. */
  readonly readTools: readonly ToolRef[];
  /** Tools the agent may propose as actions. Each must be classified `write`. */
  readonly actionTools: readonly ToolRef[];
}

export type RunTrigger = "schedule" | "catch-up" | "manual";
export type RunStatus = "running" | "succeeded" | "failed" | "cancelled";

export interface Run {
  readonly id: string;
  readonly automationId: string;
  readonly trigger: RunTrigger;
  readonly status: RunStatus;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly error?: string;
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
  readonly tone: ItemTone;
  readonly links: readonly Link[];
  /** Changes whenever the facts behind the item change. See inbox.ts. */
  readonly signature: string;
  readonly createdAt: string;
}

/** "Seen": hide an item until its signature changes. */
export interface Snooze {
  readonly subject: string;
  readonly signature: string;
  readonly at: string;
}

/** A temporary change the user made while testing, to be undone later. */
export interface UndoEntry {
  readonly id: string;
  readonly title: string;
  readonly note?: string;
  readonly due: string;
}
