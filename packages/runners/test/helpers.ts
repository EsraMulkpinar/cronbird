import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { GatewayEndpoint, RunRequest } from "@cronbird/core";

export const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
export const isWindows = process.platform === "win32";

export async function tempDir(prefix = "cronbird-runners-"): Promise<string> {
  return mkdtemp(path.join(tmpdir(), prefix));
}

export async function removeDir(dir: string): Promise<void> {
  // On Windows a just-killed process can hold the folder for a moment.
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/**
 * Writes an executable named `name` in `dir` that runs a fixture script with
 * this Node and the given extra environment (set inside the shim, so it
 * survives the runner's environment filtering). A `.cmd` file on Windows.
 */
export async function makeShim(
  dir: string,
  name: string,
  script: string,
  env: Record<string, string> = {},
): Promise<string> {
  const target = path.join(FIXTURES, script);
  if (isWindows) {
    const file = path.join(dir, `${name}.cmd`);
    const sets = Object.entries(env).map(([k, v]) => `set "${k}=${v}"`);
    await writeFile(
      file,
      ["@echo off", ...sets, `"${process.execPath}" "${target}" %*`, ""].join("\r\n"),
    );
    return file;
  }
  const file = path.join(dir, name);
  const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
  const exports = Object.entries(env).map(([k, v]) => `export ${k}=${q(v)}`);
  await writeFile(
    file,
    ["#!/bin/sh", ...exports, `exec ${q(process.execPath)} ${q(target)} "$@"`, ""].join("\n"),
  );
  await chmod(file, 0o755);
  return file;
}

export interface Recorded {
  readonly argv: string[];
  readonly env: Record<string, string>;
  readonly cwd: string;
  readonly stdin: string;
}

export async function readRecord(file: string): Promise<Recorded> {
  return JSON.parse(await readFile(file, "utf8")) as Recorded;
}

export function makeRequest(
  gateway: GatewayEndpoint,
  workDir: string,
  overrides: Partial<RunRequest> = {},
): RunRequest {
  return {
    runId: "run-1",
    prompt: "Check open pull requests and report what needs me.\nSecond line.",
    model: "",
    gateway,
    timeoutMs: 20_000,
    maxBudgetUsd: 0.5,
    workDir,
    signal: new AbortController().signal,
    ...overrides,
  };
}

/** True while a process with this pid exists. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function waitFor(
  check: () => boolean | Promise<boolean>,
  timeoutMs = 5000,
): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("condition not met in time");
}
