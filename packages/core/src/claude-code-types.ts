/**
 * Types of apps connected in Claude Code (claude-code.ts), with no runtime
 * imports, so the renderer can use them.
 */

/** How Cronbird can reach a server through Claude Code. */
export type ClaudeCodeServerKind =
  /** A remote server the user added (`claude mcp add --transport http`). */
  | "http"
  | "sse"
  /** A claude.ai connector, part of the user's claude.ai account. */
  | "claudeai"
  /** Local command or a plugin's server: not offered (see `usable`). */
  | "stdio"
  | "plugin";

export type ClaudeCodeServerStatus = "connected" | "needs-auth" | "failed" | "pending" | "unknown";

/** One line of `claude mcp list`. */
export interface ClaudeCodeServer {
  /** The name in Claude Code, e.g. "slack" or "claude.ai Gmail". */
  readonly name: string;
  readonly kind: ClaudeCodeServerKind;
  /** The endpoint for remote servers; empty for local commands (never kept). */
  readonly url: string;
  readonly status: ClaudeCodeServerStatus;
  /**
   * Whether Cronbird can use it. Local commands and plugin servers need their
   * own configuration (commands, environment) that Cronbird does not read; a
   * URL with a query string or user info may hold a key, so it is not kept.
   */
  readonly usable: boolean;
}

/** A tool Claude Code reaches, as the run's `--allowedTools` names it. */
export interface ClaudeCodeToolRef {
  readonly integrationId: string;
  readonly server: string;
  readonly tool: string;
  /** `mcp__<server>__<tool>` */
  readonly fullName: string;
}

/** A tool call as Claude Code's stream-json output shows it. */
export interface StreamToolUse {
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
}

export interface StreamToolResult {
  readonly toolUseId: string;
  readonly isError: boolean;
  readonly text: string;
}

export type ApprovedCallCheck =
  | { readonly ok: true; readonly text: string }
  | {
      readonly ok: false;
      /** True only when the tool certainly was not called. */
      readonly definite: boolean;
      readonly error: string;
    };
