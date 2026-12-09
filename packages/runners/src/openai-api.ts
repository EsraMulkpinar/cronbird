import type {
  CompleteRequest,
  CompleteResult,
  ProviderStatus,
  Runner,
  RunnerResult,
  RunRequest,
  RunUsage,
} from "@cronbird/core";
import { SUBMIT_TOOL } from "@cronbird/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { invalidRequest, validateModel, validateRequest } from "./cli-common.js";
import type { RunnerDeps } from "./deps.js";
import { clip } from "./format.js";
import { LogTail, redact } from "./log.js";

export const OPENAI_DEFAULT_MODEL = "gpt-5";
export const OPENAI_DEFAULT_BASE_URL = "https://api.openai.com/v1";
export const OPENAI_MAX_TURNS = 30;
/** Longest tool result handed back to the model, in characters. */
const MAX_TOOL_RESULT_CHARS = 60_000;

/**
 * Approximate list prices in USD per million tokens, used only to stop a run
 * at its budget and to show a cost. Unknown models report tokens without cost.
 */
const PRICES: Record<string, { input: number; cachedInput: number; output: number }> = {
  "gpt-5": { input: 1.25, cachedInput: 0.125, output: 10 },
  "gpt-5-mini": { input: 0.25, cachedInput: 0.025, output: 2 },
  "gpt-5-nano": { input: 0.05, cachedInput: 0.005, output: 0.4 },
};

/**
 * Models Cronbird does not know a price for are budgeted as if they were
 * expensive, so the budget stops a run too early rather than never.
 */
const UNKNOWN_MODEL_PRICE = { input: 15, cachedInput: 1.5, output: 120 };

export interface OpenAiRunnerOptions {
  readonly maxTurns?: number;
}

interface ChatToolCall {
  readonly id: string;
  readonly type: "function";
  readonly function: { readonly name: string; readonly arguments: string };
}

interface ChatMessage {
  readonly role: "system" | "user" | "assistant" | "tool";
  readonly content: string | null;
  readonly tool_calls?: readonly ChatToolCall[];
  readonly tool_call_id?: string;
}

interface ChatResponse {
  readonly choices?: readonly {
    readonly message?: ChatMessage;
    readonly finish_reason?: string;
  }[];
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly completion_tokens?: number;
    readonly prompt_tokens_details?: { readonly cached_tokens?: number };
  };
}

class RunStop extends Error {
  constructor(
    readonly reason: "auth" | "budget" | "error",
    message: string,
  ) {
    super(message);
  }
}

/**
 * Runs the agent loop in-process with the user's OpenAI API key: the model
 * sees the gateway's tools as function tools, and every call goes to the
 * gateway through the MCP client. There is no shell, file or web tool here
 * because the loop only knows the gateway's tools.
 */
export class OpenAiApiRunner implements Runner {
  readonly kind = "openai-api" as const;

  constructor(
    private readonly deps: RunnerDeps,
    private readonly options: OpenAiRunnerOptions = {},
  ) {}

  /** Ready when a key is stored. Makes no network call. */
  async detect(): Promise<ProviderStatus> {
    const key = await this.deps.getOpenAiKey();
    if (!key) {
      return {
        state: "needs-setup",
        hint: "Add an OpenAI API key in Settings to use the OpenAI API.",
      };
    }
    return { state: "ready", version: "api" };
  }

