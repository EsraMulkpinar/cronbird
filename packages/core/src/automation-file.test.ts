import { describe, expect, it } from "vitest";
import { parseAutomationFile, serializeAutomation, slugify } from "./automation-file.js";

const file = `---
name: Review comments
provider: claude-cli
schedule:
  cron: "0 9-18 * * 1-5"
  timeZone: Europe/Istanbul
tools:
  read: [github/list_pull_requests, github/get_comments]
  actions: [github/add_comment]
---

Find my pull requests with unanswered review comments.
`;

describe("parseAutomationFile", () => {
  it("reads front matter and instructions, filling defaults", () => {
    const result = parseAutomationFile("review-comments", file);
    if (!result.ok) throw new Error(result.errors.join("; "));
    const a = result.automation;
    expect(a.id).toBe("review-comments");
    expect(a.enabled).toBe(true);
    expect(a.schedule.catchUpMinutes).toBe(120);
    expect(a.readTools).toEqual([
      { integrationId: "github", tool: "list_pull_requests" },
      { integrationId: "github", tool: "get_comments" },
    ]);
    expect(a.actionTools).toEqual([{ integrationId: "github", tool: "add_comment" }]);
    expect(a.limits.timeoutSeconds).toBe(600);
    expect(a.prompt).toBe("Find my pull requests with unanswered review comments.");
  });

  it("round-trips through serializeAutomation", () => {
    const first = parseAutomationFile("x", file);
    if (!first.ok) throw new Error("parse failed");
    const again = parseAutomationFile("x", serializeAutomation(first.automation));
    expect(again).toEqual(first);
  });

  it("refuses unknown keys, so a typo is not silently ignored", () => {
    const result = parseAutomationFile("x", file.replace("provider:", "providr: x\nprovider:"));
    expect(result.ok).toBe(false);
  });

  it("refuses an invalid schedule", () => {
    const result = parseAutomationFile("x", file.replace("Europe/Istanbul", "Nowhere/City"));
    expect(result).toMatchObject({ ok: false, errors: [expect.stringMatching(/time zone/)] });
  });

  it("refuses a tool listed as both read and action", () => {
    const result = parseAutomationFile(
      "x",
      file.replace("actions: [github/add_comment]", "actions: [github/get_comments]"),
    );
    expect(result.ok).toBe(false);
  });

  it("refuses malformed tool references", () => {
    expect(parseAutomationFile("x", file.replace("github/get_comments", "get_comments")).ok).toBe(
      false,
    );
  });

  it("refuses YAML aliases (billion laughs)", () => {
    const bomb = file.replace("name: Review comments", "a: &a [x]\nname: *a");
    expect(parseAutomationFile("x", bomb).ok).toBe(false);
  });

  it("requires front matter and instructions", () => {
    expect(parseAutomationFile("x", "just text").ok).toBe(false);
    expect(parseAutomationFile("x", file.replace(/---\n\n[\s\S]*$/, "---\n")).ok).toBe(false);
  });

  it("requires a slug id", () => {
    expect(parseAutomationFile("Bad Name", file).ok).toBe(false);
  });
});

describe("slugify", () => {
  it("never returns an empty id, whatever the alphabet", () => {
    expect(slugify("Отчёт по почте")).toBe("automation");
    expect(slugify("毎朝のまとめ")).toBe("automation");
  });

  it("makes file-name-safe ids", () => {
    expect(slugify("Sabah özeti: İş & PR'lar")).toBe("sabah-ozeti-is-pr-lar");
    expect(slugify("!!!")).toBe("automation");
  });
});
