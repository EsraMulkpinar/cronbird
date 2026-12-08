import { delimiter } from "node:path";
import { describe, expect, it } from "vitest";
import { fullPath } from "./shell-path.js";

// The folders are joined with the host's path rules, so test on POSIX hosts.
describe.skipIf(process.platform === "win32")("fullPath", () => {
  it("keeps the existing PATH and adds common install folders", async () => {
    const path = await fullPath(
      { PATH: "/custom/bin", HOME: "/home/u", SHELL: "/bin/sh" },
      "linux",
    );
    const parts = path.split(delimiter);
    expect(parts[0]).toBe("/custom/bin");
    expect(parts).toContain("/home/u/.local/bin");
    expect(new Set(parts).size).toBe(parts.length);
  });
});