  async run(request: RunRequest): Promise<RunnerResult> {
    const invalid = validateRequest(request);
    if (invalid) return invalidRequest(invalid);
    const key = await this.deps.getOpenAiKey();
    if (!key) {
      return {
        ok: false,
        reason: "auth",
        error: "No OpenAI API key is stored. Add one in Settings.",
        logTail: "",
      };
    }

    const secrets = [key, request.gateway.token];
    const tail = new LogTail(secrets);
    const log = (line: string) => {
      tail.line(line);
      request.onLog?.(redact(line, secrets));
    };

    const controller = new AbortController();
    let stopped: "timeout" | "cancelled" | null = null;
    const timer = setTimeout(() => {
      stopped ??= "timeout";
      controller.abort();
    }, request.timeoutMs);
    const onAbort = () => {
      stopped ??= "cancelled";
      controller.abort();
    };
    if (request.signal.aborted) onAbort();
    request.signal.addEventListener("abort", onAbort, { once: true });

    const model = request.model || OPENAI_DEFAULT_MODEL;
    const usage = { input: 0, cachedInput: 0, output: 0 };
    const currentUsage = (): RunUsage => {
      const cost = costOf(model, usage);
      return {
        inputTokens: usage.input,
        outputTokens: usage.output,
        ...(cost !== undefined ? { costUsd: cost } : {}),
      };
    };

    const client = new Client({ name: "cronbird-openai-runner", version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(new URL(request.gateway.url), {
      requestInit: { headers: { Authorization: `Bearer ${request.gateway.token}` } },
    });

    try {
      await client.connect(transport, { signal: controller.signal });
      const allowed = new Set(request.gateway.toolNames);
      const listed = await client.listTools(undefined, { signal: controller.signal });
      const tools = listed.tools.filter((t) => allowed.has(t.name));
      log(`openai ${model}: gateway tools: ${tools.map((t) => t.name).join(", ") || "(none)"}`);

      const fnTools = tools.map((t) => ({
        type: "function" as const,
        function: {
          name: t.name,
          description: t.description ?? "",
          parameters: t.inputSchema,
        },
      }));
      const messages: ChatMessage[] = [{ role: "user", content: request.prompt }];
      const baseUrl = (this.deps.openAiBaseUrl ?? OPENAI_DEFAULT_BASE_URL).replace(/\/+$/, "");
      const maxTurns = this.options.maxTurns ?? OPENAI_MAX_TURNS;
      let submitted = false;
      let nudged = false;

      for (let turn = 1; turn <= maxTurns; turn++) {
        const response = await chatCompletion(
          baseUrl,
          key,
          { model, messages, tools: fnTools },
          controller.signal,
        );
        usage.input += response.usage?.prompt_tokens ?? 0;
        usage.cachedInput += response.usage?.prompt_tokens_details?.cached_tokens ?? 0;
        usage.output += response.usage?.completion_tokens ?? 0;

        const message = response.choices?.[0]?.message;
        if (!message) throw new RunStop("error", "The OpenAI API returned no message.");
        messages.push({
          role: "assistant",
          content: message.content ?? null,
          ...(message.tool_calls?.length ? { tool_calls: message.tool_calls } : {}),
        });
        if (message.content?.trim()) log(`assistant: ${clip(message.content, 500)}`);

        const calls = message.tool_calls ?? [];
        for (const call of calls) {
          const result = await this.callTool(client, call, allowed, controller.signal, log);
          messages.push({ role: "tool", tool_call_id: call.id, content: result.text });
          if (call.function.name === SUBMIT_TOOL && !result.isError) submitted = true;
        }

        const cost = costOf(model, usage, true);
        if (cost !== undefined && cost > request.maxBudgetUsd && !submitted) {
          throw new RunStop(
            "budget",
            `The run reached its budget of $${request.maxBudgetUsd} (about $${cost.toFixed(4)}).`,
          );
        }
        if (submitted) {
          log(`${SUBMIT_TOOL} accepted; run finished after ${turn} turn(s).`);
          return { ok: true, usage: currentUsage(), logTail: tail.toString() };
        }
        if (calls.length === 0) {
          if (nudged) {
            log(`The model stopped without calling ${SUBMIT_TOOL}.`);
            return { ok: true, usage: currentUsage(), logTail: tail.toString() };
          }
          nudged = true;
          messages.push({
            role: "user",
            content: `Call ${SUBMIT_TOOL} now with your findings (an empty list if nothing needs the user).`,
          });
        }
      }
      throw new RunStop(
        "error",
        `The run stopped after ${maxTurns} turns without calling ${SUBMIT_TOOL}.`,
      );
    } catch (error) {
      if (stopped === "timeout") {
        log(`Run stopped: time limit of ${Math.round(request.timeoutMs / 1000)} s reached.`);
        return {
          ok: false,
          reason: "timeout",
          error: "The run hit its time limit.",
          usage: currentUsage(),
          logTail: tail.toString(),
        };
      }
      if (stopped === "cancelled") {
        log("Run cancelled.");
        return {
          ok: false,
          reason: "cancelled",
          error: "The run was cancelled.",
          usage: currentUsage(),
          logTail: tail.toString(),
        };
      }
      const reason = error instanceof RunStop ? error.reason : "error";
      const message = redact(error instanceof Error ? error.message : String(error), secrets);
      log(`error: ${message}`);
      return { ok: false, reason, error: message, usage: currentUsage(), logTail: tail.toString() };
    } finally {
      clearTimeout(timer);
      request.signal.removeEventListener("abort", onAbort);
      await client.close().catch(() => {});
    }
  }

  /**
   * One Chat Completions request with no `tools` field, so the model can only
   * answer in text; JSON mode asks for a single object.
   */
  async complete(request: CompleteRequest): Promise<CompleteResult> {
    const invalid = validateModel(request.model);
    if (invalid) return { ok: false, reason: "error", error: invalid };
    const key = await this.deps.getOpenAiKey();
    if (!key) {
      return {
        ok: false,
        reason: "auth",
        error: "No OpenAI API key is stored. Add one in Settings.",
      };
    }
    const controller = new AbortController();
    let stopped: "timeout" | "cancelled" | null = null;
    const timer = setTimeout(() => {
      stopped ??= "timeout";
      controller.abort();
    }, request.timeoutMs);
    const onAbort = () => {
      stopped ??= "cancelled";
      controller.abort();
    };
    if (request.signal.aborted) onAbort();
    request.signal.addEventListener("abort", onAbort, { once: true });
    const model = request.model || OPENAI_DEFAULT_MODEL;
    try {
      const baseUrl = (this.deps.openAiBaseUrl ?? OPENAI_DEFAULT_BASE_URL).replace(/\/+$/, "");
      const response = await chatCompletion(
        baseUrl,
        key,
        completeBody(model, request),
        controller.signal,
      );
      const text = response.choices?.[0]?.message?.content ?? "";
      const usage = {
        input: response.usage?.prompt_tokens ?? 0,
        cachedInput: 0,
        output: response.usage?.completion_tokens ?? 0,
      };
      const cost = costOf(model, usage);
      return {
        ok: true,
        text,
        usage: {
          inputTokens: usage.input,
          outputTokens: usage.output,
          ...(cost !== undefined ? { costUsd: cost } : {}),
        },
      };
    } catch (error) {
      if (stopped === "timeout")
        return { ok: false, reason: "timeout", error: "The answer took too long." };
      if (stopped === "cancelled") return { ok: false, reason: "cancelled", error: "Cancelled." };
      const reason = error instanceof RunStop ? error.reason : "error";
      const message = redact(error instanceof Error ? error.message : String(error), [key]);
      return { ok: false, reason, error: message };
    } finally {
      clearTimeout(timer);
      request.signal.removeEventListener("abort", onAbort);
    }
  }

  private async callTool(
    client: Client,
    call: ChatToolCall,
    allowed: ReadonlySet<string>,
    signal: AbortSignal,
    log: (line: string) => void,
  ): Promise<{ text: string; isError: boolean }> {
    const name = call.function.name;
    log(`tool call: ${name} ${clip(call.function.arguments, 300)}`);
    if (!allowed.has(name)) {
      log(`tool result (error): unknown tool ${name}`);
      return { text: `Error: there is no tool named ${name}.`, isError: true };
    }
    let args: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(call.function.arguments || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error("not an object");
      args = parsed as Record<string, unknown>;
    } catch {
      return { text: "Error: the arguments are not a JSON object.", isError: true };
    }
    const result = await client.callTool({ name, arguments: args }, undefined, { signal });
    const isError = result.isError === true;
    const content = Array.isArray(result.content) ? result.content : [];
    const text = content
      .map((c: { type: string; text?: string }) =>
        c.type === "text" ? (c.text ?? "") : JSON.stringify(c),
      )
      .join("\n");
    log(`tool result${isError ? " (error)" : ""}: ${clip(text, 300)}`);
    return {
      text:
        text.length > MAX_TOOL_RESULT_CHARS
          ? `${text.slice(0, MAX_TOOL_RESULT_CHARS)}\n[truncated]`
          : text,
      isError,
    };
  }
}

/** The request body of a text-only answer: no tools, JSON object output. */
export function completeBody(model: string, request: CompleteRequest): Record<string, unknown> {
  return {
    model,
    messages: [
      { role: "system", content: request.system },
      { role: "user", content: request.prompt },
    ],
    response_format: { type: "json_object" },
  };
}

async function chatCompletion(
  baseUrl: string,
  key: string,
  body: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ChatResponse> {
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const text = await response.text();
  if (!response.ok) {
    const detail = apiErrorMessage(text);
    if (response.status === 401 || response.status === 403) {
      throw new RunStop("auth", `The OpenAI API rejected the key (${response.status}): ${detail}`);
    }
    if (response.status === 429 && /insufficient_quota|quota|billing/i.test(text)) {
      throw new RunStop("budget", `The OpenAI account is out of quota: ${detail}`);
    }
    throw new RunStop("error", `The OpenAI API returned ${response.status}: ${detail}`);
  }
  try {
    return JSON.parse(text) as ChatResponse;
  } catch {
    throw new RunStop("error", "The OpenAI API returned a response that is not JSON.");
  }
}

function apiErrorMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    if (parsed.error?.message) return clip(parsed.error.message, 300);
  } catch {
    // Not JSON; fall through.
  }
  return clip(body, 300) || "no details";
}

function costOf(
  model: string,
  usage: { input: number; cachedInput: number; output: number },
  /** For the budget: estimate unknown models high instead of not at all. */
  estimateUnknown = false,
): number | undefined {
  const price = PRICES[model] ?? (estimateUnknown ? UNKNOWN_MODEL_PRICE : undefined);
  if (!price) return undefined;
  const uncached = Math.max(0, usage.input - usage.cachedInput);
  return (
    (uncached * price.input + usage.cachedInput * price.cachedInput + usage.output * price.output) /
    1_000_000
  );
}
