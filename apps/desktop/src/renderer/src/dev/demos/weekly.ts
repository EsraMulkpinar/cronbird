import { type Demo, type DemoAutomation, GITHUB, LINEAR } from "./types.js";

/** Fridays at 17:00: one report with what shipped, what is slipping and what is blocked. */
export function weeklySummary(tr: boolean): DemoAutomation {
  const report = tr
    ? [
        "KAPANANLAR (6)",
        "✓ TODO-198 Dark mode toggle · Ayşe",
        "✓ TODO-201 Tekrarlayan görevler · Mert",
        "✓ TODO-203 Liste paylaşma bağlantısı · Alex",
        "✓ TODO-207 Bildirim sesi ayarı · Sam",
        "✓ TODO-209 Aramada eşleşeni vurgulama · Ayşe",
        "✓ TODO-212 Çevrimdışı uyarısı · Mert",
        "",
        "GECİKENLER (2)",
        "• TODO-195 Cihazlar arası senkronizasyon · Alex · 4 gün gecikti, PR #131'de çakışma var",
        "• TODO-204 CSV dışa aktarma · Sam · 2 gün gecikti, inceleme bekliyor",
        "",
        "ENGELLİ (1)",
        "• TODO-210 Takvim entegrasyonu · Mert · tasarım bekleniyor",
      ]
    : [
        "SHIPPED (6)",
        "✓ TODO-198 Dark mode toggle · Ayşe",
        "✓ TODO-201 Repeating tasks · Mert",
        "✓ TODO-203 Share link for lists · Alex",
        "✓ TODO-207 Notification sound setting · Sam",
        "✓ TODO-209 Highlight matches in search · Ayşe",
        "✓ TODO-212 Offline warning · Mert",
        "",
        "SLIPPING (2)",
        "• TODO-195 Sync across devices · Alex · 4 days late, PR #131 has a conflict",
        "• TODO-204 CSV export · Sam · 2 days late, waiting for review",
        "",
        "BLOCKED (1)",
        "• TODO-210 Calendar integration · Mert · waiting on design",
      ];
  return {
    id: "weekly-summary",
    name: tr ? "Haftalık özet" : "Weekly summary",
    description: tr
      ? "Bu hafta kapanan işleri, gecikenleri ve engelli olanları tek bir raporda özetler."
      : "Sums up what shipped this week, what is slipping and what is blocked, in one report.",
    cron: "0 17 * * 5",
    reads: [
      ["linear", "list_issues"],
      ["github", "search_pull_requests"],
    ],
    asks: [],
    prompt: tr
      ? "Bu hafta kapanan işleri, tarihi geçmiş olanları ve engelli olanları Linear'dan topla; ilgili PR'ların durumuna bak. Tek bir öğede kısa bir rapor yaz: kapananlar, gecikenler, engelli."
      : "Collect from Linear what was completed this week, what is past its due date and what is blocked; check the state of the related pull requests. Write one short report in a single item: shipped, slipping, blocked.",
    items: [
      {
        subject: "weekly:todo",
        title: tr
          ? "Bu hafta: 6 iş kapandı, 2 gecikiyor, 1 engelli"
          : "This week: 6 shipped, 2 slipping, 1 blocked",
        reason: tr
          ? "Haftalık rapor hazır: Todo ekibi, 4 kişi."
          : "The weekly report is ready: Todo team, 4 people.",
        body: report.join("\n"),
        tone: "info",
        links: [
          {
            label: tr ? "Linear'da bu hafta" : "This week in Linear",
            url: "https://linear.app/todo/cycle/24",
          },
        ],
        minutesAgo: 1,
      },
    ],
  };
}

export function weeklyDemo(tr: boolean): Demo {
  return { apps: [LINEAR, GITHUB], automations: [weeklySummary(tr)], drafted: "weekly-summary" };
}
