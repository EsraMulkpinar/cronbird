import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AcceptedItem, Action } from "@cronbird/core";
import { transition } from "@cronbird/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MIGRATIONS } from "./migrations.js";
import { Store } from "./store.js";

let store: Store;
beforeEach(() => {
  store = new Store(":memory:");
});
afterEach(() => store.close());

const at = (minute: number) => `2026-01-01T09:${String(minute).padStart(2, "0")}:00.000Z`;

function startRun(id: string, automationId = "a1", trigger: "schedule" | "dry-run" = "schedule") {
  store.startRun({
    id,
    automationId,
    trigger,
    provider: "claude-cli",
    startedAt: at(Number(id.replace(/\D/g, "")) || 0),
  });
}

function accepted(
  runId: string,
  subject: string,
  signature = "s1",
  actions: Action[] = [],
): AcceptedItem {
  return {
    item: {
      id: `${runId}-${subject}`,
      automationId: "a1",
      runId,
      subject,
      title: subject,
      reason: "needs you",
      body: "",
      tone: "wait",
      links: [{ label: "x", url: "https://example.com" }],
      signature,
      createdAt: at(1),
    },
    actions,
  };
}

function proposal(runId: string, itemId: string, id = "act1"): Action {
  return {
    id,
    itemId,
    runId,
    label: "Reply",
    tool: { integrationId: "chat", tool: "post" },
    args: { text: "hi" },
    editable: ["text"],
    state: "proposed",
    createdAt: at(1),
  };
}

describe("migrations", () => {
  it("bring a new database to the latest version", () => {
    expect(store.schemaVersion).toBe(MIGRATIONS.length);
  });
});

describe("runs", () => {
  it("records a run and counts its calls and items when it finishes", () => {
    startRun("r1");
    store.addToolCall({
      id: "c1",
      runId: "r1",
      tool: { integrationId: "chat", tool: "read" },
      args: { q: 1 },
      ok: true,
      resultSignature: "sig",
      durationMs: 3,
      at: at(1),
    });
    store.saveRunItems("r1", "a1", [accepted("r1", "s")], false);
    store.finishRun("r1", { status: "succeeded", finishedAt: at(2), warnings: ["w"], note: "n" });
    const run = store.getRun("r1");
    expect(run).toMatchObject({
      status: "succeeded",
      itemCount: 1,
      toolCallCount: 1,
      warnings: ["w"],
      note: "n",
    });
    expect(store.listToolCalls("r1")[0]).toMatchObject({
      args: { q: 1 },
      ok: true,
      resultSignature: "sig",
    });
  });

  it("marks runs interrupted by a crash as failed", () => {
    startRun("r1");
    expect(store.failInterruptedRuns(at(5))).toBe(1);
    expect(store.getRun("r1")?.status).toBe("failed");
  });

  it("prunes old runs but keeps the one the inbox shows", () => {
    for (const id of ["r1", "r2", "r3"]) {
      startRun(id);
      store.finishRun(id, { status: "succeeded", finishedAt: at(9) });
    }
    store.saveRunItems("r1", "a1", [accepted("r1", "s")], false);
    store.pruneRuns(1);
    expect(
      store
        .listRuns()
        .map((r) => r.id)
        .sort(),
    ).toEqual(["r1", "r3"]);
  });
});

describe("inbox", () => {
  it("shows the latest regular run and ignores dry runs", () => {
    startRun("r1");
    store.saveRunItems("r1", "a1", [accepted("r1", "old")], false);
    startRun("r2", "a1", "dry-run");
    store.saveRunItems("r2", "a1", [accepted("r2", "dry")], true);
    expect(store.inbox().map((e) => e.item.subject)).toEqual(["old"]);
    expect(store.listRunItems("r2").map((e) => e.item.subject)).toEqual(["dry"]);

    startRun("r3");
    store.saveRunItems("r3", "a1", [accepted("r3", "new")], false);
    expect(store.inbox().map((e) => e.item.subject)).toEqual(["new"]);
  });

  it("dismisses proposals of items a newer run replaced", () => {
    startRun("r1");
    store.saveRunItems("r1", "a1", [accepted("r1", "s", "s1", [proposal("r1", "r1-s")])], false);
    startRun("r2");
    store.saveRunItems("r2", "a1", [], false);
    expect(store.getAction("act1")?.state).toBe("dismissed");
  });

  it("marks an item seen until its signature changes", () => {
    startRun("r1");
    store.saveRunItems("r1", "a1", [accepted("r1", "s", "s1")], false);
    store.snooze("s", "s1", at(3));
    expect(store.inbox()[0]?.seen).toBe(true);

    startRun("r2");
    store.saveRunItems("r2", "a1", [accepted("r2", "s", "s2")], false);
    expect(store.inbox()[0]?.seen).toBe(false);
    store.pruneSnoozes();
    expect(store.listSnoozes()).toEqual([]);
  });
});

