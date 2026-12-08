import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildChildEnv } from "../src/env.js";
import { commonInstallDirs, findExecutable } from "../src/find-executable.js";
import {
  ClaudeCliRunner,
  CodexCliRunner,
  createRunner,
  OpenAiApiRunner,
  SUPPORTED_VERSIONS,
} from "../src/index.js";
import { LogTail, redact, tailBytes } from "../src/log.js";
import { quoteForCmd, windowsShim } from "../src/process.js";
import { checkVersion, compareVersions, parseVersion } from "../src/versions.js";
import { isWindows, removeDir, tempDir } from "./helpers.js";

describe("versions", () => {
  it("parses CLI version output", () => {
    expect(parseVersion("2.1.339 (Claude Code)")).toEqual([2, 1, 339]);
    expect(parseVersion("codex-cli 0.174.0")).toEqual([0, 174, 0]);
    expect(parseVersion("no version here")).toBeNull();
  });

  it("compares numerically, not as text", () => {
    expect(compareVersions([2, 1, 99], [2, 1, 339])).toBe(-1);
    expect(compareVersions([0, 174, 0], [0, 174, 0])).toBe(0);
    expect(compareVersions([1, 0, 0], [0, 999, 999])).toBe(1);
  });

  it("checks the supported range", () => {
    const range = { min: "1.2.0", testedMax: "1.4.0" };
    expect(checkVersion([1, 1, 9], range, "X")).toMatchObject({ ok: false });
    expect(checkVersion([1, 2, 0], range, "X")).toEqual({ ok: true });
    expect(checkVersion([1, 4, 0], range, "X")).toEqual({ ok: true });
    expect(checkVersion([1, 4, 1], range, "X")).toMatchObject({
      ok: true,
      warning: expect.any(String),
    });
  });

  it("has a range for each CLI", () => {
    for (const range of Object.values(SUPPORTED_VERSIONS)) {
      expect(parseVersion(range.min)).not.toBeNull();
    }
  });
});

describe("log tail", () => {
  it("redacts secrets split across chunks", () => {
    const secret = "tok_abcdefghijklmnopqrstuvwxyz";
    const tail = new LogTail([secret]);
    tail.append(`before ${secret.slice(0, 10)}`);
    tail.append(`${secret.slice(10)} after\n`);
    expect(tail.toString()).toBe("before [redacted] after\n");
  });

  it("keeps only the last 4 kB", () => {
    const tail = new LogTail([]);
    for (let i = 0; i < 1000; i++) tail.line(`line ${i} ${"x".repeat(20)}`);
    const out = tail.toString();
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(4096);
    expect(out).toContain("line 999");
    expect(out).not.toContain("line 1 ");
  });

  it("cuts at a character boundary", () => {
    expect(tailBytes("ağaç", 3)).toBe("aç");
  });

  it("ignores very short secrets", () => {
    expect(redact("a b c", ["b"])).toBe("a b c");
  });
});

describe("findExecutable", () => {
  it.skipIf(isWindows)("searches PATH, then common install dirs", async () => {
    const home = await tempDir("cronbird-home-");
    try {
      const local = path.join(home, ".local", "bin");
      await mkdir(local, { recursive: true });
      const exe = path.join(local, "cronbird-test-cli");
      await writeFile(exe, "#!/bin/sh\n");
      // Not executable yet: not found.
      expect(
        await findExecutable("cronbird-test-cli", { HOME: home, PATH: "/nonexistent" }),
      ).toBeNull();
      await chmod(exe, 0o755);
      expect(await findExecutable("cronbird-test-cli", { HOME: home, PATH: "/nonexistent" })).toBe(
        exe,
      );
      expect(await findExecutable("cronbird-missing-cli", { HOME: home, PATH: "" })).toBeNull();
    } finally {
      await removeDir(home);
    }
  });

  it("knows the usual install dirs", () => {
    const dirs = commonInstallDirs({ HOME: "/home/u" }, "darwin");
    expect(dirs).toContain("/opt/homebrew/bin");
    expect(dirs).toContain(path.join("/home/u", ".claude", "local"));
    const win = commonInstallDirs({ USERPROFILE: "C:\\Users\\u", APPDATA: "C:\\AppData" }, "win32");
    expect(win).toContain(path.join("C:\\AppData", "npm"));
  });
});

describe("child environment", () => {
  it("passes on allowlisted names and prefixes only", () => {
    const env = buildChildEnv(
      {
        HOME: "/h",
        PATH: "/usr/bin",
        LC_ALL: "C",
        SECRET: "x",
        ANTHROPIC_API_KEY: "k",
        NODE_OPTIONS: "-r x",
      },
      { prefixes: ["ANTHROPIC_"], set: { EXTRA: "1" } },
    );
    expect(env.HOME).toBe("/h");
    expect(env.LC_ALL).toBe("C");
    expect(env.ANTHROPIC_API_KEY).toBe("k");
    expect(env.EXTRA).toBe("1");
    expect(env.SECRET).toBeUndefined();
    expect(env.NODE_OPTIONS).toBeUndefined();
  });
});

describe("Windows .cmd shims", () => {
  it("runs .cmd files through cmd.exe with quoted, escaped arguments", () => {
    const { command, args } = windowsShim("C:\\npm\\claude.cmd", ["--tools", "", "a&b"], "win32");
    expect(command).toBe("cmd.exe");
    expect(args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
    expect(args[3]).toMatch(/^"C:\\npm\\claude\.cmd /);
    expect(args[3]).toContain('^^^"^^^"'); // the empty argument survives
    expect(args[3]).toContain("a^^^&b");
  });

  it("leaves other executables alone", () => {
    expect(windowsShim("C:\\bin\\codex.exe", ["x"], "win32")).toEqual({
      command: "C:\\bin\\codex.exe",
      args: ["x"],
    });
    expect(windowsShim("/usr/bin/claude.cmd", ["x"], "linux").command).toBe("/usr/bin/claude.cmd");
  });

  it("escapes quotes and backslashes", () => {
    expect(quoteForCmd('say "hi"')).toBe('^^^"say^^^ \\^^^"hi\\^^^"^^^"');
  });
});

describe("createRunner", () => {
  it("returns the runner for each provider", () => {
    const deps = { env: {}, getOpenAiKey: async () => null };
    expect(createRunner("claude-cli", deps)).toBeInstanceOf(ClaudeCliRunner);
    expect(createRunner("codex-cli", deps)).toBeInstanceOf(CodexCliRunner);
    expect(createRunner("openai-api", deps)).toBeInstanceOf(OpenAiApiRunner);
    expect(createRunner("codex-cli", deps).kind).toBe("codex-cli");
  });
});
