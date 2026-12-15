import { randomUUID } from "node:crypto";
import { chmodSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type {
  AcceptedItem,
  Action,
  ActionLogEntry,
  ActionState,
  InboxItem,
  Integration,
  ItemMark,
  ItemTone,
  Run,
  RunStatus,
  RunTrigger,
  RunUsage,
  Snooze,
  ToolCall,
  UndoEntry,
} from "@cronbird/core";
import {
  canonicalJson,
  currentMark,
  FINAL_ACTION_STATES,
  isPutAway,
  toolRefKey,
} from "@cronbird/core";
import { MIGRATIONS } from "./migrations.js";

type Row = Record<string, SQLInputValue>;

export interface RunDetail extends Run {
  readonly warnings: readonly string[];
  readonly note: string;
}

export interface InboxEntry {
  readonly item: InboxItem;
  readonly actions: readonly Action[];
  /** Put away by the user (done, later or deleted): it does not wait for them. */
  readonly seen: boolean;
  /** What the user did with it, while that still holds. */
  readonly mark?: ItemMark;
  /** With mark "later": when it comes back. */
  readonly until?: string;
  /**
   * Only on entries that need attention: the id of the item in today's inbox
   * about the same subject, when a newer run reported it again.
   */
  readonly replacedBy?: string;
}

export interface RunRecordStart {
  readonly id: string;
  readonly automationId: string;
  readonly trigger: RunTrigger;
  readonly provider: Run["provider"];
  readonly startedAt: string;
}

export interface RunRecordFinish {
  readonly status: Exclude<RunStatus, "running">;
  readonly finishedAt: string;
  readonly error?: string;
  readonly usage?: RunUsage;
  readonly logTail?: string;
  readonly warnings?: readonly string[];
  readonly note?: string;
}

/**
 * Everything Cronbird remembers at runtime, in one SQLite file in the user's
 * data directory. Automation definitions are not here; they are Markdown files.
 */
export class Store {
  readonly #db: DatabaseSync;

  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    this.#db.exec(
      "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;",
    );
    this.#migrate();
    // Inbox items quote private messages and code review; only the user may read
    // them (SQLite gives new -wal/-shm files the database's own permissions).
    if (path !== ":memory:" && process.platform !== "win32") {
      for (const file of [path, `${path}-wal`, `${path}-shm`]) {
        try {
          chmodSync(file, 0o600);
        } catch {
          // Not there (yet).
        }
      }
    }
  }

  close(): void {
    this.#db.close();
  }

  get schemaVersion(): number {
    return Number((this.#db.prepare("PRAGMA user_version").get() as Row).user_version);
  }

  #migrate(): void {
    const from = this.schemaVersion;
    for (let i = from; i < MIGRATIONS.length; i++) {
      this.transaction(() => {
        this.#db.exec(MIGRATIONS[i] as string);
        this.#db.exec(`PRAGMA user_version = ${i + 1}`);
      });
    }
  }

  transaction<T>(fn: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  #all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.#db.prepare(sql).all(...params) as Row[];
  }

  #get(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.#db.prepare(sql).get(...params) as Row | undefined;
  }

  #run(sql: string, ...params: SQLInputValue[]): void {
    this.#db.prepare(sql).run(...params);
  }

  // Integrations ---------------------------------------------------------------

  listIntegrations(): Integration[] {
    return this.#all("SELECT json FROM integrations ORDER BY id").map(
      (r) => JSON.parse(String(r.json)) as Integration,
    );
  }

  getIntegration(id: string): Integration | null {
    const row = this.#get("SELECT json FROM integrations WHERE id = ?", id);
    return row ? (JSON.parse(String(row.json)) as Integration) : null;
  }

  saveIntegration(integration: Integration): void {
    this.#run(
      "INSERT INTO integrations (id, json) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET json = excluded.json",
      integration.id,
      JSON.stringify(integration),
    );
  }

  deleteIntegration(id: string): void {
    this.#run("DELETE FROM integrations WHERE id = ?", id);
  }

  // Runs -----------------------------------------------------------------------

  startRun(run: RunRecordStart): void {
    this.#run(
      "INSERT INTO runs (id, automation_id, trigger, status, provider, started_at) VALUES (?, ?, ?, 'running', ?, ?)",
      run.id,
      run.automationId,
      run.trigger,
      run.provider,
      run.startedAt,
    );
  }

  finishRun(id: string, finish: RunRecordFinish): void {
    this.#run(
      `UPDATE runs SET status = ?, finished_at = ?, error = ?, usage_json = ?, log_tail = ?,
         warnings_json = ?, note = ?,
         tool_call_count = (SELECT count(*) FROM tool_calls WHERE run_id = runs.id),
         item_count = (SELECT count(*) FROM items WHERE run_id = runs.id)
       WHERE id = ?`,
      finish.status,
      finish.finishedAt,
      finish.error ?? null,
      finish.usage ? JSON.stringify(finish.usage) : null,
      finish.logTail ?? null,
      JSON.stringify(finish.warnings ?? []),
      finish.note ?? "",
      id,
    );
  }

  /** Marks runs left `running` by a crash or a forced quit as failed. */
  failInterruptedRuns(at: string): number {
    const rows = this.#all("SELECT id FROM runs WHERE status = 'running'");
    for (const row of rows) {
      this.finishRun(String(row.id), {
        status: "failed",
        finishedAt: at,
        error: "Cronbird was closed while this run was in progress.",
      });
    }
    return rows.length;
  }

  getRun(id: string): RunDetail | null {
    const row = this.#get("SELECT * FROM runs WHERE id = ?", id);
    return row ? toRun(row) : null;
  }

  listRuns(options: { automationId?: string; limit?: number } = {}): RunDetail[] {
    const limit = options.limit ?? 50;
    const rows = options.automationId
      ? this.#all(
          "SELECT * FROM runs WHERE automation_id = ? ORDER BY started_at DESC LIMIT ?",
          options.automationId,
          limit,
        )
      : this.#all("SELECT * FROM runs ORDER BY started_at DESC LIMIT ?", limit);
    return rows.map(toRun);
  }

  /** Latest finished run per automation, for status badges and the failure header. */
  latestRuns(): RunDetail[] {
    return this.#all(
      `SELECT * FROM runs r WHERE r.started_at = (
         SELECT max(started_at) FROM runs WHERE automation_id = r.automation_id AND trigger != 'dry-run'
       ) AND r.trigger != 'dry-run'`,
    ).map(toRun);
  }

  /** Keeps the newest `keep` runs per automation and their calls and items. */
  pruneRuns(keep: number): void {
    this.#run(
      `DELETE FROM runs WHERE id IN (
         SELECT id FROM (
           SELECT id, row_number() OVER (PARTITION BY automation_id ORDER BY started_at DESC) AS n
           FROM runs
         ) WHERE n > ?
       ) AND id NOT IN (SELECT current_run_id FROM automation_state WHERE current_run_id IS NOT NULL)
         AND id NOT IN (SELECT run_id FROM actions WHERE state NOT IN ('done', 'dismissed'))`,
      keep,
    );
    this.#run("DELETE FROM actions WHERE run_id NOT IN (SELECT id FROM runs)");
  }

  deleteRunsOf(automationId: string): void {
    this.transaction(() => {
      this.#run(
        "DELETE FROM actions WHERE run_id IN (SELECT id FROM runs WHERE automation_id = ?)",
        automationId,
      );
      this.#run("DELETE FROM runs WHERE automation_id = ?", automationId);
      this.#run("DELETE FROM automation_state WHERE automation_id = ?", automationId);
    });
  }

  // Tool calls -----------------------------------------------------------------

  addToolCall(call: ToolCall): void {
    this.#run(
      `INSERT INTO tool_calls (id, run_id, integration_id, tool, args_json, ok, result_signature, error, duration_ms, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      call.id,
      call.runId,
      call.tool.integrationId,
      call.tool.tool,
      JSON.stringify(call.args),
      call.ok ? 1 : 0,
      call.resultSignature,
      call.error ?? null,
      Math.round(call.durationMs),
      call.at,
    );
  }

  listToolCalls(runId: string): ToolCall[] {
    return this.#all("SELECT * FROM tool_calls WHERE run_id = ? ORDER BY at, rowid", runId).map(
      (r) => ({
        id: String(r.id),
        runId: String(r.run_id),
        tool: { integrationId: String(r.integration_id), tool: String(r.tool) },
        args: JSON.parse(String(r.args_json)) as Record<string, unknown>,
        ok: r.ok === 1,
        resultSignature: r.result_signature === null ? null : String(r.result_signature),
        ...(r.error === null ? {} : { error: String(r.error) }),
        durationMs: Number(r.duration_ms),
        at: String(r.at),
      }),
    );
  }

  // Items and the inbox -------------------------------------------------------

  /**
   * Stores what a run found. For a regular run the items become that
   * automation's inbox, replacing the previous run's: the latest run wins, and a
   * subject it no longer reports has resolved itself. A dry run's items are kept
   * for the run's detail view only.
   */
  saveRunItems(
    runId: string,
    automationId: string,
    items: readonly AcceptedItem[],
    dryRun: boolean,
  ): void {
    this.transaction(() => {
      for (const { item, actions } of items) {
        this.#run(
          `INSERT INTO items (id, automation_id, run_id, subject, title, reason, body, tone, links_json, signature, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          item.id,
          item.automationId,
          item.runId,
          item.subject,
          item.title,
          item.reason,
          item.body,
          item.tone,
          JSON.stringify(item.links),
          item.signature,
          item.createdAt,
        );
        for (const action of actions) {
          if (!dryRun && this.#alreadyHandled(automationId, item, action)) continue;
          this.#insertAction(action);
        }
      }
      if (!dryRun) {
        this.#run(
          `INSERT INTO automation_state (automation_id, current_run_id) VALUES (?, ?)
           ON CONFLICT (automation_id) DO UPDATE SET current_run_id = excluded.current_run_id`,
          automationId,
          runId,
        );
        // Proposals on items that are gone can no longer be approved.
        this.#run(
          `UPDATE actions SET state = 'dismissed', json = json_set(json, '$.state', 'dismissed'), updated_at = ?
           WHERE state = 'proposed' AND run_id IN (SELECT id FROM runs WHERE automation_id = ? AND id != ?)`,
          new Date().toISOString(),
          automationId,
          runId,
        );
      }
    });
  }

  /**
   * Whether the user already acted on this proposal: an earlier action with
   * the same tool on the same subject with unchanged facts that was sent,
   * dismissed or is still in flight. Proposing it again would invite a second
   * send, so a later run's copy is dropped.
   */
  #alreadyHandled(automationId: string, item: InboxItem, action: Action): boolean {
    // Sent or in flight (outcome known or not), or dismissed by the user on a
    // regular run. Stale and failed ones are not handled: the user may still
    // want to send a fresh proposal.
    const rows = this.#all(
      `SELECT a.json FROM actions a
         JOIN items i ON i.id = a.item_id
         JOIN runs r ON r.id = a.run_id
       WHERE i.automation_id = ? AND i.subject = ? AND i.signature = ?
         AND (a.state IN ('approved', 'executing', 'done', 'unknown')
              OR (a.state = 'dismissed' AND r.trigger != 'dry-run'
                  AND EXISTS (SELECT 1 FROM action_log l WHERE l.action_id = a.id AND l.event = 'dismiss')))`,
      automationId,
      item.subject,
      item.signature,
    );
    return rows.some((r) => sameProposal(JSON.parse(String(r.json)) as Action, action));
  }

  listRunItems(runId: string): InboxEntry[] {
    return this.#entries(this.#all("SELECT * FROM items WHERE run_id = ? ORDER BY rowid", runId));
  }

  /** The current inbox: items from each automation's latest regular run. */
  inbox(): InboxEntry[] {
    return this.#entries(
      this.#all(
        `SELECT i.* FROM items i JOIN automation_state s ON s.current_run_id = i.run_id
         ORDER BY i.created_at DESC, i.rowid`,
      ),
    );
  }

  /** Whether an action of this automation is being sent right now. */
  hasActionInFlight(automationId: string): boolean {
    return (
      this.#all(
        `SELECT 1 FROM actions a JOIN runs r ON r.id = a.run_id
         WHERE r.automation_id = ? AND a.state IN ('approved', 'executing') LIMIT 1`,
        automationId,
      ).length > 0
    );
  }

  /**
   * Items removed from the inbox but with an action that still needs attention:
   * in flight, failed, stale, or sent with an unknown outcome the user has not
   * checked yet. They stay until the user handles them (dismiss, retry, or say
   * they checked an unknown one). An entry about a subject that is back in the
   * inbox from a newer run names that item in `replacedBy`.
   */
  actionsNeedingAttention(): InboxEntry[] {
    const rows = this.#all(
      `SELECT DISTINCT i.* FROM items i JOIN actions a ON a.item_id = i.id
       WHERE (a.state IN ('approved', 'executing', 'failed', 'stale')
              OR (a.state = 'unknown'
                  AND NOT EXISTS (SELECT 1 FROM action_log l WHERE l.action_id = a.id AND l.event = 'checked')))
         AND i.run_id NOT IN (SELECT current_run_id FROM automation_state WHERE current_run_id IS NOT NULL)
       ORDER BY i.created_at DESC`,
    );
    const current = new Map(
      this.#all(
        `SELECT i.id, i.automation_id, i.subject FROM items i
         JOIN automation_state s ON s.current_run_id = i.run_id`,
      ).map((r) => [`${String(r.automation_id)}\u0000${String(r.subject)}`, String(r.id)]),
    );
    return this.#entries(rows).map((entry) => {
      const replacedBy = current.get(`${entry.item.automationId}\u0000${entry.item.subject}`);
      return replacedBy ? { ...entry, replacedBy } : entry;
    });
  }

  /**
   * The user checked by hand whether an action with an unknown outcome went
   * through. The action stays `unknown` (it is never sent or proposed again);
   * it only stops asking for attention.
   */
  markUnknownChecked(actionId: string): boolean {
    return this.transaction(() => {
      const row = this.#get("SELECT state FROM actions WHERE id = ?", actionId);
      if (!row || String(row.state) !== "unknown") return false;
      this.#run(
        "INSERT INTO action_log (id, action_id, at, event, detail) VALUES (?, ?, ?, ?, ?)",
        randomUUID(),
        actionId,
        new Date().toISOString(),
        "checked",
        "",
      );
      return true;
    });
  }

  getItem(id: string): InboxItem | null {
    const row = this.#get("SELECT * FROM items WHERE id = ?", id);
    return row ? toItem(row) : null;
  }

  #entries(rows: Row[], now = new Date().toISOString()): InboxEntry[] {
    const snoozes = new Map(this.listSnoozes().map((s) => [s.subject, s]));
    return rows.map((row) => {
      const item = toItem(row);
      const mark = currentMark(item, snoozes.get(item.subject), now);
      return {
        item,
        actions: this.listActions(item.id),
        seen: isPutAway(mark),
        ...(mark ? { mark: mark.mark } : {}),
        ...(mark?.until ? { until: mark.until } : {}),
      };
    });
  }

  // Actions --------------------------------------------------------------------

  #insertAction(action: Action): void {
    this.#run(
      "INSERT INTO actions (id, item_id, run_id, state, json, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      action.id,
      action.itemId,
      action.runId,
      action.state,
      JSON.stringify(action),
      action.createdAt,
    );
  }

  listActions(itemId: string): Action[] {
    return this.#all("SELECT json FROM actions WHERE item_id = ? ORDER BY rowid", itemId).map(
      (r) => JSON.parse(String(r.json)) as Action,
    );
  }

  getAction(id: string): Action | null {
    const row = this.#get("SELECT json FROM actions WHERE id = ?", id);
    return row ? (JSON.parse(String(row.json)) as Action) : null;
  }

  /**
   * Saves a new state of an action, but only if it is still in `expected`
   * state. Returns false when another change got there first, so two clicks
   * can never execute the same action twice.
   */
  updateAction(action: Action, expected: ActionState, event: string, detail = ""): boolean {
    return this.transaction(() => {
      const now = new Date().toISOString();
      const result = this.#db
        .prepare(
          "UPDATE actions SET state = ?, json = ?, updated_at = ? WHERE id = ? AND state = ?",
        )
        .run(action.state, JSON.stringify(action), now, action.id, expected);
      if (Number(result.changes) !== 1) return false;
      this.#run(
        "INSERT INTO action_log (id, action_id, at, event, detail) VALUES (?, ?, ?, ?, ?)",
        randomUUID(),
        action.id,
        now,
        event,
        detail,
      );
      return true;
    });
  }

  actionLog(actionId?: string, limit = 200): ActionLogEntry[] {
    const rows = actionId
      ? this.#all("SELECT * FROM action_log WHERE action_id = ? ORDER BY at, rowid", actionId)
      : this.#all("SELECT * FROM action_log ORDER BY at DESC, rowid DESC LIMIT ?", limit);
    return rows.map((r) => ({
      id: String(r.id),
      actionId: String(r.action_id),
      at: String(r.at),
      event: String(r.event),
      detail: String(r.detail),
    }));
  }

  /** After a crash: executing actions become unknown, approved-but-unsent ones fail (retryable). */
  recoverInterruptedActions(at: string): Action[] {
    const rows = this.#all("SELECT json FROM actions WHERE state = 'executing'");
    const changed: Action[] = [];
    for (const row of rows) {
      const action = JSON.parse(String(row.json)) as Action;
      const next: Action = {
        ...action,
        state: "unknown",
        finishedAt: at,
        error: "Cronbird was closed while this action was being sent.",
      };
      if (this.updateAction(next, "executing", "unknown", next.error ?? "")) changed.push(next);
    }
    // Approved but never started: nothing was sent, so it is safe to retry.
    for (const row of this.#all("SELECT json FROM actions WHERE state = 'approved'")) {
      const action = JSON.parse(String(row.json)) as Action;
      const next: Action = {
        ...action,
        state: "failed",
        finishedAt: at,
        error: "Cronbird was closed before this action was sent. Nothing was sent; you can retry.",
      };
      if (this.updateAction(next, "approved", "precheck-failed", next.error ?? ""))
        changed.push(next);
    }
    return changed;
  }

  isFinal(state: ActionState): boolean {
    return FINAL_ACTION_STATES.has(state);
  }

  // Snoozes --------------------------------------------------------------------

  listSnoozes(): Snooze[] {
    return this.#all("SELECT * FROM snoozes").map((r) => ({
      subject: String(r.subject),
      signature: String(r.signature),
      at: String(r.at),
      mark: String(r.mark) as ItemMark,
      ...(r.until ? { until: String(r.until) } : {}),
    }));
  }

  snooze(
    subject: string,
    signature: string,
    at: string,
    mark: ItemMark = "done",
    until?: string,
  ): void {
    this.#run(
      `INSERT INTO snoozes (subject, signature, at, mark, until) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (subject) DO UPDATE SET signature = excluded.signature, at = excluded.at,
         mark = excluded.mark, until = excluded.until`,
      subject,
      signature,
      at,
      mark,
      until ?? null,
    );
  }

  unsnooze(subject: string): void {
    this.#run("DELETE FROM snoozes WHERE subject = ?", subject);
  }

  /** Drops snoozes whose subject is no longer in the inbox with that signature. */
  pruneSnoozes(): void {
    this.#run(
      `DELETE FROM snoozes WHERE NOT EXISTS (
         SELECT 1 FROM items i JOIN automation_state s ON s.current_run_id = i.run_id
         WHERE i.subject = snoozes.subject AND i.signature = snoozes.signature
       )`,
    );
  }

  // Undo list ------------------------------------------------------------------

  listUndo(includeDone = false): UndoEntry[] {
    const rows = includeDone
      ? this.#all("SELECT * FROM undo_entries ORDER BY due")
      : this.#all("SELECT * FROM undo_entries WHERE done_at IS NULL ORDER BY due");
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      note: String(r.note),
      due: String(r.due),
      createdAt: String(r.created_at),
      ...(r.done_at === null ? {} : { doneAt: String(r.done_at) }),
    }));
  }

  addUndo(entry: Omit<UndoEntry, "doneAt">): void {
    this.#run(
      "INSERT INTO undo_entries (id, title, note, due, created_at) VALUES (?, ?, ?, ?, ?)",
      entry.id,
      entry.title,
      entry.note,
      entry.due,
      entry.createdAt,
    );
  }

  completeUndo(id: string, at: string): void {
    this.#run("UPDATE undo_entries SET done_at = ? WHERE id = ?", at, id);
  }

  deleteUndo(id: string): void {
    this.#run("DELETE FROM undo_entries WHERE id = ?", id);
  }

  // Scheduler state -----------------------------------------------------------

  lastDueAt(automationId: string): string | null {
    const row = this.#get(
      "SELECT last_due_at FROM automation_state WHERE automation_id = ?",
      automationId,
    );
    return row?.last_due_at ? String(row.last_due_at) : null;
  }

  setLastDueAt(automationId: string, dueAt: string): void {
    this.#run(
      `INSERT INTO automation_state (automation_id, last_due_at) VALUES (?, ?)
       ON CONFLICT (automation_id) DO UPDATE SET last_due_at = excluded.last_due_at`,
      automationId,
      dueAt,
    );
  }

  // Settings -------------------------------------------------------------------

  getSetting<T>(key: string, fallback: T): T {
    const row = this.#get("SELECT value_json FROM settings WHERE key = ?", key);
    return row ? (JSON.parse(String(row.value_json)) as T) : fallback;
  }

  setSetting(key: string, value: unknown): void {
    this.#run(
      `INSERT INTO settings (key, value_json) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json`,
      key,
      JSON.stringify(value),
    );
  }
}

