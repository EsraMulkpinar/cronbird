import { describe, expect, it } from "vitest";
import type { AutomationInput } from "../../shared/api.js";
import {
  actionEffect,
  actionLink,
  actionTarget,
  automationDiff,
  cleanTitle,
  dateTime,
  dayTitle,
  detectPreset,
  fieldLabel,
  humanizeToolName,
  isDraftTool,
  plainErrorKey,
  presetCron,
  resultLink,
  scheduleText,
  slugFromName,
  toolLabel,
  trDative,
  trLocative,
} from "./format.js";
import { translator } from "./i18n.js";

describe("slugFromName", () => {
  it("falls back to a readable id when the name has no Latin letters", () => {
    expect(slugFromName("Почта")).toBe("integration");
    expect(slugFromName("メール", "automation")).toBe("automation");
    expect(slugFromName("   ")).toBe("");
    expect(slugFromName("Почта 2")).toBe("2");
  });

  it("turns Turkish letters into plain ASCII", () => {
    expect(slugFromName("Sohbet Çatı")).toBe("sohbet-cati");
    expect(slugFromName("İŞ Ağı Güncelleme Öğün")).toBe("is-agi-guncelleme-ogun");
    expect(slugFromName("ışığı")).toBe("isigi");
  });

  it("strips other accents and punctuation", () => {
    expect(slugFromName("Café Crème — Notes!")).toBe("cafe-creme-notes");
    expect(slugFromName("  GitHub (work)  ")).toBe("github-work");
    expect(slugFromName("Straße")).toBe("strasse");
  });

  it("keeps the result a valid id length without a trailing dash", () => {
    const slug = slugFromName(`${"a".repeat(62)} b`);
    expect(slug.length).toBeLessThanOrEqual(63);
    expect(slug.endsWith("-")).toBe(false);
  });
});

describe("schedule presets", () => {
  const en = translator("en");

  it("reads hour windows as a preset and writes them back unchanged", () => {
    for (const cron of [
      "0 9-17/2 * * 1-5",
      "0 9-18 * * 1-5",
      "15 9-18 * * 1-5",
      "0 8-20/3 * * *",
      "0 22,0,2,4,6 * * *",
      "30 23,0,1 * * 1-5",
    ]) {
      const parts = detectPreset(cron);
      expect(parts.preset).toBe("hours");
      expect(presetCron(parts, "")).toBe(cron);
    }
  });

  it("describes hour windows in words", () => {
    expect(scheduleText("0 9-17/2 * * 1-5", en)).toBe("Every 2 hours, 09:00–17:00, weekdays");
    // The window ends at the last run, not at the end of the range.
    expect(scheduleText("0 9-18/2 * * 1-5", en)).toBe("Every 2 hours, 09:00–17:00, weekdays");
    expect(scheduleText("15 9-18 * * 1-5", en)).toBe("Every hour, 09:15–18:15, weekdays");
    expect(scheduleText("0 8-20/3 * * *", en)).toBe("Every 3 hours, 08:00–20:00, every day");
  });

  it("supports a window that runs past midnight", () => {
    const parts = {
      preset: "hours",
      time: "22:00",
      every: 2,
      until: "06:00",
      days: "*",
      weekdays: [],
    } as const;
    expect(presetCron(parts, "")).toBe("0 22,0,2,4,6 * * *");
    expect(presetCron({ ...parts, every: 3 }, "")).toBe("0 22,1,4 * * *");
    expect(scheduleText("0 22,0,2,4,6 * * *", en)).toBe("Every 2 hours, 22:00–06:00, every day");
    // An uneven list is not a window.
    expect(detectPreset("0 22,0,3 * * *").preset).toBe("custom");
  });

  it("reads and writes chosen days", () => {
    expect(detectPreset("30 9 * * 1,3,5")).toMatchObject({
      preset: "days",
      time: "09:30",
      weekdays: [1, 3, 5],
    });
    expect(detectPreset("0 9 * * 0,6").weekdays).toEqual([0, 6]);
    const parts = detectPreset("30 9 * * 1,3,5");
    expect(presetCron(parts, "")).toBe("30 9 * * 1,3,5");
    expect(presetCron({ ...parts, weekdays: [1, 2, 3, 4, 5] }, "")).toBe("30 9 * * 1-5");
    expect(presetCron({ ...parts, weekdays: [] }, "")).toBe("30 9 * * *");
    expect(scheduleText("30 9 * * 1,3,5", en)).toBe("Mon, Wed, Fri at 09:30");
    expect(scheduleText("0 17 * * 5", en)).toBe("Every Friday at 17:00");
    expect(scheduleText("0 17 * * 5", translator("tr"))).toBe("Her Cuma 17:00");
    expect(scheduleText("0 10 * * 0,6", en)).toBe("Sat, Sun at 10:00");
  });

  it("keeps the simple presets", () => {
    expect(detectPreset("30 8 * * 1-5")).toMatchObject({ preset: "weekdays", time: "08:30" });
    expect(detectPreset("0 7 * * *")).toMatchObject({ preset: "daily", time: "07:00" });
    expect(detectPreset("0 * * * 1-5").preset).toBe("hourly");
    expect(detectPreset("0 9 1 * *").preset).toBe("custom");
    expect(scheduleText("0 9 1 * *", en)).toBe("Monthly on day 1 at 09:00");
  });

  it("puts every schedule in words, never the cron expression", () => {
    const tr = translator("tr");
    expect(scheduleText("0 10 13 12 *", tr)).toBe("13 Aralık 10:00 (bir kez)");
    expect(scheduleText("0 10 13 12 *", en)).toBe("December 13 at 10:00 (once)");
    expect(scheduleText("0 9 * * 1-5", tr)).toBe("Hafta içi her gün 09:00");
    expect(scheduleText("0 9 * * 1-5", en)).toBe("Weekdays at 09:00");
    expect(scheduleText("0 * * * *", tr)).toBe("Her saat");
    expect(scheduleText("0 * * * *", en)).toBe("Every hour");
    expect(scheduleText("0 9,14 * * 1-5", tr)).toBe("Hafta içi her gün 09:00 ve 14:00");
    expect(scheduleText("0 9,14 * * 1-5", en)).toBe("Weekdays at 09:00 and 14:00");
    expect(scheduleText("0 9 1 * *", tr)).toBe("Her ayın 1. günü 09:00");
    expect(scheduleText("*/30 * * * *", tr)).toBe("30 dakikada bir");
    expect(scheduleText("0 9 1 * 1", tr)).toBe("Özel zamanlama");
    expect(scheduleText("0 9 1 * 1", en)).toBe("Custom schedule");
    expect(scheduleText("nonsense", en)).toBe("Custom schedule");
  });
});

