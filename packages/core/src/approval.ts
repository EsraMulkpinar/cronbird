import type { ToolRef } from "./domain.js";

/**
 * Lifecycle of an action the agent proposed.
 *
 *   proposed ─approve─▶ approved ─start─▶ executing ─succeeded─▶ done
 *      │                   │                  ├─failed────▶ failed ─reset─▶ proposed
 *      │                   │                  └─unknown───▶ unknown
 *      │                   ├─precondition changed─▶ stale
 *      │                   └─precheck-failed─▶ failed
 *      └─dismiss─▶ dismissed   (also from failed and stale)
 *
 * `precheck-failed`: the precondition could not be read again (the read tool
 * errored or the server was unreachable). The write was never sent, so this is
 * a definite failure the user may retry, not `unknown`; and it is not `stale`,
 * because nothing is known to have changed.
 *
 * Two rules carry the safety model:
 * - Only the user moves an action out of `proposed`. The agent never does.
 * - `unknown` is final. When Cronbird cannot tell whether the call reached the
 *   service, it must not try again: a second message is worse than a missing one.
 *   `failed` means the call certainly did not go out, so the user may retry.
 */
export type ActionState =
  | "proposed"
  | "approved"
  | "executing"
  | "done"
  | "failed"
  | "unknown"
  | "stale"
  | "dismissed";

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export type ToolArgs = { readonly [key: string]: JsonValue };

export interface Precondition {
  /** A read tool Cronbird calls again right before executing. */
  readonly tool: ToolRef;
  readonly args: ToolArgs;
  /** Signature of that call's result when the action was proposed. */
  readonly signature: string;
}

export interface Action {
  readonly id: string;
  readonly itemId: string;
  readonly runId: string;
  /** What the action does, in the agent's words, e.g. "Reply in the thread". */
  readonly label: string;
  readonly tool: ToolRef;
  /** Exactly what will be sent. Frozen once approved. */
  readonly args: ToolArgs;
  /** Top-level argument names the user may change before approving. */
  readonly editable: readonly string[];
  readonly precondition?: Precondition;
  readonly state: ActionState;
  readonly createdAt: string;
  readonly approvedAt?: string;
  readonly finishedAt?: string;
  /** Short text of the tool's answer after a successful call. */
  readonly result?: string;
  readonly error?: string;
}

export type ActionEvent =
  | { readonly type: "approve"; readonly at: string; readonly edits?: ToolArgs }
  | { readonly type: "dismiss" }
  | { readonly type: "start"; readonly preconditionSignature?: string }
  /** The precondition read failed before the write was sent. */
  | { readonly type: "precheck-failed"; readonly at: string; readonly error: string }
  | { readonly type: "succeeded"; readonly at: string; readonly result: string }
  | { readonly type: "failed"; readonly at: string; readonly error: string }
  | { readonly type: "unknown"; readonly at: string; readonly error: string }
  | { readonly type: "reset" };

export type TransitionResult =
  | { readonly ok: true; readonly action: Action }
  | { readonly ok: false; readonly reason: string };

/** States that will not change any more. */
export const FINAL_ACTION_STATES: ReadonlySet<ActionState> = new Set([
  "done",
  "unknown",
  "dismissed",
]);

const DISMISSABLE: ReadonlySet<ActionState> = new Set(["proposed", "failed", "stale"]);

export function transition(action: Action, event: ActionEvent): TransitionResult {
  const from = action.state;
  const refuse = (reason: string): TransitionResult => ({ ok: false, reason });
  const to = (state: ActionState, patch: Partial<Action> = {}): TransitionResult => ({
    ok: true,
    action: { ...action, ...patch, state },
  });

  switch (event.type) {
    case "approve": {
      if (from !== "proposed") return refuse(`cannot approve an action that is ${from}`);
      const edits = event.edits ?? {};
      const notEditable = Object.keys(edits).filter((k) => !action.editable.includes(k));
      if (notEditable.length > 0) return refuse(`not editable: ${notEditable.join(", ")}`);
      return to("approved", { args: { ...action.args, ...edits }, approvedAt: event.at });
    }
    case "dismiss":
      return DISMISSABLE.has(from) ? to("dismissed") : refuse(`cannot dismiss when ${from}`);
    case "start": {
      if (from !== "approved") return refuse(`cannot start an action that is ${from}`);
      if (action.precondition) {
        if (event.preconditionSignature === undefined) {
          return refuse("precondition was not checked");
        }
        if (event.preconditionSignature !== action.precondition.signature) return to("stale");
      }
      return to("executing");
    }
    case "precheck-failed":
      return from === "approved"
        ? to("failed", { error: event.error, finishedAt: event.at })
        : refuse(`cannot fail the precondition check when ${from}`);
    case "succeeded":
      return from === "executing"
        ? to("done", { result: event.result, finishedAt: event.at })
        : refuse(`not executing (${from})`);
    case "failed":
      return from === "executing"
        ? to("failed", { error: event.error, finishedAt: event.at })
        : refuse(`not executing (${from})`);
    case "unknown":
      return from === "executing"
        ? to("unknown", { error: event.error, finishedAt: event.at })
        : refuse(`not executing (${from})`);
    case "reset": {
      if (from !== "failed") return refuse(`only a failed action can be retried (${from})`);
      const { approvedAt: _a, error: _e, finishedAt: _f, result: _r, ...rest } = action;
      return { ok: true, action: { ...rest, state: "proposed" } };
    }
  }
}
