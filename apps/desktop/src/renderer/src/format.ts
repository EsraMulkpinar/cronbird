import type { AutomationInput, ProviderKind } from "../../shared/api.js";
import type { Locale, MessageKey, Translator } from "./i18n.js";

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

/** "3 hours ago", "in 2 days", "now". */
/**
 * A title as the user should read it: a tracker id the agent copied to the
 * front ("124gz7ruc8a Fix login") is dropped.
 */
export function cleanTitle(title: string): string {
  const m = /^([a-z0-9]{8,})\s+(?=\S)/.exec(title);
  return m?.[1] && /\d/.test(m[1]) && /[a-z]/.test(m[1]) ? title.slice(m[0].length) : title;
}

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
    // Schedules are picked and shown as 24-hour "HH:MM"; dates match them.
    hourCycle: "h23",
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
export type SchedulePreset = "weekdays" | "daily" | "days" | "hourly" | "hours" | "custom";

/** Which days a preset runs on: weekdays or every day. */
export type ScheduleDays = "1-5" | "*";

/** The editor's schedule fields, read from and turned back into cron. */
export interface ScheduleParts {
  readonly preset: SchedulePreset;
  /** "HH:MM": the time of day, or the first run of the "hours" window. */
  readonly time: string;
  /** "hours": run every this many hours. */
  readonly every: number;
  /**
   * "hours": the last hour of the window, "HH:MM" (its minutes follow `time`).
   * Earlier than `time` means the window runs past midnight.
   */
  readonly until: string;
  readonly days: ScheduleDays;
  /** "days": the chosen days of the week, 0 = Sunday … 6 = Saturday, sorted. */
  readonly weekdays: readonly number[];
}

const DEFAULT_PARTS: ScheduleParts = {
  preset: "custom",
  time: "09:00",
  every: 1,
  until: "17:00",
  days: "1-5",
  weekdays: [1, 2, 3, 4, 5],
};

const hhmm = (h: number, m: number) => `${pad(h)}:${pad(m)}`;

/** The hours of an "every N hours from A to B" window; B before A runs past midnight. */
export function windowHours(from: number, to: number, every: number): number[] {
  const span = (to - from + 24) % 24;
  const out: number[] = [];
  for (let k = 0; k * every <= span; k++) out.push((from + k * every) % 24);
  return out;
}

/** "1,3,5" or "1-5" or "*" as sorted days 0-6, or null when it is something else. */
function parseWeekdays(dow: string): number[] | null {
  if (dow === "*") return [0, 1, 2, 3, 4, 5, 6];
  const days = new Set<number>();
  for (const part of dow.split(",")) {
    const range = /^([0-7])(?:-([0-7]))?$/.exec(part);
    if (!range) return null;
    const a = Number(range[1]);
    const b = range[2] === undefined ? a : Number(range[2]);
    if (b < a) return null;
    for (let d = a; d <= b; d++) days.add(d % 7);
  }
  return [...days].sort((x, y) => x - y);
}

