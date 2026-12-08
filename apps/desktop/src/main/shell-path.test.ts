import { delimiter } from "node:path";
import { describe, expect, it } from "vitest";
import { fullPath } from "./shell-path.js";

describe("fullPath", () => {
  it("keeps the existing PATH and adds common install folders", async () => {
    const path = await fullPath(
      { PATH: "/custom/bin", HOME: "/home/u", SHELL: "/bin/sh" },
      "linux",
    );
    const parts = path.split(delimiter);
    expect(parts).toContain("/custom/bin");
    expect(parts).toContain("/home/u/.local/bin");
    expect(new Set(parts).size).toBe(parts.length);
  });
});
