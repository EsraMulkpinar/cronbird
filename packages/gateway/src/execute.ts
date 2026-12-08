import type { Action, ActionEvent, ActionState, ToolArgs, ToolRef } from "@cronbird/core";
import { transition } from "@cronbird/core";
import { errorMessage } from "./result.js";
import type { UpstreamCallOutcome } from "./upstream.js";

export interface ExecuteDeps {
  /**
   * Calls the precondition's read tool again and returns the signature of the
   * result (`signatureOfResult`, the rule the gateway uses), or an error.
   */
  readPrecondition(
    ref: ToolRef,
    args: ToolArgs,
  ): Promise<{ ok: true; signature: string } | { ok: false; error: string }>;
  callWrite(ref: ToolRef, args: ToolArgs): Promise<UpstreamCallOutcome>;
  /** Compare-and-set persist: returns false if the stored action is no longer in `expected` state. */
  save(next: Action, expected: ActionState, event: string, detail: string): boolean;
  now(): string;
}

/** The state machine refused the step (e.g. an edit to a field that is not editable). */
export class ActionRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActionRefusedError";
  }
}

/**
 * The stored action was no longer in the expected state (another approval, a
 * dismissal). Nothing was sent after the conflict was detected.
 */
export class ActionConflictError extends Error {
  constructor(
    readonly expected: ActionState,
    readonly event: string,
  ) {
    super(`the action changed elsewhere (expected it to be ${expected} for ${event})`);
    this.name = "ActionConflictError";
  }
}

/**
 * Runs an action the user just approved, without a model in the loop.
 *
 * 1. approve: applies `edits` to editable fields only; saved over `proposed`.
 * 2. If the action has a precondition, its read tool is called again. If that
 *    read fails, the action goes `approved → failed` (`precheck-failed`): the
 *    write was never sent, so the failure is definite and the user may retry.
 *    This is the safe choice: not `stale` (nothing is known to have changed),
 *    and never a write without a fresh check.
 * 3. start: a changed signature makes the action `stale` (saved; the write is
 *    not called). Otherwise `executing` is saved over `approved` *before* the
 *    call, so a second approval of the same action cannot send it again.
 * 4. The write tool is called exactly once. `done` on success, `failed` when the
 *    call certainly did not take effect, `unknown` otherwise. Never retried.
 *
 * Any `save` that returns false aborts with `ActionConflictError`; if that
 * happens before the write, the write is not called. A refused transition
 * throws `ActionRefusedError` before anything is saved.
 */
export async function approveAndExecute(
  action: Action,
  edits: ToolArgs,
  deps: ExecuteDeps,
): Promise<Action> {
  const step = (from: Action, event: ActionEvent): Action => {
    const result = transition(from, event);
    if (!result.ok) throw new ActionRefusedError(result.reason);
    return result.action;
  };
  const save = (next: Action, expected: ActionState, event: string, detail: string): Action => {
    if (!deps.save(next, expected, event, detail)) throw new ActionConflictError(expected, event);
    return next;
  };

  const editedKeys = Object.keys(edits);
  const approved = save(
    step(action, { type: "approve", at: deps.now(), edits }),
    "proposed",
    "approve",
    editedKeys.length > 0 ? `edited: ${editedKeys.join(", ")}` : "",
  );

  let signature: string | undefined;
  if (approved.precondition) {
    const { tool, args } = approved.precondition;
    const check = await deps
      .readPrecondition(tool, args)
      .catch((error: unknown) => ({ ok: false as const, error: errorMessage(error) }));
    if (!check.ok) {
      const error = `could not check the precondition: ${check.error}`;
      return save(
        step(approved, { type: "precheck-failed", at: deps.now(), error }),
        "approved",
        "precheck-failed",
        error,
      );
    }
    signature = check.signature;
  }

  const started = step(
    approved,
    signature === undefined
      ? { type: "start" }
      : { type: "start", preconditionSignature: signature },
  );
  if (started.state === "stale") {
    return save(started, "approved", "stale", "the precondition changed since the run");
  }
  const executing = save(started, "approved", "start", "");

  const outcome = await deps.callWrite(executing.tool, executing.args).catch(
    (error: unknown): UpstreamCallOutcome => ({
      ok: false,
      definite: false,
      error: errorMessage(error),
    }),
  );
  const at = deps.now();
  if (outcome.ok) {
    return save(
      step(executing, { type: "succeeded", at, result: outcome.text }),
      "executing",
      "succeeded",
      outcome.text,
    );
  }
  if (outcome.definite) {
    return save(
      step(executing, { type: "failed", at, error: outcome.error }),
      "executing",
      "failed",
      outcome.error,
    );
  }
  return save(
    step(executing, { type: "unknown", at, error: outcome.error }),
    "executing",
    "unknown",
    outcome.error,
  );
}
