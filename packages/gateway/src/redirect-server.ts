import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const REDIRECT_TIMEOUT_MS = 5 * 60_000;

export interface RedirectServer {
  /** `http://127.0.0.1:<port>/callback`, or `http://localhost:<port>/callback` on a fixed port. */
  readonly redirectUrl: string;
  readonly port: number;
  /** Resolves with the authorization code of the first callback whose `state` matches. */
  readonly code: Promise<string>;
  close(): void;
}

export interface RedirectServerOptions {
  readonly state: string;
  /** Port to try first (a client registered earlier with that redirect URL); 0 or taken: random. */
  readonly preferredPort?: number;
  /**
   * The one port to use, for a client whose redirect URL is registered with
   * the vendor (`http://localhost:<port>/callback`). Taken: fails, never random.
   */
  readonly fixedPort?: number;
  readonly timeoutMs?: number;
}

const PAGE = (message: string) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Cronbird</title>
<style>body{font:16px system-ui,sans-serif;margin:4rem auto;max-width:28rem;text-align:center}</style>
</head><body><p>${message}</p></body></html>`;

/**
 * A one-shot loopback HTTP server that receives the OAuth redirect. It ignores
 * callbacks whose `state` does not match (they cannot belong to this flow),
 * answers the matching one with a small page and closes. Gives up after five
 * minutes.
 */
export async function startRedirectServer(options: RedirectServerOptions): Promise<RedirectServer> {
  let resolveCode!: (code: string) => void;
  let rejectCode!: (error: Error) => void;
  const code = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  // A rejection nobody waits for yet must not crash the process.
  code.catch(() => undefined);

  let done = false;
  const handler: RequestListener = (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method !== "GET" || url.pathname !== "/callback") {
      res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
      return;
    }
    const send = (status: number, message: string) =>
      res
        .writeHead(status, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
        })
        .end(PAGE(message));
    if (done || !sameSecret(url.searchParams.get("state") ?? "", options.state)) {
      send(400, "This sign-in link is not valid. Start the sign-in again from Cronbird.");
      return;
    }
    const error = url.searchParams.get("error");
    const authCode = url.searchParams.get("code");
    if (error !== null || authCode === null || authCode === "") {
      finish();
      send(400, "Sign-in was not completed. You can close this tab.");
      rejectCode(new Error(`authorization failed: ${error ?? "no code returned"}`));
      return;
    }
    finish();
    send(200, "Cronbird is connected. You can close this tab.");
    resolveCode(authCode);
  };
  const server = createServer(handler);
  // "localhost" may resolve to ::1 first; listen there too, so the browser
  // never reaches another program on that port.
  let server6: Server | null = null;

  const timer = setTimeout(() => {
    finish();
    rejectCode(new Error("authorization timed out"));
  }, options.timeoutMs ?? REDIRECT_TIMEOUT_MS);
  timer.unref();

  function finish() {
    done = true;
    clearTimeout(timer);
    for (const s of [server, server6]) {
      s?.close();
      s?.closeIdleConnections();
    }
  }

  const fixed = options.fixedPort;
  let port: number;
  try {
    port = fixed
      ? await listen(server, fixed, "127.0.0.1")
      : await listen(server, options.preferredPort ?? 0, "127.0.0.1").catch((error: unknown) => {
          if (options.preferredPort) return listen(server, 0, "127.0.0.1");
          throw error;
        });
    if (fixed) {
      server6 = createServer(handler);
      await listen(server6, fixed, "::1").catch((error: NodeJS.ErrnoException) => {
        // No IPv6 loopback on this machine: 127.0.0.1 alone is enough.
        if (error.code === "EADDRINUSE") throw error;
        server6 = null;
      });
    }
  } catch (error) {
    finish();
    if (fixed && (error as NodeJS.ErrnoException).code === "EADDRINUSE") {
      throw new Error(
        `Port ${fixed} is in use by another program. The sign-in must come back to http://localhost:${fixed}/callback; close that program and try again.`,
      );
    }
    throw error;
  }
  return {
    redirectUrl: fixed ? `http://localhost:${port}/callback` : `http://127.0.0.1:${port}/callback`,
    port,
    code,
    close() {
      if (done) return;
      finish();
      rejectCode(new Error("authorization cancelled"));
    },
  };
}

function listen(server: Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once("error", onError);
    server.listen(port, host, () => {
      server.off("error", onError);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

/** Constant-time string comparison. */
export function sameSecret(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}
