/// <reference path="./raw.d.ts" />
import {
  type Automation,
  type ProviderKind,
  parseAutomationFile,
  parseToolRef,
  type Schedule,
  serializeAutomation,
  type ToolRef,
  toolRefKey,
} from "@cronbird/core";
import assignedIssues from "../templates/assigned-issues.md?raw";
import morningSummary from "../templates/morning-summary.md?raw";
import prCiAndConflicts from "../templates/pr-ci-and-conflicts.md?raw";
import prReviewComments from "../templates/pr-review-comments.md?raw";
import unansweredMentions from "../templates/unanswered-mentions.md?raw";

/**
 * Built-in templates. Each one is a complete automation file in
 * `packages/templates/templates/<id>.md`, so it can be read, tested and copied
 * like any automation. Its tools use placeholder integration ids (`github`,
 * `slack`) that the editor lets the user map to their own integrations; the
 * provider and time zone in the file are placeholders too.
 *
 * Bundled as text through Vite's `?raw` imports, so the packaged app reads no
 * template files at run time.
 */
const SOURCES: Readonly<Record<string, string>> = {
  "pr-review-comments": prReviewComments,
  "assigned-issues": assignedIssues,
  "unanswered-mentions": unansweredMentions,
  "pr-ci-and-conflicts": prCiAndConflicts,
  "morning-summary": morningSummary,
};

/** Same shape as `TemplateView` in the desktop app's IPC contract. */
export interface Template {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Kinds of integrations the template expects, e.g. "GitHub". */
  readonly needs: readonly string[];
  readonly prompt: string;
  readonly schedule: Schedule;
  /** Placeholder tool references ("github/search_issues"); the user maps them. */
  readonly suggestedReadTools: readonly string[];
  readonly suggestedActionTools: readonly string[];
}

/** What a placeholder integration id stands for, shown as "needs". */
const INTEGRATION_KINDS: Readonly<Record<string, string>> = {
  github: "GitHub",
  slack: "Slack (its MCP server)",
};

function load(id: string): Automation {
  const text = SOURCES[id];
  if (text === undefined) throw new Error(`unknown template: ${id}`);
  const parsed = parseAutomationFile(id, text);
  if (!parsed.ok) throw new Error(`template ${id} is invalid: ${parsed.errors.join("; ")}`);
  return parsed.automation;
}

export type TemplateLocale = "en" | "tr";

/** Turkish names, descriptions and integration kinds; the prompts stay English. */
const TURKISH: Readonly<Record<string, { name: string; description: string }>> = {
  "assigned-issues": {
    name: "Bana atanan issue'lar",
    description:
      "Bana atanmış açık issue'lar: acil olanlar, benden yanıt bekleyenler ve diğerleri.",
  },
  "pr-review-comments": {
    name: "Pull request'lerimde yanıt bekleyen yorumlar",
    description: "Yazdığım açık pull request'lerden, bir reviewer'ın yanıtımı beklediği olanlar.",
  },
  "pr-ci-and-conflicts": {
    name: "Pull request'lerimde kırık CI veya çakışma",
    description:
      "Yazdığım açık pull request'lerden, kontrolleri başarısız olan ya da artık temiz birleştirilemeyenler.",
  },
  "morning-summary": {
    name: "Sabah özeti",
    description: "Her iş günü sabahı, bugün ilgilenmem gerekenleri özetleyen tek bir öğe.",
  },
  "unanswered-mentions": {
    name: "Yanıtlanmamış Slack bahsetmeleri ve yanıt taslağı",
    description:
      "Benden bahseden ve henüz yanıtlamadığım Slack mesajları; her biri için düzenleyip gönderebileceğim bir taslak.",
  },
};

const TURKISH_KINDS: Readonly<Record<string, string>> = {
  github: "GitHub",
  slack: "Slack (MCP sunucusu)",
};

function toTemplate(automation: Automation, locale: TemplateLocale = "en"): Template {
  const refs = [...automation.readTools, ...automation.actionTools];
  const kinds = locale === "tr" ? TURKISH_KINDS : INTEGRATION_KINDS;
  const needs = [...new Set(refs.map((r) => r.integrationId))].map((id) => kinds[id] ?? id);
  const tr = locale === "tr" ? TURKISH[automation.id] : undefined;
  return {
    id: automation.id,
    name: tr?.name ?? automation.name,
    description: tr?.description ?? automation.description,
    needs,
    prompt: automation.prompt,
    schedule: automation.schedule,
    suggestedReadTools: automation.readTools.map(toolRefKey),
    suggestedActionTools: automation.actionTools.map(toolRefKey),
  };
}

export const TEMPLATE_IDS: readonly string[] = Object.keys(SOURCES);

export function listTemplates(locale: TemplateLocale = "en"): Template[] {
  return TEMPLATE_IDS.map((id) => toTemplate(load(id), locale));
}

export function getTemplate(id: string): Template | null {
  return id in SOURCES ? toTemplate(load(id)) : null;
}

/** The template's raw file, placeholders included. */
export function templateSource(id: string): string | null {
  return SOURCES[id] ?? null;
}

export interface TemplateOverrides {
  /** IANA time zone of the user. */
  readonly timeZone: string;
  readonly provider: ProviderKind;
  /** The user's mapping of the suggested tools, as ToolRefs or "<integration>/<tool>". */
  readonly readTools: readonly (ToolRef | string)[];
  readonly actionTools: readonly (ToolRef | string)[];
}

function toRef(value: ToolRef | string): ToolRef {
  if (typeof value !== "string") return value;
  const ref = parseToolRef(value);
  if (!ref) throw new Error(`not a tool reference: ${value}`);
  return ref;
}

/**
 * Turns a template into the text of a new automation file for the user. The
 * result still goes through `parseAutomationFile` when it is saved.
 */
export function templateToAutomationText(id: string, overrides: TemplateOverrides): string {
  const automation = load(id);
  return serializeAutomation({
    ...automation,
    provider: overrides.provider,
    schedule: { ...automation.schedule, timeZone: overrides.timeZone },
    readTools: overrides.readTools.map(toRef),
    actionTools: overrides.actionTools.map(toRef),
  });
}
