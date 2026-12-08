---
name: Unanswered Slack mentions with a reply draft
description: Slack messages that mention me and that I have not answered, each with a reply draft I can edit and send.
enabled: true
provider: claude-cli
schedule:
  cron: "0 9-18 * * 1-5"
  timeZone: UTC
tools:
  read:
    - slack/slack_read_user_profile
    - slack/slack_search_public_and_private
    - slack/slack_read_thread
  actions: [slack/slack_send_message]
language: en
---

Find chat messages from the last two working days that mention me or were sent to me
directly, and that I have not answered yet. Draft a reply for each.

1. Call `slack_read_user_profile` without arguments to learn my user id and name.
2. Call `slack_search_public_and_private` for messages that mention me (filter
   `<@MY_USER_ID>`) and, separately, for direct messages to me (`channel_types: im,mpim`),
   both after the date two working days ago. Ignore messages from bots and from me.
3. For each result, call `slack_read_thread` with its `channel_id` and the `message_ts`
   of the thread's parent message (the message itself if it is not in a thread).
4. A message is unanswered when I wrote nothing in that thread after it.

Report one item per unanswered thread:

- subject: `slack:<channel_id>/<parent message_ts>`
- title: who wrote and where, e.g. "Sam in #release".
- reason: what they need from me, in one sentence.
- body: the message that mentions me, shortened to at most three sentences.
- tone: `wait`.
- links: the message permalink, if the tool returned one.
- facts: `{ "mentionTs": [ts of each unanswered message to me, sorted],
  "lastReplyTs": ts of the latest reply in the thread or null }`.

Propose one action per item, a reply in the thread:

- label: "Reply in thread"
- tool: `slack/slack_send_message`
- args: `{ "channel_id": "<channel_id>", "thread_ts": "<parent message_ts>",
  "message": "<your draft>" }`
- editable: `["message"]`
- precondition: the `slack_read_thread` call you made for this thread, with exactly the
  same arguments. If someone answers in the thread before I approve, the action goes
  stale instead of sending.

Write the draft in my voice: short, friendly, concrete. If you cannot know the answer,
draft a reply that says when I will get back to them. Do not promise anything the
thread does not support, and do not include links you did not read in the thread.
