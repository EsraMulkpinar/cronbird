import { z } from "zod";
import type { Action, ToolArgs } from "./approval.js";
import type { InboxItem, ItemTone, Link, ToolCall, ToolRef } from "./domain.js";
import { parseToolRef, toolRefKey } from "./domain.js";
import { isAllowedLink } from "./links.js";
import { canonicalJson, signatureOf } from "./signature.js";

/**
 * What the agent sends to `submit_items`. The JSON schema of this is what the
 * gateway advertises; zod checks it again on arrival, and `acceptSubmission`
 * applies the rules a schema cannot express.
 */
const linkSchema = z.object({
  label: z.string().trim().min(1).max(80),
  url: z.string().max(2000),
});

const proposedActionSchema = z.object({
  label: z.string().trim().min(1).max(120),
  tool: z.string().max(200),
  args: z.record(z.string(), z.unknown()),
  editable: z.array(z.string().max(100)).max(20).default([]),
  precondition: z.object({
    tool: z.string().max(200),
    args: z.record(z.string(), z.unknown()),
  }),
});

const submittedItemSchema = z.object({
  subject: z.string().trim().min(1).max(300),
  title: z.string().trim().min(1).max(200),
  reason: z.string().trim().min(1).max(500),
  body: z.string().max(8000).default(""),
  tone: z.enum(["fail", "wait", "info", "busy"]).default("wait"),
  links: z.array(linkSchema).max(5).default([]),
  facts: z.unknown().optional(),
  actions: z.array(proposedActionSchema).max(3).default([]),
});

export const submissionSchema = z.object({
  items: z.array(submittedItemSchema).max(200),
  /** Optional note for the user: what was checked and found, in plain words. */
  note: z
    .string()
    .max(2000)
    .default("")
    .describe(
      "One or two short sentences for the user: what you checked and what you found, in plain words. No ids, tool names or API terms.",
    ),
});

export type Submission = z.infer<typeof submissionSchema>;

/** JSON schema the gateway shows the agent for `submit_items`. */
export function submissionJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(submissionSchema, { io: "input" }) as Record<string, unknown>;
}

export interface SubmissionContext {
  readonly runId: string;
  readonly automationId: string;
  readonly actionTools: readonly ToolRef[];
  readonly readTools: readonly ToolRef[];
  /** Gateway tool names, so a precondition may name the tool the way the agent called it. */
  readonly gatewayNames: ReadonlyMap<string, ToolRef>;
  /** Hosts allowed by the integrations the automation uses. */
  readonly allowedLinkHosts: readonly string[];
  /** Successful read calls of this run, in order. */
  readonly calls: readonly ToolCall[];
  readonly maxItems: number;
  readonly now: string;
  readonly newId: () => string;
}

export interface AcceptedItem {
  readonly item: InboxItem;
  readonly actions: readonly Action[];
}

export interface AcceptedSubmission {
  readonly items: readonly AcceptedItem[];
  /** Human-readable reasons for everything dropped, shown in the run log. */
  readonly warnings: readonly string[];
  readonly note: string;
}

const MAX_ARGS_BYTES = 16_000;

/**
 * Turns a submission into inbox items and proposed actions.
 *
 * Safety rules enforced here, whatever the agent was told:
 * - An action may only use a tool the automation lists as an action tool.
 * - An action must name a precondition: a read call with exactly these
 *   arguments that the agent really made in this run. Its signature comes from
 *   Cronbird's own call log, not from the agent. So an action can only target
 *   something the run actually read, and goes stale if that thing changes.
 * - Links must be web links to an allowed host; others are dropped.
 */
