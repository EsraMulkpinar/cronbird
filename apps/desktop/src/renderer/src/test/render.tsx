import { cleanup, render, screen } from "@testing-library/react";
import { afterEach } from "vitest";
import type { CronbirdApi } from "../../../shared/api.js";
import { App } from "../app.js";
import { createMockApi, type MockApi, type MockOptions } from "../dev/mock-api.js";

afterEach(() => {
  cleanup();
});

export function installApi<T extends CronbirdApi>(api: T): T {
  Object.defineProperty(window, "cronbird", { value: api, configurable: true, writable: true });
  return api;
}

/** Renders the whole window against a fresh in-memory API with no delays. */
export async function renderApp(
  options: MockOptions = {},
  patch?: (api: MockApi) => void,
): Promise<{ api: MockApi }> {
  const api = createMockApi({ latencyMs: 0, executeMs: 0, runMs: 0, ...options });
  patch?.(api);
  installApi(api);
  render(<App />);
  if (options.onboardingDone === false) await screen.findByRole("heading", { level: 2 });
  else await screen.findByRole("tablist");
  return { api };
}
