import { type Automation, baselineDue, decideDue, isOneOffCron, nextDue } from "@cronbird/core";

export interface SchedulerDeps {
  automations(): readonly Automation[];
  lastDueAt(automationId: string): string | null;
  setLastDueAt(automationId: string, dueAt: string): void;
  isRunning(automationId: string): boolean;
  /** Paused: due times pass without running (and are not caught up later). */
  paused(): boolean;
  start(automation: Automation, trigger: "schedule" | "catch-up"): void;
  /**
   * A one-off's due time came (run, or skipped while paused or busy): turn it
   * off, so its yearly cron does not run it again next year.
   */
  finishOnce?(automation: Automation): void;
  now(): Date;
  log?(line: string): void;
}

/**
 * Runs automations when they are due, inside the app. A tick checks every
 * automation; ticks happen every 30 seconds, on wake from sleep and whenever
 * automations change. A due time missed while the app was closed or the
 * computer slept runs once if it is inside the automation's catch-up window.
 */
export class Scheduler {
  readonly #deps: SchedulerDeps;
  #timer: NodeJS.Timeout | null = null;
  /** Schedule fingerprint per automation, as last seen by this process. */
  readonly #seen = new Map<string, string>();

  constructor(deps: SchedulerDeps) {
    this.#deps = deps;
  }

  start(intervalMs = 30_000): void {
    this.stop();
    this.tick();
    this.#timer = setInterval(() => this.tick(), intervalMs);
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  tick(): void {
    const now = this.#deps.now();
    const paused = this.#deps.paused();
    for (const automation of this.#deps.automations()) {
      // Enabling an automation or changing its schedule starts counting from
      // now: due times of the old schedule are not caught up.
      const fingerprint = JSON.stringify([
        automation.enabled,
        automation.schedule.cron,
        automation.schedule.timeZone,
      ]);
      const before = this.#seen.get(automation.id);
      this.#seen.set(automation.id, fingerprint);
      if (!automation.enabled) continue;
      if (before !== undefined && before !== fingerprint) {
        this.rebaseline(automation);
        continue;
      }
      const stored = this.#deps.lastDueAt(automation.id);
      if (stored === null) {
        // First time we see this automation: start counting from now, so
        // creating or importing one does not trigger a catch-up run.
        const baseline = baselineDue(automation.schedule, now);
        this.#deps.setLastDueAt(automation.id, (baseline ?? now).toISOString());
        continue;
      }
      const decision = decideDue(automation.schedule, new Date(stored), now);
      if (decision.kind === "none") continue;
      const once = isOneOffCron(automation.schedule.cron);
      if (paused) {
        this.#deps.setLastDueAt(automation.id, decision.dueAt.toISOString());
        if (once) this.#deps.finishOnce?.(automation);
        continue;
      }
      if (this.#deps.isRunning(automation.id)) {
        // Still busy with the previous run: this due time is skipped.
        this.#deps.log?.(
          `${automation.id}: due at ${decision.dueAt.toISOString()} skipped, still running`,
        );
        this.#deps.setLastDueAt(automation.id, decision.dueAt.toISOString());
        if (once) this.#deps.finishOnce?.(automation);
        continue;
      }
      this.#deps.setLastDueAt(automation.id, decision.dueAt.toISOString());
      this.#deps.start(automation, decision.trigger);
      if (once) this.#deps.finishOnce?.(automation);
    }
  }

  /** When an automation re-enabled after a pause should not catch up old due times. */
  rebaseline(automation: Automation): void {
    const baseline = baselineDue(automation.schedule, this.#deps.now());
    if (baseline) this.#deps.setLastDueAt(automation.id, baseline.toISOString());
  }

  nextDueAt(automation: Automation): string | null {
    if (!automation.enabled) return null;
    return nextDue(automation.schedule, this.#deps.now())?.toISOString() ?? null;
  }
}
