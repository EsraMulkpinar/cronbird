import { describe, expect, it } from "vitest";
import { type Action, type ActionEvent, type ActionState, transition } from "./approval.js";

const base: Action = {
  id: "act-1",
  itemId: "item-1",
  runId: "run-1",
  label: "Post the draft",
  createdAt: "2026-01-01T08:00:00Z",
  tool: { integrationId: "chat", tool: "post_message" },
  args: { channel: "C1", text: "draft" },
  editable: ["text"],
  state: "proposed",
};

const at = "2026-01-01T09:00:00Z";

function run(action: Action, ...events: ActionEvent[]): Action {
  return events.reduce((current, event) => {
    const result = transition(current, event);
    if (!result.ok) throw new Error(result.reason);
    return result.action;
  }, action);
}

function stateAfter(action: Action, event: ActionEvent): ActionState | string {
  const result = transition(action, event);
  return result.ok ? result.action.state : `refused: ${result.reason}`;
}

describe("approve", () => {
  it("applies edits to editable fields and freezes the args", () => {
    const approved = run(base, { type: "approve", at, edits: { text: "final" } });
    expect(approved.state).toBe("approved");
    expect(approved.args).toEqual({ channel: "C1", text: "final" });
    expect(approved.approvedAt).toBe(at);
  });

  it("refuses edits to fields the user may not change", () => {
    const result = transition(base, { type: "approve", at, edits: { channel: "C2" } });
    expect(result).toEqual({ ok: false, reason: "not editable: channel" });
  });

  it("cannot approve twice", () => {
    const approved = run(base, { type: "approve", at });
    expect(transition(approved, { type: "approve", at }).ok).toBe(false);
  });
});

describe("start", () => {
  it("cannot start without an approval", () => {
    expect(transition(base, { type: "start" }).ok).toBe(false);
  });

  it("goes stale when the precondition changed", () => {
    const guarded: Action = {
      ...base,
      precondition: {
        tool: { integrationId: "chat", tool: "read_thread" },
        args: {},
        signature: "s1",
      },
    };
    const approved = run(guarded, { type: "approve", at });
    expect(stateAfter(approved, { type: "start", preconditionSignature: "s2" })).toBe("stale");
    expect(stateAfter(approved, { type: "start", preconditionSignature: "s1" })).toBe("executing");
  });

  it("refuses to start when a precondition exists but was not checked", () => {
    const guarded: Action = {
      ...base,
      precondition: {
        tool: { integrationId: "chat", tool: "read_thread" },
        args: {},
        signature: "s1",
      },
    };
    const approved = run(guarded, { type: "approve", at });
    expect(transition(approved, { type: "start" })).toEqual({
      ok: false,
      reason: "precondition was not checked",
    });
  });
});

describe("precheck-failed", () => {
  const approved = run(base, { type: "approve", at });

  it("fails an approved action whose precondition could not be read", () => {
    const failed = run(approved, { type: "precheck-failed", at, error: "server down" });
    expect(failed.state).toBe("failed");
    expect(failed.error).toBe("server down");
    expect(run(failed, { type: "reset" }).state).toBe("proposed");
  });

  it("is refused in any other state", () => {
    const executing = run(approved, { type: "start" });
    for (const action of [base, executing]) {
      expect(transition(action, { type: "precheck-failed", at, error: "x" }).ok).toBe(false);
    }
  });
});

describe("outcome", () => {
  const executing = run(base, { type: "approve", at }, { type: "start" });

  it("records success", () => {
    expect(stateAfter(executing, { type: "succeeded", at, result: "ok" })).toBe("done");
  });

  it("lets the user retry a call that certainly failed", () => {
    const failed = run(executing, { type: "failed", at, error: "401" });
    const retried = run(failed, { type: "reset" });
    expect(retried.state).toBe("proposed");
    expect(retried.error).toBeUndefined();
    expect(retried.approvedAt).toBeUndefined();
  });

  it("never retries an unknown outcome", () => {
    const unknown = run(executing, { type: "unknown", at, error: "timeout" });
    expect(transition(unknown, { type: "reset" }).ok).toBe(false);
    expect(transition(unknown, { type: "approve", at }).ok).toBe(false);
    expect(transition(unknown, { type: "start" }).ok).toBe(false);
    expect(transition(unknown, { type: "dismiss" }).ok).toBe(false);
  });
});

describe("dismiss", () => {
  it("is allowed before approval and after a definite failure", () => {
    expect(stateAfter(base, { type: "dismiss" })).toBe("dismissed");
    const failed = run(
      base,
      { type: "approve", at },
      { type: "start" },
      { type: "failed", at, error: "x" },
    );
    expect(stateAfter(failed, { type: "dismiss" })).toBe("dismissed");
  });

  it("is refused while the call is in flight", () => {
    const executing = run(base, { type: "approve", at }, { type: "start" });
    expect(transition(executing, { type: "dismiss" }).ok).toBe(false);
  });
});
