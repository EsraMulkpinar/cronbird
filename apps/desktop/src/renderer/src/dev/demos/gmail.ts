import { type Demo, type DemoAutomation, GMAIL } from "./types.js";

/** Weekdays at 18:00: one digest of the day's mail, with a reply drafted for one thread. */
export function emailDigest(tr: boolean): DemoAutomation {
  // Five short lines, so the inbox shows the digest whole.
  const digest = tr
    ? [
        "ÖNEMLİ (2)",
        "Ayşe Demir: sözleşme onayı cumaya kadar · Acme Cloud: Aralık faturası, 240 TL",
        "CEVAP BEKLİYOR (2)",
        "Alex Kim: demo provası hangi gün? · Çınar Sitesi Yönetimi: yıllık toplantı",
        "▸ BÜLTEN / BİLDİRİM (8)",
      ]
    : [
        "IMPORTANT (2)",
        "Ayşe Demir: contract approval due Friday · Acme Cloud: December invoice, $24",
        "NEEDS A REPLY (2)",
        "Alex Kim: demo rehearsal, which day? · Maple Court Management: annual meeting",
        "▸ NEWSLETTERS / NOTIFICATIONS (8)",
      ];
  return {
    id: "daily-email-digest",
    name: tr ? "Günlük e-posta özeti" : "Daily email digest",
    description: tr
      ? "Gün içinde gelen e-postaları özetler, cevap bekleyenlere yanıt taslağı hazırlar."
      : "Sums up the day's email and drafts a reply for the ones waiting for an answer.",
    cron: "0 18 * * 1-5",
    reads: [
      ["gmail", "search_threads"],
      ["gmail", "get_thread"],
      ["gmail", "list_labels"],
    ],
    asks: [["gmail", "create_draft"]],
    prompt: tr
      ? "Bugün gelen e-postaları oku. Tek bir öğede özetle: önemli olanlar, cevap bekleyenler, bülten ve bildirimler (yalnızca sayısı). Cevap bekleyenler için kısa bir yanıt taslağı hazırla ve onaya sun; hiçbir şey gönderme."
      : "Read the email that arrived today. Sum it up in one item: what is important, what needs a reply, and newsletters and notifications (the count only). Draft a short reply for the ones that need one and propose it for approval; send nothing.",
    items: [
      {
        subject: "gmail:digest",
        title: tr
          ? "Bugün 12 e-posta: 2 önemli, 2 cevap bekliyor"
          : "12 emails today: 2 important, 2 need a reply",
        reason: tr
          ? "Günlük özet hazır. Alex Kim için bir yanıt taslağı var."
          : "The daily digest is ready, with a reply drafted for Alex Kim.",
        body: digest.join("\n"),
        tone: "wait",
        links: [
          { label: tr ? "Gelen kutusu" : "Open inbox", url: "https://mail.google.com/mail/u/0/" },
        ],
        minutesAgo: 1,
        action: {
          label: tr ? "Alex Kim için yanıt taslağı" : "Draft a reply to Alex Kim",
          tool: ["gmail", "create_draft"],
          args: {
            to: "alex.kim@example.com",
            subject: tr ? "Re: Demo provası" : "Re: Demo rehearsal",
            body: tr
              ? "Merhaba Alex,\n\nDemo provası için perşembe 14:00 bana uyar. Sunumu bir gün önceden paylaşırım.\n\nGörüşmek üzere."
              : "Hi Alex,\n\nThursday at 2 pm works for the demo rehearsal. I will share the slides the day before.\n\nSee you then.",
          },
          editable: ["body"],
          result: JSON.stringify({
            id: "r-5521903344",
            url: "https://mail.google.com/mail/u/0/#drafts",
          }),
        },
      },
    ],
  };
}

export function gmailDemo(tr: boolean): Demo {
  return {
    apps: [GMAIL],
    automations: [emailDigest(tr)],
    drafted: "daily-email-digest",
    connectFirst: ["gmail"],
  };
}
