import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

export default defineConfig({
  main: {
    // Bundle everything (workspace packages are TypeScript sources), so the
    // packaged app needs no node_modules. Only Electron itself stays external.
    build: { externalizeDeps: false },
    // Optional build-time GitHub OAuth App client id (see src/main/github-oauth.ts).
    define: {
      __CRONBIRD_GITHUB_CLIENT_ID__: JSON.stringify(process.env.CRONBIRD_GITHUB_CLIENT_ID ?? ""),
    },
  },
  preload: {
    build: {
      externalizeDeps: false,
      // A sandboxed preload must be CommonJS.
      rollupOptions: { output: { format: "cjs", entryFileNames: "[name].cjs" } },
    },
  },
  renderer: {
    plugins: [react()],
  },
});