export function detectPreset(cron: string): ScheduleParts {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return DEFAULT_PARTS;
  const [m, h, dom, mon, dow] = fields as [string, string, string, string, string];
  if (dom !== "*" || mon !== "*") return DEFAULT_PARTS;
  const num = (v: string, max: number) =>
    /^\d{1,2}$/.test(v) && Number(v) <= max ? Number(v) : null;
  const minute = num(m, 59);
  const hour = num(h, 23);
  if (dow === "1-5" || dow === "*") {
    const days: ScheduleDays = dow;
    if (m === "0" && h === "*" && dow === "1-5") return { ...DEFAULT_PARTS, preset: "hourly" };
    if (minute !== null && hour !== null) {
      const time = hhmm(hour, minute);
      return { ...DEFAULT_PARTS, preset: dow === "1-5" ? "weekdays" : "daily", time, days };
    }
    if (minute === null) return DEFAULT_PARTS;
    // "0 9-17/2 * * 1-5": every 2 hours from 09:00 to 17:00.
    const range = /^(\d{1,2})-(\d{1,2})(?:\/(\d{1,2}))?$/.exec(h);
    if (range) {
      const from = num(range[1] ?? "", 23);
      const to = num(range[2] ?? "", 23);
      const every = range[3] === undefined ? 1 : Number(range[3]);
      if (from !== null && to !== null && from < to && every >= 1 && every <= 12) {
        return {
          ...DEFAULT_PARTS,
          preset: "hours",
          time: hhmm(from, minute),
          every,
          until: hhmm(to, minute),
          days,
        };
      }
    }
    // "0 22,0,2,4,6 * * *": every 2 hours from 22:00 to 06:00, past midnight.
    if (/^\d{1,2}(,\d{1,2})+$/.test(h)) {
      const hours = h.split(",").map((v) => num(v, 23));
      const first = hours[0];
      const second = hours[1];
      if (first !== null && first !== undefined && second !== null && second !== undefined) {
        const every = (second - first + 24) % 24;
        const last = hours[hours.length - 1] ?? first;
        const same = windowHours(first, last, every || 24);
        if (
          every >= 1 &&
          every <= 12 &&
          same.length === hours.length &&
          same.every((v, k) => v === hours[k])
        ) {
          return {
            ...DEFAULT_PARTS,
            preset: "hours",
            time: hhmm(first, minute),
            every,
            until: hhmm(last, minute),
            days,
          };
        }
      }
    }
    return DEFAULT_PARTS;
  }
  // "30 9 * * 1,3,5": chosen days at one time.
  const weekdays = parseWeekdays(dow);
  if (weekdays && weekdays.length > 0 && minute !== null && hour !== null) {
    return { ...DEFAULT_PARTS, preset: "days", time: hhmm(hour, minute), weekdays };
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
    case "days": {
      const days = [...new Set(parts.weekdays)].sort((a, b) => a - b);
      // No day chosen yet: keep a valid schedule; the editor asks for a day.
      if (days.length === 0 || days.length === 7) return `${hm} * * *`;
      if (days.join(",") === "1,2,3,4,5") return `${hm} * * 1-5`;
      return `${hm} * * ${days.join(",")}`;
    }
    case "hours": {
      const from = Number(h);
      const to = Number(parts.until.split(":")[0] ?? "17");
      if (to > from) {
        const step = parts.every > 1 ? `/${parts.every}` : "";
        return `${Number(m)} ${from}-${to}${step} * * ${parts.days}`;
      }
      // Past midnight (22:00 to 06:00): cron ranges cannot wrap, so list the hours.
      return `${Number(m)} ${windowHours(from, to, parts.every).join(",")} * * ${parts.days}`;
    }
    case "custom":
      return custom;
  }
}

/** Day 0 = Sunday … 6 = Saturday, short and in the UI language. */
export function weekdayName(
  day: number,
  locale: string,
  width: "short" | "long" = "short",
): string {
  // 2026-12-06 is a Sunday.
  return new Intl.DateTimeFormat(locale, { weekday: width, timeZone: "UTC" }).format(
    new Date(Date.UTC(2026, 11, 6 + day)),
  );
}

/** "Mon, Wed, Fri" with Monday first. */
function weekdayNames(days: readonly number[], locale: string): string {
  const order = [1, 2, 3, 4, 5, 6, 0];
  return order
    .filter((d) => days.includes(d))
    .map((d) => weekdayName(d, locale))
    .join(", ");
}

/** "Every Friday at 17:00" for one day, like "Every day at 09:00"; else "Mon, Wed at 09:30". */
function daysText(days: readonly number[], time: string, t: Translator): string {
  const [only] = days;
  if (days.length === 1 && only !== undefined)
    return t("schedule.words.weekly", { day: weekdayName(only, t.locale, "long"), time });
  return t("schedule.words.days", { days: weekdayNames(days, t.locale), time });
}

