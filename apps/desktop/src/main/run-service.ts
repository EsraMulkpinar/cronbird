import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AcceptedSubmission,
  type Automation,
  acceptSubmission,
  buildRunPrompt,
  type ClaudeCodeCallReport,
  type ClaudeCodeServerSpec,
  checkAutomationTools,
  claudeCodeReadAllowlist,
  effectiveClass,
  type Integration,
  type IntegrationTool,
  type ProviderStatus,
  type Runner,
  type RunnerResult,
  type RunTrigger,
  signatureOfHookResponse,
  type ToolCall,
  type ToolRef,
  toolRefKey,
} from "@cronbird/core";
import type { Store } from "@cronbird/store";

/** The part of the gateway a run needs (see packages/gateway). */
export interface GatewayLike {
  openSession(spec: {
    runId: string;
    tools: readonly { ref: ToolRef; integration: Integration; tool: IntegrationTool }[];
    maxToolCalls: number;
    callTimeoutMs: number;
    onCall(call: ToolCall): void;
    onSubmit(raw: unknown, calls: readonly ToolCall[]): Promise<string> | string;
  }): GatewaySessionLike;
}

export interface GatewaySessionLike {
  readonly url: string;
  readonly token: string;
  readonly serverName: string;
  readonly toolNames: readonly string[];
  readonly gatewayNames: ReadonlyMap<string, ToolRef>;
  readonly tools: readonly { name: string; description: string }[];
  readonly submitted: boolean;
  close(): void;
}

export interface RunServiceDeps {
  store: Store;
  gateway: GatewayLike;
  runnerFor(kind: Automation["provider"]): Runner;
  integrations(): readonly Integration[];
  /** Called after anything a window shows changed. */
  changed(topic: "runs" | "inbox" | "automations"): void;
  /** New items for the user (not seen before, regular runs only). */
  notify?(automation: Automation, newItems: number): void;
  now?(): Date;
  log?(line: string): void;
  /** Where empty per-run working directories are created. */
  tempRoot?: string;
}

export type StartResult = { runId: string } | { error: string };

interface ActiveRun {
  readonly runId: string;
  readonly automationId: string;
  readonly controller: AbortController;
  readonly done: Promise<void>;
}

const CALL_TIMEOUT_MS = 60_000;
const LOG_TAIL_BYTES = 4000;

/**
 * Runs one automation: checks its tools, opens a gateway session with exactly
 * its read tools, starts the provider, and stores what the agent submitted.
 */
export class RunService {
  readonly #deps: RunServiceDeps;
  readonly #active = new Map<string, ActiveRun>();
  /** Automations between the start request and their run being active. */
  readonly #starting = new Set<string>();

  constructor(deps: RunServiceDeps) {
    this.#deps = deps;
  }