export function acceptSubmission(raw: unknown, ctx: SubmissionContext): AcceptedSubmission {
  const parsed = submissionSchema.parse(raw);
  const warnings: string[] = [];
  const actionKeys = new Set(ctx.actionTools.map(toolRefKey));
  const readKeys = new Set(ctx.readTools.map(toolRefKey));
  const items: AcceptedItem[] = [];
  const seenSubjects = new Set<string>();

  for (const [index, submitted] of parsed.items.entries()) {
    const where = `item ${index + 1} (${submitted.subject})`;
    if (items.length >= ctx.maxItems) {
      warnings.push(`more than ${ctx.maxItems} items; the rest were dropped`);
      break;
    }
    if (seenSubjects.has(submitted.subject)) {
      warnings.push(`${where}: duplicate subject, dropped`);
      continue;
    }
    seenSubjects.add(submitted.subject);

    const links: Link[] = [];
    for (const link of submitted.links) {
      if (isAllowedLink(link.url, ctx.allowedLinkHosts)) links.push(link);
      else warnings.push(`${where}: link to a host that is not allowed was dropped: ${link.url}`);
    }

    const itemId = ctx.newId();
    const actions: Action[] = [];
    for (const proposed of submitted.actions) {
      const tool = parseToolRef(proposed.tool);
      if (!tool || !actionKeys.has(toolRefKey(tool))) {
        warnings.push(`${where}: action tool ${proposed.tool} is not allowed for this automation`);
        continue;
      }
      if (canonicalJson(proposed.args).length > MAX_ARGS_BYTES) {
        warnings.push(`${where}: action arguments are too large`);
        continue;
      }
      const notArgs = proposed.editable.filter((k) => !(k in proposed.args));
      if (notArgs.length > 0) {
        warnings.push(`${where}: editable fields that are not arguments: ${notArgs.join(", ")}`);
        continue;
      }
      const preTool =
        ctx.gatewayNames.get(proposed.precondition.tool) ??
        parseToolRef(proposed.precondition.tool);
      if (!preTool || !readKeys.has(toolRefKey(preTool))) {
        warnings.push(
          `${where}: precondition tool ${proposed.precondition.tool} is not a read tool`,
        );
        continue;
      }
      const wanted = canonicalJson(proposed.precondition.args);
      const call = [...ctx.calls]
        .reverse()
        .find(
          (c) =>
            c.ok &&
            c.resultSignature !== null &&
            toolRefKey(c.tool) === toolRefKey(preTool) &&
            canonicalJson(c.args) === wanted,
        );
      if (!call || call.resultSignature === null) {
        warnings.push(
          `${where}: precondition ${proposed.precondition.tool} was not read with these arguments in this run`,
        );
        continue;
      }
      actions.push({
        id: ctx.newId(),
        itemId,
        runId: ctx.runId,
        label: proposed.label,
        tool,
        args: proposed.args as ToolArgs,
        editable: [...new Set(proposed.editable)],
        precondition: {
          tool: preTool,
          args: proposed.precondition.args as ToolArgs,
          signature: call.resultSignature,
        },
        state: "proposed",
        createdAt: ctx.now,
      });
    }

    const tone: ItemTone = submitted.tone;
    items.push({
      item: {
        id: itemId,
        automationId: ctx.automationId,
        runId: ctx.runId,
        subject: submitted.subject,
        title: submitted.title,
        reason: submitted.reason,
        body: submitted.body,
        tone,
        links,
        signature: itemSignature(submitted),
        createdAt: ctx.now,
      },
      actions,
    });
  }
  return { items, warnings, note: parsed.note };
}

/**
 * The signature decides when a "seen" item comes back. The agent is asked to
 * report `facts` (ids, counts, timestamps) that change only when the subject
 * changes; wording of the title or a draft may vary from run to run and must
 * not bring an item back. Without facts, title and reason are used.
 */
export function itemSignature(item: {
  readonly facts?: unknown;
  readonly title: string;
  readonly reason: string;
}): string {
  return item.facts !== undefined && item.facts !== null
    ? signatureOf({ facts: item.facts })
    : signatureOf({ title: item.title, reason: item.reason });
}
