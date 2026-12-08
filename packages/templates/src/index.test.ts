import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isSlug, parseAutomationFile, toolRefKey } from "@cronbird/core";
import { describe, expect, it } from "vitest";
import {
  getTemplate,
  listTemplates,
  TEMPLATE_IDS,
  templateSource,
  templateToAutomationText,
} from "./index.js";

const dir = join(import.meta.dirname, "..", "templates");

describe("templates", () => {
  it("bundles every file in templates/", () => {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .map((f) => f.slice(0, -3))
      .sort();
    expect([...TEMPLATE_IDS].sort()).toEqual(files);
    for (const id of files) {
      expect(templateSource(id)).toBe(readFileSync(join(dir, `${id}.md`), "utf8"));
    }
  });

  it("lists templates with slug ids, needs and suggested tools", () => {
    const templates = listTemplates();
    expect(templates).toHaveLength(5);
    for (const t of templates) {
      expect(isSlug(t.id)).toBe(true);
      expect(t.name.length).toBeGreaterThan(0);
      expect(t.description.length).toBeGreaterThan(0);
      expect(t.needs.length).toBeGreaterThan(0);
      expect(t.suggestedReadTools.length).toBeGreaterThan(0);
      expect(t.schedule.timeZone).toBe("UTC");
      // Weekdays only.
      expect(t.schedule.cron.split(" ")[4]).toBe("1-5");
    }
    expect(getTemplate("unanswered-mentions")?.suggestedActionTools).toEqual([
      "slack/slack_send_message",
    ]);
    expect(getTemplate("pr-review-comments")?.needs).toEqual(["GitHub"]);
    expect(getTemplate("nope")).toBeNull();
  });

  it("produces automation files that parse after overrides", () => {
    for (const t of listTemplates()) {
      const text = templateToAutomationText(t.id, {
        timeZone: "Europe/Istanbul",
        provider: "codex-cli",
        readTools: t.suggestedReadTools.map((r) => r.replace(/^github\//, "gh/")),
        actionTools: [...t.suggestedActionTools],
      });
      const parsed = parseAutomationFile(t.id, text);
      if (!parsed.ok) throw new Error(`${t.id}: ${parsed.errors.join("; ")}`);
      const a = parsed.automation;
      expect(a.provider).toBe("codex-cli");
      expect(a.schedule.timeZone).toBe("Europe/Istanbul");
      expect(a.schedule.cron).toBe(t.schedule.cron);
      expect(a.language).toBe("en");
      expect(a.prompt).toBe(t.prompt);
      expect(a.readTools.every((r) => r.integrationId !== "github")).toBe(true);
      expect(a.actionTools.map(toolRefKey)).toEqual(t.suggestedActionTools);
    }
  });

  it("accepts ToolRefs and refuses malformed tool references", () => {
    const text = templateToAutomationText("assigned-issues", {
      timeZone: "UTC",
      provider: "claude-cli",
      readTools: [{ integrationId: "work-github", tool: "search_issues" }],
      actionTools: [],
    });
    expect(text).toContain("work-github/search_issues");
    expect(() =>
      templateToAutomationText("assigned-issues", {
        timeZone: "UTC",
        provider: "claude-cli",
        readTools: ["no-slash"],
        actionTools: [],
      }),
    ).toThrow(/not a tool reference/);
  });

  it("proposes actions only with a precondition and an editable field", () => {
    for (const t of listTemplates()) {
      if (t.suggestedActionTools.length === 0) {
        expect(t.prompt).toMatch(/do not propose actions/i);
      } else {
        expect(t.prompt).toMatch(/precondition/);
        expect(t.prompt).toMatch(/editable/);
      }
      // Every template tells the agent what subject and facts to report.
      expect(t.prompt).toMatch(/subject:/);
      expect(t.prompt).toMatch(/facts:/);
    }
  });

  it("contains nothing specific to a company or person", () => {
    const denied = [
      /clickup/i,
      /jira/i,
      /linear\.app/i,
      /\b[A-Z]{2,6}-\d+\b/, // ticket ids like ABC-123
      /\.(internal|corp|local)\b/i,
      /@[a-z0-9-]+\.(com|io|dev)/i, // e-mail addresses
      /esra/i,
      /stella/i,
      /ahmet/i,
      /istanbul/i,
    ];
    for (const id of TEMPLATE_IDS) {
      const text = templateSource(id) ?? "";
      for (const pattern of denied) expect(text, `${id} matches ${pattern}`).not.toMatch(pattern);
    }
  });

  it("has Turkish names and descriptions for every template", () => {
    const en = listTemplates("en");
    const tr = listTemplates("tr");
    expect(tr.map((t) => t.id)).toEqual(en.map((t) => t.id));
    for (const [i, t] of tr.entries()) {
      expect(t.name).not.toBe(en[i]?.name);
      expect(t.description).not.toBe(en[i]?.description);
    }
  });
});
