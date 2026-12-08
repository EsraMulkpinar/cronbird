---
name: Review comments waiting on my pull requests
description: Open pull requests I wrote where a reviewer is waiting for my answer.
enabled: true
provider: claude-cli
schedule:
  cron: "0 9-17/2 * * 1-5"
  timeZone: UTC
tools:
  read: [github/get_me, github/search_pull_requests, github/pull_request_read]
  actions: []
language: en
---

Find review comments on my open pull requests that are waiting for my answer.

1. Call `get_me` to learn my GitHub login.
2. Call `search_pull_requests` with the query `is:open is:pr author:@me archived:false`.
3. For each pull request, call `pull_request_read` with `method: get_review_comments`,
   and again with `method: get_reviews`.
4. A review thread is waiting on me when it is not resolved, not outdated, and its
   last comment was written by someone other than me. A review is waiting on me
   when its state is `CHANGES_REQUESTED` and I have not pushed a commit or replied
   since it was submitted.

Report one item per pull request that has at least one thread or review waiting on me:

- subject: `github:<owner>/<repo>#<number>`
- title: the pull request title.
- reason: who is waiting and how many threads, e.g. "2 unanswered review threads from alex".
- body: for each waiting thread, the file and line, the reviewer and the last comment,
  shortened to one or two sentences.
- tone: `wait`. Use `fail` when a review requests changes.
- links: the pull request, and the first waiting thread if it has its own URL.
- facts: `{ "threads": [ids of the waiting threads, sorted], "lastCommentIds": [id of
  the last comment in each waiting thread, sorted], "changesRequested": [ids of
  reviews requesting changes, sorted] }`. Never put times, titles or wording in facts.

Skip draft pull requests. Do not propose actions: answering a review is something I
do myself in the pull request.
