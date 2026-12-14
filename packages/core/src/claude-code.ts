/**
 * Apps the user already connected in Claude Code itself (`claude mcp list`),
 * used through Claude Code with its own sign-in. Cronbird never reads, copies,
 * stores or forwards those credentials: it only decides which of the server's
 * tools a run may call. See docs/adr/0018-apps-connected-in-claude-code.md.
 */
import type { JsonValue, ToolArgs } from "./approval.js";
import type {
  ApprovedCallCheck,
  ClaudeCodeServer,
  ClaudeCodeServerKind,
  ClaudeCodeServerStatus,
  ClaudeCodeToolRef,
  StreamToolResult,
  StreamToolUse,
} from "./claude-code-types.js";
import type { Integration, ToolAnnotations } from "./domain.js";
import { canonicalJson, signatureOf } from "./signature.js";
import { effectiveClass } from "./tools.js";

const STATUS_SPLIT = " - ";

/**
 * Parses `claude mcp list`. Lines look like
 * `name: https://example.com/mcp (HTTP) - ✔ Connected`; names may hold spaces
 * and colons ("claude.ai Gmail", "plugin:x:y"), so the name ends at the first
 * ": " and the status starts at the last " - ".
 */
export function parseClaudeMcpList(stdout: string): ClaudeCodeServer[] {
  const servers: ClaudeCodeServer[] = [];
  const seen = new Set<string>();
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim();
    const colon = line.indexOf(": ");
    const dash = line.lastIndexOf(STATUS_SPLIT);
    if (colon <= 0 || dash <= colon) continue;
    const name = line.slice(0, colon).trim();
    let target = line.slice(colon + 2, dash).trim();
    const statusText = line.slice(dash + STATUS_SPLIT.length).trim();
    if (!name || seen.has(name)) continue;
    let transport: "http" | "sse" | null = null;
    const suffix = /\s+\((HTTP|SSE)\)$/i.exec(target);
    if (suffix) {
      transport = suffix[1]?.toLowerCase() === "sse" ? "sse" : "http";
      target = target.slice(0, suffix.index).trim();
    }
    const remote = /^https?:\/\//i.test(target);
    const kind: ClaudeCodeServerKind = name.startsWith("claude.ai ")
      ? "claudeai"
      : name.startsWith("plugin:")
        ? "plugin"
        : remote
          ? (transport ?? "http")
          : "stdio";
    const url = remote ? target : "";
    seen.add(name);
    servers.push({
      name,
      kind,
      url: kind === "stdio" ? "" : url,
      status: parseStatus(statusText),
      usable:
        kind === "claudeai" ||
        ((kind === "http" || kind === "sse") && isPlainUrl(url) && serverKey(name) !== "cronbird"),
    });
  }
  return servers;
}

function parseStatus(text: string): ClaudeCodeServerStatus {
  const t = text.toLowerCase();
  if (t.includes("connected") && !t.includes("failed")) return "connected";
  if (t.includes("auth")) return "needs-auth";
  if (t.includes("failed") || t.includes("error")) return "failed";
  if (t.includes("pending")) return "pending";
  return "unknown";
}

/** An https URL without query, fragment or user info (which may hold a key). */
export function isPlainUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === "https:" && u.search === "" && u.hash === "" && !u.username && !u.password
    );
  } catch {
    return false;
  }
}

/** Claude Code's form of a server name inside tool names (`claude.ai Gmail` → `claude_ai_Gmail`). */
export function serverKey(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "_");
}

/** The name Claude Code gives a server's tool: `mcp__<server>__<tool>`. */
export function claudeCodeToolName(server: string, tool: string): string {
  return `mcp__${serverKey(server)}__${tool}`;
}

/** The server's tool names in an `init` event's tool list. */
export function toolsOfServer(initTools: readonly unknown[], server: string): string[] {
  const prefix = `mcp__${serverKey(server)}__`;
  return initTools
    .filter((t): t is string => typeof t === "string" && t.startsWith(prefix))
    .map((t) => t.slice(prefix.length))
    .filter((t) => t.length > 0);
}

