import type { InboxItem, Snooze } from "./domain.js";

/**
 * Items the user should see: an item marked "seen" stays hidden only while
 * its signature is the one the user saw. Anything new about the subject
 * (a new comment, a failed check) changes the signature and brings it back.
 */
export function visibleItems(items: readonly InboxItem[], snoozes: readonly Snooze[]): InboxItem[] {
  const seen = new Map(snoozes.map((s) => [s.subject, s.signature]));
  return items.filter((item) => seen.get(item.subject) !== item.signature);
}

/** Snoozes that no longer hide anything can be dropped. */
export function pruneSnoozes(items: readonly InboxItem[], snoozes: readonly Snooze[]): Snooze[] {
  const current = new Map(items.map((i) => [i.subject, i.signature]));
  return snoozes.filter((s) => current.get(s.subject) === s.signature);
}

/**
 * The latest run wins: when several items describe the same subject, keep the
 * newest one.
 */
export function latestPerSubject(items: readonly InboxItem[]): InboxItem[] {
  const bySubject = new Map<string, InboxItem>();
  for (const item of items) {
    const kept = bySubject.get(item.subject);
    if (!kept || item.createdAt > kept.createdAt) bySubject.set(item.subject, item);
  }
  return [...bySubject.values()];
}
