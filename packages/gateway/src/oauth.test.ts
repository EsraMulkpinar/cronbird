import { describe, expect, it } from "vitest";
import { memoryOAuthStorage } from "../test/helpers.js";
import { NeedsAuthError } from "./classify.js";
import { StoredOAuthProvider } from "./oauth.js";
import { sameSecret, startRedirectServer } from "./redirect-server.js";

async function get(url: string): Promise<{ status: number; body: string }> {
  const res = await fetch(url);
  return { status: res.status, body: await res.text() };
}

describe("redirect server", () => {
  it("ignores a callback with the wrong state and resolves with the right one", async () => {
    const server = await startRedirectServer({ state: "expected-state" });
    expect(server.redirectUrl).toBe(`http://127.0.0.1:${server.port}/callback`);

    const forged = await get(`${server.redirectUrl}?code=evil&state=other`);
    expect(forged.status).toBe(400);
    const missing = await get(`${server.redirectUrl}?code=evil`);
    expect(missing.status).toBe(400);

    const ok = await get(`${server.redirectUrl}?code=good-code&state=expected-state`);
    expect(ok.status).toBe(200);
    expect(ok.body).toContain("You can close this tab");
    await expect(server.code).resolves.toBe("good-code");
  });

  it("rejects when the authorization server reports an error", async () => {
    const server = await startRedirectServer({ state: "s" });
    await get(`${server.redirectUrl}?error=access_denied&state=s`);
    await expect(server.code).rejects.toThrow(/access_denied/);
  });

  it("gives up after its timeout", async () => {
    const server = await startRedirectServer({ state: "s", timeoutMs: 20 });
    await expect(server.code).rejects.toThrow(/timed out/);
  });

  it("is cancelled by close", async () => {
    const server = await startRedirectServer({ state: "s" });
    server.close();
    await expect(server.code).rejects.toThrow(/cancelled/);
  });

  it("reuses the preferred port when it is free and falls back when it is taken", async () => {
    const first = await startRedirectServer({ state: "a" });
    const second = await startRedirectServer({ state: "b", preferredPort: first.port });
    expect(second.port).not.toBe(first.port);
    first.close();
    second.close();
    await first.code.catch(() => undefined);
    const third = await startRedirectServer({ state: "c", preferredPort: first.port });
    expect(third.port).toBe(first.port);
    third.close();
  });

  it("uses a fixed port on localhost and never falls back when it is taken", async () => {
    const probe = await startRedirectServer({ state: "p" });
    const port = probe.port;
    probe.close();
    await probe.code.catch(() => undefined);

    const fixed = await startRedirectServer({ state: "f", fixedPort: port });
    expect(fixed.port).toBe(port);
    expect(fixed.redirectUrl).toBe(`http://localhost:${port}/callback`);
    await expect(startRedirectServer({ state: "g", fixedPort: port })).rejects.toThrow(
      `Port ${port} is in use`,
    );
    const ok = await get(`http://127.0.0.1:${port}/callback?code=c&state=f`);
    expect(ok.status).toBe(200);
    await expect(fixed.code).resolves.toBe("c");
  });

  it("compares secrets exactly", () => {
    expect(sameSecret("abc", "abc")).toBe(true);
    expect(sameSecret("abc", "abd")).toBe(false);
    expect(sameSecret("abc", "abcd")).toBe(false);
  });
});

describe("StoredOAuthProvider", () => {
  it("never registers a client or opens a browser outside an interactive sign-in", async () => {
    const storage = memoryOAuthStorage();
    const provider = new StoredOAuthProvider({
      integrationId: "x",
      clientName: "Cronbird",
      storage,
      initial: null,
    });
    expect(() => provider.clientInformation()).toThrow(NeedsAuthError);
    expect(() => provider.state()).toThrow(NeedsAuthError);
    await expect(
      provider.redirectToAuthorization(new URL("https://auth.example/authorize")),
    ).rejects.toBeInstanceOf(NeedsAuthError);
  });

  it("persists client information and tokens, and invalidates them by scope", async () => {
    const storage = memoryOAuthStorage();
    const opened: string[] = [];
    const provider = new StoredOAuthProvider({
      integrationId: "x",
      clientName: "Cronbird",
      storage,
      initial: null,
      interactive: {
        redirectUrl: "http://127.0.0.1:5555/callback",
        state: "s",
        openBrowser: async (url) => {
          opened.push(url.toString());
        },
      },
    });
    expect(provider.clientMetadata.redirect_uris).toEqual(["http://127.0.0.1:5555/callback"]);
    expect(provider.clientMetadata.token_endpoint_auth_method).toBe("none");
    await provider.saveClientInformation({ client_id: "c1" });
    await provider.saveTokens({ access_token: "at", token_type: "Bearer" });
    expect(storage.data.get("x")).toEqual({
      clientInformation: { client_id: "c1" },
      redirectUrl: "http://127.0.0.1:5555/callback",
      tokens: { access_token: "at", token_type: "Bearer" },
    });
    await provider.invalidateCredentials("tokens");
    expect(storage.data.get("x")?.tokens).toBeUndefined();
    expect(storage.data.get("x")?.clientInformation).toEqual({ client_id: "c1" });
    await provider.invalidateCredentials("all");
    expect(storage.data.get("x")).toEqual({ redirectUrl: "http://127.0.0.1:5555/callback" });

    await provider.redirectToAuthorization(new URL("https://auth.example/authorize?x=1"));
    expect(opened).toEqual(["https://auth.example/authorize?x=1"]);
    provider.saveCodeVerifier("v");
    expect(provider.codeVerifier()).toBe("v");
  });
});
