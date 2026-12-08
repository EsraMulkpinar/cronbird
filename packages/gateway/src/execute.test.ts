import type { Action, ActionState, ToolArgs, ToolRef } from "@cronbird/core";
import { describe, expect, it } from "vitest";
import {
  ActionConflictError,
  ActionRefusedError,
  approveAndExecute,
  type ExecuteDeps,
} from "./execute.js";
import type { UpstreamCallOutcome } from "./upstream.js";

const proposed: Action = {
  id: "act-1",
  itemId: "item-1",
  runId: "run-1",
  label: "Reply in the thread",
  tool: { integrationId: "chat", tool: "post_message" },
  args: { channel: "C1", text: "draft" },
  editable: ["text"],
  precondition: {
    tool: { integrationId: "chat", tool: "read_thread" },
    args: { id: "T1" },
    signature: "sig-1",
  },
  state: "proposed",
  createdAt: "2026-01-01T08:00:00Z",
};

/** An in-memory store with the compare-and-set `save` the app's store provides. */
function harness(
  opts: {
    signature?: string | Error;
    outcome?: UpstreamCallOutcome | (() => Promise<UpstreamCallOutcome>);
    failSaveOn?: string;
  } = {},
) {
  let stored: Action = proposed;
  const events: { event: string; state: ActionState; detail: string }[] = [];
  const writes: { ref: ToolRef; args: ToolArgs; stateAtCall: ActionState }[] = [];
  const reads: { ref: ToolRef; args: ToolArgs }[] = [];
  const deps: ExecuteDeps = {
    readPrecondition: async (ref, args) => {
      reads.push({ ref, args });
      const sig = opts.signature ?? "sig-1";
      return sig instanceof Error
        ? { ok: false, error: sig.message }
        : { ok: true, signature: sig };
    },
    callWrite: async (ref, args) => {
      writes.push({ ref, args, stateAtCall: stored.state });
      const outcome = opts.outcome ?? { ok: true, result: { content: [] }, text: "posted" };
      return typeof outcome === "function" ? outcome() : outcome;
    },
    save: (next, expected, event, detail) => {
      if (event === opts.failSaveOn) return false;
      if (stored.state !== expected) return false;
      stored = next;
      events.push({ event, state: next.state, detail });
      return true;
    },
    now: () => "2026-01-01T09:00:00Z",
  };
  return { deps, events, writes, reads, stored: () => stored };
}

describe("approveAndExecute", () => {
  it("approves, re-checks the precondition, saves executing before the call, then done", async () => {
    const h = harness();
    const result = await approveAndExecute(proposed, { text: "final" }, h.deps);
    expect(result.state).toBe("done");
    expect(result.result).toBe("posted");
    expect(h.reads).toEqual([{ ref: proposed.precondition?.tool, args: { id: "T1" } }]);
    expect(h.writes).toEqual([
      {
        ref: proposed.tool,
        args: { channel: "C1", text: "final" },
        stateAtCall: "executing",
      },
    ]);
    expect(h.events.map((e) => e.event)).toEqual(["approve", "start", "succeeded"]);
    expect(h.events[0]?.detail).toBe("edited: text");
    expect(h.stored()).toEqual(result);
  });

  it("goes stale when the precondition changed and never calls the write", async () => {
    const h = harness({ signature: "sig-2" });
    const result = await approveAndExecute(proposed, {}, h.deps);
    expect(result.state).toBe("stale");
    expect(h.writes).toHaveLength(0);
    expect(h.events.map((e) => e.event)).toEqual(["approve", "stale"]);
  });

  it("fails definitely when the precondition cannot be read, without calling the write", async () => {
    const h = harness({ signature: new Error("server down") });
    const result = await approveAndExecute(proposed, {}, h.deps);
    expect(result.state).toBe("failed");
    expect(result.error).toMatch(/server down/);
    expect(h.writes).toHaveLength(0);
    expect(h.events.map((e) => e.event)).toEqual(["approve", "precheck-failed"]);
  });

  it("treats a thrown precondition read like a failed one", async () => {
    const h = harness();
    h.deps.readPrecondition = async () => {
      throw new Error("boom");
    };
    const result = await approveAndExecute(proposed, {}, h.deps);
    expect(result.state).toBe("failed");
    expect(h.writes).toHaveLength(0);
  });

  it("refuses edits to fields that are not editable, saving nothing", async () => {
    const h = harness();
    await expect(approveAndExecute(proposed, { channel: "C2" }, h.deps)).rejects.toThrow(
      ActionRefusedError,
    );
    expect(h.events).toHaveLength(0);
    expect(h.reads).toHaveLength(0);
    expect(h.writes).toHaveLength(0);
  });

  it("records an unknown outcome as final and calls the write exactly once", async () => {
    const h = harness({ outcome: { ok: false, definite: false, error: "timed out" } });
    const result = await approveAndExecute(proposed, {}, h.deps);
    expect(result.state).toBe("unknown");
    expect(result.error).toBe("timed out");
    expect(h.writes).toHaveLength(1);
    // Approving again is refused by the state machine: nothing is sent twice.
    await expect(approveAndExecute(result, {}, h.deps)).rejects.toThrow(ActionRefusedError);
    expect(h.writes).toHaveLength(1);
  });

  it("treats a throwing write as an unknown outcome", async () => {
    const h = harness({
      outcome: async () => {
        throw new Error("socket hang up");
      },
    });
    const result = await approveAndExecute(proposed, {}, h.deps);
    expect(result.state).toBe("unknown");
    expect(h.writes).toHaveLength(1);
  });

  it("records a definite failure as failed", async () => {
    const h = harness({ outcome: { ok: false, definite: true, error: "permission denied" } });
    const result = await approveAndExecute(proposed, {}, h.deps);
    expect(result.state).toBe("failed");
    expect(result.error).toBe("permission denied");
  });

  it("calls the tool once when the same action is approved twice at the same time", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const h = harness();
    const read = h.deps.readPrecondition;
    h.deps.readPrecondition = async (ref, args) => {
      await gate;
      return read(ref, args);
    };
    const first = approveAndExecute(proposed, {}, h.deps);
    const second = approveAndExecute(proposed, {}, h.deps);
    release();
    const results = await Promise.allSettled([first, second]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected?.status === "rejected" && rejected.reason).toBeInstanceOf(ActionConflictError);
    expect(h.writes).toHaveLength(1);
  });

  it("does not call the tool when saving the executing state fails", async () => {
    const h = harness({ failSaveOn: "start" });
    await expect(approveAndExecute(proposed, {}, h.deps)).rejects.toThrow(ActionConflictError);
    expect(h.writes).toHaveLength(0);
  });

  it("does nothing when saving the approval fails", async () => {
    const h = harness({ failSaveOn: "approve" });
    await expect(approveAndExecute(proposed, {}, h.deps)).rejects.toThrow(ActionConflictError);
    expect(h.reads).toHaveLength(0);
    expect(h.writes).toHaveLength(0);
  });

  it("starts without a read when the action has no precondition", async () => {
    const { precondition: _p, ...bare } = proposed;
    const h = harness();
    const result = await approveAndExecute(bare, {}, h.deps);
    expect(result.state).toBe("done");
    expect(h.reads).toHaveLength(0);
  });
});
