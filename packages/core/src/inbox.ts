import type { InboxItem, Snooze } from "./domain.js";

/**
 * The mark that applies to an item now. A mark holds only while the item's
 * signature is the one the user saw: anything new about the subject (a new
 * comment, a failed check) changes it and brings the item back. "later" ends
 * when its time comes.
 */
export function currentMark(
  item: Pick<InboxItem, "signature">,
  snooze: Snooze | undefined,
  now: string,
): Snooze | null {
  if (!snooze || snooze.signature !== item.signature) return null;
  if (snooze.mark === "later" && (!snooze.until || snooze.until <= now)) return null;
  return snooze;
}

/** Does this mark take the item out of what waits for the user? */
export function isPutAway(mark: Snooze | null): boolean {
  return mark !== null && mark.mark !== "read";
}

/** Items that wait for the user. */
export function visibleItems(
  items: readonly InboxItem[],
  snoozes: readonly Snooze[],
  now: string,
): InboxItem[] {
  const marks = new Map(snoozes.map((s) => [s.subject, s]));
  return items.filter((item) => !isPutAway(currentMark(item, marks.get(item.subject), now)));
}

/** "Remind me tomorrow": 9:00 the next day, in the computer's time zone. */
export function tomorrowMorning(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0, 0);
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
