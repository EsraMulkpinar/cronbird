import type { CronbirdApi } from "../shared/api.js";
import { METHOD_PATHS } from "../shared/ipc.js";

export interface InvokeEvent {
  readonly senderFrame: { readonly url: string } | null;
}

/**
 * Resolves and calls a method for a request from the window. Requests from
 * frames that are not the app's own page, unknown methods and bad argument
 * lists are refused. Errors reach the window as plain messages.
 */
export async function dispatch(
  core: Omit<CronbirdApi, "onChange">,
  isTrustedUrl: (url: string) => boolean,
  event: InvokeEvent,
  method: unknown,
  args: unknown,
): Promise<unknown> {
  const url = event.senderFrame?.url ?? "";
  if (!isTrustedUrl(url)) throw new Error("Request from an untrusted page.");
  if (typeof method !== "string" || !METHOD_PATHS.has(method)) throw new Error("Unknown method.");
  if (!Array.isArray(args) || args.length > 4) throw new Error("Invalid arguments.");
  const [namespace, name] = method.split(".") as [keyof typeof core, string];
  const group = core[namespace] as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
  const fn = group[name];
  if (typeof fn !== "function") throw new Error("Unknown method.");
  try {
    return await fn(...args);
  } catch (error) {
    // Only the message crosses the boundary; stacks stay in the main process.
    throw new Error(error instanceof Error ? error.message : String(error));
  }
}