describe("humanizeToolName", () => {
  it("turns tool names into plain words", () => {
    expect(humanizeToolName("read_thread")).toBe("Read thread");
    expect(humanizeToolName("listPullRequests")).toBe("List pull requests");
    expect(humanizeToolName("get-file.contents")).toBe("Get file contents");
  });

  it("keeps a name with no words as it is", () => {
    expect(humanizeToolName("__")).toBe("__");
  });
});

describe("errorFix", () => {
  it("names the screen that fixes a run error", async () => {
    const { errorFix } = await import("./format.js");
    expect(errorFix("claude-cli: Claude Code is not signed in. Run `claude` once.").kind).toBe(
      "settings",
    );
    expect(errorFix("Tools are not ready: chat/read_thread (needs-review)")).toEqual({
      kind: "integration",
      id: "chat",
    });
    expect(errorFix("could not connect: ECONNREFUSED").kind).toBe("integrations");
    expect(errorFix("The automation has no read tools.").kind).toBe("edit");
    expect(errorFix("API Error: 529 overloaded_error").kind).toBe("retry");
  });
});

describe("automationDiff", () => {
  const base: AutomationInput = {
    name: "PR checks",
    description: "",
    enabled: true,
    provider: "claude-cli",
    model: "",
    schedule: { cron: "0 9 * * *", timeZone: "Europe/Istanbul", catchUpMinutes: 60 },
    readTools: [{ integrationId: "github", tool: "search_pull_requests" }],
    actionTools: [],
    limits: { timeoutSeconds: 600, maxBudgetUsd: 1, maxItems: 50, maxToolCalls: 60 },
    language: "tr",
    prompt: "Check.",
  };

  it("says what changes in Turkish", () => {
    const after = { ...base, schedule: { ...base.schedule, cron: "0 10 * * 1" } };
    expect(automationDiff(base, after, translator("tr"))).toEqual([
      { label: "Saat", from: "09:00", to: "10:00" },
      { label: "Günler", from: "her gün", to: "pazartesi" },
    ]);
  });

  it("falls back to the whole schedule and lists tool and state changes", () => {
    const after = {
      ...base,
      enabled: false,
      readTools: [],
      schedule: { ...base.schedule, cron: "*/5 * * * *" },
    };
    expect(automationDiff(base, after, translator("en"))).toEqual([
      { label: "Schedule", from: "Every day at 09:00", to: "Every 5 minutes" },
      { label: "Read tools", from: "search_pull_requests", to: "–" },
      { label: "State", from: "on", to: "off" },
    ]);
  });
});

describe("trDative", () => {
  it("adds the Turkish dative ending", () => {
    expect(["GitHub", "Linear", "Notion", "Sentry", "Vercel"].map(trDative)).toEqual([
      "GitHub'a",
      "Linear'a",
      "Notion'a",
      "Sentry'ye",
      "Vercel'e",
    ]);
  });
});