function toRun(r: Row): RunDetail {
  return {
    id: String(r.id),
    automationId: String(r.automation_id),
    trigger: String(r.trigger) as RunTrigger,
    status: String(r.status) as RunStatus,
    provider: String(r.provider) as Run["provider"],
    startedAt: String(r.started_at),
    ...(r.finished_at === null ? {} : { finishedAt: String(r.finished_at) }),
    ...(r.error === null ? {} : { error: String(r.error) }),
    itemCount: Number(r.item_count),
    toolCallCount: Number(r.tool_call_count),
    ...(r.usage_json === null ? {} : { usage: JSON.parse(String(r.usage_json)) as RunUsage }),
    ...(r.log_tail === null ? {} : { logTail: String(r.log_tail) }),
    warnings: JSON.parse(String(r.warnings_json)) as string[],
    note: String(r.note),
  };
}

function toItem(r: Row): InboxItem {
  return {
    id: String(r.id),
    automationId: String(r.automation_id),
    runId: String(r.run_id),
    subject: String(r.subject),
    title: String(r.title),
    reason: String(r.reason),
    body: String(r.body),
    tone: String(r.tone) as ItemTone,
    links: JSON.parse(String(r.links_json)) as InboxItem["links"],
    signature: String(r.signature),
    createdAt: String(r.created_at),
  };
}

/**
 * Whether two actions target the same thing: the same tool and the same
 * value for every argument neither of them lets the user edit. The model
 * picks the editable set on each run, so both sets are left out; values are
 * compared canonically so key order inside objects does not matter.
 */
function sameProposal(a: Action, b: Action): boolean {
  if (toolRefKey(a.tool) !== toolRefKey(b.tool)) return false;
  const editable = new Set([...a.editable, ...b.editable]);
  const fixed = (action: Action) =>
    canonicalJson(
      Object.fromEntries(Object.entries(action.args).filter(([k]) => !editable.has(k))),
    );
  return fixed(a) === fixed(b);
}
