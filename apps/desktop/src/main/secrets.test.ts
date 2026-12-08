import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Cipher, SecretStore } from "./secrets.js";

/** Reversible stand-in for safeStorage, so the test can see nothing is stored in the clear. */
const fakeCipher = (backend = "keychain"): Cipher => ({
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from([...Buffer.from(plain)].map((b) => b ^ 0x5a)),
  decryptString: (data) => Buffer.from([...data].map((b) => b ^ 0x5a)).toString(),
  backend: () => backend,
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cronbird-secrets-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("SecretStore", () => {
  it("round-trips and never writes the plain value", () => {
    const path = join(dir, "secrets.json");
    const store = new SecretStore(path, fakeCipher());
    store.set("k", "sk-very-secret");
    expect(store.get("k")).toBe("sk-very-secret");
    expect(readFileSync(path, "utf8")).not.toContain("sk-very-secret");
    expect(new SecretStore(path, fakeCipher()).get("k")).toBe("sk-very-secret");
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("refuses to store when only plain-text storage is available", () => {
    const store = new SecretStore(join(dir, "s.json"), fakeCipher("basic_text"));
    expect(store.available).toBe(false);
    expect(() => store.set("k", "v")).toThrow(/keychain/);
  });

  it("deletes by key and by prefix", () => {
    const store = new SecretStore(join(dir, "s.json"), fakeCipher());
    store.set("integration:a:env:X", "1");
    store.set("integration:a:oauth", "2");
    store.set("integration:b:oauth", "3");
    store.deletePrefix("integration:a:");
    expect(store.has("integration:a:oauth")).toBe(false);
    expect(store.get("integration:b:oauth")).toBe("3");
    store.delete("integration:b:oauth");
    expect(store.get("integration:b:oauth")).toBeNull();
  });
});
