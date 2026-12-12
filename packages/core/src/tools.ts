import type {
  Automation,
  Integration,
  IntegrationTool,
  ToolAnnotations,
  ToolClass,
  ToolProblem,
  ToolRef,
} from "./domain.js";
import { toolRefKey } from "./domain.js";
import { signatureOf } from "./signature.js";

/** A tool as an MCP server describes it in `tools/list`. */
export interface DiscoveredTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: unknown;
  readonly annotations?: ToolAnnotations;
}

export function hashTool(tool: DiscoveredTool): string {
  return signatureOf({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema ?? null,
    // Left out when absent, so tools without annotations keep their old hash.
    annotations: tool.annotations,
  });
}

/**
 * The class a tool gets when the user turns it on: `read` only when the server
 * says it is read-only and not destructive, otherwise `write`, which the AI can
 * only propose and which runs after an approval.
 */
export function onClass(tool: Pick<IntegrationTool, "annotations">): "read" | "write" {
  const a = tool.annotations;
  return a?.readOnlyHint === true && a.destructiveHint !== true ? "read" : "write";
}

/** Turns a tool on (class from `onClass`) or off. */
export function switchTool(tool: IntegrationTool, on: boolean): IntegrationTool {
  return classifyTool(tool, on ? onClass(tool) : "blocked");
}

/**
 * The class that is in force. A tool the server changed since the user
 * classified it is blocked until the user reviews it again.
 */
export function effectiveClass(tool: IntegrationTool): ToolClass {
  return tool.reviewedHash !== null && tool.reviewedHash === tool.hash ? tool.class : "blocked";
}

export function needsReview(tool: IntegrationTool): boolean {
  return tool.reviewedHash === null || tool.reviewedHash !== tool.hash;
}

/**
 * Merges a fresh `tools/list` into the stored tools. New tools start blocked and
 * unreviewed. A changed tool keeps its old class on record but is blocked by
 * `effectiveClass` until reviewed. Tools the server no longer lists are dropped.
 */
export function reconcileTools(
  existing: readonly IntegrationTool[],
  discovered: readonly DiscoveredTool[],
): IntegrationTool[] {
  const byName = new Map(existing.map((t) => [t.name, t]));
  return discovered.map((d) => {
    const hash = hashTool(d);
    const old = byName.get(d.name);
    return {
      name: d.name,
      description: d.description,
      inputSchema: d.inputSchema,
      ...(d.annotations ? { annotations: d.annotations } : {}),
      hash,
      class: old?.class ?? "blocked",
      reviewedHash: old?.reviewedHash ?? null,
    };
  });
}

/** The user's decision for one tool: records the class and the hash they saw. */
export function classifyTool(tool: IntegrationTool, cls: ToolClass): IntegrationTool {
  return { ...tool, class: cls, reviewedHash: tool.hash };
}

/**
 * Checks that every tool an automation uses exists and is classified for that
 * use. A run is refused while any problem remains.
 */
export function checkAutomationTools(
  automation: Pick<Automation, "readTools" | "actionTools">,
  integrations: readonly Integration[],
): ToolProblem[] {
  const problems: ToolProblem[] = [];
  const check = (ref: ToolRef, want: "read" | "write") => {
    const key = toolRefKey(ref);
    const integration = integrations.find((i) => i.id === ref.integrationId);
    if (!integration) return problems.push({ tool: key, problem: "missing-integration" });
    const tool = integration.tools.find((t) => t.name === ref.tool);
    if (!tool) return problems.push({ tool: key, problem: "missing-tool" });
    if (needsReview(tool)) return problems.push({ tool: key, problem: "needs-review" });
    if (effectiveClass(tool) !== want) {
      return problems.push({ tool: key, problem: want === "read" ? "not-read" : "not-write" });
    }
    return undefined;
  };
  for (const ref of automation.readTools) check(ref, "read");
  for (const ref of automation.actionTools) check(ref, "write");
  return problems;
}

/**
 * The name a tool gets on the gateway. MCP tool names are limited to
 * `[A-Za-z0-9_-]{1,64}`; the gateway keeps its own map back to the ToolRef, so
 * this only has to be readable and unique.
 */
export function gatewayToolName(ref: ToolRef, taken: ReadonlySet<string>): string {
  const clean = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_");
  const base = `${clean(ref.integrationId)}__${clean(ref.tool)}`.slice(0, 60);
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base.slice(0, 57)}_${n}`;
  return name;
}

/** Name of the gateway tool the agent uses to report its findings. */
export const SUBMIT_TOOL = "submit_items";

/**
 * Turns on the named tools as read tools, but only those the server marks
 * read-only and not destructive (`onClass` is read) and the user has not set
 * to "asks first". Anything else is left as it is. The user's click on the
 * assistant's "turn on these read tools" button; never the model's choice.
 */
export function enableReadTools(
  integration: Integration,
  names: readonly string[],
): { integration: Integration; enabled: string[] } {
  const wanted = new Set(names);
  const enabled: string[] = [];
  const tools = integration.tools.map((t) => {
    if (!wanted.has(t.name) || onClass(t) !== "read" || effectiveClass(t) === "write") return t;
    enabled.push(t.name);
    return effectiveClass(t) === "read" ? t : classifyTool(t, "read");
  });
  return { integration: { ...integration, tools }, enabled };
}

/** Words in a tool name that mark a change that removes or destroys something. */
const DESTRUCTIVE_NAME = /delete|remove|destroy|purge|erase|trash|wipe/i;

/**
 * A tool that deletes or destroys: the server says `destructiveHint: true`, or
 * its name says delete, remove and the like. The assistant never offers these.
 */
export function isDestructiveTool(tool: Pick<IntegrationTool, "name" | "annotations">): boolean {
  return tool.annotations?.destructiveHint === true || DESTRUCTIVE_NAME.test(tool.name);
}

/**
 * The tools the assistant may offer as changes ("asks first") for a draft:
 * tools that make changes (`onClass` is write, or the user set them to asks
 * first), never destructive ones, never ones the user set to read, and never
 * ones the server changed since the user looked (those stay Off until the
 * user reviews them on the Apps screen).
 */
export function writeToolCandidates(tools: readonly IntegrationTool[]): IntegrationTool[] {
  return tools.filter((t) => {
    const current = effectiveClass(t);
    const changed = t.reviewedHash !== null && t.reviewedHash !== t.hash;
    return (
      !changed &&
      current !== "read" &&
      (onClass(t) === "write" || current === "write") &&
      !isDestructiveTool(t)
    );
  });
}

/**
 * Turns on the named tools as "asks first" (`write`), but only those in
 * `writeToolCandidates`; never as read, never a destructive or changed tool.
 * The hash the user saw is recorded, so a later change by the server turns the
 * tool Off again. The user's click on the assistant's card; never the model's.
 */
export function enableWriteTools(
  integration: Integration,
  names: readonly string[],
): { integration: Integration; enabled: string[] } {
  const wanted = new Set(names);
  const allowed = new Set(writeToolCandidates(integration.tools).map((t) => t.name));
  const enabled: string[] = [];
  const tools = integration.tools.map((t) => {
    if (!wanted.has(t.name) || !allowed.has(t.name)) return t;
    enabled.push(t.name);
    return effectiveClass(t) === "write" ? t : classifyTool(t, "write");
  });
  return { integration: { ...integration, tools }, enabled };
}
