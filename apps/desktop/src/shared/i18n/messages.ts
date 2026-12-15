/**
 * Messages that come from the main process, runners and gateway (errors, run
 * warnings, provider hints, action history) are written in English at their
 * source. This table translates the ones people see, matching the whole text.
 * Anything not listed is shown as it is.
 */
import type { Locale } from "../i18n.js";

type Rule = readonly [RegExp, (m: RegExpMatchArray) => string];

/** "item 2 (chat:T1)" → "2. öğe (chat:T1)". */
const where = (text: string | undefined): string =>
  (text ?? "").replace(/^item (\d+) \((.*)\)$/, "$1. öğe ($2)");

/** The kinds an edited value must keep (see sanitizeEdits). */
const KIND_TR: Readonly<Record<string, string>> = {
  text: "metin",
  "a number": "bir sayı",
  "true or false": "true ya da false",
  "a list": "bir liste",
  "a group of fields": "bir alan grubu",
  empty: "boş",
};

const TR: readonly Rule[] = [
  // Integrations
  [
    /^An integration with the id "(.+)" already exists\.$/,
    (m) => `"${m[1]}" kimliğiyle bir uygulama zaten var.`,
  ],
  [
    /^The server changed, so enter the value of (.+) again\.$/,
    (m) => `Sunucu değişti; ${m[1]} değerini yeniden gir.`,
  ],
  [/^A name is required \(up to 80 characters\)\.$/, () => "Ad gerekli (en fazla 80 karakter)."],
  [/^A command is required\.$/, () => "Komut gerekli."],
  [/^Invalid URL\.$/, () => "Geçersiz adres."],
  [
    /^Remote integrations must use https \(http only for localhost\)\.$/,
    () => "Uzak uygulamalar https kullanmalı (http yalnızca localhost için).",
  ],
  [
    /^Put credentials in the sign-in, not the URL\.$/,
    () => "Kimlik bilgilerini adrese değil, oturum açma adımına yaz.",
  ],
  [
    /^The id must be lowercase letters, digits and dashes\.$/,
    () => "Kimlik yalnızca küçük harf, rakam ve tire içerebilir.",
  ],
  [/^Invalid header name: (.+)$/, (m) => `Geçersiz header adı: ${m[1]}`],
  [/^Invalid value for header (.+)\.$/, (m) => `${m[1]} header'ı için geçersiz değer.`],
  [/^Invalid variable name: (.+)$/, (m) => `Geçersiz değişken adı: ${m[1]}`],
  [/^Not a host name: (.+)$/, (m) => `Alan adı değil: ${m[1]}`],
  [/^No such integration\.$/, () => "Böyle bir uygulama yok."],
  [
    /^The GitHub CLI is not signed in\. Run gh auth login, then try again\.$/,
    () => "GitHub CLI'da oturum açık değil. gh auth login çalıştır, sonra tekrar dene.",
  ],
  [/^The GitHub CLI \(gh\) was not found\.$/, () => "GitHub CLI (gh) bulunamadı."],
  [/^This sign-in is only for GitHub\.$/, () => "Bu giriş yalnızca GitHub için."],
  [/^Unknown sign-in\.$/, () => "Bilinmeyen giriş yöntemi."],
  [/^Enter a valid client ID\.$/, () => "Geçerli bir istemci kimliği (client ID) gir."],
  [/^Enter a valid client secret\.$/, () => "Geçerli bir gizli anahtar (client secret) gir."],
  [/^Choose one sign-in\.$/, () => "Tek bir giriş yöntemi seç."],
  [
    /^GitHub sign-in is not set up in this build\.$/,
    () => "GitHub girişi bu sürümde ayarlı değil.",
  ],
  [/^Sign in to GitHub with a code\.$/, () => "GitHub'a bir kodla giriş yap."],
  [/^No GitHub sign-in is waiting\.$/, () => "Bekleyen bir GitHub girişi yok."],
  [/^GitHub sign-in failed \((.+?)\)(.*)$/, (m) => `GitHub girişi başarısız (${m[1]})${m[2]}`],
  [/^missing secret (?:header )?(.+)$/, (m) => `Gizli değer eksik: ${m[1]}`],
  [/^could not connect: (.+)$/, (m) => `Bağlanılamadı: ${m[1]}`],
  [/^timed out connecting$/, () => "Bağlantı zaman aşımına uğradı."],
  [/^authorization cancelled$/, () => "Oturum açma iptal edildi."],
  [/^authorization timed out$/, () => "Oturum açma zaman aşımına uğradı."],
  // Providers
  [
    /^That does not look like an OpenAI API key \(they start with sk-\)\.$/,
    () => "Bu bir OpenAI API anahtarına benzemiyor (sk- ile başlar).",
  ],
  [
    /^No OpenAI API key is stored\. Add one in Settings\.$/,
    () => "Kayıtlı OpenAI API anahtarı yok. Ayarlar'dan ekle.",
  ],
  [
    /^Add an OpenAI API key in Settings to use the OpenAI API\.$/,
    () => "OpenAI API'yi kullanmak için Ayarlar'dan bir API anahtarı ekle.",
  ],
  [
    /^Claude Code is not signed in\. Run `claude` once in a terminal and sign in\.$/,
    () =>
      "Claude Code'da oturum açılmamış. Bir terminalde `claude` komutunu bir kez çalıştırıp giriş yap.",
  ],
  [
    /^The Codex CLI is not signed in\. Run `codex login` in a terminal\.$/,
    () => "Codex CLI'da oturum açılmamış. Bir terminalde `codex login` çalıştır.",
  ],
  [
    /^Install Claude Code \((.+)\) and sign in by running `claude` once in a terminal\.$/,
    (m) =>
      `Claude Code'u kur (${m[1]}) ve bir terminalde \`claude\` komutunu bir kez çalıştırıp giriş yap.`,
  ],
  [
    /^Install the Codex CLI \((.+)\) and sign in by running `codex` once in a terminal\.$/,
    (m) =>
      `Codex CLI'ı kur (${m[1]}) ve bir terminalde \`codex\` komutunu bir kez çalıştırıp giriş yap.`,
  ],
  [
    /^(.+) (\S+) is too old; Cronbird needs (\S+) or newer\. Update it and try again\.$/,
    (m) =>
      `${m[1]} ${m[2]} çok eski; Cronbird ${m[3]} veya daha yenisini istiyor. Güncelleyip tekrar dene.`,
  ],
  [
    /^(.+) (\S+) is newer than the newest version Cronbird was tested with \((\S+)\)\. It should work; report a bug if runs fail\.$/,
    (m) =>
      `${m[1]} ${m[2]}, Cronbird'ün denendiği en yeni sürümden (${m[3]}) daha yeni. Çalışması beklenir; çalışmalar başarısız olursa hata bildir.`,
  ],
  // Runs
  [/^This automation is already running\.$/, () => "Bu otomasyon zaten çalışıyor."],
  [
    /^This automation changed after you saw this card\. Ask again\.$/,
    () => "Bu otomasyon sen kartı gördükten sonra değişti. Yeniden sor.",
  ],
  [/^The automation has no read tools\.$/, () => "Otomasyonun okuma aracı yok."],
  [
    /^Choose at least one read tool before turning this automation on\.$/,
    () => "Bu otomasyonu açmadan önce en az bir okuma aracı seç.",
  ],
  [/^Tools are not ready: (.+)$/, (m) => `Araçlar hazır değil: ${m[1]}`],
  [/^The run hit its time limit\.$/, () => "Çalışma süre sınırına ulaştı."],
  [/^The run was cancelled\.$/, () => "Çalışma iptal edildi."],
  [/^(?:Run )?[Cc]ancelled\.$/, () => "İptal edildi."],
  [
    /^The agent finished without reporting its findings \(submit_items was not called\)\.$/,
    () => "Ajan bulgularını bildirmeden bitirdi (submit_items çağrılmadı).",
  ],
  [
    /^The run reached its budget of \$(\S+) \(about \$(\S+)\)\.$/,
    (m) => `Çalışma $${m[1]} bütçesine ulaştı (yaklaşık $${m[2]}).`,
  ],
  [
    /^Claude Code stopped without a result (.*)$/s,
    (m) => `Claude Code sonuç vermeden durdu ${m[1]}`,
  ],
  [
    /^Codex stopped without finishing the turn (.*)$/s,
    (m) => `Codex turu bitirmeden durdu ${m[1]}`,
  ],
  [
    /^Claude Code is not signed in or its sign-in expired (.*)$/s,
    (m) => `Claude Code'da oturum açılmamış ya da oturumun süresi dolmuş ${m[1]}`,
  ],
  [
    /^Codex is not signed in or its sign-in expired (.*)$/s,
    (m) => `Codex'te oturum açılmamış ya da oturumun süresi dolmuş ${m[1]}`,
  ],
  [
    /^The provider is not signed in or the key was refused\. (.*)$/s,
    (m) => `Sağlayıcıda oturum açılmamış ya da anahtar reddedildi. ${m[1]}`,
  ],
  [/^Could not start (\S+): (.+)$/s, (m) => `${m[1]} başlatılamadı: ${m[2]}`],
  [/^Submission rejected: (.+)$/s, (m) => `Gönderilen sonuç reddedildi: ${m[1]}`],
  // Run warnings ("item 2 (chat:T1): ...")
  [
    /^(.+): link to a host that is not allowed was dropped: (.+)$/,
    (m) => `${where(m[1])}: izin verilmeyen bir alan adına giden bağlantı çıkarıldı: ${m[2]}`,
  ],
  [
    /^(.+): duplicate subject, dropped$/,
    (m) => `${where(m[1])}: aynı konu tekrar geldi, çıkarıldı`,
  ],
  [
    /^(.+): action arguments are too large$/,
    (m) => `${where(m[1])}: önerilen değişikliğin içeriği çok büyük`,
  ],
  [
    /^(.+): action tool (.+) is not allowed for this automation$/,
    (m) => `${where(m[1])}: ${m[2]} bu otomasyonda değişiklik önermek için izinli değil`,
  ],
  [
    /^(.+): editable fields that are not arguments: (.+)$/,
    (m) => `${where(m[1])}: düzenlenebilir denen alanlar gönderilecek içerikte yok: ${m[2]}`,
  ],
  [
    /^(.+): precondition tool (.+) is not a read tool$/,
    (m) => `${where(m[1])}: ön kontrol aracı ${m[2]} bir okuma aracı değil`,
  ],
  [
    /^(.+): precondition (.+) was not read with these arguments in this run$/,
    (m) => `${where(m[1])}: ön kontrol ${m[2]} bu çalışmada bu bilgilerle okunmadı`,
  ],
  [
    /^more than (\d+) items; the rest were dropped$/,
    (m) => `${m[1]} öğeden fazlası geldi; kalanlar çıkarıldı`,
  ],
  // Actions
  [/^This action is already (\w+)\.$/, (m) => `Bu aksiyon zaten "${m[1]}" durumunda.`],
  [
    /^Actions from a dry run cannot be sent\.$/,
    () => "Deneme çalışmasından gelen aksiyonlar gönderilemez.",
  ],
  [
    /^The action changed in the meantime\. Try again\.$/,
    () => "Aksiyon bu arada değişti. Tekrar dene.",
  ],
  [
    /^An action of this automation is being sent\. Try again in a moment\.$/,
    () => "Bu otomasyonun bir aksiyonu şu an gönderiliyor. Birazdan tekrar dene.",
  ],
  [
    /^(.+) is no longer an action tool of this automation\.$/,
    (m) => `${m[1]} artık bu otomasyonun aksiyon araçları arasında değil.`,
  ],
  [
    /^(.+) is not classified as a write tool any more\.$/,
    (m) => `${m[1]} artık yazma aracı olarak sınıflandırılmıyor.`,
  ],
  [
    /^(.+), which checks this action first, is no longer an allowed read tool\.$/,
    (m) => `Bu aksiyonu önce kontrol eden ${m[1]} artık izin verilen bir okuma aracı değil.`,
  ],
  [/^(.+) cannot be edited\.$/, (m) => `${m[1]} düzenlenemez.`],
  [
    /^(.+) must stay (text|a number|true or false|a list|a group of fields|empty)\.$/,
    (m) => `${m[1]} ${KIND_TR[m[2] ?? ""] ?? ""} kalmalı.`,
  ],
  [/^This item is gone\.$/, () => "Bu öğe artık yok."],
  [/^No such action\.$/, () => "Böyle bir aksiyon yok."],
  [/^the precondition changed since the run$/, () => "ön koşul çalışmadan bu yana değişti"],
  [/^edited: (.+)$/, (m) => `düzenlendi: ${m[1]}`],
  [
    /^Cronbird was closed while this action was being sent\.$/,
    () => "Bu aksiyon gönderilirken Cronbird kapatıldı.",
  ],
  [
    /^Cronbird was closed before this action was sent\. Nothing was sent; you can retry\.$/,
    () =>
      "Bu aksiyon gönderilmeden Cronbird kapatıldı. Hiçbir şey gönderilmedi; tekrar deneyebilirsin.",
  ],
  // Hand-off
  [/^Choose the repository folder\.$/, () => "Depo klasörünü seç."],
  [/^No git repository in that folder\.$/, () => "Bu klasörde git deposu yok."],
  [/^That folder is not a git repository\.$/, () => "Bu klasör bir git deposu değil."],
  [/^The prompt is empty\.$/, () => "Prompt boş."],
  [/^The prompt is too long\.$/, () => "Prompt çok uzun."],
  [/^The coding agent did not answer in time\.$/, () => "Kodlama ajanı zamanında yanıt vermedi."],
  [/^(\S+) was not found on this computer\.$/, (m) => `${m[1]} bu bilgisayarda bulunamadı.`],
  [
    /^On Windows, hand this to Claude Code with Copy and paste it\.$/,
    () => "Windows'ta bunu Claude Code'a Kopyala ile aktarıp yapıştır.",
  ],
  // Automations and links
  [
    /^This automation has errors\. Fix the file first\.$/,
    () => "Bu otomasyonda hatalar var. Önce dosyayı düzelt.",
  ],
  [
    /^This automation has errors and cannot be changed here\.$/,
    () => "Bu otomasyonda hatalar var, burada değiştirilemez.",
  ],
  [
    /^This link points to a host that is not allowed\.$/,
    () => "Bu bağlantı izin verilmeyen bir alan adına gidiyor.",
  ],
  [/^Only web links can be opened\.$/, () => "Yalnızca web bağlantıları açılabilir."],
  [/^Invalid time zone\.$/, () => "Geçersiz saat dilimi."],
  [/^Text is too long\.$/, () => "Metin çok uzun."],
  [/^A title is required\.$/, () => "Başlık gerekli."],
];

/** The message in the given UI language, or unchanged when it is not known. */
const PROVIDER_PREFIX = /^(claude-cli|codex-cli|openai-api): (.+)$/s;

export function localizeMessage(text: string, locale: Locale): string {
  if (locale !== "tr" || !text) return text;
  // A provider hint keeps its prefix; only one level is translated.
  const prefixed = text.match(PROVIDER_PREFIX);
  if (prefixed) return `${prefixed[1]}: ${translate(prefixed[2] ?? "")}`;
  return translate(text);
}

function translate(text: string): string {
  for (const [pattern, render] of TR) {
    const m = text.match(pattern);
    if (m) return render(m);
  }
  return text;
}