/** "09:00" or "09:00 and 14:00" for one minute and a list of hours, else null. */
function timesOf(m: string, h: string, locale: string): string | null {
  const num = (v: string, max: number) =>
    /^\d{1,2}$/.test(v) && Number(v) <= max ? Number(v) : null;
  const minute = num(m, 59);
  const hours = h.split(",").map((v) => num(v, 23));
  if (minute === null || hours.length > 6 || hours.some((v) => v === null)) return null;
  const times = [...new Set(hours as number[])].sort((a, b) => a - b).map((x) => hhmm(x, minute));
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(times);
}

/**
 * A schedule in plain words, in the UI language: "Weekdays at 09:00",
 * "13 December at 10:00 (once)", "Every hour". The cron expression itself is
 * only shown in the editor's advanced section; anything this cannot put in
 * words is "Custom schedule".
 */
export function scheduleText(cron: string, t: Translator): string {
  const parts = detectPreset(cron);
  switch (parts.preset) {
    case "weekdays":
      return t("schedule.words.weekdays", { time: parts.time });
    case "hourly":
      return t("schedule.words.hourly");
    case "daily":
      return t("schedule.words.daily", { time: parts.time });
    case "days":
      return daysText(parts.weekdays, parts.time, t);
    case "hours": {
      const [fh = 0, fm = 0] = parts.time.split(":").map(Number);
      const to = Number(parts.until.split(":")[0]);
      // The last run of the window: "9-18/2" ends at 17:00, not 18:00.
      const hours = windowHours(fh, to, parts.every);
      const last = hours[hours.length - 1] ?? fh;
      // Two runs read better as two times: "Weekdays at 09:00 and 14:00".
      if (hours.length === 2) {
        const time = new Intl.ListFormat(t.locale, { type: "conjunction" }).format(
          hours.map((x) => hhmm(x, fm)),
        );
        return t(parts.days === "1-5" ? "schedule.words.weekdays" : "schedule.words.daily", {
          time,
        });
      }
      return t.plural("schedule.words.range", parts.every, {
        from: parts.time,
        to: hhmm(last, fm),
        days: t(parts.days === "1-5" ? "schedule.days.weekdays" : "schedule.days.all"),
      });
    }
    case "custom":
      break;
  }
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return t("schedule.words.custom");
  const [m = "", h = "", dom = "", mon = "", dow = ""] = fields;
  const rest = dom === "*" && mon === "*" && dow === "*";
  if (rest && /^\d+$/.test(m) && h === "*") return t("schedule.words.everyHour");
  if (dom === "*" && mon === "*" && dow === "1-5" && /^\d+$/.test(m) && h === "*")
    return t("schedule.words.hourly");
  const minutes = /^\*\/(\d+)$/.exec(m);
  if (rest && minutes && h === "*")
    return t("schedule.words.everyMinutes", { n: minutes[1] ?? "" });
  const everyHours = /^\*\/(\d+)$/.exec(h);
  if (rest && everyHours && /^\d+$/.test(m))
    return t("schedule.words.everyHours", { n: everyHours[1] ?? "" });

  const time = timesOf(m, h, t.locale);
  if (time === null) return t("schedule.words.custom");
  const day = /^\d{1,2}$/.test(dom) && Number(dom) >= 1 && Number(dom) <= 31 ? Number(dom) : null;
  const month = /^\d{1,2}$/.test(mon) && Number(mon) >= 1 && Number(mon) <= 12 ? Number(mon) : null;
  // A day of a month: how the assistant writes a one-off ("0 10 13 12 *").
  // Only one time is a one-off the scheduler turns off afterwards (isOneOffCron).
  if (day !== null && month !== null && dow === "*" && !h.includes(",")) {
    const date = new Intl.DateTimeFormat(t.locale, {
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(2024, month - 1, day)));
    return t("schedule.words.once", { date, time });
  }
  if (day !== null && mon === "*" && dow === "*") return t("schedule.words.monthly", { day, time });
  if (dom === "*" && mon === "*") {
    if (dow === "*") return t("schedule.words.daily", { time });
    if (dow === "1-5") return t("schedule.words.weekdays", { time });
    const days = parseWeekdays(dow);
    if (days && days.length > 0) return daysText(days, time, t);
  }
  return t("schedule.words.custom");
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

/**
 * An id from a display name: "Sohbet Çatı" becomes "sohbet-cati". A name with
 * no Latin letters or digits ("Почта", "メール") gets `fallback`, so the id is
 * never empty once something is typed.
 */
export function slugFromName(value: string, fallback = "integration"): string {
  const slug = value
    .replace(/[ıİğşçöüßæøœđł]/gi, (ch) => ASCII_FOLD[ch] ?? ASCII_FOLD[ch.toLowerCase()] ?? ch)
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");
  return slug || (value.trim() ? fallback : "");
}

/**
 * "read_thread" → "Read thread", "listPullRequests" → "List pull requests".
 * In Turkish, a name made only of words we know reads in Turkish
 * ("create_draft" → "Taslak oluştur"); any other name stays as the tool's own
 * name rather than English words dressed up as a label.
 */
export function humanizeToolName(name: string, locale: Locale = "en"): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_./-]+/)
    .filter(Boolean);
  if (words.length === 0) return name;
  if (locale === "tr") return trToolName(words.map((w) => w.toLowerCase())) ?? name;
  const text = words.join(" ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const TR_VERBS: Readonly<Record<string, string>> = {
  add: "ekle",
  archive: "arşivle",
  assign: "ata",
  close: "kapat",
  create: "oluştur",
  delete: "sil",
  edit: "düzenle",
  fetch: "getir",
  find: "bul",
  forward: "ilet",
  get: "getir",
  label: "etiketle",
  list: "listele",
  mark: "işaretle",
  merge: "birleştir",
  move: "taşı",
  post: "gönder",
  query: "sorgula",
  read: "oku",
  remove: "kaldır",
  reply: "yanıtla",
  request: "iste",
  run: "çalıştır",
  search: "ara",
  send: "gönder",
  submit: "gönder",
  trash: "çöpe at",
  update: "güncelle",
  write: "yaz",
};

