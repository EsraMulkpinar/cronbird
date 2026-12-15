import type { Demo, DemoApp, DemoAutomation } from "./types.js";

/** GitHub as its server lists it for a review: reads, and two change tools. */
const GITHUB_REVIEW: DemoApp = {
  id: "github",
  name: "GitHub",
  url: "https://api.githubcopilot.com/mcp/",
  hosts: ["github.com"],
  tools: [
    ["search_pull_requests", "Search pull requests by repository, author or state.", "read"],
    ["get_me", "Get the signed-in user.", "read"],
    ["pull_request_read", "Get a pull request with its diff, files and checks.", "read"],
    ["get_file_contents", "Get the contents of a file in a repository.", "read"],
    ["pull_request_review_write", "Create, submit or delete a pull request review.", "write"],
    ["add_comment_to_pending_review", "Add a line comment to your pending review.", "write"],
  ],
};

const REVIEW_BODY = [
  "Thanks for the endpoint! A few issues need fixing before merge:",
  "- SQL injection: queries concatenate req.query/req.body values; use parameterized placeholders (?).",
  "- N+1 query: each todo triggers a separate users lookup; use a JOIN instead.",
  "- Hardcoded credentials: the DB root password is committed; load it from environment variables.",
  "- Missing error handling: err is ignored in every callback, and an empty todo list never sends a response.",
].join("\n");

/** Every morning at 9: review the open pull requests of one named repository. */
export function prReview(tr: boolean): DemoAutomation {
  return {
    id: "pr-review",
    name: tr ? "acme/todo-api kod incelemesi" : "Code review for acme/todo-api",
    description: tr
      ? "acme/todo-api'deki açık pull request'leri inceler, sorunlu kod bulursa onayına sunulacak review yorumu taslağı hazırlar."
      : "Reviews the open pull requests in acme/todo-api and drafts a review comment for your approval when the code has problems.",
    cron: "0 9 * * *",
    reads: [
      ["github", "search_pull_requests"],
      ["github", "get_me"],
      ["github", "pull_request_read"],
      ["github", "get_file_contents"],
    ],
    asks: [
      ["github", "pull_request_review_write"],
      ["github", "add_comment_to_pending_review"],
    ],
    prompt: tr
      ? "acme/todo-api'deki açık pull request'leri incele. Sorunlu kod bulursan kısa bir review yorumu taslağı hazırla ve onaya sun.\n\nYalnızca acme/todo-api içinde çalış: her aramayı repo:acme/todo-api ile buraya sınırla, başka depo ya da projelere bakma ve onlarda değişiklik önerme."
      : "Review the open pull requests in acme/todo-api. When the code has problems, draft a short review comment and propose it for approval.\n\nWork only in acme/todo-api: limit every search to it (repo:acme/todo-api), and never look at or propose changes in any other repository or project.",
    items: [
      {
        subject: "github:acme/todo-api#5",
        title: "#5 Add todo API endpoint",
        reason: tr
          ? "4 sorun var: SQL injection, gereksiz sorgular, kodda şifre, hata yönetimi yok."
          : "4 problems: SQL injection, extra queries, a password in code, no error handling.",
        body: "",
        tone: "wait",
        links: [{ label: "PR #5", url: "https://github.com/acme/todo-api/pull/5" }],
        minutesAgo: 3,
        action: {
          label: "Review: Add todo API endpoint",
          tool: ["github", "pull_request_review_write"],
          args: {
            owner: "acme",
            repo: "todo-api",
            pullNumber: 5,
            method: "create",
            event: "COMMENT",
            body: REVIEW_BODY,
          },
          editable: ["body"],
          result: JSON.stringify({
            id: 2481993201,
            html_url: "https://github.com/acme/todo-api/pull/5#pullrequestreview-2481993201",
          }),
        },
      },
    ],
  };
}