describe("plainErrorKey", () => {
  it("names the known kinds of provider errors in one plain sentence", () => {
    expect(plainErrorKey("claude exited with code 1: usage limit reached")).toBe(
      "error.plain.limit",
    );
    expect(plainErrorKey("codex exited with code 2: not logged in.")).toBe("error.plain.signedOut");
    expect(plainErrorKey("Could not start claude: spawn claude ENOENT")).toBe(
      "error.plain.notFound",
    );
    expect(plainErrorKey("request failed: getaddrinfo ENOTFOUND api.example.com")).toBe(
      "error.plain.network",
    );
    expect(plainErrorKey("The run hit its time limit.")).toBe("error.plain.timeout");
    expect(plainErrorKey("The automation has no read tools.")).toBeNull();
  });
});

describe("fieldLabel", () => {
  it("names common fields in the UI language and makes others readable", () => {
    expect(fieldLabel("body", translator("tr"))).toBe("Metin");
    expect(fieldLabel("body", translator("en"))).toBe("Body");
    expect(fieldLabel("issue_number", translator("en"))).toBe("Issue number");
  });
});

describe("dateTime", () => {
  it("uses 24-hour times in every language, like the schedule pickers", () => {
    const iso = "2026-12-18T17:00:00Z";
    expect(dateTime(iso, "en", "Europe/London")).toMatch(/17:00/);
    expect(dateTime(iso, "en", "Europe/London")).not.toMatch(/PM/);
    expect(dateTime(iso, "tr", "Europe/Istanbul")).toMatch(/20:00/);
  });
});

describe("resultLink", () => {
  it("finds the first link on an allowed host in a tool's answer", () => {
    const answer = JSON.stringify({
      pages: [{ id: "1", url: "https://www.notion.so/What-is-Claude-Duet-2c1b0a99" }],
      icon: "https://cdn.example.com/x.png",
    });
    expect(resultLink(answer, ["notion.so", "notion.site"])).toBe(
      "https://www.notion.so/What-is-Claude-Duet-2c1b0a99",
    );
    expect(resultLink("Created: https://github.com/a/b/pull/1#c2.", ["github.com"])).toBe(
      "https://github.com/a/b/pull/1#c2",
    );
  });

  it("ignores other hosts, look-alikes and sign-in parts", () => {
    expect(resultLink("https://evil.example/notion.so", ["notion.so"])).toBeNull();
    expect(resultLink("https://notion.so.evil.example/x", ["notion.so"])).toBeNull();
    expect(resultLink("https://user:pw@notion.so/x", ["notion.so"])).toBeNull();
    expect(resultLink("javascript:alert(1)", ["notion.so"])).toBeNull();
    expect(resultLink("Comment posted.", ["github.com"])).toBeNull();
  });
});

describe("what approving does", () => {
  it("names the effect and never calls a change a message", () => {
    expect(actionEffect("create_issue_comment")).toBe("send");
    expect(actionEffect("slack_send_message")).toBe("send");
    expect(actionEffect("create_draft")).toBe("draft");
    expect(actionEffect("delete_comment")).toBe("apply");
    expect(actionEffect("add_labels")).toBe("apply");
  });

  it("names a review by its verdict, and only when it is really sent", () => {
    const tool = "pull_request_review_write";
    expect(actionEffect(tool, { method: "create", event: "COMMENT" })).toBe("review");
    expect(actionEffect(tool, { method: "submit_pending", event: "COMMENT" })).toBe("review");
    expect(actionEffect(tool, { method: "create", event: "APPROVE" })).toBe("approvePr");
    expect(actionEffect(tool, { method: "create", event: "REQUEST_CHANGES" })).toBe(
      "requestChanges",
    );
    // Without a verdict it stays pending; deleting one sends nothing.
    expect(actionEffect(tool, { method: "create" })).toBe("apply");
    expect(actionEffect(tool, { method: "delete_pending", event: "COMMENT" })).toBe("apply");
    expect(actionEffect("add_comment_to_pending_review")).toBe("apply");
    expect(actionEffect("create_pull_request_review", { event: "APPROVE" })).toBe("approvePr");
  });

  it("says where it goes, showing an id as it is", () => {
    expect(actionTarget({ owner: "acme", repo: "web", issue_number: 3 })).toBe("acme/web #3");
    expect(actionTarget({ to: ["a@example.com", "b@example.com"] })).toBe(
      "a@example.com, b@example.com",
    );
    expect(actionTarget({ channel: "C024", text: "hi" })).toBe("C024");
    expect(actionTarget({ text: "hi" })).toBeNull();
  });
});

