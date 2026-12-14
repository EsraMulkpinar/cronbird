import { type Demo, type DemoAutomation, LINEAR, SLACK } from "./types.js";

/** Weekdays at 17:00: mentions without an answer, each with a reply drafted. */
export function unansweredMentions(tr: boolean): DemoAutomation {
  return {
    id: "unanswered-mentions",
    name: tr ? "Yanıtlanmamış bahsetmeler" : "Unanswered mentions",
    description: tr
      ? "Yanıtlamadığın bahsetmeleri listeler ve her biri için bir yanıt taslağı yazar."
      : "Lists the mentions you have not answered and drafts a reply for each.",
    cron: "0 17 * * 1-5",
    reads: [
      ["slack", "slack_search_public_and_private"],
      ["slack", "slack_read_thread"],
      ["linear", "list_comments"],
    ],
    asks: [
      ["slack", "slack_send_message"],
      ["linear", "create_comment"],
    ],
    prompt: tr
      ? "Slack ve Linear'da benden bahseden ve yanıtlamadığım mesajları bul. Her biri için kısa bir yanıt taslağı yaz ve onaya sun."
      : "Find the messages in Slack and Linear that mention me and that I have not answered. Draft a short reply for each and propose it for approval.",
    items: [
      {
        subject: "linear:TODO-214",
        title: tr
          ? "Mert, düzeltmenin ne zaman çıkacağını soruyor"
          : "Mert asks when the fix ships",
        reason: tr
          ? "Linear TODO-214: dün sordu, yanıt yok."
          : "Linear TODO-214: asked yesterday, no reply yet.",
        body: tr
          ? "Mert: “Çift gelen hatırlatıcının düzeltmesi bu hafta çıkıyor mu? Kullanıcıya haber vereceğim.”"
          : "Mert: “Is the fix for the double reminder going out this week? I want to tell the user.”",
        tone: "wait",
        links: [{ label: "TODO-214", url: "https://linear.app/todo/issue/TODO-214" }],
        minutesAgo: 1,
        action: {
          label: tr ? "TODO-214'e yorum yaz" : "Comment on TODO-214",
          tool: ["linear", "create_comment"],
          args: {
            issue: "TODO-214",
            body: tr
              ? "Evet, düzeltme bu hafta 2.4.1 ile çıkıyor. PR #133 incelemede, planımız perşembe."
              : "Yes, the fix ships this week with 2.4.1. PR #133 is in review, and the plan is Thursday.",
          },
          editable: ["body"],
          result: JSON.stringify({
            id: "c-8841",
            url: "https://linear.app/todo/issue/TODO-214#comment-8841",
          }),
        },
      },
      {
        subject: "slack:C01TODOWEB/1733650000.1",
        title: tr
          ? "Ayşe, dark mode'un ne zaman çıkacağını soruyor"
          : "Ayşe asks when dark mode ships",
        reason: tr
          ? "Slack #todo-web: 5 saat önce sordu, yanıt yok."
          : "Slack #todo-web: asked 5 hours ago, no reply yet.",
        body: tr
          ? "Ayşe: “Dark mode bu hafta çıkıyor mu? Destek ekibi bekleyen kullanıcılara haber vermek istiyor.”"
          : "Ayşe: “Is dark mode going out this week? Support wants to tell the users who are waiting.”",
        tone: "wait",
        links: [
          {
            label: tr ? "Mesajı aç" : "Open message",
            url: "https://todo-app.slack.com/archives/C01TODOWEB/p1733650000000100",
          },
        ],
        minutesAgo: 1,
        action: {
          label: tr ? "Ayşe'yi yanıtla" : "Reply to Ayşe",
          tool: ["slack", "slack_send_message"],
          args: {
            channel: "#todo-web",
            text: tr
              ? "Evet, dark mode bu hafta çıkıyor; PR #128 incelemede."
              : "Yes, dark mode ships this week; PR #128 is in review.",
          },
          editable: ["text"],
          result: JSON.stringify({
            ok: true,
            permalink: "https://todo-app.slack.com/archives/C01TODOWEB/p1733668200000200",
          }),
        },
      },
      {
        subject: "slack:C02RELEASES/1733655000.4",
        title: tr
          ? "Alex, sürüm notlarını kimin yazacağını soruyor"
          : "Alex asks who writes the release notes",
        reason: tr
          ? "Slack #releases: 3 saat önce sordu, yanıt yok."
          : "Slack #releases: asked 3 hours ago, no reply yet.",
        body: tr
          ? "Alex: “2.4.1 notlarını sen mi yazıyorsun, Sam mi?”"
          : "Alex: “Are you writing the 2.4.1 notes, or is Sam?”",
        tone: "wait",
        links: [
          {
            label: tr ? "Mesajı aç" : "Open message",
            url: "https://todo-app.slack.com/archives/C02RELEASES/p1733655000000400",
          },
        ],
        minutesAgo: 1,
        action: {
          label: tr ? "Alex'i yanıtla" : "Reply to Alex",
          tool: ["slack", "slack_send_message"],
          args: {
            channel: "#releases",
            text: tr
              ? "Ben yazıyorum; yarın öğlene kadar taslağı paylaşırım."
              : "I am writing them; I will share a draft by noon tomorrow.",
          },
          editable: ["text"],
          result: JSON.stringify({
            ok: true,
            permalink: "https://todo-app.slack.com/archives/C02RELEASES/p1733668300000500",
          }),
        },
      },
    ],
  };
}

export function mentionsDemo(tr: boolean): Demo {
  return {
    apps: [SLACK, LINEAR],
    automations: [unansweredMentions(tr)],
    drafted: "unanswered-mentions",
  };
}
