import type { ProviderKind, Runner } from "@cronbird/core";
import { ClaudeCliRunner } from "./claude-cli.js";
import { CodexCliRunner } from "./codex-cli.js";
import type { RunnerDeps } from "./deps.js";
import { OpenAiApiRunner } from "./openai-api.js";

export {
  buildClaudeArgs,
  buildClaudeCompleteArgs,
  CLAUDE_HOOK_SETTINGS_FILE,
  CLAUDE_MCP_CONFIG_FILE,
  ClaudeCliRunner,
  claudeMcpConfig,
  claudeToolName,
  runPolicy,
} from "./claude-cli.js";
export {
  buildCallArgs,
  buildToolListArgs,
  ClaudeCodeApps,
  type ClaudeCodeCallOutcome,
  type ClaudeCodeCallRequest,
  type ClaudeCodeToolList,
  callPrompt,
  TOOL_LIST_MODEL,
} from "./claude-code-apps.js";
export {
  type HookGate,
  type HookPolicy,
  handle as handleHookEvent,
  startHookGate,
} from "./claude-hooks.js";
export {
  buildCodexArgs,
  buildCodexCompleteArgs,
  CODEX_DISABLED_FEATURES,
  CODEX_TOKEN_ENV,
  CodexCliRunner,
} from "./codex-cli.js";
export type { RunnerDeps } from "./deps.js";
export { findExecutable, searchDirs } from "./find-executable.js";
export { LOG_TAIL_BYTES, redact } from "./log.js";
export {
  completeBody,
  OPENAI_DEFAULT_MODEL,
  OPENAI_MAX_TURNS,
  OpenAiApiRunner,
  type OpenAiRunnerOptions,
} from "./openai-api.js";
export { SUPPORTED_VERSIONS } from "./versions.js";

export function createRunner(kind: ProviderKind, deps: RunnerDeps): Runner {
  switch (kind) {
    case "claude-cli":
      return new ClaudeCliRunner(deps);
    case "codex-cli":
      return new CodexCliRunner(deps);
    case "openai-api":
      return new OpenAiApiRunner(deps);
  }
}
export { type ProcessOptions, type ProcessResult, runProcess } from "./process.js";
