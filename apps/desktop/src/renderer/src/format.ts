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
export type SchedulePreset = "weekdays" | "daily" | "hourly" | "hours" | "custom";

/** Which days a preset runs on: weekdays or every day. */
export type ScheduleDays = "1-5" | "*";

/** The editor's schedule fields, read from and turned back into cron. */
export interface ScheduleParts {
  readonly preset: SchedulePreset;
  /** "HH:MM": the time of day, or the first run of the "hours" window. */
  readonly time: string;
  /** "hours": run every this many hours. */
  readonly every: number;
  /** "hours": the last hour of the window, "HH:MM" (its minutes follow `time`). */
  readonly until: string;
  readonly days: ScheduleDays;
}

const DEFAULT_PARTS: ScheduleParts = {
  preset: "custom",
  time: "09:00",
  every: 1,
  until: "17:00",
  days: "1-5",
};

const hhmm = (h: number, m: number) => `${pad(h)}:${pad(m)}`;

export function detectPreset(cron: string): ScheduleParts {
  const fields = cron.trim().split(/\s+/);
  if (fields.length === 5) {
    const [m, h, dom, mon, dow] = fields as [string, string, string, string, string];
    const num = (v: string, max: number) =>
      /^\d{1,2}$/.test(v) && Number(v) <= max ? Number(v) : null;
    const minute = num(m, 59);
    if (dom === "*" && mon === "*" && (dow === "1-5" || dow === "*")) {
      const days: ScheduleDays = dow;
      if (m === "0" && h === "*" && dow === "1-5") return { ...DEFAULT_PARTS, preset: "hourly" };
      const hour = num(h, 23);
      if (minute !== null && hour !== null) {
        const time = hhmm(hour, minute);
        return { ...DEFAULT_PARTS, preset: dow === "1-5" ? "weekdays" : "daily", time, days };
      }
      // "0 9-17/2 * * 1-5": every 2 hours from 09:00 to 17:00.
      const range = /^(\d{1,2})-(\d{1,2})(?:\/(\d{1,2}))?$/.exec(h);
      if (minute !== null && range) {
        const from = num(range[1] ?? "", 23);
        const to = num(range[2] ?? "", 23);
        const every = range[3] === undefined ? 1 : Number(range[3]);
        if (from !== null && to !== null && from < to && every >= 1 && every <= 12) {
          return {
            preset: "hours",
            time: hhmm(from, minute),
            every,
            until: hhmm(to, minute),
            days,
          };
        }
      }
    }
  }
  return DEFAULT_PARTS;
}

export function presetCron(parts: ScheduleParts, custom: string): string {
  const [h = "9", m = "0"] = parts.time.split(":");
  const hm = `${Number(m)} ${Number(h)}`;
  switch (parts.preset) {
    case "weekdays":
      return `${hm} * * 1-5`;
    case "hourly":
      return "0 * * * 1-5";
    case "daily":
      return `${hm} * * *`;
    case "hours": {
      const from = Number(h);
      const to = Number(parts.until.split(":")[0] ?? "17");
      const step = parts.every > 1 ? `/${parts.every}` : "";
      return `${Number(m)} ${from}-${to}${step} * * ${parts.days}`;
    }
    case "custom":
      return custom;
  }
}

/**
 * A schedule in plain words when it is simple; otherwise the cron expression
 * itself, which the caller shows in a monospace font.
 */
export function scheduleText(cron: string, t: Translator): { text: string; mono: boolean } {
  const parts = detectPreset(cron);
  switch (parts.preset) {
    case "weekdays":
      return { text: t("schedule.words.weekdays", { time: parts.time }), mono: false };
    case "hourly":
      return { text: t("schedule.words.hourly"), mono: false };
    case "daily":
      return { text: t("schedule.words.daily", { time: parts.time }), mono: false };
    case "hours": {
      const [fh = 0, fm = 0] = parts.time.split(":").map(Number);
      const to = Number(parts.until.split(":")[0]);
      // The last run of the window: "9-18/2" ends at 17:00, not 18:00.
      const last = fh + Math.floor((to - fh) / parts.every) * parts.every;
      return {
        text: t.plural("schedule.words.range", parts.every, {
          from: parts.time,
          to: hhmm(last, fm),
          days: t(parts.days === "1-5" ? "schedule.days.weekdays" : "schedule.days.all"),
        }),
        mono: false,
      };
    }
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

/** Letters that NFKD does not take apart into a base letter and a mark. */
const ASCII_FOLD: Readonly<Record<string, string>> = {
  ı: "i",
  İ: "i",
  ğ: "g",
  ş: "s",
  ç: "c",
  ö: "o",
  ü: "u",
  ß: "ss",
  æ: "ae",
  ø: "o",
  œ: "oe",
  đ: "d",
  ł: "l",
};

/** An id from a display name: "Sohbet Çatı" becomes "sohbet-cati". */
export function slugFromName(value: string): string {
  return value
    .replace(/[ıİğşçöüßæøœđł]/gi, (ch) => ASCII_FOLD[ch] ?? ASCII_FOLD[ch.toLowerCase()] ?? ch)
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");
}

/** "read_thread" → "Read thread", "listPullRequests" → "List pull requests". */
export function humanizeToolName(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_./-]+/)
    .filter(Boolean);
  if (words.length === 0) return name;
  const text = words.join(" ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}
