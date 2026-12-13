import type { Automation } from "@cronbird/core";
import { DEFAULT_LIMITS } from "@cronbird/core";
import { describe, expect, it } from "vitest";
import { Scheduler } from "./scheduler.js";

const automation: Automation = {
  id: "a1",
  name: "A",
  description: "",
  enabled: true,
  provider: "claude-cli",
  model: "",
  schedule: { cron: "0 * * * *", timeZone: "UTC", catchUpMinutes: 90 },
  readTools: [],
  actionTools: [],
  limits: DEFAULT_LIMITS,
  language: "en",
  prompt: "x",
};

function harness(
  options: { paused?: boolean; running?: boolean; automations?: Automation[] } = {},
) {
  const state = new Map<string, string>();
  const started: string[] = [];
  const finished: string[] = [];
  let now = new Date("2026-03-02T09:00:10Z");
  const scheduler = new Scheduler({
    automations: () => options.automations ?? [automation],
    lastDueAt: (id) => state.get(id) ?? null,
    setLastDueAt: (id, at) => state.set(id, at),
    isRunning: () => options.running ?? false,
    paused: () => options.paused ?? false,
    start: (a, trigger) => started.push(`${a.id}:${trigger}@${now.toISOString()}`),
    finishOnce: (a) => finished.push(a.id),
    now: () => now,
  });
  return {
    scheduler,
    started,
    finished,
    state,
    setNow: (iso: string) => {
      now = new Date(iso);
    },
  };
}

describe("Scheduler", () => {
  it("turns a one-off off when its time comes, and repeating ones never", () => {
    const once = {
      ...automation,
      id: "once",
      schedule: { ...automation.schedule, cron: "0 10 2 3 *" },
    };
    const h = harness({ automations: [once, automation] });
    h.scheduler.tick();
    h.setNow("2026-03-02T10:00:05Z");
    h.scheduler.tick();
    expect(h.started).toEqual([
      "once:schedule@2026-03-02T10:00:05.000Z",
      "a1:schedule@2026-03-02T10:00:05.000Z",
    ]);
    expect(h.finished).toEqual(["once"]);
  });

  it("also turns a one-off off when its time passed while paused", () => {
    const once = {
      ...automation,
      id: "once",
      schedule: { ...automation.schedule, cron: "0 10 2 3 *" },
    };
    const h = harness({ automations: [once], paused: true });
    h.scheduler.tick();
    h.setNow("2026-03-02T10:00:05Z");
    h.scheduler.tick();
    expect(h.started).toEqual([]);
    expect(h.finished).toEqual(["once"]);
  });

  it("does not run a newly seen automation, then runs it when due", () => {
    const h = harness();
    h.scheduler.tick();
    expect(h.started).toEqual([]);
    h.setNow("2026-03-02T10:00:05Z");
    h.scheduler.tick();
    h.scheduler.tick();
    expect(h.started).toEqual(["a1:schedule@2026-03-02T10:00:05.000Z"]);
  });

  it("catches up once after sleeping through several due times", () => {
    const h = harness();
    h.scheduler.tick();
    h.setNow("2026-03-02T12:30:00Z");
    h.scheduler.tick();
    h.scheduler.tick();
    expect(h.started).toEqual(["a1:catch-up@2026-03-02T12:30:00.000Z"]);
  });

  it("skips when paused and does not catch up afterwards", () => {
    const h = harness({ paused: true });
    h.scheduler.tick();
    h.setNow("2026-03-02T10:00:05Z");
    h.scheduler.tick();
    expect(h.started).toEqual([]);
    expect(h.state.get("a1")).toBe("2026-03-02T10:00:00.000Z");
  });

  it("skips a due time while the previous run is still going", () => {
    const h = harness({ running: true });
    h.scheduler.tick();
    h.setNow("2026-03-02T10:00:05Z");
    h.scheduler.tick();
    expect(h.started).toEqual([]);
  });

  it("ignores disabled automations", () => {
    const h = harness({ automations: [{ ...automation, enabled: false }] });
    h.scheduler.tick();
    h.setNow("2026-03-02T10:00:05Z");
    h.scheduler.tick();
    expect(h.started).toEqual([]);
    expect(h.scheduler.nextDueAt({ ...automation, enabled: false })).toBeNull();
  });

  it("does not catch up when an automation is enabled or its schedule changes", () => {
    const daily = { ...automation, schedule: { ...automation.schedule, cron: "0 9 * * *" } };
    const list: Automation[] = [{ ...daily, enabled: false }];
    const h = harness({ automations: list });
    h.state.set("a1", "2026-03-01T09:00:00.000Z"); // ran yesterday, then was disabled
    h.setNow("2026-03-02T09:30:00Z");
    h.scheduler.tick();
    list[0] = daily; // enabled after today's due time
    h.scheduler.tick();
    expect(h.started).toEqual([]);
    list[0] = { ...daily, schedule: { ...daily.schedule, cron: "15 9 * * *" } };
    h.scheduler.tick();
    expect(h.started).toEqual([]);
    h.setNow("2026-03-03T09:00:05Z");
    h.scheduler.tick();
    expect(h.started).toEqual([]);
    h.setNow("2026-03-03T09:15:05Z");
    h.scheduler.tick();
    expect(h.started).toEqual(["a1:schedule@2026-03-03T09:15:05.000Z"]);
  });
});
