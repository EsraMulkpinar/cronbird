# UX review: a first-time user's journey

Reviewed on 12 December 2026 in the Turkish UI (then English and dark mode), in the
browser preview with the sample data (`pnpm dev:web`, also with `?heavy`), and by
reading the real flows in code. The journey: first run, pick an AI, ask the Assistant
for an automation, connect an app, allow tools, test run, inbox, approve a draft,
runs, change a schedule, settings.

Status: **Fixed**, **Partly**, or **Open**. "Before" screenshots are in
`docs/images/ux-review/`.

## P1: blocks or confuses

1. **One thing had three names.** The sidebar said "Entegrasyonlar", buttons said
   "Araç bağla", the catalog said "Tüm araçlar", and inside GitHub "araç" meant a
   single permission ("14 araç"). English mixed "integration" and "tool" the same
   way. **Fixed:** a connected service is an app ("Uygulama") everywhere; "tool"
   ("araç") is only a single thing an app can do.
   `docs/images/ux-review/before-apps-list.png`
2. **Three ways to create an automation on one screen.** Automations had a chat box,
   a "New automation" button and the Assistant tab one row above, plus a line about
   the "AI provider". **Fixed:** the chat lives only in the Assistant; Automations
   keeps one button. `docs/images/ux-review/before-automations.png`
3. **A test run ended in a dead end.** After "Save and try now" the user landed on a
   run page with a status chip and no word on what a test is or where to go next.
   **Fixed:** the page says it was a test, that nothing was sent or added to the
   inbox, and offers "Open automation".
   `docs/images/ux-review/before-trial-run.png`
4. **Approving a draft ended in a dead end.** After "Sent." the only way on was the
   small back arrow. **Fixed:** sent, dismissed and "source changed" outcomes carry a
   "Back to inbox" button. `docs/images/ux-review/before-approval-sent.png`
5. **The Assistant opened without saying what it is.** Example chips floated at the
   top of an empty page; the only sentence was about the "AI provider". **Fixed:** a
   heading ("What should I do?") and one line: nothing happens until you click. The
   provider line is gone. `docs/images/ux-review/before-assistant-empty.png`
6. **The permission step spoke in tool ids.** "Şu okuma araçlarını kullanacak:
   `list_items` `get_item`" and a button "Bu okuma araçlarını aç ve oluştur".
   **Fixed:** "You will let it read:" with readable names (made from the tool's own
   name, never the server's title) and "Allow and create". What the click turns on
   is unchanged. `docs/images/ux-review/before-assistant-card-tools.png`
7. **Settings was one long page of seven sections.** **Fixed:** time zone moved into
   General; "Which AI" sits with the AI list; the OpenAI key field waits under "Add
   another AI" while another AI is ready; undo reminders and the setup guide are
   under "Advanced". `docs/images/ux-review/before-settings.png`

## P2: friction

8. **Same thing, different words between screens.** **Fixed** in Turkish and English:
   - Inbox: "Gelen kutusuna git" next to a tab called "Bekleyenler".
   - Test run: "Test et", "Deneme çalıştırması", "Deneme çalışması", "Şimdi dene".
     Now "Şimdi dene" on buttons and "Deneme" as the label ("Try it now", "Test run").
   - Drafts: "Önerilen değişiklik", "Önerir", "Önce sorar", "taslak". Now the screen
     is "Review the draft" and the mode is always "Asks first".
9. **"0 items found" under a successful run** read like a failure. **Fixed:** "Nothing
   new was found."
10. **The card for a missing app said "saved off until it has a read tool".**
    **Fixed:** "until it has an app to read"; "Turn on tools" became "Show what it
    needs", since that click only lists them.
11. **Raw provider errors** ("claude exited with code 1: usage limit reached") show in
    the inbox banner, the automation page and its history row at once. **Fixed:**
    known errors (not installed, not signed in, usage limit or busy, no network, too
    slow) read as one plain sentence everywhere; the provider's own text is only under
    "Details" on the automation and run pages. Unknown errors show as before.
12. **Tool ids on the automation page** (`github/add_labels` changed). **Fixed:** the
    readable name made from the tool's own name ("Add labels"); the id is in the
    tooltip.
13. **"Try it now" is under the "⋯" menu** once an automation has run, while the
    wizard and the Assistant promote it. **Fixed:** a visible secondary button next
    to "Run now"; before the first run the page body offers it as the one primary
    step.
14. **No AI found on first run** says "Claude Code ya da Codex CLI bulunamadı" with no
    way forward except an OpenAI key. **Fixed:** the sentence is plainer ("Neither
    Claude nor Codex is installed on this computer yet") and a link opens the install
    steps in `docs/providers.md` in the browser.
15. **Dropped drafts warning** on a successful run lists ids and a long sentence.
    **Partly:** the sentence is shorter and says "drafts"; the id lines are still
    always visible (kept on purpose: they are a safety signal).

## P3: polish

16. Provider names are product names ("Claude Code CLI"). "Claude" would do.
    **Fixed:** "Claude", "Codex" and "OpenAI" in labels.
17. The time field shows AM/PM in a Turkish UI on some systems (it follows the OS,
    not the app language). **Fixed:** the time is a 24-hour "HH:MM" list in quarter
    hours (a time from a file that is off the quarter hours stays selectable).
18. "Sonra geri alınacaklar" (undo reminders) is a power-user feature that also puts
    a banner in the inbox. Now under Advanced in Settings; the banner stays. **Partly.**
19. The custom app form ("Nerede çalışıyor", "Komuttan sonrası") is technical by
    nature. It is now labelled as the path for an app that is not listed. **Partly.**
20. The browser preview shows template names in English in a Turkish UI, also as the
    Assistant's example chips. **Fixed:** the preview's templates follow the language
    like the app's, and the Assistant fetches them again when the language changes.
21. Approval field labels come from the tool ("Body"). **Fixed:** common fields are
    named in the UI language ("body" is "Metin" in Turkish); others are made readable
    ("issue_number" is "Issue number"). The exact values sent are unchanged.

## English and dark mode

The same wording changes are in English ("Apps", "Connect an app", "Try it now",
"Review the draft", "Back to inbox"). No contrast or layout problems were found in
dark mode on the changed screens.

## Not changed

Safety behaviour is as it was: runs use read tools only, a write happens only after
approval with the source checked again, an unknown outcome is never retried, new and
changed tools start Off, and the Assistant can neither turn tools on nor act without
a click.
