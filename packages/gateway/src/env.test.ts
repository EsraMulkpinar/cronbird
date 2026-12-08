import { describe, expect, it } from "vitest";
import { stdioEnv } from "./env.js";

describe("stdioEnv", () => {
  it("passes on only the allowed variables plus the integration's secrets", () => {
    const env = stdioEnv({ TOKEN: "t" }, { PATH: "/bin", HOME: "/h", AWS_SECRET: "x" });
    expect(env.PATH).toBe("/bin");
    expect(env.TOKEN).toBe("t");
    expect("AWS_SECRET" in env).toBe(false);
  });

  it("never masks a variable it sets under another spelling (Windows is case-insensitive)", () => {
    const env = stdioEnv({}, { SystemRoot: "C:\\Windows" });
    const spellings = Object.entries(env).filter(([k]) => k.toLowerCase() === "systemroot");
    expect(spellings).toEqual([["SystemRoot", "C:\\Windows"]]);
  });
});
