import { describe, expect, it } from "vitest";
import type { InboxItem, Snooze } from "./domain.js";
import { latestPerSubject, pruneSnoozes, tomorrowMorning, visibleItems } from "./inbox.js";

const item = (
  subject: string,
  signature: string,
  createdAt = "2026-01-01T09:00:00Z",
): InboxItem => ({
  id: `${subject}@${createdAt}`,
  automationId: "a1",
  runId: "r1",
  subject,
  title: subject,
  reason: "test",
  body: "",
  tone: "wait",
  links: [],
  signature,
  createdAt,
});

const NOW = "2026-01-01T12:00:00Z";
const seen = (subject: string, signature: string, rest: Partial<Snooze> = {}): Snooze => ({
  subject,
  signature,
  at: "2026-01-01T10:00:00Z",
  mark: "done",
  ...rest,
});

describe("visibleItems", () => {
  it("hides an item the user saw", () => {
    expect(visibleItems([item("pr-1", "s1")], [seen("pr-1", "s1")], NOW)).toEqual([]);
  });

  it("keeps an item that was only read, and hides a deleted one", () => {
    const one = item("pr-1", "s1");
    expect(visibleItems([one], [seen("pr-1", "s1", { mark: "read" })], NOW)).toEqual([one]);
    expect(visibleItems([one], [seen("pr-1", "s1", { mark: "deleted" })], NOW)).toEqual([]);
  });

  it("brings back an item put off until later when its time comes", () => {
    const one = item("pr-1", "s1");
    const later = seen("pr-1", "s1", { mark: "later", until: "2026-01-02T09:00:00Z" });
    expect(visibleItems([one], [later], "2026-01-02T08:59:59Z")).toEqual([]);
    expect(visibleItems([one], [later], "2026-01-02T09:00:00Z")).toEqual([one]);
  });

  it("shows it again once something changed", () => {
    const changed = item("pr-1", "s2");
    expect(visibleItems([changed], [seen("pr-1", "s1")], NOW)).toEqual([changed]);
  });

  it("does not hide other subjects", () => {
    const other = item("pr-2", "s1");
    expect(visibleItems([other], [seen("pr-1", "s1")], NOW)).toEqual([other]);
  });
});

describe("tomorrowMorning", () => {
  it("is 9:00 local time the next day, across a month end", () => {
    expect(tomorrowMorning(new Date(2026, 0, 31, 23, 30))).toEqual(new Date(2026, 1, 1, 9));
  });
});

describe("pruneSnoozes", () => {
  it("keeps only snoozes that still hide a current item", () => {
    const items = [item("pr-1", "s1"), item("pr-2", "s3")];
    const snoozes = [seen("pr-1", "s1"), seen("pr-2", "s2"), seen("gone", "s1")];
    expect(pruneSnoozes(items, snoozes)).toEqual([seen("pr-1", "s1")]);
  });
});

describe("latestPerSubject", () => {
  it("keeps the newest item for each subject", () => {
    const old = item("pr-1", "s1", "2026-01-01T09:00:00Z");
    const fresh = item("pr-1", "s2", "2026-01-02T09:00:00Z");
    const other = item("pr-2", "s1");
    expect(latestPerSubject([fresh, old, other])).toEqual([fresh, other]);
  });
});