/** Two more reviewed pull requests, so the overview's inbox is a list. */
function morePullRequests(tr: boolean): DemoAutomation["items"] {
  return [
    {
      subject: "github:acme/todo-api#8",
      title: "#8 Cache the todo list for a minute",
      reason: tr
        ? "Bir todo silinince önbellek temizlenmiyor; eski liste görünmeye devam eder."
        : "The cache is not cleared when a todo is deleted, so the old list stays visible.",
      body: "",
      tone: "wait",
      links: [{ label: "PR #8", url: "https://github.com/acme/todo-api/pull/8" }],
      minutesAgo: 3,
      action: {
        label: "Review: Cache the todo list",
        tool: ["github", "pull_request_review_write"],
        args: {
          owner: "acme",
          repo: "todo-api",
          pullNumber: 8,
          method: "create",
          event: "COMMENT",
          body: "Nice speedup. One thing before merge: deleteTodo does not clear the cached list, so a deleted todo stays visible for up to a minute. Clearing the key there, as createTodo already does, fixes it.",
        },
        editable: ["body"],
        result: JSON.stringify({
          id: 2481993202,
          html_url: "https://github.com/acme/todo-api/pull/8#pullrequestreview-2481993202",
        }),
      },
    },
    {
      subject: "github:acme/todo-api#11",
      title: "#11 Validate todo titles",
      reason: tr
        ? "Sorun bulunmadı. Testler geçiyor, birleştirilebilir."
        : "No problems found. Tests pass, ready to merge.",
      body: tr
        ? "Boş ve çok uzun başlıklar reddediliyor, ikisi için de test var."
        : "Empty and very long titles are rejected, and both cases have a test.",
      tone: "info",
      links: [{ label: "PR #11", url: "https://github.com/acme/todo-api/pull/11" }],
      minutesAgo: 3,
    },
  ];
}

/** The main promo's flow: GitHub just connected (tools off), one sentence, one review. */
export function reviewDemo(tr: boolean): Demo {
  return {
    apps: [GITHUB_REVIEW],
    automations: [prReview(tr)],
    drafted: "pr-review",
    toolsOff: ["github"],
    connectFirst: ["github"],
  };
}

/** Two more schedules next to the review, for the overview video's automations list. */
function moreSchedules(tr: boolean): DemoAutomation[] {
  return [
    {
      id: "weekly-prs",
      name: tr ? "Haftalık PR özeti" : "Weekly pull request summary",
      description: tr
        ? "acme/todo-api'de bu hafta birleşen ve bekleyen PR'ları özetler."
        : "Summarizes the pull requests merged and waiting in acme/todo-api this week.",
      cron: "0 17 * * 5",
      reads: [["github", "search_pull_requests"]],
      asks: [],
      prompt: tr
        ? "acme/todo-api'de bu hafta birleşen ve bekleyen PR'ları özetle."
        : "Summarize the pull requests merged and waiting in acme/todo-api this week.",
      items: [],
    },
    {
      id: "release-notes",
      name: tr ? "Sürüm notları taslağı" : "Release notes draft",
      description: tr
        ? "Sürümden önce bir kez, birleşen PR'lardan sürüm notları taslağı hazırlar."
        : "Once, before the release, drafts release notes from the merged pull requests.",
      cron: "0 10 20 12 *",
      reads: [["github", "pull_request_read"]],
      asks: [],
      prompt: tr
        ? "acme/todo-api'de birleşen PR'lardan sürüm notları taslağı hazırla."
        : "Draft release notes from the merged pull requests in acme/todo-api.",
      items: [],
    },
  ];
}

/** `?demo=overview`: a connected GitHub, three reviewed pull requests, and two more schedules. */
export function overviewDemo(tr: boolean): Demo {
  const review = prReview(tr);
  return {
    apps: [GITHUB_REVIEW],
    automations: [
      { ...review, items: [...review.items, ...morePullRequests(tr)] },
      ...moreSchedules(tr),
    ],
    drafted: review.id,
  };
}
