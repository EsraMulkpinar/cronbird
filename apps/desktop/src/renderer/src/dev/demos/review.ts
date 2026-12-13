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
        reason: "SQL injection · N+1 query · Hardcoded credentials · Missing error handling",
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

/** The main promo's flow: GitHub just connected (tools off), one sentence, one review. */
export function reviewDemo(tr: boolean): Demo {
  return {
    apps: [GITHUB_REVIEW],
    automations: [prReview(tr)],
    drafted: "pr-review",
    toolsOff: ["github"],
  };
}
