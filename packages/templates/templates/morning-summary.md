---
name: Morning summary
description: One item each working morning that sums up what needs my attention today.
enabled: true
provider: claude-cli
schedule:
  cron: "30 8 * * 1-5"
  timeZone: UTC
  catchUpMinutes: 240
tools:
  read:
    - github/list_notifications
    - github/search_pull_requests
    - github/search_issues
    - slack/slack_search_public_and_private
  actions: []
limits:
  maxItems: 1
language: en
---

Write one short summary of what needs my attention today. Use whichever of the tools
above you have; if a source fails, skip it and say so in the summary.

Look at:

- Unread GitHub notifications (`list_notifications`).
- Pull requests waiting for my review (`search_pull_requests` with
  `is:open is:pr review-requested:@me archived:false`).
- My own open pull requests with changes requested or failing checks
  (`search_pull_requests` with `is:open is:pr author:@me archived:false`).
- Issues assigned to me that changed since yesterday (`search_issues` with
  `is:open assignee:@me updated:>=<yesterday's date>`).
- Chat messages since yesterday that mention me (`slack_search_public_and_private`).

Report exactly one item:

- subject: `summary:<today's date in my time zone, YYYY-MM-DD>`
- title: "Today: " followed by the three most important things, very short.
- reason: one sentence with the counts, e.g. "3 reviews requested, 1 failing pull
  request, 4 unanswered mentions".
- body: a plain-text list grouped under "Review", "My pull requests", "Issues" and
  "Chat", most urgent first, one line per thing with its repository or channel.
  At most 25 lines. Leave out empty groups.
- tone: `info`, or `fail` if something of mine is broken.
- links: up to five of the most important things.
- facts: `{ "date": "<YYYY-MM-DD>", "counts": { "reviews": n, "myPullRequests": n,
  "issues": n, "mentions": n } }`.

Do not propose actions.
