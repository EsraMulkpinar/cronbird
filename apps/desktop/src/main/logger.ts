import { appendFileSync, chmodSync, mkdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";

const MAX_BYTES = 1_000_000;

/**
 * A plain log file in the user's data folder, for the user to read or attach
 * to a bug report. Nothing is sent anywhere. Secrets are never passed here.
 */
export class Logger {
  readonly #path: string;
  readonly #echo: boolean;

  constructor(dir: string, echo: boolean) {
    // Logs can hold MCP server output; only the user may read them.
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.#path = join(dir, "cronbird.log");
    this.#echo = echo;
    // Tighten files an earlier version created with default permissions.
    if (process.platform !== "win32") {
      for (const [path, mode] of [
        [dir, 0o700],
        [this.#path, 0o600],
        [`${this.#path}.1`, 0o600],
      ] as const) {
        try {
          chmodSync(path, mode);
        } catch {
          // Not there yet.
        }
      }
    }
  }

  get path(): string {
    return this.#path;
  }

  info(message: string): void {
    this.#write("info", message);
  }

  error(message: string, error?: unknown): void {
    const detail =
      error instanceof Error
        ? ` ${error.stack ?? error.message}`
        : error
          ? ` ${String(error)}`
          : "";
    this.#write("error", `${message}${detail}`);
  }

  #write(level: string, message: string): void {
    const line = `${new Date().toISOString()} ${level} ${message}\n`;
    if (this.#echo) process.stderr.write(line);
    try {
      if ((statSync(this.#path, { throwIfNoEntry: false })?.size ?? 0) > MAX_BYTES) {
        renameSync(this.#path, `${this.#path}.1`);
      }
      appendFileSync(this.#path, line, { mode: 0o600 });
    } catch {
      // Logging must never break the app.
    }
  }
}
