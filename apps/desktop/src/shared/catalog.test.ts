import { describe, expect, it } from "vitest";
import { CATALOG, catalogEntryFor, monogram, SETUP_GUIDE_HOSTS } from "./catalog.js";

/** A domain name, optionally with a leading `*.` (as the app's allowlist takes). */
const isValidHostPattern = (value: string) =>
  /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(value);

describe("tool catalog", () => {
  it("has unique ids and urls", () => {
    expect(new Set(CATALOG.map((e) => e.id)).size).toBe(CATALOG.length);
    expect(new Set(CATALOG.map((e) => e.url)).size).toBe(CATALOG.length);
  });

  it("is well formed", () => {
    for (const entry of CATALOG) {
      expect(entry.id).toMatch(/^[a-z0-9][a-z0-9-]{0,62}$/);
      expect(entry.name.trim()).not.toBe("");
      const url = new URL(entry.url);
      expect(url.protocol).toBe("https:");
      expect(url.username + url.password).toBe("");
      for (const text of [entry.description.en, entry.description.tr]) {
        const words = text.split(/\s+/).filter(Boolean).length;
        expect(words).toBeGreaterThanOrEqual(2);
        expect(words).toBeLessThanOrEqual(5);
      }
      expect(entry.allowedLinkHosts.length).toBeGreaterThan(0);
      for (const host of entry.allowedLinkHosts) expect(isValidHostPattern(host)).toBe(true);
    }
  });

  it("uses the GitHub sign-in only for GitHub", () => {
    expect(CATALOG.filter((e) => e.auth === "github").map((e) => e.id)).toEqual(["github"]);
  });

  it("gives every own-client entry, and only those, a setup guide and scopes", () => {
    for (const entry of CATALOG) {
      expect(entry.ownClient !== undefined).toBe(entry.auth === "oauth-client");
      if (!entry.ownClient) continue;
      expect(entry.ownClient.provider.trim()).not.toBe("");
      expect(new URL(entry.ownClient.guideUrl).protocol).toBe("https:");
      expect(entry.ownClient.scope.trim()).not.toBe("");
      expect(entry.ownClient.scope.split(" ").every((s) => s !== "")).toBe(true);
    }
    expect(SETUP_GUIDE_HOSTS).toEqual(["developers.google.com", "docs.slack.dev"]);
  });

  it("gives fixed redirect ports only where a vendor needs one, each its own", () => {
    const ports = CATALOG.flatMap((e) =>
      e.ownClient?.redirectPort ? [e.ownClient.redirectPort] : [],
    );
    expect(new Set(ports).size).toBe(ports.length);
    for (const port of ports) {
      expect(Number.isInteger(port)).toBe(true);
      expect(port).toBeGreaterThan(1024);
      expect(port).toBeLessThan(65536);
    }
    expect(CATALOG.find((e) => e.id === "gmail")?.ownClient?.redirectPort).toBeUndefined();
  });

  it("asks Slack only to read, search and post, as the user", () => {
    const slack = catalogEntryFor("https://mcp.slack.com/mcp");
    expect(slack?.auth).toBe("oauth-client");
    expect(slack?.allowedLinkHosts).toEqual(["slack.com"]);
    expect(slack?.ownClient?.redirectPort).toBe(47321);
    const scopes = slack?.ownClient?.scope.split(" ") ?? [];
    expect(scopes).toContain("chat:write");
    expect(scopes.every((s) => s === "chat:write" || /:(read|history)(\.|$)/.test(s))).toBe(true);
  });

  it("asks Gmail only to read and to compose, never for full mail access", () => {
    const gmail = catalogEntryFor("https://gmailmcp.googleapis.com/mcp/v1");
    expect(gmail?.allowedLinkHosts).toEqual(["mail.google.com"]);
    expect(gmail?.ownClient?.scope.split(" ")).toEqual([
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/gmail.compose",
    ]);
  });

  it("finds an entry by url and makes a monogram", () => {
    expect(catalogEntryFor("https://mcp.linear.app/mcp")?.id).toBe("linear");
    expect(catalogEntryFor("https://mcp.clickup.com/mcp")?.auth).toBe("oauth");
    expect(catalogEntryFor("https://example.com")).toBeUndefined();
    expect(monogram("monday.com")).toBe("M");
    expect(monogram("GitHub")).toBe("G");
  });

  it("says Gmail can reply, not only draft", () => {
    const gmail = CATALOG.find((e) => e.id === "gmail");
    expect(gmail?.description.en).toBe("Read and reply to email");
    expect(gmail?.description.tr).toBe("E-posta okuma ve yanıtlama");
  });
});
