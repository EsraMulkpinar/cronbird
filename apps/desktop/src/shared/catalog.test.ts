import { describe, expect, it } from "vitest";
import { CATALOG, catalogEntryFor, monogram } from "./catalog.js";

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

  it("finds an entry by url and makes a monogram", () => {
    expect(catalogEntryFor("https://mcp.linear.app/mcp")?.id).toBe("linear");
    expect(catalogEntryFor("https://example.com")).toBeUndefined();
    expect(monogram("monday.com")).toBe("M");
    expect(monogram("GitHub")).toBe("G");
  });
});
