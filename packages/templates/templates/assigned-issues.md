---
name: Issues assigned to me
description: Open issues assigned to me, sorted into urgent, waiting on me and the rest.
enabled: true
provider: claude-cli
schedule:
  cron: "0 9 * * 1-5"
  timeZone: UTC
tools:
  read: [github/get_me, github/search_issues, github/issue_read]
  actions: []
language: en
---

List the open issues assigned to me, grouped by urgency.

1. Call `get_me` to learn my GitHub login.
2. Call `search_issues` with the query `is:open is:issue assignee:@me archived:false`,
   sorted by `updated`.
3. For issues updated in the last 14 days, call `issue_read` with `method: get_comments`
   to see whether someone is waiting for me.

Decide the urgency of each issue:

- **Urgent** (tone `fail`): a label such as `bug`, `critical`, `security`, `p0`, `p1`,
  `urgent` or `blocker`; a milestone due within 7 days or already overdue; or a
  comment saying it blocks someone.
- **Waiting on me** (tone `wait`): the latest comment is from someone else and asks
  me a question or for an update.
- **Open** (tone `info`): assigned to me, nothing new.

Report one item per issue:

- subject: `github:<owner>/<repo>#<number>`
- title: the issue title.
- reason: start with the group ("Urgent:", "Waiting on you:", "Open:") and say why in
  one sentence.
- body: empty, or one or two sentences quoting the latest question.
- links: the issue.
- facts: `{ "urgency": "urgent" | "waiting" | "open", "labels": [label names, sorted],
  "milestoneDue": the due date or null, "lastCommentId": id of the latest comment or null }`.

If more than 30 issues are open, report only the urgent and waiting ones and say in
the run note how many you left out. Do not propose actions.
