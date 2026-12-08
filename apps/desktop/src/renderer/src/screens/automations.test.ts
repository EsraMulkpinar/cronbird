import { describe, expect, it } from "vitest";
import type { AutomationView } from "../../../shared/api.js";
import { translator } from "../i18n.js";
import { automationStatus } from "./automations.js";

const now = Date.parse("2026-12-09T10:00:00Z");

function failedView(startedAt: string, error?: string): AutomationView {
  return {
    id: "a",
    automation: { enabled: true } as AutomationView["automation"],
    fileErrors: [],
    toolProblems: [],
    lastRun: {
      id: "r",
      automationId: "a",
      status: "failed",
      trigger: "schedule",
      startedAt,
      finishedAt: startedAt,
      itemCount: 0,
      ...(error ? { error } : {}),
    } as AutomationView["lastRun"],
    running: false,
    nextDueAt: null,
    filePath: "a.md",
  } as AutomationView;
}

describe("automationStatus", () => {
  it("words a failure that just happened naturally", () => {
    const en = translator("en");
    expect(
      automationStatus(failedView("2026-12-09T09:59:40Z", "usage limit"), false, en, now),
    ).toEqual({
      text: "Last run failed just now: usage limit",
      fail: true,
    });
    expect(automationStatus(failedView("2026-12-09T07:00:00Z"), false, en, now).text).toBe(
      "Last run failed 3 hours ago",
    );
    const tr = translator("tr");
    expect(automationStatus(failedView("2026-12-09T09:59:40Z", "x"), false, tr, now).text).toBe(
      "Son çalışma az önce başarısız oldu: x",
    );
  });
});
