import { describe, expect, it } from "vitest";
import { isSafeExternalUrl } from "./external-url.js";

describe("isSafeExternalUrl", () => {
  it.each(["https://github.com/org/repo/pull/1", "http://localhost:3000/"])("allows %s", (url) => {
    expect(isSafeExternalUrl(url)).toBe(true);
  });

  it.each([
    "file:///etc/passwd",
    "javascript:alert(1)",
    "vscode://open?file=x",
    "https://user:pass@example.com/",
    "not a url",
    "",
  ])("refuses %s", (url) => {
    expect(isSafeExternalUrl(url)).toBe(false);
  });
});
