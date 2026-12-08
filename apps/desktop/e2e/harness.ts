import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { _electron, type ElectronApplication, type Page } from "@playwright/test";

const FIXTURES = join(import.meta.dirname, "fixtures");
const APP_DIR = join(import.meta.dirname, "..");

export interface Harness {
  app: ElectronApplication;
  page: Page;
  dir: string;
  sentFile: string;
}

/**
 * Starts the built app with its own data folder and a fake `claude` CLI on
 * PATH. Nothing leaves the machine: the integration is a local stdio server.
 */
export async function launch(): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "cronbird-e2e-"));
  const bin = join(dir, "bin");
  const sentFile = join(dir, "sent.jsonl");
  writeShim(bin, "claude", join(FIXTURES, "fake-claude.mjs"));
  const app = await _electron.launch({
    // GitHub's Linux runners block the Chromium sandbox (AppArmor); tests only.
    args: process.env.CI && process.platform === "linux" ? [APP_DIR, "--no-sandbox"] : [APP_DIR],
    env: {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
      CRONBIRD_USER_DATA: join(dir, "data"),
      CRONBIRD_AUTOMATIONS_DIR: join(dir, "automations"),
      CRONBIRD_SHOW: "1",
    },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  return { app, page, dir, sentFile };
}

function writeShim(dir: string, name: string, script: string): void {
  mkdirSync(dir, { recursive: true });
  if (process.platform === "win32") {
    writeFileSync(
      join(dir, `${name}.cmd`),
      `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`,
    );
  } else {
    const file = join(dir, name);
    writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
    chmodSync(file, 0o755);
  }
}

export const chatServer = join(FIXTURES, "chat-server.mjs");
