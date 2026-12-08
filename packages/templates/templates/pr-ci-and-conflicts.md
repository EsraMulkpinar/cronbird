---
name: Broken CI or merge conflicts on my pull requests
description: Open pull requests I wrote whose checks fail or that can no longer be merged cleanly.
enabled: true
provider: claude-cli
schedule:
  cron: "15 9-18 * * 1-5"
  timeZone: UTC
tools:
  read: [github/search_pull_requests, github/pull_request_read]
  actions: []
language: en
---

Find my open pull requests that are blocked by failing checks or merge conflicts.

1. Call `search_pull_requests` with the query `is:open is:pr author:@me archived:false`.
2. For each pull request, call `pull_request_read` with `method: get` to read its head
   commit sha and whether it can be merged, then with `method: get_check_runs` and
   `method: get_status` to read its checks.

A pull request needs me when:

- a check run on the head commit concluded `failure`, `timed_out` or `action_required`,
  or the combined status is `failure` or `error`; or
- it cannot be merged because of conflicts (`mergeable` is false or the mergeable
  state is `dirty`).

Checks that are still running are not failures. Skip draft pull requests unless their
checks fail.

Report one item per pull request that needs me:

- subject: `github:<owner>/<repo>#<number>`
- title: the pull request title.
- reason: what is wrong, e.g. "2 checks failing: test (ubuntu), lint" or
  "Merge conflict with main".
- body: for each failing check, its name and the first line of its summary.
- tone: `fail` for failing checks, `wait` for a conflict only.
- links: the pull request and the first failing check's details page.
- facts: `{ "headSha": the head commit sha, "failing": [names of failing checks, sorted],
  "conflict": true | false }`.

Do not propose actions.
