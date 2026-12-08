import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GH_MISSING, GH_NOT_SIGNED_IN, ghCli } from "./gh-cli.js";

const unix = process.platform !== "win32";

function fakeGh(script: string): { file: string; env: NodeJS.ProcessEnv } {
  const dir = mkdtempSync(join(tmpdir(), "cronbird-gh-"));
  const file = join(dir, "gh");
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
  return { file, env: { PATH: dir, HOME: dir } };
}

describe.runIf(unix)("gh cli", () => {
  it("reads the token with gh auth token for github.com", async () => {
    const { file, env } = fakeGh(
      'if [ "$1 $2 $3 $4" = "auth token --hostname github.com" ]; then echo gho_0123456789abcdef; else exit 2; fi',
    );
    const gh = ghCli(env, 5000, async () => file);
    expect(await gh.available()).toBe(true);
    expect(await gh.token()).toBe("gho_0123456789abcdef");
  });

  it("says plainly when gh is not signed in", async () => {
    const { file, env } = fakeGh("echo 'not logged in: secret-ish' >&2; exit 1");
    const gh = ghCli(env, 5000, async () => file);
    await expect(gh.token()).rejects.toThrow(GH_NOT_SIGNED_IN);
  });

  it("says when gh is missing", async () => {
    const gh = ghCli({}, 5000, async () => null);
    expect(await gh.available()).toBe(false);
    await expect(gh.token()).rejects.toThrow(GH_MISSING);
  });
});
