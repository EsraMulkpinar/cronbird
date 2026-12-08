import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";
import { type Automation, isSlug, PROVIDER_KINDS, parseToolRef, toolRefKey } from "./domain.js";
import { validateSchedule } from "./schedule.js";

/**
 * Automations are Markdown files with YAML front matter, one file per
 * automation, so they can be read, diffed, shared and kept in git:
 *
 *   ---
 *   name: Review comments waiting on my pull requests
 *   provider: claude-cli
 *   schedule: { cron: "0 9-18 * * 1-5", timeZone: Europe/Istanbul }
 *   tools:
 *     read: [github/list_pull_requests, github/get_pull_request_comments]
 *     actions: [github/add_issue_comment]
 *   ---
 *   Find the pull requests I opened that have review comments I have not answered...
 *
 * The file name (without `.md`) is the automation's id.
 */

export const DEFAULT_LIMITS = {
  timeoutSeconds: 600,
  maxBudgetUsd: 1,
  maxItems: 50,
  maxToolCalls: 60,
} as const;

const toolRefString = z.string().refine((v) => parseToolRef(v) !== null, {
  message: "expected <integration>/<tool>",
});

const frontMatterSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().max(500).default(""),
    enabled: z.boolean().default(true),
    provider: z.enum(PROVIDER_KINDS as [string, ...string[]]),
    model: z.string().max(100).default(""),
    schedule: z
      .object({
        cron: z.string().trim().min(1),
        timeZone: z.string().trim().min(1),
        catchUpMinutes: z.number().int().min(0).max(10_080).default(120),
      })
      .strict(),
    tools: z
      .object({
        read: z.array(toolRefString).max(100).default([]),
        actions: z.array(toolRefString).max(50).default([]),
      })
      .strict()
      .default({ read: [], actions: [] }),
    limits: z
      .object({
        timeoutSeconds: z.number().int().min(30).max(3600).default(DEFAULT_LIMITS.timeoutSeconds),
        maxBudgetUsd: z.number().min(0.01).max(100).default(DEFAULT_LIMITS.maxBudgetUsd),
        maxItems: z.number().int().min(1).max(200).default(DEFAULT_LIMITS.maxItems),
        maxToolCalls: z.number().int().min(1).max(500).default(DEFAULT_LIMITS.maxToolCalls),
      })
      .strict()
      .default(DEFAULT_LIMITS),
    language: z.string().max(20).default("en"),
  })
  .strict();

export type ParseResult =
  | { readonly ok: true; readonly automation: Automation }
  | { readonly ok: false; readonly errors: readonly string[] };

const FENCE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

export function parseAutomationFile(id: string, text: string): ParseResult {
  if (!isSlug(id)) {
    return { ok: false, errors: [`file name must be lowercase letters, digits and dashes: ${id}`] };
  }
  const match = FENCE.exec(text.replace(/^﻿/, ""));
  if (!match) return { ok: false, errors: ["missing front matter (--- ... ---) at the top"] };
  const [, yamlText = "", body = ""] = match;

  let raw: unknown;
  try {
    raw = parseYaml(yamlText, { maxAliasCount: 0 });
  } catch (error) {
    return { ok: false, errors: [`front matter: ${(error as Error).message}`] };
  }

  const parsed = frontMatterSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => `${i.path.join(".") || "front matter"}: ${i.message}`),
    };
  }
  const fm = parsed.data;
  const errors: string[] = [];
  const scheduleError = validateSchedule(fm.schedule);
  if (scheduleError) errors.push(`schedule: ${scheduleError}`);
  const prompt = body.trim();
  if (!prompt) errors.push("the instructions below the front matter are empty");
  if (prompt.length > 20_000) errors.push("the instructions are longer than 20000 characters");
  const overlap = fm.tools.read.filter((t) => fm.tools.actions.includes(t));
  if (overlap.length > 0)
    errors.push(`a tool cannot be both read and action: ${overlap.join(", ")}`);
  if (errors.length > 0) return { ok: false, errors };

  const refs = (list: readonly string[]) =>
    list.map((v) => parseToolRef(v)).filter((r) => r !== null);

  return {
    ok: true,
    automation: {
      id,
      name: fm.name,
      description: fm.description,
      enabled: fm.enabled,
      provider: fm.provider as Automation["provider"],
      model: fm.model,
      schedule: fm.schedule,
      readTools: refs(fm.tools.read),
      actionTools: refs(fm.tools.actions),
      limits: fm.limits,
      language: fm.language,
      prompt,
    },
  };
}

/** Writes an automation back as a Markdown file. Parsing the result gives the same automation. */
export function serializeAutomation(automation: Automation): string {
  const front = {
    name: automation.name,
    ...(automation.description ? { description: automation.description } : {}),
    enabled: automation.enabled,
    provider: automation.provider,
    ...(automation.model ? { model: automation.model } : {}),
    schedule: { ...automation.schedule },
    tools: {
      read: automation.readTools.map(toolRefKey),
      actions: automation.actionTools.map(toolRefKey),
    },
    limits: { ...automation.limits },
    language: automation.language,
  };
  const yaml = stringifyYaml(front, { lineWidth: 0 }).trimEnd();
  return `---\n${yaml}\n---\n\n${automation.prompt.trim()}\n`;
}

/** Turns a name into a file-name slug. */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ı/g, "i")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return slug || "automation";
}
