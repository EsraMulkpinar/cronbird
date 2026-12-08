import { describe, expect, it } from "vitest";
import {
  detectPreset,
  humanizeToolName,
  presetCron,
  scheduleText,
  slugFromName,
} from "./format.js";
import { translator } from "./i18n.js";

describe("slugFromName", () => {
  it("falls back to a readable id when the name has no Latin letters", () => {
    expect(slugFromName("Почта")).toBe("integration");
    expect(slugFromName("メール", "automation")).toBe("automation");
    expect(slugFromName("   ")).toBe("");
    expect(slugFromName("Почта 2")).toBe("2");
  });

  it("turns Turkish letters into plain ASCII", () => {
    expect(slugFromName("Sohbet Çatı")).toBe("sohbet-cati");
    expect(slugFromName("İŞ Ağı Güncelleme Öğün")).toBe("is-agi-guncelleme-ogun");
    expect(slugFromName("ışığı")).toBe("isigi");
  });

  it("strips other accents and punctuation", () => {
    expect(slugFromName("Café Crème — Notes!")).toBe("cafe-creme-notes");
    expect(slugFromName("  GitHub (work)  ")).toBe("github-work");
    expect(slugFromName("Straße")).toBe("strasse");
  });

  it("keeps the result a valid id length without a trailing dash", () => {
    const slug = slugFromName(`${"a".repeat(62)} b`);
    expect(slug.length).toBeLessThanOrEqual(63);
    expect(slug.endsWith("-")).toBe(false);
  });
});

describe("schedule presets", () => {
  const en = translator("en");

  it("reads hour windows as a preset and writes them back unchanged", () => {
    for (const cron of [
      "0 9-17/2 * * 1-5",
      "0 9-18 * * 1-5",
      "15 9-18 * * 1-5",
      "0 8-20/3 * * *",
      "0 22,0,2,4,6 * * *",
      "30 23,0,1 * * 1-5",
    ]) {
      const parts = detectPreset(cron);
      expect(parts.preset).toBe("hours");
      expect(presetCron(parts, "")).toBe(cron);
    }
  });

  it("describes hour windows in words", () => {
    expect(scheduleText("0 9-17/2 * * 1-5", en)).toEqual({
      text: "Every 2 hours, 09:00–17:00, weekdays",
      mono: false,
    });
    // The window ends at the last run, not at the end of the range.
    expect(scheduleText("0 9-18/2 * * 1-5", en).text).toBe("Every 2 hours, 09:00–17:00, weekdays");
    expect(scheduleText("15 9-18 * * 1-5", en).text).toBe("Every hour, 09:15–18:15, weekdays");
    expect(scheduleText("0 8-20/3 * * *", en).text).toBe("Every 3 hours, 08:00–20:00, every day");
  });

  it("supports a window that runs past midnight", () => {
    const parts = {
      preset: "hours",
      time: "22:00",
      every: 2,
      until: "06:00",
      days: "*",
      weekdays: [],
    } as const;
    expect(presetCron(parts, "")).toBe("0 22,0,2,4,6 * * *");
    expect(presetCron({ ...parts, every: 3 }, "")).toBe("0 22,1,4 * * *");
    expect(scheduleText("0 22,0,2,4,6 * * *", en).text).toBe(
      "Every 2 hours, 22:00–06:00, every day",
    );
    // An uneven list is not a window.
    expect(detectPreset("0 22,0,3 * * *").preset).toBe("custom");
  });

  it("reads and writes chosen days", () => {
    expect(detectPreset("30 9 * * 1,3,5")).toMatchObject({
      preset: "days",
      time: "09:30",
      weekdays: [1, 3, 5],
    });
    expect(detectPreset("0 9 * * 0,6").weekdays).toEqual([0, 6]);
    const parts = detectPreset("30 9 * * 1,3,5");
    expect(presetCron(parts, "")).toBe("30 9 * * 1,3,5");
    expect(presetCron({ ...parts, weekdays: [1, 2, 3, 4, 5] }, "")).toBe("30 9 * * 1-5");
    expect(presetCron({ ...parts, weekdays: [] }, "")).toBe("30 9 * * *");
    expect(scheduleText("30 9 * * 1,3,5", en).text).toBe("Mon, Wed, Fri at 09:30");
    expect(scheduleText("0 10 * * 0,6", en).text).toBe("Sat, Sun at 10:00");
  });

  it("keeps the simple presets", () => {
    expect(detectPreset("30 8 * * 1-5")).toMatchObject({ preset: "weekdays", time: "08:30" });
    expect(detectPreset("0 7 * * *")).toMatchObject({ preset: "daily", time: "07:00" });
    expect(detectPreset("0 * * * 1-5").preset).toBe("hourly");
    expect(detectPreset("0 9 1 * *").preset).toBe("custom");
    expect(scheduleText("0 9 1 * *", en)).toEqual({ text: "0 9 1 * *", mono: true });
  });
});

describe("humanizeToolName", () => {
  it("turns tool names into plain words", () => {
    expect(humanizeToolName("read_thread")).toBe("Read thread");
    expect(humanizeToolName("listPullRequests")).toBe("List pull requests");
    expect(humanizeToolName("get-file.contents")).toBe("Get file contents");
  });

  it("keeps a name with no words as it is", () => {
    expect(humanizeToolName("__")).toBe("__");
  });
});

describe("errorFix", () => {
  it("names the screen that fixes a run error", async () => {
    const { errorFix } = await import("./format.js");
    expect(errorFix("claude-cli: Claude Code is not signed in. Run `claude` once.").kind).toBe(
      "settings",
    );
    expect(errorFix("Tools are not ready: chat/read_thread (needs-review)")).toEqual({
      kind: "integration",
      id: "chat",
    });
    expect(errorFix("could not connect: ECONNREFUSED").kind).toBe("integrations");
    expect(errorFix("The automation has no read tools.").kind).toBe("edit");
    expect(errorFix("API Error: 529 overloaded_error").kind).toBe("retry");
  });
});
