import { signatureOf } from "@cronbird/core";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/**
 * Signature of a tool result, used as an action's precondition. The gateway
 * computes it when the agent reads; `approveAndExecute` computes it again right
 * before a write. Both must use this function, or every action goes stale.
 */
export function signatureOfResult(result: CallToolResult): string {
  return signatureOf(result.structuredContent ?? result.content);
}

/** Longest plain-text rendering kept for an action's result or error. */
export const RESULT_TEXT_LIMIT = 2000;

/** A short plain-text rendering of a tool result, at most `limit` characters. */
export function resultText(result: CallToolResult, limit = RESULT_TEXT_LIMIT): string {
  const parts: string[] = [];
  for (const block of result.content ?? []) {
    if (block.type === "text") parts.push(block.text);
    else if (block.type === "resource" && "text" in block.resource) {
      parts.push(block.resource.text);
    } else parts.push(`[${block.type}]`);
  }
  let text = parts.join("\n").trim();
  if (text === "" && result.structuredContent !== undefined) {
    text = JSON.stringify(result.structuredContent);
  }
  return clip(text, limit);
}

export function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, Math.max(0, limit - 3))}...` : text;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}
