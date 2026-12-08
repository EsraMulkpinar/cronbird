import type { ProviderKind } from "../../shared/api.js";
import type { Locale, Translator } from "./i18n.js";

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

/** "3 hours ago", "in 2 days", "now". */
export function relativeTime(iso: string, locale: Locale, now: number = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return iso;
  const seconds = Math.round((then - now) / 1000);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
  }
  return format.format(0, "second");
}

/** "Tue 8 Dec, 09:30" in the active language. */
export function dateTime(iso: string, locale: Locale, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

export function duration(ms: number, locale: Locale): string {
  const unit = (value: number, u: "second" | "minute" | "hour") =>
    new Intl.NumberFormat(locale, { style: "unit", unit: u, unitDisplay: "narrow" }).format(value);
  if (ms < 1000) return unit(Math.round(ms / 100) / 10, "second");
  const total = Math.round(ms / 1000);
  if (total < 60) return unit(total, "second");
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${unit(minutes, "minute")} ${unit(total % 60, "second")}`;
  return `${unit(Math.floor(minutes / 60), "hour")} ${unit(minutes % 60, "minute")}`;
}

export function money(usd: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: usd < 1 ? 3 : 2,
  }).format(usd);
}

export function runDuration(startedAt: string, finishedAt: string | undefined): number | null {
  if (!finishedAt) return null;
  const ms = Date.parse(finishedAt) - Date.parse(startedAt);
  return Number.isNaN(ms) ? null : ms;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The presets the editor offers, recognised again from a cron expression. */
export type SchedulePreset = "weekdays" | "hourly" | "daily" | "custom";

export function detectPreset(cron: string): { preset: SchedulePreset; time: string } {
  const fields = cron.trim().split(/\s+/);
  if (fields.length === 5) {
    const [m, h, dom, mon, dow] = fields as [string, string, string, string, string];
    const isNum = (v: string, max: number) => /^\d{1,2}$/.test(v) && Number(v) <= max;
    if (dom === "*" && mon === "*") {
      if (m === "0" && h === "*" && dow === "1-5") return { preset: "hourly", time: "09:00" };
      if (isNum(m, 59) && isNum(h, 23)) {
        const time = `${pad(Number(h))}:${pad(Number(m))}`;
        if (dow === "1-5") return { preset: "weekdays", time };
        if (dow === "*") return { preset: "daily", time };
      }
    }
  }
  return { preset: "custom", time: "09:00" };
}

export function presetCron(preset: SchedulePreset, time: string, custom: string): string {
  const [h = "9", m = "0"] = time.split(":");
  const hm = `${Number(m)} ${Number(h)}`;
  switch (preset) {
    case "weekdays":
      return `${hm} * * 1-5`;
    case "hourly":
      return "0 * * * 1-5";
    case "daily":
      return `${hm} * * *`;
    case "custom":
      return custom;
  }
}

/**
 * A schedule in plain words when it is simple; otherwise the cron expression
 * itself, which the caller shows in a monospace font.
 */
export function scheduleText(cron: string, t: Translator): { text: string; mono: boolean } {
  const { preset, time } = detectPreset(cron);
  switch (preset) {
    case "weekdays":
      return { text: t("schedule.words.weekdays", { time }), mono: false };
    case "hourly":
      return { text: t("schedule.words.hourly"), mono: false };
    case "daily":
      return { text: t("schedule.words.daily", { time }), mono: false };
    case "custom":
      break;
  }
  const fields = cron.trim().split(/\s+/);
  if (fields.length === 5) {
    const [m = "", h = "", dom, mon, dow] = fields;
    const rest = dom === "*" && mon === "*" && dow === "*";
    if (rest && /^\d+$/.test(m) && h === "*")
      return { text: t("schedule.words.everyHour"), mono: false };
    const minutes = /^\*\/(\d+)$/.exec(m);
    if (rest && minutes && h === "*")
      return { text: t("schedule.words.everyMinutes", { n: minutes[1] ?? "" }), mono: false };
    const hours = /^\*\/(\d+)$/.exec(h);
    if (rest && hours && /^\d+$/.test(m))
      return { text: t("schedule.words.everyHours", { n: hours[1] ?? "" }), mono: false };
  }
  return { text: cron.trim(), mono: true };
}

/** A schedule in words when it is simple, else "Cron <expression>". */
export function scheduleInWords(cron: string, t: Translator): string {
  const { text, mono } = scheduleText(cron, t);
  return mono ? t("schedule.words.cron", { cron: text }) : text;
}

export function providerLabel(kind: ProviderKind, t: Translator): string {
  switch (kind) {
    case "claude-cli":
      return t("provider.claude-cli");
    case "codex-cli":
      return t("provider.codex-cli");
    case "openai-api":
      return t("provider.openai-api");
  }
}

/** Turns an IPC rejection into the message the main process threw. */
export function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");
}

export function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(" ");
}

const HOST = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** A link host pattern: `example.com` or `*.example.com`, lower case, no scheme or path. */
export function isHostPattern(value: string): boolean {
  return value === "localhost" || HOST.test(value);
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function isSlug(value: string): boolean {
  return SLUG.test(value);
}
