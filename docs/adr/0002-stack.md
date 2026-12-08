# 2. Electron, TypeScript and a pnpm workspace, cross-platform from the start

Date: 2026-12-08 · Status: accepted

## Context

The app needs the MCP SDK, an agent loop and provider SDKs. These are TypeScript-first.
It should run on macOS, Windows and Linux, and be easy to contribute to.

## Decision

- Electron with a React renderer, built with electron-vite.
- TypeScript everywhere, strict mode.
- A pnpm workspace. Domain logic lives in `packages/core` and does not import Electron,
  so the shell could be replaced later.
- macOS, Windows and Linux are supported from the first release; CI runs on all three.
- Biome for linting and formatting, Vitest for tests.
- Dependencies must be at least a week old (`minimumReleaseAge` in
  `pnpm-workspace.yaml`); only Electron and esbuild may run install scripts.

## Consequences

- Larger download and memory use than a native or Tauri app.
- One language for the whole codebase and a large contributor pool.
- Scheduling, the keychain and code signing must be solved for three platforms from
  the start.