  isRunning(automationId: string): boolean {
    return (
      this.#starting.has(automationId) ||
      [...this.#active.values()].some((r) => r.automationId === automationId)
    );
  }

  runningIds(): string[] {
    return [...this.#active.values()].map((r) => r.automationId);
  }

  /** Problems that stop a run before it starts, or null. */
  async preflight(automation: Automation): Promise<string | null> {
    const problems = checkAutomationTools(automation, this.#deps.integrations());
    if (problems.length > 0) {
      return `Tools are not ready: ${problems.map((p) => `${p.tool} (${p.problem})`).join(", ")}`;
    }
    if (automation.readTools.length === 0) return "The automation has no read tools.";
    if (
      automation.provider !== "claude-cli" &&
      usesClaudeCodeApps(automation, this.#deps.integrations())
    ) {
      return "This automation uses apps connected in Claude Code, so it needs Claude Code as its AI.";
    }
    const status: ProviderStatus = await this.#deps.runnerFor(automation.provider).detect();
    if (status.state !== "ready") return `${automation.provider}: ${status.hint}`;
    return null;
  }

  async start(automation: Automation, trigger: RunTrigger): Promise<StartResult> {
    if (this.isRunning(automation.id)) return { error: "This automation is already running." };
    // Reserved before the first await, so two starts cannot both pass the check.
    this.#starting.add(automation.id);
    try {
      return await this.#start(automation, trigger);
    } finally {
      this.#starting.delete(automation.id);
    }
  }

  async #start(automation: Automation, trigger: RunTrigger): Promise<StartResult> {
    const problem = await this.preflight(automation);
    const now = this.#now();
    const runId = randomUUID();
    this.#deps.store.startRun({
      id: runId,
      automationId: automation.id,
      trigger,
      provider: automation.provider,
      startedAt: now.toISOString(),
    });
    if (problem) {
      this.#deps.store.finishRun(runId, {
        status: "failed",
        finishedAt: this.#now().toISOString(),
        error: problem,
      });
      this.#deps.changed("runs");
      this.#deps.changed("inbox");
      return trigger === "manual" || trigger === "dry-run" ? { error: problem } : { runId };
    }
    const controller = new AbortController();
    const done = this.#execute(automation, trigger, runId, controller).finally(() => {
      this.#active.delete(runId);
      this.#deps.changed("runs");
      this.#deps.changed("automations");
    });
    this.#active.set(runId, { runId, automationId: automation.id, controller, done });
    this.#deps.changed("runs");
    this.#deps.changed("automations");
    return { runId };
  }

  cancel(runId: string): void {
    this.#active.get(runId)?.controller.abort();
  }

  /** Cancels every run and waits for them to wind down. */
  async shutdown(): Promise<void> {
    const runs = [...this.#active.values()];
    for (const run of runs) run.controller.abort();
    await Promise.allSettled(runs.map((r) => r.done));
  }

  async #execute(
    automation: Automation,
    trigger: RunTrigger,
    runId: string,
    controller: AbortController,
  ): Promise<void> {
    const { store } = this.#deps;
    const dryRun = trigger === "dry-run";
    const integrations = this.#deps.integrations();
    const usedIntegrations = new Set(
      [...automation.readTools, ...automation.actionTools].map((r) => r.integrationId),
    );
    const allowedLinkHosts = integrations
      .filter((i) => usedIntegrations.has(i.id))
      .flatMap((i) => i.allowedLinkHosts);

    let accepted: AcceptedSubmission | null = null;
    let session: GatewaySessionLike | null = null;
    let workDir: string | null = null;
    let result: RunnerResult | null = null;
    const logLines: string[] = [];
    let error: string | undefined;

    try {
      // Inside the try: a tool reclassified since preflight fails the run cleanly.
      const all = automation.readTools.map((ref) => {
        const integration = integrations.find((i) => i.id === ref.integrationId);
        const tool = integration?.tools.find((t) => t.name === ref.tool);
        if (!integration || !tool || effectiveClass(tool) !== "read") {
          throw new Error(`not a read tool: ${toolRefKey(ref)}`);
        }
        return { ref, integration, tool };
      });
      // Apps connected in Claude Code are read by Claude Code itself (ADR 18);
      // everything else goes through the gateway.
      const tools = all.filter((t) => t.integration.transport.type !== "claude-code");
      const claudeCode = claudeCodePlan(
        all.filter((t) => t.integration.transport.type === "claude-code"),
      );
      const ccCalls: ToolCall[] = [];
      session = this.#deps.gateway.openSession({
        runId,
        tools,
        maxToolCalls: automation.limits.maxToolCalls,
        callTimeoutMs: CALL_TIMEOUT_MS,
        onCall: (call) => {
          store.addToolCall(call);
          this.#deps.changed("runs");
        },
        onSubmit: (raw, calls) => {
          const gatewayNames = new Map<string, ToolRef>([
            ...(session?.gatewayNames ?? new Map<string, ToolRef>()),
            ...claudeCode.names,
          ]);
          const submission = acceptSubmission(raw, {
            runId,
            automationId: automation.id,
            actionTools: automation.actionTools,
            readTools: automation.readTools,
            gatewayNames,
            allowedLinkHosts,
            calls: [...calls, ...ccCalls],
            maxItems: automation.limits.maxItems,
            now: this.#now().toISOString(),
            newId: randomUUID,
          });
          accepted = submission;
          const dropped = submission.warnings.length;
          return `Received ${submission.items.length} item(s).${
            dropped > 0 ? ` Some parts were dropped:\n- ${submission.warnings.join("\n- ")}` : ""
          } You are done; do not call any more tools.`;
        },
      });

      workDir = mkdtempSync(join(this.#deps.tempRoot ?? tmpdir(), "cronbird-run-"));
      const prompt = buildRunPrompt(automation, {
        now: this.#now(),
        tools: [...session.tools, ...claudeCode.promptTools],
        actionTools: automation.actionTools.map(toolRefKey),
        dryRun,
      });
      result = await this.#deps.runnerFor(automation.provider).run({
        runId,
        prompt,
        model: automation.model,
        gateway: {
          url: session.url,
          token: session.token,
          serverName: session.serverName,
          toolNames: session.toolNames,
        },
        timeoutMs: automation.limits.timeoutSeconds * 1000,
        maxBudgetUsd: automation.limits.maxBudgetUsd,
        workDir,
        signal: controller.signal,
        onLog: (line) => {
          logLines.push(line);
          if (logLines.length > 200) logLines.shift();
        },
        ...(claudeCode.servers.length > 0
          ? {
              claudeCode: {
                servers: claudeCode.servers,
                readTools: [...claudeCode.names.keys()],
                maxCalls: automation.limits.maxToolCalls,
                onCall: (report: ClaudeCodeCallReport) => {
                  const ref = claudeCode.names.get(report.tool);
                  if (!ref) return;
                  const call: ToolCall = {
                    id: randomUUID(),
                    runId,
                    tool: ref,
                    args: isRecord(report.args) ? report.args : {},
                    ok: report.ok,
                    resultSignature: report.ok ? signatureOfHookResponse(report.response) : null,
                    ...(report.error ? { error: report.error } : {}),
                    durationMs: 0,
                    at: this.#now().toISOString(),
                  };
                  ccCalls.push(call);
                  store.addToolCall(call);
                  this.#deps.changed("runs");
                },
              },
            }
          : {}),
      });
      if (!result.ok) error = describeFailure(result);
    } catch (thrown) {
      error = (thrown as Error).message;
    } finally {
      session?.close();
      if (workDir) rmSync(workDir, { recursive: true, force: true });
    }

    const submission = accepted as AcceptedSubmission | null;
    const cancelled = controller.signal.aborted;
    // A submission is the agent's answer: keep it even if the provider then
    // failed (e.g. hit its budget while wrapping up), but not after a cancel.
    if (submission && !cancelled) {
      const before = dryRun ? new Set<string>() : this.#visibleSignatures();
      store.saveRunItems(runId, automation.id, submission.items, dryRun);
      if (!dryRun) {
        store.pruneSnoozes();
        const fresh = submission.items.filter(
          (i) => !before.has(`${i.item.subject}\u0000${i.item.signature}`),
        ).length;
        if (fresh > 0) this.#deps.notify?.(automation, fresh);
      }
    } else if (!error && !cancelled) {
      error = "The agent finished without reporting its findings (submit_items was not called).";
    }

    const logTail = tail(result?.logTail ?? logLines.join("\n"));
    store.finishRun(runId, {
      status: cancelled ? "cancelled" : submission ? "succeeded" : "failed",
      finishedAt: this.#now().toISOString(),
      ...(cancelled ? { error: "Cancelled." } : error && !submission ? { error } : {}),
      ...(result?.usage ? { usage: result.usage } : {}),
      logTail,
      warnings: [
        ...(submission?.warnings ?? []),
        ...(submission && error
          ? [`The provider reported a problem after submitting: ${error}`]
          : []),
      ],
      note: submission?.note ?? "",
    });
    if (!dryRun) store.pruneRuns(200);
    this.#deps.changed("inbox");
    this.#deps.log?.(`run ${runId} (${automation.id}, ${trigger}) finished`);
  }

  #visibleSignatures(): Set<string> {
    return new Set(
      this.#deps.store.inbox().map((e) => `${e.item.subject}\u0000${e.item.signature}`),
    );
  }

  #now(): Date {
    return this.#deps.now?.() ?? new Date();
  }
}

