import { resolve } from "node:path";
import { defineConfig } from "vite";

/**
 * Serves the window in a plain browser with the in-memory mock API, for
 * design work and screenshots: `pnpm dev:web`. No Electron involved.
 */
export default defineConfig({
  root: resolve(import.meta.dirname, "src/renderer"),
  // No React Fast Refresh: its inline preamble script would be blocked by the CSP.
  oxc: { jsx: { runtime: "automatic" } },
  server: { port: 5174 },
});