/** Nouns in the nominative; a second noun takes the possessive ("issue yorumu"). */
const TR_NOUNS: Readonly<Record<string, string>> = {
  branch: "dal",
  branches: "dallar",
  channel: "kanal",
  channels: "kanallar",
  comment: "yorum",
  comments: "yorumlar",
  contents: "içerik",
  content: "içerik",
  database: "veritabanı",
  document: "belge",
  documents: "belgeler",
  draft: "taslak",
  drafts: "taslaklar",
  email: "e-posta",
  emails: "e-postalar",
  event: "etkinlik",
  events: "etkinlikler",
  file: "dosya",
  files: "dosyalar",
  issue: "issue",
  issues: "issue'lar",
  label: "etiket",
  labels: "etiketler",
  mail: "e-posta",
  message: "mesaj",
  messages: "mesajlar",
  notification: "bildirim",
  notifications: "bildirimler",
  page: "sayfa",
  pages: "sayfalar",
  pr: "PR",
  prs: "PR'lar",
  profile: "profil",
  project: "proje",
  projects: "projeler",
  repo: "depo",
  repos: "depolar",
  repository: "depo",
  repositories: "depolar",
  review: "inceleme",
  reviews: "incelemeler",
  task: "görev",
  tasks: "görevler",
  team: "ekip",
  teams: "ekipler",
  thread: "ileti dizisi",
  threads: "ileti dizileri",
  user: "kullanıcı",
  users: "kullanıcılar",
};