describe("inbox marks", () => {
  it("keeps what the user did with an item", () => {
    startRun("r1");
    store.saveRunItems("r1", "a1", [accepted("r1", "s", "s1")], false);
    store.snooze("s", "s1", at(3), "read");
    expect(store.inbox()[0]).toMatchObject({ seen: false, mark: "read" });

    store.snooze("s", "s1", at(3), "later", "2999-01-01T09:00:00.000Z");
    expect(store.inbox()[0]).toMatchObject({
      seen: true,
      mark: "later",
      until: "2999-01-01T09:00:00.000Z",
    });
    store.snooze("s", "s1", at(3), "later", "2000-01-01T09:00:00.000Z");
    expect(store.inbox()[0]?.seen).toBe(false);
    expect(store.inbox()[0]?.mark).toBeUndefined();

    store.snooze("s", "s1", at(3), "deleted");
    expect(store.inbox()[0]).toMatchObject({ seen: true, mark: "deleted" });
    expect(store.inbox()[0]?.until).toBeUndefined();
  });
});

describe("actions", () => {
  it("updates only from the expected state, so a double click cannot send twice", () => {
    startRun("r1");
    const action = proposal("r1", "r1-s");
    store.saveRunItems("r1", "a1", [accepted("r1", "s", "s1", [action])], false);
    const approved = transition(action, { type: "approve", at: at(2) });
    if (!approved.ok) throw new Error(approved.reason);
    expect(store.updateAction(approved.action, "proposed", "approve")).toBe(true);
    expect(store.updateAction(approved.action, "proposed", "approve")).toBe(false);
    expect(store.actionLog("act1").map((e) => e.event)).toEqual(["approve"]);
  });

  it("keeps proposing after a stale action, to another target, or after a dry-run dismissal", () => {
    const actionsOf = (runId: string) =>
      store.listRunItems(runId).flatMap((e) => e.actions.map((x) => x.state));
    const to = (runId: string, id: string, channel: string): Action => ({
      ...proposal(runId, `${runId}-s`, id),
      args: { channel, text: "hi" },
    });
    // A stale action does not count as handled.
    startRun("r1");
    const stale: Action = { ...to("r1", "a-1", "A"), state: "stale" };
    store.saveRunItems("r1", "a1", [accepted("r1", "s", "s1", [stale])], false);
    startRun("r2");
    store.saveRunItems("r2", "a1", [accepted("r2", "s", "s1", [to("r2", "a-2", "A")])], false);
    expect(actionsOf("r2")).toEqual(["proposed"]);
    // Sending to channel A does not hide a proposal for channel B.
    startRun("r3");
    const sent: Action = { ...to("r3", "a-3", "A"), state: "done" };
    store.saveRunItems(
      "r3",
      "a1",
      [accepted("r3", "s", "s1", [sent, to("r3", "a-3b", "B")])],
      false,
    );
    expect(actionsOf("r3")).toEqual(["done", "proposed"]);
    startRun("r4");
    store.saveRunItems(
      "r4",
      "a1",
      [accepted("r4", "s", "s1", [to("r4", "a-4", "A"), to("r4", "a-4b", "B")])],
      false,
    );
    expect(actionsOf("r4")).toEqual(["proposed"]);
    // Dismissing a dry run's proposal does not hide the regular run's.
    startRun("r5", "a1", "dry-run");
    store.saveRunItems("r5", "a1", [accepted("r5", "s", "s9", [to("r5", "a-5", "C")])], true);
    const dismissed = transition(store.getAction("a-5") as Action, { type: "dismiss" });
    if (!dismissed.ok) throw new Error(dismissed.reason);
    store.updateAction(dismissed.action, "proposed", "dismiss");
    startRun("r6");
    store.saveRunItems("r6", "a1", [accepted("r6", "s", "s9", [to("r6", "a-6", "C")])], false);
    expect(actionsOf("r6")).toEqual(["proposed"]);
  });

  it("knows when an automation has an action being sent", () => {
    startRun("r1");
    const executing: Action = { ...proposal("r1", "r1-s"), state: "executing" };
    store.saveRunItems("r1", "a1", [accepted("r1", "s", "s1", [executing])], false);
    expect(store.hasActionInFlight("a1")).toBe(true);
    expect(store.hasActionInFlight("other")).toBe(false);
  });

  it("does not propose again what the user already sent or dismissed", () => {
    const actionsOf = (runId: string) =>
      store.listRunItems(runId).flatMap((e) => e.actions.map((x) => x.state));
    startRun("r1");
    store.saveRunItems(
      "r1",
      "a1",
      [accepted("r1", "s", "s1", [proposal("r1", "r1-s", "a-1")])],
      false,
    );
    // A run that repeats an untouched proposal replaces it.
    startRun("r2");
    store.saveRunItems(
      "r2",
      "a1",
      [accepted("r2", "s", "s1", [proposal("r2", "r2-s", "a-2")])],
      false,
    );
    expect(actionsOf("r2")).toEqual(["proposed"]);
    startRun("r3");
    store.saveRunItems(
      "r3",
      "a1",
      [accepted("r3", "s", "s1", [proposal("r3", "r3-s", "a-3")])],
      false,
    );
    expect(actionsOf("r3")).toEqual(["proposed"]);
    // The user dismisses it: the same facts are not proposed again...
    const dismissed = transition(store.getAction("a-3") as Action, { type: "dismiss" });
    if (!dismissed.ok) throw new Error(dismissed.reason);
    store.updateAction(dismissed.action, "proposed", "dismiss");
    startRun("r4");
    store.saveRunItems(
      "r4",
      "a1",
      [accepted("r4", "s", "s1", [proposal("r4", "r4-s", "a-4")])],
      false,
    );
    expect(actionsOf("r4")).toEqual([]);
    // ...but new facts are.
    startRun("r5");
    store.saveRunItems(
      "r5",
      "a1",
      [accepted("r5", "s", "s2", [proposal("r5", "r5-s", "a-5")])],
      false,
    );
    expect(actionsOf("r5")).toEqual(["proposed"]);
  });

  it("does not propose a sent action again when the editable set or key order changes", () => {
    const actionsOf = (runId: string) =>
      store.listRunItems(runId).flatMap((e) => e.actions.map((x) => x.state));
    const act = (runId: string, id: string, args: Action["args"], editable: string[]): Action => ({
      ...proposal(runId, `${runId}-s`, id),
      args,
      editable,
    });
    startRun("r1");
    const sent: Action = {
      ...act("r1", "a-1", { to: { id: 1, kind: "u" }, text: "hi" }, ["text"]),
      state: "done",
    };
    store.saveRunItems("r1", "a1", [accepted("r1", "s", "s1", [sent])], false);
    // The model now marks nothing editable and reworded the text.
    startRun("r2");
    const reworded = act("r2", "a-2", { to: { id: 1, kind: "u" }, text: "hello" }, []);
    store.saveRunItems("r2", "a1", [accepted("r2", "s", "s1", [reworded])], false);
    expect(actionsOf("r2")).toEqual([]);
    // Same target written with its keys in another order.
    startRun("r3");
    const reordered = act("r3", "a-3", { to: { kind: "u", id: 1 }, text: "hi" }, ["text"]);
    store.saveRunItems("r3", "a1", [accepted("r3", "s", "s1", [reordered])], false);
    expect(actionsOf("r3")).toEqual([]);
    // Another target is still proposed.
    startRun("r4");
    const other = act("r4", "a-4", { to: { kind: "u", id: 2 }, text: "hi" }, []);
    store.saveRunItems("r4", "a1", [accepted("r4", "s", "s1", [other])], false);
    expect(actionsOf("r4")).toEqual(["proposed"]);
  });

  it("turns actions interrupted mid-call into unknown, never back to approved", () => {
    startRun("r1");
    const executing: Action = { ...proposal("r1", "r1-s"), state: "executing" };
    store.saveRunItems("r1", "a1", [accepted("r1", "s", "s1", [executing])], false);
    expect(store.recoverInterruptedActions(at(4)).map((a) => a.state)).toEqual(["unknown"]);
    expect(store.getAction("act1")?.state).toBe("unknown");
  });

  it("fails approved actions that never started, so the user can retry them", () => {
    startRun("r1");
    const approved: Action = { ...proposal("r1", "r1-s"), state: "approved" };
    store.saveRunItems("r1", "a1", [accepted("r1", "s", "s1", [approved])], false);
    expect(store.recoverInterruptedActions(at(4)).map((a) => a.state)).toEqual(["failed"]);
    expect(store.actionLog("act1").map((e) => e.event)).toEqual(["precheck-failed"]);
  });

  it("lists actions that need attention after their item left the inbox", () => {
    startRun("r1");
    const failed: Action = { ...proposal("r1", "r1-s"), state: "failed", error: "x" };
    store.saveRunItems("r1", "a1", [accepted("r1", "s", "s1", [failed])], false);
    startRun("r2");
    store.saveRunItems("r2", "a1", [], false);
    expect(store.actionsNeedingAttention().map((e) => e.item.subject)).toEqual(["s"]);
    expect(store.actionsNeedingAttention()[0]?.replacedBy).toBeUndefined();
  });

  it("names the current item when a stale draft's subject is back in the inbox", () => {
    startRun("r1");
    const stale: Action = { ...proposal("r1", "r1-s"), state: "stale" };
    store.saveRunItems("r1", "a1", [accepted("r1", "s", "s1", [stale])], false);
    startRun("r2");
    store.saveRunItems(
      "r2",
      "a1",
      [accepted("r2", "s", "s2", [proposal("r2", "r2-s", "act2")]), accepted("r2", "t")],
      false,
    );
    // The old draft stays visible until the user dismisses it…
    const attention = store.actionsNeedingAttention();
    expect(attention.map((e) => [e.item.id, e.replacedBy])).toEqual([["r1-s", "r2-s"]]);
    expect(store.inbox().map((e) => e.item.id)).toEqual(["r2-s", "r2-t"]);
    // …and leaves once it is dismissed.
    const dismissed: Action = { ...stale, state: "dismissed" };
    expect(store.updateAction(dismissed, "stale", "dismiss")).toBe(true);
    expect(store.actionsNeedingAttention()).toEqual([]);
  });

  it("keeps an unknown outcome in view until the user says they checked it", () => {
    startRun("r1");
    const unknown: Action = { ...proposal("r1", "r1-s"), state: "unknown", error: "closed" };
    store.saveRunItems("r1", "a1", [accepted("r1", "s", "s1", [unknown])], false);
    startRun("r2");
    store.saveRunItems("r2", "a1", [], false);
    expect(store.actionsNeedingAttention()).toHaveLength(1);
    // Only an unknown action can be marked checked.
    expect(store.markUnknownChecked("nope")).toBe(false);
    expect(store.markUnknownChecked("act1")).toBe(true);
    expect(store.actionsNeedingAttention()).toEqual([]);
    // It stays unknown, so it is never proposed or sent again.
    expect(store.getAction("act1")?.state).toBe("unknown");
    expect(store.actionLog("act1").map((e) => e.event)).toEqual(["checked"]);
  });
});

