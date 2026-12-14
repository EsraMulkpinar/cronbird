import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Cronbird's check on every tool call Claude Code makes, as an HTTP hook
 * (ADR 18). Claude Code posts each PreToolUse, PostToolUse and
 * PostToolUseFailure event to a loopback URL with a random path; the gate
 * answers PreToolUse with "deny" or no decision. It never grants a call: what
 * may run is still decided by `--allowedTools` and `dontAsk`, and the gate can
 * only take calls away (wrong tool, wrong arguments, over the limit).
 */
export interface HookPolicy {
  /** null: no objection (the permission rules decide); a string: denied, with this reason. */
  preToolUse(name: string, input: unknown): string | null;
  postToolUse?(name: string, input: unknown, response: unknown): void;
  postToolUseFailure?(name: string, input: unknown, error: string): void;
}

export interface HookGate {
  /** The `--settings` JSON that registers the hooks. Holds the secret URL: write it to a private file. */
  readonly settings: string;
  close(): Promise<void>;
}

const MAX_BODY = 4 * 1024 * 1024;

export async function startHookGate(policy: HookPolicy): Promise<HookGate> {
  const secret = randomBytes(24).toString("base64url");
  const path = `/hook/${secret}`;
  const server: Server = createServer((req, res) => {
    if (req.method !== "POST" || req.url !== path) {
      res.writeHead(404).end();
      return;
    }
    readBody(req)
      .then((body) => {
        const answer = handle(policy, body);
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
      })
      .catch(() => {
        // A body that cannot be read: refuse the call it was about.
        res
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify(deny("Cronbird could not read this tool call.")));
      });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${port}${path}`;
  const hook = [{ matcher: "*", hooks: [{ type: "http", url, timeout: 30 }] }];
  return {
    settings: `${JSON.stringify({
      hooks: { PreToolUse: hook, PostToolUse: hook, PostToolUseFailure: hook },
    })}\n`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** One hook event; exported for tests. */
export function handle(policy: HookPolicy, body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object") return deny("Cronbird could not read this tool call.");
  const event = body as Record<string, unknown>;
  const name = typeof event.tool_name === "string" ? event.tool_name : "";
  const input = event.tool_input;
  switch (event.hook_event_name) {
    case "PreToolUse": {
      const reason = name ? policy.preToolUse(name, input) : "A tool call without a name.";
      return reason === null ? {} : deny(reason);
    }
    case "PostToolUse":
      policy.postToolUse?.(name, input, event.tool_response);
      return {};
    case "PostToolUseFailure":
      policy.postToolUseFailure?.(
        name,
        input,
        typeof event.error === "string" ? event.error : "the tool failed",
      );
      return {};
    default:
      return {};
  }
}

function deny(reason: string): Record<string, unknown> {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
  };
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}
