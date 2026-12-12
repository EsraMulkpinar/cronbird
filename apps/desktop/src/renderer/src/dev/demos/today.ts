import { prHealth } from "./ci.js";
import { unansweredMentions } from "./mentions.js";
import { overnightErrors } from "./sentry.js";
import { type Demo, type DemoAutomation, GITHUB, LINEAR, SENTRY, SLACK } from "./types.js";

/** A day's inbox from three automations, and the assistant's answer to "what is waiting for me today?". */
export function todayDemo(tr: boolean): Demo {
  const take = (a: DemoAutomation, count: number, minutesAgo: number): DemoAutomation => ({
    ...a,
    items: a.items.slice(0, count).map((item) => ({ ...item, minutesAgo })),
  });
  const errors = take(overnightErrors(tr), 1, 64);
  const prs = take(prHealth(tr), 2, 12);
  const mentions = take(unansweredMentions(tr), 2, 38);
  return {
    apps: [SENTRY, LINEAR, GITHUB, SLACK],
    automations: [errors, prs, mentions],
    answer: {
      text: tr
        ? "Bugün 5 şey seni bekliyor:\n\n• 1 kritik hata: liste ekranı açılırken çöküyor (412 kullanıcı). Linear task taslağı hazır.\n• PR #128'de CI kırık, #131'de çakışma var.\n• 2 yanıtlanmamış bahsetme; yanıt taslakları onayını bekliyor.\n\nÖnce hatayla başlamanı öneririm."
        : "5 things are waiting for you today:\n\n• 1 critical error: the list screen crashes on open (412 users). A Linear task is drafted.\n• CI is failing on PR #128, and #131 has a merge conflict.\n• 2 unanswered mentions; the reply drafts are waiting for your approval.\n\nI would start with the error.",
      subjects: ["sentry:TODO-WEB-3F", "github:todo-app/web#128", "linear:TODO-214"],
    },
  };
}
