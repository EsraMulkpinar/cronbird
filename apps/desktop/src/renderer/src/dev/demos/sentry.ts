import { type Demo, type DemoAutomation, LINEAR, SENTRY } from "./types.js";

const TRACE = [
  "TypeError: Cannot read properties of undefined (reading 'dueDate')",
  "  at sortByDueDate (src/lists/sort.ts:27:31)",
  "  at TodoList (src/lists/TodoList.tsx:64:18)",
  "  at renderWithHooks (react-dom.production.js:5521:22)",
].join("\n");

/** Every morning: the new errors from overnight by impact, with a Linear task drafted for the worst. */
export function overnightErrors(tr: boolean): DemoAutomation {
  return {
    id: "overnight-errors",
    name: tr ? "Gece gelen hatalar" : "Overnight errors",
    description: tr
      ? "Gece gelen yeni hataları etkisine göre özetler; en kritikleri için Linear task taslağı hazırlar."
      : "Sums up the new errors from overnight by impact and drafts a Linear task for the most critical ones.",
    cron: "0 9 * * *",
    reads: [
      ["sentry", "search_issues"],
      ["sentry", "get_issue_details"],
      ["linear", "list_issues"],
    ],
    asks: [["linear", "create_issue"]],
    prompt: tr
      ? "Dün geceden beri Sentry'ye gelen yeni hataları bul ve etkisine göre sırala. En kritik olanlar için stack trace özetiyle bir Linear task taslağı hazırla ve onaya sun."
      : "Find the errors that are new in Sentry since last night and order them by impact. For the most critical ones, draft a Linear task with a summary of the stack trace and propose it for approval.",
    items: [
      {
        subject: "sentry:TODO-WEB-3F",
        title: tr ? "Liste ekranı açılırken çöküyor" : "The list screen crashes on open",
        reason: tr
          ? "Yüksek etki: 412 kullanıcı, 1.930 olay. 2.4.0 sürümüyle başladı."
          : "High impact: 412 users, 1,930 events. Started with release 2.4.0.",
        body: `${TRACE}\n\n${
          tr
            ? "Özet: tarihi olmayan bir görev sıralanırken ekran çöküyor. 2.4.0'da gelen “tarihe göre sırala” ile başladı."
            : "Summary: the screen crashes while sorting a task that has no due date. It started with “sort by due date” in 2.4.0."
        }`,
        tone: "fail",
        links: [{ label: "TODO-WEB-3F", url: "https://sentry.io/organizations/todo/issues/4812/" }],
        minutesAgo: 2,
        action: {
          label: tr ? "Linear task'ı oluştur" : "Create Linear issue",
          tool: ["linear", "create_issue"],
          args: {
            team: "TODO",
            title: tr
              ? "Liste ekranı tarihsiz görevde çöküyor"
              : "List screen crashes on a task without a due date",
            description: tr
              ? "Sentry TODO-WEB-3F: TypeError, 'dueDate' okunamıyor.\n\nStack trace özeti:\n- sortByDueDate (src/lists/sort.ts:27)\n- TodoList (src/lists/TodoList.tsx:64)\n\nEtki: 412 kullanıcı, 1.930 olay, sürüm 2.4.0.\nÖneri: tarihi olmayan görevleri sona sırala."
              : "Sentry TODO-WEB-3F: TypeError, cannot read 'dueDate'.\n\nStack trace summary:\n- sortByDueDate (src/lists/sort.ts:27)\n- TodoList (src/lists/TodoList.tsx:64)\n\nImpact: 412 users, 1,930 events, release 2.4.0.\nSuggestion: sort tasks without a due date last.",
            priority: tr ? "Acil" : "Urgent",
          },
          editable: ["title", "description", "priority"],
          result: JSON.stringify({
            id: "TODO-231",
            url: "https://linear.app/todo/issue/TODO-231/list-screen-crash",
          }),
        },
      },
      {
        subject: "sentry:TODO-API-1A",
        title: tr ? "Senkronizasyon zaman aşımına uğruyor" : "Sync requests time out",
        reason: tr
          ? "Orta etki: 38 kullanıcı, yalnızca yavaş bağlantıda."
          : "Medium impact: 38 users, only on slow connections.",
        body: tr
          ? "TimeoutError: POST /api/sync 10000 ms içinde yanıt vermedi\n  at SyncQueue.flush (src/sync/queue.ts:91:13)\n\nÖzet: 200'den fazla görevi olan listelerde tek istek çok büyüyor."
          : "TimeoutError: POST /api/sync did not answer within 10000 ms\n  at SyncQueue.flush (src/sync/queue.ts:91:13)\n\nSummary: on lists with more than 200 tasks the single request grows too large.",
        tone: "wait",
        links: [{ label: "TODO-API-1A", url: "https://sentry.io/organizations/todo/issues/4815/" }],
        minutesAgo: 2,
      },
      {
        subject: "sentry:TODO-WEB-41",
        title: tr ? "Bildirim izni reddedilince uyarı" : "Warning when notifications are denied",
        reason: tr
          ? "Düşük etki: 6 kullanıcı, uygulama çalışmaya devam ediyor."
          : "Low impact: 6 users, the app keeps working.",
        body: tr
          ? "NotAllowedError: Notification permission denied\n  at askPermission (src/reminders/permission.ts:14:9)\n\nÖzet: hata yakalanmıyor ama kullanıcıyı etkilemiyor."
          : "NotAllowedError: Notification permission denied\n  at askPermission (src/reminders/permission.ts:14:9)\n\nSummary: the error is not caught, but users are not affected.",
        tone: "info",
        links: [{ label: "TODO-WEB-41", url: "https://sentry.io/organizations/todo/issues/4819/" }],
        minutesAgo: 2,
      },
    ],
  };
}

export function sentryDemo(tr: boolean): Demo {
  return {
    apps: [SENTRY, LINEAR],
    automations: [overnightErrors(tr)],
    drafted: "overnight-errors",
  };
}
