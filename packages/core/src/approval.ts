import type { ToolRef } from "./domain.js";

/**
 * Lifecycle of an action the agent proposed.
 *
 *   proposed ─approve─▶ approved ─start─▶ executing ─succeeded─▶ done
 *      │                   │                  ├─failed────▶ failed ─reset─▶ proposed
 *      │                   │                  └─unknown───▶ unknown
 *      │                   └─precondition changed─▶ stale
 *      └─dismiss─▶ dismissed   (also from failed and stale)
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
  readonly tool: ToolRef;
  /** Exactly what will be sent. Frozen once approved. */
  readonly args: ToolArgs;
  /** Top-level argument names the user may change before approving. */
  readonly editable: readonly string[];
  readonly precondition?: Precondition;
  readonly state: ActionState;
  readonly approvedAt?: string;
  readonly error?: string;
}

export type ActionEvent =
  | { readonly type: "approve"; readonly at: string; readonly edits?: ToolArgs }
  | { readonly type: "dismiss" }
  | { readonly type: "start"; readonly preconditionSignature?: string }
  | { readonly type: "succeeded" }
  | { readonly type: "failed"; readonly error: string }
  | { readonly type: "unknown"; readonly error: string }
  | { readonly type: "reset" };

export type TransitionResult =
  | { readonly ok: true; readonly action: Action }
  | { readonly ok: false; readonly reason: string };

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
    case "succeeded":
      return from === "executing" ? to("done") : refuse(`not executing (${from})`);
    case "failed":
      return from === "executing"
        ? to("failed", { error: event.error })
        : refuse(`not executing (${from})`);
    case "unknown":
      return from === "executing"
        ? to("unknown", { error: event.error })
        : refuse(`not executing (${from})`);
    case "reset": {
      if (from !== "failed") return refuse(`only a failed action can be retried (${from})`);
      const { approvedAt: _approvedAt, error: _error, ...rest } = action;
      return { ok: true, action: { ...rest, state: "proposed" } };
    }
  }
}
