/**
 * UI strings. English is the source; every other locale must have exactly the
 * same keys (a test checks this). Agent output language is a separate setting.
 */
const en = {
  "tabs.inbox": "Inbox",
  "tabs.automations": "Automations",
  "inbox.empty.title": "Nothing is waiting for you",
  "inbox.empty.body": "When an automation finds something that needs you, it shows up here.",
  "automations.empty.title": "No automations yet",
  "automations.empty.body":
    "An automation checks your tools on a schedule and prepares drafts. Nothing is sent until you approve it.",
} as const;

export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;

const tr: Messages = {
  "tabs.inbox": "Bekleyenler",
  "tabs.automations": "Otomasyonlar",
  "inbox.empty.title": "Seni bekleyen bir şey yok",
  "inbox.empty.body": "Bir otomasyon sana ihtiyaç duyan bir şey bulduğunda burada görünür.",
  "automations.empty.title": "Henüz otomasyon yok",
  "automations.empty.body":
    "Otomasyon araçlarını belirlediğin saatlerde kontrol eder ve taslak hazırlar. Sen onaylamadan hiçbir şey gönderilmez.",
};

export const locales = { en, tr } as const satisfies Record<string, Messages>;
export type Locale = keyof typeof locales;

/** Picks the first supported language from the user's preferences, else English. */
export function pickLocale(preferred: readonly string[]): Locale {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split("-")[0];
    if (base && base in locales) return base as Locale;
  }
  return "en";
}

export function translator(locale: Locale): (key: MessageKey) => string {
  const messages: Messages = locales[locale];
  return (key) => messages[key];
}