/** Words that mark a change. Any of them makes a tool a write, whatever else it says. */
const WRITE_WORDS = new Set([
  "send",
  "create",
  "update",
  "delete",
  "remove",
  "add",
  "set",
  "post",
  "put",
  "patch",
  "write",
  "edit",
  "upload",
  "schedule",
  "draft",
  "complete",
  "reply",
  "publish",
  "trigger",
  "run",
  "execute",
  "stop",
  "cancel",
  "restore",
  "invite",
  "archive",
  "unarchive",
  "move",
  "rename",
  "share",
  "trash",
  "untrash",
  "mark",
  "unmark",
  "label",
  "unlabel",
  "apply",
  "approve",
  "reject",
  "start",
  "submit",
  "save",
  "insert",
  "upsert",
  "merge",
  "close",
  "open",
  "assign",
  "unassign",
  "react",
  "pin",
  "unpin",
  "join",
  "leave",
  "kick",
  "forward",
  "copy",
  "import",
  "sync",
  "deploy",
  "toggle",
  "enable",
  "disable",
  "reset",
  "revoke",
  "grant",
  "buy",
  "pay",
  "transfer",
  "accept",
  "request",
  "commit",
  "push",
  "fork",
  "rerun",
  "retry",
  "resolve",
  "dismiss",
  "snooze",
  "mute",
  "unmute",
  "subscribe",
  "unsubscribe",
  "follow",
  "unfollow",
  "like",
  "star",
  "unstar",
  "lock",
  "unlock",
  "block",
  "unblock",
  "translate",
  "generate",
  "notify",
  "invoke",
  "purge",
  "erase",
  "wipe",
  "destroy",
  "clear",
  "drop",
  "kill",
  "end",
  "finish",
  "confirm",
]);

/** Verbs that only read. */
const READ_WORDS = new Set([
  "read",
  "get",
  "list",
  "search",
  "fetch",
  "query",
  "find",
  "lookup",
  "describe",
  "view",
  "show",
  "count",
  "retrieve",
  "download",
  "browse",
  "inspect",
  "whoami",
  "status",
  "info",
]);

/** Splits `slack_read_channel`, `getIssue`, `list-items` into lower-case words. */
export function nameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .map((w) => w.toLowerCase())
    .filter((w) => w.length > 0);
}

/**
 * Read or write from a tool's name alone, for tools whose server annotations
 * Cronbird cannot see (Claude Code does not pass them on). Conservative: any
 * word that marks a change makes it a write; it is a read only when a read
 * verb is present and nothing marks a change. Unsure means write.
 */
export function classifyToolName(name: string): "read" | "write" {
  const words = nameWords(name);
  if (words.some((w) => WRITE_WORDS.has(w))) return "write";
  return words.some((w) => READ_WORDS.has(w)) ? "read" : "write";
}

/**
 * The annotations Cronbird records for a tool seen through Claude Code: only
 * what the name says. A read-looking name becomes `readOnlyHint: true`;
 * anything else is not read-only, so turning it on means "asks first".
 */
export function nameAnnotations(name: string): ToolAnnotations {
  return { readOnlyHint: classifyToolName(name) === "read" };
}

/**
 * The tools of a Claude Code app a run may call: those the automation lists,
 * that are in effect as read, **and** whose name reads as a read. A tool the
 * user set to read but whose name says it changes something is left out, so
 * a write never becomes callable during a run.
 */
export function claudeCodeReadAllowlist(
  integration: Integration,
  wanted: readonly string[],
): ClaudeCodeToolRef[] {
  const t = integration.transport;
  if (t.type !== "claude-code") return [];
  const want = new Set(wanted);
  return integration.tools
    .filter(
      (tool) =>
        want.has(tool.name) &&
        effectiveClass(tool) === "read" &&
        classifyToolName(tool.name) === "read",
    )
    .map((tool) => ({
      integrationId: integration.id,
      server: t.server,
      tool: tool.name,
      fullName: claudeCodeToolName(t.server, tool.name),
    }));
}

