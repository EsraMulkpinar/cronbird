import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";

/** The connection needs the user to sign in again (HTTP integrations). */
export class NeedsAuthError extends Error {
  constructor(message = "This integration needs to be authorized again.") {
    super(message);
    this.name = "NeedsAuthError";
  }
}

/**
 * JSON-RPC errors a server sends when it rejected a request before acting on it.
 * Anything else the server or the SDK reports (internal errors, timeouts, a
 * closed connection, a result that does not parse) may have happened after the
 * tool ran.
 */
const REJECTED_CODES: ReadonlySet<number> = new Set([
  ErrorCode.ParseError,
  ErrorCode.InvalidRequest,
  ErrorCode.MethodNotFound,
  ErrorCode.InvalidParams,
]);

/** Network errors that mean no connection was made, so nothing was delivered. */
const NOT_CONNECTED_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ERR_INVALID_URL",
]);

/**
 * Was the request certainly not acted on, given that the transport failed to
 * send it with `error`? Conservative: when unsure, false.
 */
export function sendFailureIsDefinite(error: unknown): boolean {
  if (error instanceof NeedsAuthError || error instanceof UnauthorizedError) return true;
  if (error instanceof StreamableHTTPError) {
    // 4xx: the server refused the HTTP request. 5xx or unknown: it may have run.
    return error.code !== undefined && error.code >= 400 && error.code < 500;
  }
  if (error instanceof Error && error.message === "Not connected") return true;
  return causeCodes(error).some((code) => NOT_CONNECTED_CODES.has(code));
}

/** Was the request certainly not acted on, given that the call rejected with `error` after it was sent? */
export function responseErrorIsDefinite(error: unknown): boolean {
  return error instanceof McpError && REJECTED_CODES.has(error.code);
}

/** Does `error` mean the connection is no longer usable? */
export function isConnectionError(error: unknown): boolean {
  return error instanceof McpError && error.code === ErrorCode.ConnectionClosed;
}

export function isAuthError(error: unknown): boolean {
  return (
    error instanceof NeedsAuthError ||
    error instanceof UnauthorizedError ||
    (error instanceof StreamableHTTPError && error.code === 401)
  );
}

function causeCodes(error: unknown): string[] {
  const codes: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== null && typeof current === "object"; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") codes.push(code);
    const errors = (current as { errors?: unknown }).errors;
    if (Array.isArray(errors)) {
      for (const inner of errors) codes.push(...causeCodes(inner));
    }
    current = (current as { cause?: unknown }).cause;
  }
  return codes;
}
