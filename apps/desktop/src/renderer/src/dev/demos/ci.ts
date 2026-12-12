import { type Demo, type DemoAutomation, GITHUB } from "./types.js";

/** Every hour: open pull requests with failing CI or a merge conflict. */
export function prHealth(tr: boolean): DemoAutomation {
  return {
    id: "pr-health",
    name: tr ? "PR'larımda kırık CI ve çakışma" : "Broken CI and conflicts on my PRs",
    description: tr
      ? "Açık PR'larında kırık CI ya da çakışma olursa nedenini bulup haber verir."
      : "Tells you when one of your open pull requests has failing CI or a merge conflict, and why.",
    cron: "0 * * * *",
    reads: [
      ["github", "search_pull_requests"],
      ["github", "pull_request_read"],
      ["github", "get_job_logs"],
    ],
    asks: [],
    prompt: tr
      ? "Açtığım açık pull request'lere bak. CI'ı kırık olanlarda başarısız testi ve muhtemel nedeni söyle. Çakışması olanlarda hangi dosyada olduğunu söyle."
      : "Look at the open pull requests I authored. Where CI fails, name the failing test and the likely cause. Where there is a merge conflict, name the file.",
    items: [
      {
        subject: "github:todo-app/web#128",
        title: "#128 Add dark mode toggle",
        reason: tr
          ? "CI kırık: “persists the choice after reload” testi başarısız."
          : "CI is failing: the test “persists the choice after reload”.",
        body: tr
          ? "Başarısız test: ThemeToggle › persists the choice after reload\nBeklenen “dark”, gelen “light” (src/settings/ThemeToggle.test.tsx:38)\n\nMuhtemel neden: son commit temayı “todo.theme” anahtarıyla kaydediyor; test hâlâ “theme” anahtarını okuyor."
          : "Failing test: ThemeToggle › persists the choice after reload\nExpected “dark”, received “light” (src/settings/ThemeToggle.test.tsx:38)\n\nLikely cause: the last commit saves the theme under the key “todo.theme”; the test still reads “theme”.",
        tone: "fail",
        links: [
          { label: "PR #128", url: "https://github.com/todo-app/web/pull/128" },
          {
            label: tr ? "Başarısız iş" : "Failing job",
            url: "https://github.com/todo-app/web/actions/runs/7731/job/2",
          },
        ],
        minutesAgo: 1,
      },
      {
        subject: "github:todo-app/web#131",
        title: "#131 Sync todos across devices",
        reason: tr
          ? "Çakışma: src/store/todos.ts dosyasında, main ile."
          : "Merge conflict with main in src/store/todos.ts.",
        body: tr
          ? "main'e dün giren #126 (Rename Todo.done to Todo.completed) aynı satırlara dokunuyor: src/store/todos.ts, 48–61. satırlar.\n\nÖneri: main'i branch'e al ve “completed” adını koru."
          : "#126 (Rename Todo.done to Todo.completed), merged into main yesterday, touches the same lines: src/store/todos.ts, lines 48–61.\n\nSuggestion: merge main into the branch and keep the name “completed”.",
        tone: "wait",
        links: [{ label: "PR #131", url: "https://github.com/todo-app/web/pull/131" }],
        minutesAgo: 1,
      },
    ],
  };
}

export function ciDemo(tr: boolean): Demo {
  return { apps: [GITHUB], automations: [prHealth(tr)], drafted: "pr-health" };
}
