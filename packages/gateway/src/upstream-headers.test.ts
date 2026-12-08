import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { integration, memoryOAuthStorage } from "../test/helpers.js";
import { UpstreamPool } from "./upstream.js";

function listen(handler: Parameters<typeof createServer>[1]) {
  const s = createServer(handler);
  return new Promise<{ url: string; close: () => void }>((r) =>
    s.listen(0, "127.0.0.1", () =>
      r({ url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => s.close() }),
    ),
  );
}

it("sends secret headers only to the server, not to an OAuth host on another origin", async () => {
  const seenAtB: Record<string, string | undefined>[] = [];
  const b = await listen((req, res) => {
    seenAtB.push({
      path: req.url,
      authorization: req.headers.authorization,
      xkey: req.headers["x-api-key"] as string,
    });
    res.writeHead(404).end();
  });
  let aUrl = "";
  const a = await listen((req, res) => {
    if (req.url?.startsWith("/.well-known/oauth-protected-resource")) {
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ resource: `${aUrl}/mcp`, authorization_servers: [b.url] }));
      return;
    }
    res
      .writeHead(401, {
        "www-authenticate": `Bearer resource_metadata="${aUrl}/.well-known/oauth-protected-resource"`,
      })
      .end();
  });
  aUrl = a.url;
  const pool = new UpstreamPool({
    clientInfo: { name: "t", version: "0" },
    resolveSecretEnv: async (_id, names) =>
      Object.fromEntries(names.map((n) => [n, `SECRET-${n}`])),
    oauthStorage: memoryOAuthStorage(),
    openBrowser: async () => {},
    connectTimeoutMs: 5000,
  });
  const i = integration("x", [], {
    type: "http",
    url: `${a.url}/mcp`,
    secretHeaders: ["Authorization", "X-Api-Key"],
  });
  await pool.listTools(i).catch(() => undefined);
  await pool.closeAll();
  a.close();
  b.close();
  expect(seenAtB.length).toBeGreaterThan(0);
  for (const seen of seenAtB) {
    expect(seen.authorization).toBeUndefined();
    expect(seen.xkey).toBeUndefined();
  }
});
