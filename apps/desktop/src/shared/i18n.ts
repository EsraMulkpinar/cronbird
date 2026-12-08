/**
 * UI strings. English is the source; every other locale must have exactly the
 * same keys (a test checks this). Agent output language is a separate setting.
 *
 * Messages may contain `{name}` placeholders. Counted messages come in pairs:
 * `key_one` and `key_other`, picked with `t.plural(key, n)` by the locale's
 * plural rules.
 */
import type { Language } from "./api.js";
import { en, type MessageKey, type Messages } from "./i18n/en.js";
import { localizeMessage } from "./i18n/messages.js";
import { tr } from "./i18n/tr.js";

export type { MessageKey, Messages };

export const locales = { en, tr } as const satisfies Record<string, Messages>;
export type Locale = keyof typeof locales;

/** Base names of counted messages, e.g. `inbox.count` for `inbox.count_one` / `_other`. */
export type PluralKey = {
  [K in MessageKey]: K extends `${infer Base}_other` ? Base : never;
}[MessageKey];

export type Vars = Readonly<Record<string, string | number>>;

export interface Translator {
  (key: MessageKey, vars?: Vars): string;
  plural(key: PluralKey, n: number, vars?: Vars): string;
  /** A message from the main process (error, warning, hint) in this language. */
  message(text: string): string;
  readonly locale: Locale;
}

/** Picks the first supported language from the user's preferences, else English. */
export function pickLocale(preferred: readonly string[]): Locale {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split("-")[0];
    if (base && base in locales) return base as Locale;
  }
  return "en";
}

/** The locale for a language setting; `system` follows the OS preferences. */
export function resolveLocale(language: Language, preferred: readonly string[]): Locale {
  return language === "system" ? pickLocale(preferred) : language;
}

export function interpolate(template: string, vars: Vars | undefined, locale: Locale): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    if (value === undefined) return match;
    return typeof value === "number" ? new Intl.NumberFormat(locale).format(value) : value;
  });
}

export function translator(locale: Locale): Translator {
  const messages: Messages = locales[locale];
  const rules = new Intl.PluralRules(locale);
  const t = ((key: MessageKey, vars?: Vars) => interpolate(messages[key], vars, locale)) as {
    (key: MessageKey, vars?: Vars): string;
    plural?: Translator["plural"];
    message?: Translator["message"];
    locale?: Locale;
  };
  t.plural = (key, n, vars) => {
    const exact = `${key}_${rules.select(n)}`;
    const chosen = (exact in messages ? exact : `${key}_other`) as MessageKey;
    return interpolate(messages[chosen], { n, ...vars }, locale);
  };
  t.message = (text) => localizeMessage(text, locale);
  t.locale = locale;
  return t as Translator;
}