describe("scheduler state, undo list, settings", () => {
  it("remembers the last handled due time", () => {
    expect(store.lastDueAt("a1")).toBeNull();
    store.setLastDueAt("a1", at(0));
    expect(store.lastDueAt("a1")).toBe(at(0));
  });

  it("keeps undo entries until done", () => {
    store.addUndo({ id: "u1", title: "Revert flag", note: "", due: at(30), createdAt: at(0) });
    expect(store.listUndo()).toHaveLength(1);
    store.completeUndo("u1", at(31));
    expect(store.listUndo()).toEqual([]);
    expect(store.listUndo(true)[0]?.doneAt).toBe(at(31));
  });

  it("stores settings as JSON", () => {
    expect(store.getSetting("updates", true)).toBe(true);
    store.setSetting("updates", false);
    expect(store.getSetting("updates", true)).toBe(false);
  });
});

describe("integrations", () => {
  it("saves and loads", () => {
    store.saveIntegration({
      id: "chat",
      name: "Chat",
      transport: { type: "http", url: "https://mcp.example.com/mcp" },
      tools: [],
      allowedLinkHosts: ["example.com"],
      createdAt: at(0),
    });
    expect(store.getIntegration("chat")?.name).toBe("Chat");
    store.deleteIntegration("chat");
    expect(store.listIntegrations()).toEqual([]);
  });
});

describe.skipIf(process.platform === "win32")("file permissions", () => {
  it("keeps the database readable by the user only", () => {
    const dir = mkdtempSync(join(tmpdir(), "cronbird-store-"));
    try {
      const path = join(dir, "cronbird.db");
      const file = new Store(path);
      file.close();
      expect(statSync(path).mode & 0o777).toBe(0o600);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
