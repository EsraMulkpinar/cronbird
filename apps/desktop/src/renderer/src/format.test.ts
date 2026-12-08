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
