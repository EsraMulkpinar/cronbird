import { describe, expect, it } from "vitest";
import type { Schedule } from "./domain.js";
import {
  decideDue,
  isOneOffCron,
  nextDue,
  previousDue,
  upcoming,
  validateSchedule,
} from "./schedule.js";

const weekdayNine: Schedule = {
  cron: "0 9 * * 1-5",
  timeZone: "Europe/Istanbul",
  catchUpMinutes: 120,
};

describe("isOneOffCron", () => {
  it("is one time on one day of one month", () => {
    expect(isOneOffCron("0 10 13 12 *")).toBe(true);
    for (const cron of [
      "0 10 13 * *",
      "0 10 * * 5",
      "0 9,14 13 12 *",
      "0 10 13 12 1",
      "* 10 13 12 *",
      "0 10 32 12 *",
    ]) {
      expect(isOneOffCron(cron)).toBe(false);
    }
  });
});

describe("validateSchedule", () => {
  it("accepts a five-field expression and a real time zone", () => {
    expect(validateSchedule(weekdayNine)).toBeNull();
  });

  it("rejects an unknown time zone", () => {
    expect(validateSchedule({ ...weekdayNine, timeZone: "Mars/Olympus" })).toMatch(/time zone/);
  });

  it("rejects a malformed expression", () => {
    expect(validateSchedule({ ...weekdayNine, cron: "every day" })).not.toBeNull();
  });

  it("rejects seconds (six fields)", () => {
    expect(validateSchedule({ ...weekdayNine, cron: "0 0 9 * * *" })).not.toBeNull();
  });
});

describe("time zones", () => {
  it("runs at 09:00 in the schedule's zone, whatever the machine's zone", () => {
    // Monday 2026-03-02, 09:00 in Istanbul is 06:00 UTC.
    const next = nextDue(weekdayNine, new Date("2026-03-02T00:00:00Z"));
    expect(next?.toISOString()).toBe("2026-03-02T06:00:00.000Z");
  });

  it("follows daylight saving time", () => {
    const daily: Schedule = { cron: "0 9 * * *", timeZone: "Europe/Berlin", catchUpMinutes: 0 };
    // Berlin switches to summer time on 2026-03-29.
    const before = nextDue(daily, new Date("2026-03-28T00:00:00Z"));
    const after = nextDue(daily, new Date("2026-03-30T00:00:00Z"));
    expect(before?.toISOString()).toBe("2026-03-28T08:00:00.000Z");
    expect(after?.toISOString()).toBe("2026-03-30T07:00:00.000Z");
  });
});

describe("previousDue", () => {
  it("counts the due time itself", () => {
    const at = new Date("2026-03-02T06:00:00Z");
    expect(previousDue(weekdayNine, at)?.toISOString()).toBe(at.toISOString());
  });
});

describe("decideDue", () => {
  const dueAt = new Date("2026-03-02T06:00:00Z");

  it("runs on time", () => {
    const now = new Date("2026-03-02T06:00:20Z");
    expect(decideDue(weekdayNine, null, now)).toEqual({ kind: "due", dueAt, trigger: "schedule" });
  });

  it("does not run the same due time twice", () => {
    const now = new Date("2026-03-02T06:00:40Z");
    expect(decideDue(weekdayNine, dueAt, now)).toEqual({ kind: "none" });
  });

  it("catches up a missed run within the window", () => {
    const now = new Date("2026-03-02T07:30:00Z");
    expect(decideDue(weekdayNine, new Date("2026-02-27T06:00:00Z"), now)).toEqual({
      kind: "due",
      dueAt,
      trigger: "catch-up",
    });
  });

  it("skips a missed run older than the window", () => {
    const now = new Date("2026-03-02T09:00:00Z");
    expect(decideDue(weekdayNine, new Date("2026-02-27T06:00:00Z"), now)).toEqual({
      kind: "none",
    });
  });

  it("collapses many missed runs into one", () => {
    const hourly: Schedule = { cron: "0 * * * *", timeZone: "UTC", catchUpMinutes: 600 };
    const now = new Date("2026-03-02T10:15:00Z");
    const decision = decideDue(hourly, new Date("2026-03-02T02:00:00Z"), now);
    expect(decision).toEqual({
      kind: "due",
      dueAt: new Date("2026-03-02T10:00:00Z"),
      trigger: "catch-up",
    });
  });

  it("never catches up when catch-up is off", () => {
    const off = { ...weekdayNine, catchUpMinutes: 0 };
    expect(decideDue(off, null, new Date("2026-03-02T06:05:00Z"))).toEqual({ kind: "none" });
  });
});

describe("upcoming", () => {
  it("lists the next due times", () => {
    const times = upcoming(weekdayNine, new Date("2026-03-06T12:00:00Z"), 2).map((d) =>
      d.toISOString(),
    );
    // Friday afternoon: next are Monday and Tuesday.
    expect(times).toEqual(["2026-03-09T06:00:00.000Z", "2026-03-10T06:00:00.000Z"]);
  });
});
