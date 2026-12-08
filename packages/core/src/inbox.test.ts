import { describe, expect, it } from "vitest";
import type { InboxItem, Snooze } from "./domain.js";
import { latestPerSubject, pruneSnoozes, visibleItems } from "./inbox.js";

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

const seen = (subject: string, signature: string): Snooze => ({
  subject,
  signature,
  at: "2026-01-01T10:00:00Z",
});

describe("visibleItems", () => {
  it("hides an item the user saw", () => {
    expect(visibleItems([item("pr-1", "s1")], [seen("pr-1", "s1")])).toEqual([]);
  });

  it("shows it again once something changed", () => {
    const changed = item("pr-1", "s2");
    expect(visibleItems([changed], [seen("pr-1", "s1")])).toEqual([changed]);
  });

  it("does not hide other subjects", () => {
    const other = item("pr-2", "s1");
    expect(visibleItems([other], [seen("pr-1", "s1")])).toEqual([other]);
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
