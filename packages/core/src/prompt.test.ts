import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "./automation-file.js";
import type { Automation } from "./domain.js";
import { buildRunPrompt } from "./prompt.js";

const automation: Automation = {
  id: "note",
  name: "Note",
  description: "",
  enabled: true,
  provider: "claude-cli",
  model: "",
  schedule: { cron: "0 10 13 12 *", timeZone: "Europe/Istanbul", catchUpMinutes: 120 },
  readTools: [{ integrationId: "notion", tool: "notion-search" }],
  actionTools: [],
  limits: { ...DEFAULT_LIMITS },
  language: "tr",
  prompt: "Create a short note.",
};
const ctx = {
  now: new Date("2026-12-12T10:00:00Z"),
  tools: [{ name: "notion__notion-search", description: "Search" }],
  dryRun: false,
};

describe("buildRunPrompt", () => {
  it("tells an agent without actions not to promise drafts or approval", () => {
    const prompt = buildRunPrompt(automation, { ...ctx, actionTools: [] });
    expect(prompt).toContain("has no actions");
    expect(prompt).toContain("nothing to approve");
    expect(prompt).not.toContain("You may propose these actions");
  });

  it("lists the actions an automation may propose", () => {
    const prompt = buildRunPrompt(
      { ...automation, actionTools: [{ integrationId: "notion", tool: "notion-create-pages" }] },
      { ...ctx, actionTools: ["notion/notion-create-pages"] },
    );
    expect(prompt).toContain("You may propose these actions");
    expect(prompt).toContain("notion/notion-create-pages");
    expect(prompt).not.toContain("has no actions");
  });

  it("asks for a short plain note in the automation's language", () => {
    const prompt = buildRunPrompt(automation, { ...ctx, actionTools: [] });
    expect(prompt).toContain("- note: what you checked and what you found");
    expect(prompt).toContain("sentences in tr");
    expect(prompt).toContain("No ids, no tool names, no API terms.");
  });
});