/** "yorum" → "yorumu", "inceleme" → "incelemesi", "taslak" → "taslağı". */
function trPossessive(noun: string): string {
  if (/[A-Z']/.test(noun) || noun.includes(" ")) return noun;
  const vowels = [...noun].filter((c) => "aeıioöuü".includes(c));
  const last = vowels.at(-1) ?? "e";
  const suffix = "aı".includes(last)
    ? "ı"
    : "ei".includes(last)
      ? "i"
      : "ou".includes(last)
        ? "u"
        : "ü";
  if ("aeıioöuü".includes(noun.at(-1) ?? "")) return `${noun}s${suffix}`;
  const stem = vowels.length > 1 && noun.endsWith("k") ? `${noun.slice(0, -1)}ğ` : noun;
  return `${stem}${suffix}`;
}

function trToolName(input: readonly string[]): string | null {
  // "pull_request_read": GitHub names some tools noun first, verb last.
  const last = input.at(-1);
  const words =
    last && !TR_VERBS[input[0] ?? ""] && TR_VERBS[last] ? [last, ...input.slice(0, -1)] : input;
  const [verb, ...rest] = words;
  const v = verb ? TR_VERBS[verb] : undefined;
  if (!v) return null;
  // "pull request(s)" is one noun; "get_me" is the user's profile.
  const joined = rest
    .join(" ")
    .replace(/\bpull requests\b/g, "prs")
    .replace(/\bpull request\b/g, "pr")
    .replace(/^me$/, "profile");
  // What it is added to stays out: "add_comment_to_pending_review" → "Yorum ekle".
  const object = joined.split(/\b(?:to|into|on|in)\b/)[0] ?? "";
  const nouns = object
    .split(" ")
    .filter((w) => w && !["a", "an", "the", "for", "my", "me"].includes(w))
    .map((w) => TR_NOUNS[w]);
  if (nouns.some((n) => n === undefined)) return null;
  const known = nouns as string[];
  const phrase =
    known.length > 1
      ? [...known.slice(0, -1), trPossessive(known.at(-1) as string)].join(" ")
      : (known[0] ?? "");
  const text = phrase ? `${phrase} ${v}` : v;
  // An English loanword keeps its dotless capital ("Issue", not "İssue").
  const first = text.startsWith("issue") ? "I" : text.charAt(0).toLocaleUpperCase("tr");
  return first + text.slice(1);
}

/** A tool's readable name without its app's prefix: notion/"notion-create-pages" → "Create pages". */
export function toolLabel(integrationId: string, tool: string, locale: Locale = "en"): string {
  const prefix = `${integrationId.toLowerCase()}`;
  const lower = tool.toLowerCase();
  const bare =
    lower.startsWith(prefix) && /[-_.]/.test(tool.charAt(prefix.length))
      ? tool.slice(prefix.length + 1)
      : tool;
  return humanizeToolName(bare || tool, locale);
}

/** "17:57" */
export function clockTime(iso: string, locale: Locale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

/** The day as a heading: "Today", "Yesterday", else "Friday, 12 December". */
export function dayTitle(iso: string, locale: Locale, now: number = Date.now()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const midnight = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((midnight(date) - midnight(new Date(now))) / 86_400_000);
  if (days === 0 || days === -1) {
    const text = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(days, "day");
    return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
  }
  return new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }).format(
    date,
  );
}

/** Common argument names of a drafted change, in the UI language. */
const FIELD_KEYS: Readonly<Record<string, MessageKey>> = {
  body: "field.body",
  title: "field.title",
  text: "field.text",
  message: "field.message",
  comment: "field.comment",
  labels: "field.labels",
  assignees: "field.assignees",
  description: "field.description",
  state: "field.state",
  reason: "field.reason",
  content: "field.content",
  pages: "field.pages",
  name: "field.name",
};

/** "body" → "Body" / "Metin"; any other name made readable: "issue_number" → "Issue number". */
export function fieldLabel(name: string, t: Translator): string {
  const key = FIELD_KEYS[name.toLowerCase()];
  return key ? t(key) : humanizeToolName(name);
}

/** What fixes a failed run, so the error can carry its fix as a button. */
export type ErrorFix =
  | { readonly kind: "settings" }
  | { readonly kind: "integration"; readonly id: string }
  | { readonly kind: "integrations" }
  | { readonly kind: "edit" }
  | { readonly kind: "retry" };

/** Reads a run error from the main process (English, at its source). */
export function errorFix(error: string): ErrorFix {
  if (
    /not signed in|sign-in expired|key was refused|API key|Install (Claude Code|the Codex CLI)|is too old|Could not start/i.test(
      error,
    )
  )
    return { kind: "settings" };
  const tool = /Tools are not ready: ([a-z0-9-]+)\//.exec(error);
  if (tool?.[1]) return { kind: "integration", id: tool[1] };
  if (/could not connect|missing secret|timed out connecting|authorization/i.test(error))
    return { kind: "integrations" };
  if (/no read tools|Choose at least one read tool/i.test(error)) return { kind: "edit" };
  return { kind: "retry" };
}

/**
 * A known kind of run or AI error, as one plain sentence. The raw text from
 * the provider stays available under Details; unknown errors are shown as
 * they are (main-process messages are already plain and translated).
 */
const PLAIN_ERRORS: readonly (readonly [RegExp, MessageKey])[] = [
  [
    /usage limit|rate.?limit|too many requests|\b429\b|quota|out of credits|credit balance|billing|overloaded|\b529\b/i,
    "error.plain.limit",
  ],
  [
    /not signed in|not logged in|sign-in expired|key was refused|unauthori[sz]ed|\b401\b|invalid api key|authentication/i,
    "error.plain.signedOut",
  ],
  [
    /ENOENT|command not found|Could not start|Install (Claude Code|the Codex CLI)/i,
    "error.plain.notFound",
  ],
  [
    /ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|getaddrinfo|fetch failed|socket hang up|network/i,
    "error.plain.network",
  ],
  [/time limit|timed out|timeout|ETIMEDOUT/i, "error.plain.timeout"],
];

export function plainErrorKey(error: string): MessageKey | null {
  for (const [pattern, key] of PLAIN_ERRORS) if (pattern.test(error)) return key;
  return null;
}

/** The error in one plain sentence when it is a known kind, else as it is. */
export function plainError(error: string, t: Translator): string {
  const key = plainErrorKey(error);
  return key ? t(key) : t.message(error);
}

export interface DiffRow {
  readonly label: string;
  readonly from: string;
  readonly to: string;
}

/** The time and the days of a simple schedule, or null when it is not simple. */
function timeAndDays(cron: string, t: Translator): { time: string; days: string } | null {
  const parts = detectPreset(cron);
  const lower = (v: string) => (t.locale === "tr" ? v.toLocaleLowerCase("tr") : v);
  switch (parts.preset) {
    case "daily":
      return { time: parts.time, days: lower(t("schedule.days.all")) };
    case "weekdays":
      return { time: parts.time, days: lower(t("schedule.days.weekdays")) };
    case "days":
      return {
        time: parts.time,
        days: lower(
          [1, 2, 3, 4, 5, 6, 0]
            .filter((d) => parts.weekdays.includes(d))
            .map((d) => weekdayName(d, t.locale, "long"))
            .join(", "),
        ),
      };
    default:
      return null;
  }
}

/**
 * A change to an automation in plain words, one row per thing that changes:
 * "Time: 09:00 → 10:00", "Days: every day → Monday".
 */
export function automationDiff(
  before: AutomationInput,
  after: AutomationInput,
  t: Translator,
): DiffRow[] {
  const rows: DiffRow[] = [];
  const add = (label: string, from: string, to: string) => {
    if (from !== to) rows.push({ label, from, to });
  };
  add(t("diff.name"), before.name, after.name);
  if (before.schedule.cron !== after.schedule.cron) {
    const a = timeAndDays(before.schedule.cron, t);
    const b = timeAndDays(after.schedule.cron, t);
    if (a && b) {
      add(t("diff.time"), a.time, b.time);
      add(t("diff.days"), a.days, b.days);
    } else {
      add(
        t("diff.schedule"),
        scheduleText(before.schedule.cron, t),
        scheduleText(after.schedule.cron, t),
      );
    }
  }
  add(t("diff.timeZone"), before.schedule.timeZone, after.schedule.timeZone);
  const tools = (a: AutomationInput) => a.readTools.map((r) => r.tool).join(", ") || "–";
  add(t("diff.readTools"), tools(before), tools(after));
  const actions = (a: AutomationInput) =>
    a.actionTools.map((r) => humanizeToolName(r.tool)).join(", ") || "–";
  add(t("diff.actionTools"), actions(before), actions(after));
  const short = (v: string) => {
    const flat = v.replace(/\s+/g, " ").trim();
    return flat.length > 80 ? `${flat.slice(0, 77)}…` : flat;
  };
  if (before.prompt.trim() !== after.prompt.trim())
    rows.push({
      label: t("diff.instructions"),
      from: short(before.prompt),
      to: short(after.prompt),
    });
  add(
    t("diff.state"),
    before.enabled ? t("diff.on") : t("diff.off"),
    after.enabled ? t("diff.on") : t("diff.off"),
  );
  return rows;
}

/**
 * How Turkish speakers say the last word of some English names, where the
 * spelling would pick the wrong suffix ("Slack" is said "slek": Slack'te).
 */
const TR_SPOKEN: Readonly<Record<string, string>> = {
  slack: "slek",
  stripe: "strayp",
  google: "gugıl",
  drive: "drayv",
  dropbox: "dropboks",
  sheets: "şits",
  make: "meyk",
};

/** The name's last word as it is said, for choosing Turkish suffixes. */
function trSpoken(name: string): string {
  const lower = name.toLocaleLowerCase("tr");
  const last =
    lower
      .split(/[\s.]+/)
      .filter(Boolean)
      .at(-1) ?? lower;
  return TR_SPOKEN[last] ?? lower;
}

/** "GitHub'a", "Sentry'ye", "Vercel'e": a name with the Turkish dative ending. */
export function trDative(name: string): string {
  const lower = trSpoken(name);
  const vowels = [...lower].filter((c) => "aeıioöuü".includes(c));
  const endsVowel = /[aeıioöuüy]$/.test(lower);
  const lastVowel = endsVowel && lower.endsWith("y") ? "i" : (vowels.at(-1) ?? "e");
  const front = "eiöü".includes(lastVowel);
  return `${name}'${endsVowel ? "y" : ""}${front ? "e" : "a"}`;
}

/** True if `host` is one of `allowed` or a subdomain of one (like core's hostAllowed). */
function hostAllowed(host: string, allowed: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return allowed.some((a) => {
    const base = a.toLowerCase().trim().replace(/^\*\./, "").replace(/\.$/, "");
    return base.length > 0 && (h === base || h.endsWith(`.${base}`));
  });
}

/**
 * The first web link in a tool's answer that points to a host the user
 * allowed for that integration, e.g. the page a write just made. Null when
 * there is none; the main process checks the host again before opening it.
 */
export function resultLink(result: string, allowedHosts: readonly string[]): string | null {
  let api: string | null = null;
  for (const match of result.matchAll(/https?:\/\/[^\s"'<>()[\]{}\\]+/g)) {
    const raw = match[0].replace(/[.,;:!?]+$/, "");
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if (url.username || url.password) continue;
    if (!hostAllowed(url.hostname, allowedHosts)) continue;
    // An API address ("api.github.com/repos/...") is not a page; prefer one that is.
    if (/^api\./.test(url.hostname)) api ??= url.toString();
    else return url.toString();
  }
  return api;
}

/**
 * The page an approved action made or changed: a link in the server's answer,
 * or, for GitHub, whose tools often answer with only an id or a sentence, the
 * pull request or issue named by the arguments.
 */
export function actionLink(
  result: string | undefined,
  args: Readonly<Record<string, unknown>>,
  allowedHosts: readonly string[],
): string | null {
  const fromResult = result ? resultLink(result, allowedHosts) : null;
  if (fromResult && !/^https?:\/\/api\./.test(fromResult)) return fromResult;
  if (hostAllowed("github.com", allowedHosts)) {
    const part = (v: unknown) =>
      typeof v === "string" && /^[A-Za-z0-9_.-]{1,100}$/.test(v) ? v : null;
    const owner = part(args.owner);
    const repo = part(args.repo);
    const pull = args.pullNumber ?? args.pull_number;
    const issue = args.issue_number ?? args.issueNumber;
    const n = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
    if (owner && repo && n(pull)) return `https://github.com/${owner}/${repo}/pull/${n(pull)}`;
    // An issue number may be a pull request's; GitHub redirects /issues/N there.
    if (owner && repo && n(issue)) return `https://github.com/${owner}/${repo}/issues/${n(issue)}`;
    if (owner && repo) return `https://github.com/${owner}/${repo}`;
  }
  return fromResult;
}

/** "Notion'da", "GitHub'da", "Linear'da", "Sentry'de": a name with the Turkish locative ending. */
export function trLocative(name: string): string {
  const lower = trSpoken(name);
  const vowels = [...lower].filter((c) => "aeıioöuü".includes(c));
  const lastVowel = vowels.at(-1) ?? "e";
  const front = "eiöü".includes(lastVowel);
  const hard = /[çfhkpsşt]$/.test(lower);
  return `${name}'${hard ? "t" : "d"}${front ? "e" : "a"}`;
}

/**
 * Whether a tool only makes a draft ("create_draft", "drafts.create",
 * "save-draft"): then approving creates it, and nothing is sent.
 */
export function isDraftTool(tool: string): boolean {
  return /(^|[^a-z])drafts?($|[^a-z])/i.test(tool.replace(/([a-z])([A-Z])/g, "$1_$2"));
}

/** What approving does, so the button can name it: send a message, make a draft, or change something. */
export type ActionEffect = "send" | "draft" | "apply" | "review" | "approvePr" | "requestChanges";

export function actionEffect(
  tool: string,
  args: Readonly<Record<string, unknown>> = {},
): ActionEffect {
  if (isDraftTool(tool)) return "draft";
  const words = tool.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
  if (/review/.test(words)) return reviewEffect(words, args);
  if (/delete|remove|update|edit/.test(words)) return "apply";
  return /send|reply|comment|message|mail|post/.test(words) ? "send" : "apply";
}

/**
 * A review is sent only with a verdict: without one GitHub keeps it pending,
 * where nobody else sees it. Approving a pull request is never called a comment.
 */
function reviewEffect(words: string, args: Readonly<Record<string, unknown>>): ActionEffect {
  const method = typeof args.method === "string" ? args.method.toLowerCase() : words;
  if (!/create|submit/.test(method)) return "apply";
  switch (typeof args.event === "string" ? args.event.toUpperCase() : "") {
    case "COMMENT":
      return "review";
    case "APPROVE":
      return "approvePr";
    case "REQUEST_CHANGES":
      return "requestChanges";
    default:
      return "apply";
  }
}

/**
 * Where a change goes, read from its arguments: "acme/webhooks #482", an
 * address or a channel. An id is shown as it is, never left out.
 */
export function actionTarget(args: Readonly<Record<string, unknown>>): string | null {
  const text = (v: unknown) =>
    typeof v === "string" || typeof v === "number" ? String(v).trim() || null : null;
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const v = args[key];
      const found = Array.isArray(v)
        ? v
            .map(text)
            .filter((x) => x !== null)
            .join(", ") || null
        : text(v);
      if (found) return found;
    }
    return null;
  };
  const repo = pick("repo");
  if (repo) {
    const owner = pick("owner");
    const n = pick("issue_number", "issueNumber", "pull_number", "pullNumber");
    return `${owner ? `${owner}/` : ""}${repo}${n ? ` #${n}` : ""}`;
  }
  return pick("to", "recipient", "recipients", "channel_name", "channel", "channel_id", "task_id");
}