/** Do a tool call's name and input match the approved ones exactly (key order aside)? */
export function sameToolCall(
  expected: { readonly name: string; readonly args: ToolArgs },
  observed: { readonly name: unknown; readonly input: unknown },
): boolean {
  return (
    observed.name === expected.name &&
    observed.input !== null &&
    typeof observed.input === "object" &&
    !Array.isArray(observed.input) &&
    canonicalJson(observed.input) === canonicalJson(expected.args)
  );
}

/**
 * Checks the stream of an approval run against the approved payload: the run
 * may call one tool, once, with exactly the approved arguments. `allowedCalls`
 * is how many calls Cronbird's hook let through (it denies anything else).
 *
 * - Exactly one call with the approved name and arguments, answered without
 *   an error, and nothing else that ran: done.
 * - A call to the tool with other arguments that was answered without an
 *   error, or more than one call let through or answered: unknown (never retried).
 * - The hook let nothing through and the stream shows no call with the
 *   approved arguments, and every other call was refused: nothing was sent.
 * - Anything else (no answer, an error answer after the call went out): unknown.
 */
export function checkApprovedCall(
  expected: { readonly name: string; readonly args: ToolArgs },
  uses: readonly StreamToolUse[],
  results: readonly StreamToolResult[],
  allowedCalls: number,
): ApprovedCallCheck {
  const resultOf = new Map(results.map((r) => [r.toolUseId, r]));
  const answered = (u: StreamToolUse) => resultOf.get(u.id)?.isError === false;
  const refused = (u: StreamToolUse) => resultOf.get(u.id)?.isError === true;
  const matching = uses.filter((u) => sameToolCall(expected, u));
  const other = uses.filter((u) => !sameToolCall(expected, u));
  if (other.some(answered)) {
    return {
      ok: false,
      definite: false,
      error: "Claude Code made a call other than the approved one.",
    };
  }
  const done = matching.filter(answered);
  if (allowedCalls > 1 || done.length > 1) {
    return { ok: false, definite: false, error: "Claude Code made the call more than once." };
  }
  const call = done[0];
  if (call) return { ok: true, text: resultOf.get(call.id)?.text ?? "" };
  if (allowedCalls === 0 && matching.length === 0 && other.every(refused)) {
    return {
      ok: false,
      definite: true,
      error: "Claude Code did not make the call with the approved arguments; nothing was sent.",
    };
  }
  const failed = matching.map((u) => resultOf.get(u.id)).find((r) => r?.isError);
  return {
    ok: false,
    definite: false,
    error: failed
      ? failed.text || "The tool reported an error."
      : "Claude Code stopped before the tool answered.",
  };
}

/**
 * Signature of a tool's answer as Claude Code's PostToolUse hook reports it.
 * A run's reads and the fresh read before a write both come from that hook,
 * so both sides of the precondition use the same shape.
 */
export function signatureOfHookResponse(response: unknown): string {
  return signatureOf((response ?? null) as JsonValue);
}

/** Plain text of a tool's answer (hook or stream), at most `limit` characters. */
export function responseText(response: unknown, limit = 2000): string {
  const text = toText(response).trim();
  return text.length > limit ? `${text.slice(0, Math.max(0, limit - 3))}...` : text;
}

function toText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(toText).join("\n");
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    if (v.type === "text" && typeof v.text === "string") return v.text;
    if (Array.isArray(v.content)) return toText(v.content);
  }
  return value === undefined || value === null ? "" : JSON.stringify(value);
}

/** A slug for the integration made from a Claude Code server name. */
export function claudeCodeIntegrationId(name: string, taken: readonly string[]): string {
  const base =
    name
      .replace(/^claude\.ai\s+/i, "")
      .replace(/^plugin:/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "app";
  const start = /^[a-z0-9]/.test(base) ? base : `app-${base}`;
  if (!taken.includes(start)) return start;
  if (!taken.includes(`${start}-claude`)) return `${start}-claude`;
  for (let n = 2; ; n++) {
    const id = `${start}-claude-${n}`;
    if (!taken.includes(id)) return id;
  }
}