/** Does the automation use any tool of an app connected in Claude Code? */
export function usesClaudeCodeApps(
  automation: Pick<Automation, "readTools" | "actionTools">,
  integrations: readonly Integration[],
): boolean {
  const ids = new Set(
    integrations.filter((i) => i.transport.type === "claude-code").map((i) => i.id),
  );
  return [...automation.readTools, ...automation.actionTools].some((r) => ids.has(r.integrationId));
}

/**
 * What a run needs for its Claude Code apps: the servers, the allowed read
 * tools by their Claude Code names (`claudeCodeReadAllowlist`: in effect as
 * read and named like a read), and lines for the run prompt.
 */
export function claudeCodePlan(
  tools: readonly { ref: ToolRef; integration: Integration; tool: IntegrationTool }[],
): {
  servers: ClaudeCodeServerSpec[];
  names: Map<string, ToolRef>;
  promptTools: { name: string; description: string }[];
} {
  const servers = new Map<string, ClaudeCodeServerSpec>();
  const names = new Map<string, ToolRef>();
  const promptTools: { name: string; description: string }[] = [];
  for (const { ref, integration } of tools) {
    const t = integration.transport;
    if (t.type !== "claude-code") continue;
    const [allowed] = claudeCodeReadAllowlist(integration, [ref.tool]);
    if (!allowed) throw new Error(`not a read tool: ${toolRefKey(ref)}`);
    servers.set(t.server, { name: t.server, kind: t.kind, url: t.url });
    names.set(allowed.fullName, ref);
    promptTools.push({
      name: allowed.fullName,
      description: `${integration.name}, through Claude Code (read only)`,
    });
  }
  return { servers: [...servers.values()], names, promptTools };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function describeFailure(result: Extract<RunnerResult, { ok: false }>): string {
  switch (result.reason) {
    case "timeout":
      return `The run took longer than its time limit. ${result.error}`;
    case "auth":
      return `The provider is not signed in or the key was refused. ${result.error}`;
    case "budget":
      return `The run reached its spending limit. ${result.error}`;
    case "cancelled":
      return "Cancelled.";
    default:
      return result.error;
  }
}

function tail(text: string): string {
  return text.length > LOG_TAIL_BYTES ? text.slice(-LOG_TAIL_BYTES) : text;
}
