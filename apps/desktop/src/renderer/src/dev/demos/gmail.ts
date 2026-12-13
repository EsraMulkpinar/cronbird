import { type Demo, type DemoAutomation, GMAIL } from "./types.js";

/**
 * Weekdays at 18:00: one digest of the day's mail, with a reply to one thread
 * that Gmail sends only after the user approves it (`reply`). `create_draft`
 * stays allowed for replies the user would rather finish in Gmail.
 */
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
      ? "Gün içinde gelen e-postaları özetler, cevap bekleyenlere yanıt hazırlar; sen onaylayınca gönderir."
      : "Sums up the day's email and prepares replies for the ones waiting for an answer; sends them when you approve.",
    cron: "0 18 * * 1-5",
    reads: [
      ["gmail", "search_threads"],
      ["gmail", "get_thread"],
      ["gmail", "list_labels"],
    ],
    asks: [
      ["gmail", "reply"],
      ["gmail", "create_draft"],
    ],
    prompt: tr
      ? "Bugün gelen e-postaları oku. Tek bir öğede özetle: önemli olanlar, cevap bekleyenler, bülten ve bildirimler (yalnızca sayısı). Cevap bekleyenler için kısa bir yanıt yaz ve reply aracıyla onaya sun; onaylanmadan hiçbir şey gönderme."
      : "Read the email that arrived today. Sum it up in one item: what is important, what needs a reply, and newsletters and notifications (the count only). Write a short reply for the ones that need one and propose it with the reply tool; send nothing without approval.",
    items: [
      {
        subject: "gmail:digest",
        title: tr
          ? "Bugün 12 e-posta: 2 önemli, 2 cevap bekliyor"
          : "12 emails today: 2 important, 2 need a reply",
        reason: tr
          ? "Günlük özet hazır. Alex Kim'e yanıt onayını bekliyor."
          : "The daily digest is ready, with a reply to Alex Kim waiting for your approval.",
        body: digest.join("\n"),
        tone: "wait",
        links: [
          { label: tr ? "Gelen kutusu" : "Open inbox", url: "https://mail.google.com/mail/u/0/" },
        ],
        minutesAgo: 1,
        action: {
          label: tr ? "Alex Kim'e yanıt" : "Reply to Alex Kim",
          tool: ["gmail", "reply"],
          args: {
            messageId: "18c2f0a9d4e1b7c3",
            body: tr
              ? "Merhaba Alex,\n\nDemo provası için perşembe 14:00 bana uyar. Sunumu bir gün önceden paylaşırım.\n\nGörüşmek üzere."
              : "Hi Alex,\n\nThursday at 2 pm works for the demo rehearsal. I will share the slides the day before.\n\nSee you then.",
          },
          editable: ["body"],
          // Like Gmail's answer to reply: the sent message, with a link to its thread.
          result: JSON.stringify({
            id: "18c2f0b37a9e2d51",
            threadId: "18c2f0a9d4e1b7c3",
            viewUrl: "https://mail.google.com/mail/u/0/#sent/18c2f0a9d4e1b7c3",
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
    // As a release build with Cronbird's own Google client would be.
    builtInClients: ["Google"],
  };
}
