import { existsSync, readFileSync } from "node:fs";
import { writeFileAtomic } from "./fs-util.js";

/** Encrypts with a key the OS keeps (Keychain, DPAPI, libsecret/kwallet). */
export interface Cipher {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
  /** Linux only: "basic_text" means no keyring was found and protection is weak. */
  backend(): string;
}

/**
 * Secrets (API keys, integration tokens, OAuth tokens) are encrypted with the
 * OS keychain's key via Electron safeStorage and kept in one file. They never go
 * into the database, automation files, command lines or logs.
 */
export class SecretStore {
  readonly #path: string;
  readonly #cipher: Cipher;
  #cache: Record<string, string> | null = null;

  constructor(path: string, cipher: Cipher) {
    this.#path = path;
    this.#cipher = cipher;
  }

  /** False when the OS offers no keychain; secrets are then refused, not stored in the clear. */
  get available(): boolean {
    return this.#cipher.isEncryptionAvailable() && this.#cipher.backend() !== "basic_text";
  }

  get(key: string): string | null {
    const encoded = this.#load()[key];
    if (encoded === undefined) return null;
    try {
      return this.#cipher.decryptString(Buffer.from(encoded, "base64"));
    } catch {
      return null;
    }
  }

  has(key: string): boolean {
    return key in this.#load();
  }

  set(key: string, value: string): void {
    if (!this.available) {
      throw new Error(
        "No system keychain is available, so Cronbird cannot store secrets safely. On Linux, install and unlock a Secret Service keyring (GNOME Keyring or KWallet).",
      );
    }
    const data = { ...this.#load(), [key]: this.#cipher.encryptString(value).toString("base64") };
    this.#save(data);
  }

  delete(key: string): void {
    const data = { ...this.#load() };
    if (!(key in data)) return;
    delete data[key];
    this.#save(data);
  }

  /** Removes every secret whose key starts with `prefix`. */
  deletePrefix(prefix: string): void {
    const data = Object.fromEntries(
      Object.entries(this.#load()).filter(([k]) => !k.startsWith(prefix)),
    );
    this.#save(data);
  }

  #load(): Record<string, string> {
    if (this.#cache) return this.#cache;
    if (!existsSync(this.#path)) {
      this.#cache = {};
      return this.#cache;
    }
    try {
      const parsed = JSON.parse(readFileSync(this.#path, "utf8")) as unknown;
      this.#cache =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, string>)
          : {};
    } catch {
      this.#cache = {};
    }
    return this.#cache;
  }

  #save(data: Record<string, string>): void {
    writeFileAtomic(this.#path, `${JSON.stringify(data, null, 2)}\n`, 0o600);
    this.#cache = data;
  }
}

export const secretKeys = {
  openAiKey: "provider:openai-api:key",
  integrationEnv: (integrationId: string, name: string) =>
    `integration:${integrationId}:env:${name}`,
  integrationOAuth: (integrationId: string) => `integration:${integrationId}:oauth`,
  /** The secret of the user's own OAuth client for this integration. */
  integrationOAuthClientSecret: (integrationId: string) =>
    `integration:${integrationId}:oauth-client-secret`,
  integrationPrefix: (integrationId: string) => `integration:${integrationId}:`,
};
