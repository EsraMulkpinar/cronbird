import { Cron } from "croner";
import type { Schedule } from "./domain.js";

function cronOf(schedule: Pick<Schedule, "cron" | "timeZone">): Cron {
  return new Cron(schedule.cron, { timezone: schedule.timeZone, paused: true, mode: "5-part" });
}

/** Returns an error message, or null when the expression and time zone are valid. */
export function validateSchedule(schedule: Pick<Schedule, "cron" | "timeZone">): string | null {
  if (!isValidTimeZone(schedule.timeZone)) return `unknown time zone: ${schedule.timeZone}`;
  try {
    const next = cronOf(schedule).nextRun(new Date());
    return next ? null : "the schedule never runs";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * A one-off: one minute of one hour on one day of one month, any weekday
 * ("0 10 13 12 *"), the way the assistant writes "once". Cron would repeat it
 * every year; Cronbird turns the automation off after that run instead.
 */
export function isOneOffCron(cron: string): boolean {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [m = "", h = "", dom = "", mon = "", dow = ""] = fields;
  const num = (v: string, min: number, max: number) =>
    /^\d{1,2}$/.test(v) && Number(v) >= min && Number(v) <= max;
  return num(m, 0, 59) && num(h, 0, 23) && num(dom, 1, 31) && num(mon, 1, 12) && dow === "*";
}

/** The first time the schedule is due strictly after `after`. */
export function nextDue(schedule: Schedule, after: Date): Date | null {
  return cronOf(schedule).nextRun(after);
}

/** The latest time the schedule was due at or before `at`, if any (within a year). */
export function previousDue(schedule: Schedule, at: Date): Date | null {
  // previousRuns looks strictly before the reference; add a second so `at` itself counts.
  const [last] = cronOf(schedule).previousRuns(1, new Date(at.getTime() + 1000));
  return last ?? null;
}

export type DueDecision =
  | { readonly kind: "none" }
  | { readonly kind: "due"; readonly dueAt: Date; readonly trigger: "schedule" | "catch-up" };

/**
 * Decides whether an automation should run now.
 *
 * `lastDueAt` is the due time the scheduler last handled (ran or skipped). A due
 * time within the last minute is a regular run. An older one that was never
 * handled was missed (the computer slept, the app was closed): it is run once as
 * a catch-up if it is at most `catchUpMinutes` old, and otherwise skipped. Many
 * missed due times collapse into one run.
 */
export function decideDue(schedule: Schedule, lastDueAt: Date | null, now: Date): DueDecision {
  const due = previousDue(schedule, now);
  if (!due) return { kind: "none" };
  if (lastDueAt && due.getTime() <= lastDueAt.getTime()) return { kind: "none" };
  const ageMs = now.getTime() - due.getTime();
  if (ageMs < 60_000) return { kind: "due", dueAt: due, trigger: "schedule" };
  if (schedule.catchUpMinutes > 0 && ageMs <= schedule.catchUpMinutes * 60_000) {
    return { kind: "due", dueAt: due, trigger: "catch-up" };
  }
  return { kind: "none" };
}

/**
 * The due time a newly enabled or newly loaded automation should start from, so
 * enabling it does not trigger a catch-up for times before it existed.
 */
export function baselineDue(schedule: Schedule, now: Date): Date | null {
  return previousDue(schedule, now);
}

/** Next `count` due times, for showing the user what a schedule means. */
export function upcoming(schedule: Schedule, after: Date, count: number): Date[] {
  return cronOf(schedule).nextRuns(count, after);
}
