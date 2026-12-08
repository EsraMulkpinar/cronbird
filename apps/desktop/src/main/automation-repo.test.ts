import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Automation } from "@cronbird/core";
import { DEFAULT_LIMITS } from "@cronbird/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AutomationRepo } from "./automation-repo.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cronbird-automations-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const input: Omit<Automation, "id"> = {
  name: "Morning summary",
  description: "",
  enabled: true,
  provider: "claude-cli",
  model: "",
  schedule: { cron: "0 9 * * 1-5", timeZone: "Europe/Istanbul", catchUpMinutes: 60 },
  readTools: [{ integrationId: "github", tool: "list" }],
  actionTools: [],
  limits: DEFAULT_LIMITS,
  language: "en",
  prompt: "Summarise.",
};

describe("AutomationRepo", () => {
  it("creates a file named after the automation and reads it back", () => {
    const repo = new AutomationRepo(dir);
    const result = repo.save(input);
    expect(result).toEqual({ ok: true, id: "morning-summary" });
    expect(readFileSync(join(dir, "morning-summary.md"), "utf8")).toContain(
      "name: Morning summary",
    );
    expect(new AutomationRepo(dir).get("morning-summary")?.automation?.prompt).toBe("Summarise.");
  });

  it("does not overwrite another automation with the same name", () => {
    const repo = new AutomationRepo(dir);
    repo.save(input);
    expect(repo.save(input)).toEqual({ ok: true, id: "morning-summary-2" });
  });

  it("keeps the id when renamed", () => {
    const repo = new AutomationRepo(dir);
    repo.save(input);
    repo.save({ ...input, name: "Daily digest" }, "morning-summary");
    expect(repo.list().map((f) => [f.id, f.automation?.name])).toEqual([
      ["morning-summary", "Daily digest"],
    ]);
  });

  it("returns validation errors instead of writing a broken file", () => {
    const repo = new AutomationRepo(dir);
    const result = repo.save({ ...input, schedule: { ...input.schedule, cron: "nope" } });
    expect(result.ok).toBe(false);
    expect(repo.list()).toEqual([]);
  });

  it("lists broken files with their errors", () => {
    writeFileSync(join(dir, "broken.md"), "---\nname: x\n---\n");
    const [file] = new AutomationRepo(dir).list();
    expect(file?.automation).toBeNull();
    expect(file?.errors.length).toBeGreaterThan(0);
  });

  it("refuses path tricks in ids", () => {
    expect(new AutomationRepo(dir).save(input, "../escape").ok).toBe(false);
  });
});