describe("dayTitle", () => {
  it("names today and yesterday, else the date", () => {
    const now = new Date(2026, 11, 14, 0, 30).getTime();
    expect(dayTitle(new Date(2026, 11, 14, 0, 5).toISOString(), "en", now)).toBe("Today");
    expect(dayTitle(new Date(2026, 11, 13, 23, 50).toISOString(), "tr", now)).toBe("Dün");
    expect(dayTitle(new Date(2026, 11, 11, 9).toISOString(), "en", now)).toMatch(/Friday/);
  });
});

describe("actionLink", () => {
  const gh = ["github.com"];
  it("prefers a page over an API address in the answer", () => {
    const result = JSON.stringify({
      url: "https://api.github.com/repos/acme/web/issues/comments/9",
      html_url: "https://github.com/acme/web/pull/7#issuecomment-9",
    });
    expect(actionLink(result, {}, gh)).toBe("https://github.com/acme/web/pull/7#issuecomment-9");
  });

  it("falls back to the GitHub pull request or issue in the arguments", () => {
    const args = { owner: "acme", repo: "web", pullNumber: 7 };
    expect(actionLink("pull request review submitted successfully", args, gh)).toBe(
      "https://github.com/acme/web/pull/7",
    );
    expect(actionLink(undefined, { owner: "acme", repo: "web", issue_number: "3" }, gh)).toBe(
      "https://github.com/acme/web/issues/3",
    );
    expect(
      actionLink(
        JSON.stringify({ url: "https://api.github.com/repos/acme/web/issues/3" }),
        { owner: "acme", repo: "web", issue_number: 3 },
        gh,
      ),
    ).toBe("https://github.com/acme/web/issues/3");
  });

  it("builds nothing for other apps or odd arguments", () => {
    expect(
      actionLink("ok", { owner: "acme", repo: "web", pullNumber: 7 }, ["linear.app"]),
    ).toBeNull();
    expect(actionLink("ok", { owner: "../x", repo: "web" }, gh)).toBeNull();
  });
});

describe("trLocative", () => {
  it("adds the Turkish locative ending", () => {
    expect(trLocative("Notion")).toBe("Notion'da");
    expect(trLocative("GitHub")).toBe("GitHub'da");
    expect(trLocative("Sentry")).toBe("Sentry'de");
    expect(trLocative("Slack")).toBe("Slack'te");
    expect(trLocative("Stripe")).toBe("Stripe'ta");
    expect(trLocative("Google Drive")).toBe("Google Drive'da");
  });
});

describe("humanizeToolName in Turkish", () => {
  it("reads known names in Turkish word order", () => {
    expect(humanizeToolName("create_draft", "tr")).toBe("Taslak oluştur");
    expect(humanizeToolName("create_issue", "tr")).toBe("Issue oluştur");
    expect(humanizeToolName("add_issue_comment", "tr")).toBe("Issue yorumu ekle");
    expect(humanizeToolName("search_threads", "tr")).toBe("İleti dizileri ara");
    expect(humanizeToolName("listPullRequests", "tr")).toBe("PR'lar listele");
    expect(humanizeToolName("reply", "tr")).toBe("Yanıtla");
    expect(humanizeToolName("pull_request_read", "tr")).toBe("PR oku");
    expect(humanizeToolName("pull_request_review_write", "tr")).toBe("PR incelemesi yaz");
    expect(humanizeToolName("add_comment_to_pending_review", "tr")).toBe("Yorum ekle");
    expect(humanizeToolName("get_file_contents", "tr")).toBe("Dosya içeriği getir");
    expect(humanizeToolName("get_me", "tr")).toBe("Profil getir");
  });

  it("keeps the tool's own name rather than English words", () => {
    expect(humanizeToolName("create_widget", "tr")).toBe("create_widget");
  });
});

describe("isDraftTool", () => {
  it("knows draft tools by name, in any naming style", () => {
    for (const name of ["create_draft", "drafts.create", "save-draft", "createDraft", "draft"]) {
      expect(isDraftTool(name)).toBe(true);
    }
    for (const name of ["reply", "send_message", "draftsman", "redraft_plan"]) {
      expect(isDraftTool(name)).toBe(false);
    }
  });
});

describe("toolLabel", () => {
  it("drops the app's own prefix from a tool name", () => {
    expect(toolLabel("notion", "notion-create-pages")).toBe("Create pages");
    expect(toolLabel("github", "add_issue_comment")).toBe("Add issue comment");
    expect(toolLabel("github", "github")).toBe("Github");
  });
});

describe("cleanTitle", () => {
  it("drops a tracker id at the front", () => {
    expect(cleanTitle("124gz7ruc8a [Web] QA test")).toBe("[Web] QA test");
  });
  it("keeps ordinary titles", () => {
    expect(cleanTitle("#482 Fix login")).toBe("#482 Fix login");
    expect(cleanTitle("Deployment failed")).toBe("Deployment failed");
    expect(cleanTitle("abcdefghij words")).toBe("abcdefghij words");
  });
});
