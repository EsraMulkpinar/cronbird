import { describe, expect, it } from "vitest";
import type { AutomationView, IntegrationView, TemplateView } from "../../../shared/api.js";
import { translator } from "../i18n.js";
import { automationStatus, byReadiness, readinessText } from "./automations.js";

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
      text: "Last run failed just now",
      fail: true,
    });
    expect(automationStatus(failedView("2026-12-09T07:00:00Z"), false, en, now).text).toBe(
      "Last run failed 3 hours ago",
    );
    const tr = translator("tr");
    expect(automationStatus(failedView("2026-12-09T09:59:40Z", "x"), false, tr, now).text).toBe(
      "Son çalışma az önce başarısız oldu",
    );
  });
});

describe("byReadiness", () => {
  const tool = (name: string, on: boolean) => ({
    name,
    class: on ? "read" : "blocked",
    hash: "h",
    reviewedHash: on ? "h" : null,
  });
  const github = (tools: ReturnType<typeof tool>[]) =>
    [{ integration: { id: "gh", tools } }] as unknown as IntegrationView[];
  const template = (id: string, reads: string[]) =>
    ({
      id,
      needs: ["GitHub"],
      suggestedReadTools: reads,
      suggestedActionTools: [],
    }) as unknown as TemplateView;
  const prs = template("prs", ["github/get_me", "github/search_pull_requests"]);

  it("is ready only when every read tool the template names is on", () => {
    const some = byReadiness(
      [prs],
      github([tool("get_me", true), tool("search_pull_requests", false)]),
    );
    expect(some.ready.has("prs")).toBe(false);
    expect(some.toolsOff.has("prs")).toBe(true);
    const all = byReadiness(
      [prs],
      github([tool("get_me", true), tool("search_pull_requests", true)]),
    );
    expect(all.ready.has("prs")).toBe(true);
  });

  it("says the tools are off when the app is connected, and names the app when it is not", () => {
    const en = translator("en");
    const off = byReadiness(
      [prs],
      github([tool("get_me", false), tool("search_pull_requests", false)]),
    );
    expect(readinessText(prs, off, en)).toBe("Some of its tools are off");
    const none = byReadiness([prs], []);
    expect(readinessText(prs, none, en)).toBe("Needs GitHub");
  });

  it("names only the app that is missing, not the connected one", () => {
    const en = translator("en");
    const both = {
      id: "both",
      needs: ["GitHub", "Slack"],
      suggestedReadTools: ["github/search_issues", "slack/search_messages"],
      suggestedActionTools: [],
    } as unknown as TemplateView;
    const sorted = byReadiness([both], github([tool("search_issues", true)]));
    expect(readinessText(both, sorted, en)).toBe("Needs Slack");
  });
});
