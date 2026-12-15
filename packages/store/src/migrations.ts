/**
 * Schema migrations, applied in order. Never edit a released migration; add a
 * new one. `user_version` records how many have run.
 */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE integrations (
    id TEXT PRIMARY KEY,
    json TEXT NOT NULL
  );

  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    automation_id TEXT NOT NULL,
    trigger TEXT NOT NULL,
    status TEXT NOT NULL,
    provider TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    error TEXT,
    item_count INTEGER NOT NULL DEFAULT 0,
    tool_call_count INTEGER NOT NULL DEFAULT 0,
    usage_json TEXT,
    log_tail TEXT,
    warnings_json TEXT NOT NULL DEFAULT '[]',
    note TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX runs_by_automation ON runs (automation_id, started_at DESC);

  CREATE TABLE tool_calls (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    integration_id TEXT NOT NULL,
    tool TEXT NOT NULL,
    args_json TEXT NOT NULL,
    ok INTEGER NOT NULL,
    result_signature TEXT,
    error TEXT,
    duration_ms INTEGER NOT NULL,
    at TEXT NOT NULL
  );
  CREATE INDEX tool_calls_by_run ON tool_calls (run_id, at);

  CREATE TABLE items (
    id TEXT PRIMARY KEY,
    automation_id TEXT NOT NULL,
    run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    subject TEXT NOT NULL,
    title TEXT NOT NULL,
    reason TEXT NOT NULL,
    body TEXT NOT NULL,
    tone TEXT NOT NULL,
    links_json TEXT NOT NULL,
    signature TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX items_by_run ON items (run_id);

  CREATE TABLE actions (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    state TEXT NOT NULL,
    json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX actions_by_item ON actions (item_id);
  CREATE INDEX actions_by_state ON actions (state);

  CREATE TABLE action_log (
    id TEXT PRIMARY KEY,
    action_id TEXT NOT NULL,
    at TEXT NOT NULL,
    event TEXT NOT NULL,
    detail TEXT NOT NULL
  );
  CREATE INDEX action_log_by_action ON action_log (action_id, at);

  CREATE TABLE snoozes (
    subject TEXT PRIMARY KEY,
    signature TEXT NOT NULL,
    at TEXT NOT NULL
  );

  CREATE TABLE undo_entries (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    note TEXT NOT NULL,
    due TEXT NOT NULL,
    created_at TEXT NOT NULL,
    done_at TEXT
  );

  CREATE TABLE automation_state (
    automation_id TEXT PRIMARY KEY,
    last_due_at TEXT,
    current_run_id TEXT
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
  );
  `,
  // Inbox marks: an existing row was "seen", which is now "done".
  `
  ALTER TABLE snoozes ADD COLUMN mark TEXT NOT NULL DEFAULT 'done';
  ALTER TABLE snoozes ADD COLUMN until TEXT;
  `,
];
