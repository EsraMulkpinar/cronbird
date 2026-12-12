# Cronbird: Durum

Son güncelleme: 12 Aralık 2026

> Bu dosya proje sahibi için bir durum notudur. Repo herkese açılmadan önce
> silinebilir (bkz. [launch checklist](docs/launch-checklist.md)).

## Cronbird nedir?

Bilgisayarında zamanlanmış yapay zekâ otomasyonları çalıştıran bir masaüstü uygulaması.
Senin araçlarına bakar (GitHub, Linear, Notion…), seni ilgilendirenleri tek bir gelen
kutusunda toplar ve gerekiyorsa taslak hazırlar. **Sen onaylamadan dışarıya hiçbir şey
göndermez.** Sunucu yok, hesap yok, veri toplama yok.

## Nasıl çalıştırılır

```sh
pnpm install
cd apps/desktop && pnpm dev     # geliştirme modunda aç
cd apps/desktop && pnpm dist    # kurulum dosyası üret (.dmg / .exe / AppImage)
pnpm check                      # lint + tip kontrolü + testler
```

## Neler yapıldı

### Kullanım

- **Asistan (sohbet):** Sol menünün en üstünde. Ne istediğini yazıyorsun, o da öneri
  kartı çıkarıyor:
  - otomasyon oluşturma,
  - değiştirme (değişiklik listesiyle),
  - durdurma ve devam ettirme,
  - şimdi çalıştırma ve deneme çalıştırması,
  - silme (ayrıca onay ister).

  "Bugün beni ne bekliyor?" gibi sorulara gelen kutuna bakarak cevap veriyor. Hiçbir
  şey sen tıklamadan olmuyor.
  - Değişiklik kartı, otomasyonun kart çıktığı andaki sürümünü taşıyor. Sonradan elle
    düzenlediysen "Uygula" kaydetmiyor, "yeniden sor" diyor.
  - Sohbet, bir bağlantıya gidip geri döndüğünde kaybolmuyor (yalnızca bellekte,
    kaydedilmiyor).
- **İlk açılış tek kutu:**
  1. Bilgisayardaki claude/codex'i bulup tek tıkla bağlıyor.
  2. Sonra "Ne yapmamı istersin?" diye soruyor.
  3. Gereken araç bağlı değilse kart içinden bağlanılıyor.

  Eski adım adım kurulum "Adım adım kur" bağlantısıyla hâlâ açılabiliyor.
- **Araç kataloğu ve "giriş yap":** Token yapıştırmak yerine giriş yapılıyor.
  - Linear, Notion, Sentry, Atlassian, Stripe, Vercel, Cloudflare, Intercom, Square,
    Zapier, Webflow ve monday.com OAuth ile bağlanıyor.
  - GitHub ya cihaz kodu ile giriş ya da bilgisayardaki `gh` girişiyle bağlanıyor.
  - Listede olmayan bir aracı (MCP sunucusu) elle eklemek de mümkün.
- **Araç başına açma/kapama düğmesi:**
  - Yeni gelen ya da değişen araçlar kapalı başlıyor.
  - Bir aracı açtığında, sunucu "salt okunur" diyorsa okuma olarak çalışıyor.
    Demiyorsa "önce sorar" olarak açılıyor.
- **Kolay zamanlama:** "Hafta içi her sabah 9" gibi hazır seçenekler var. Cron ifadesi
  "Gelişmiş" altında. Gece yarısını geçen saat aralıkları da destekleniyor.
- **Gelen kutusu ve onay:**
  - Taslağı düzenleyip onaylıyorsun.
  - Göndermeden önce kaynağın değişip değişmediğine tekrar bakılıyor.
  - Sonucu belirsiz kalan bir gönderim asla tekrar denenmiyor.
- **Deneme çalıştırması:** Ne bulacağını gösteriyor, hiçbir şey göndermiyor.
- **Türkçe ve İngilizce**, açık ve koyu tema. macOS, Windows ve Linux.

### Güvenlik ve gizlilik

- Anahtarlar yalnızca işletim sisteminin anahtar zincirinde tutuluyor.
- Gizli başlıklar yalnızca sunucunun kendi adresine gidiyor, başka bir adrese
  yönlendirmelerde gönderilmiyor.
- Yapay zekâ sağlayıcılarının abonelik girişlerine ve tokenlarına hiç dokunulmuyor.
  Uygulama yalnızca senin kendi `claude`/`codex` komutlarını ya da OpenAI anahtarını
  kullanıyor.
- Yapay zekâ çalışma sırasında yalnızca okuma araçlarını kullanabiliyor. Yazma işlemleri
  senin onayınla, uygulamanın kendisi tarafından yapılıyor.
- Asistan araç kullanamıyor, yalnızca metin üretiyor. Okuma araçlarını açan şey her
  zaman senin tıklaman.
- Uygulamanın kendi yaptığı tek dış istek, GitHub Releases'tan güncelleme kontrolü.
  Ayarlardan kapatılabiliyor.

### Kalite

- **Testler:** 472 test (470 geçiyor, 2 atlanıyor). Uçtan uca (e2e) testler yeşil;
  yeni ilk açılış için de bir e2e testi var (sahte `claude` ile).
- **Yabancı gözüyle deneme (12 Aralık):** Repo sıfırdan klonlandı; README'deki adımlar
  (`pnpm install`, `pnpm check`, e2e, build, `--dir` paketleme) sorunsuz çalıştı.
  İmzasız macOS arm64 uygulaması boş bir veri klasörüyle açılıp TR ve EN olarak
  baştan sona denendi:
  - İlk açılış, gerçek `claude` ile Asistan (2 otomasyon), GitHub'a `gh` girişiyle
    bağlanma, okuma araçlarını açma, 4 adımlı sihirbaz, gerçek GitHub verisiyle
    "Şimdi dene", gerçek çalıştırma, Bekleyenler, Çalışmalar, durdur/devam et,
    zamanlamayı değiştirme, ayarlar (dil, tema, saat dilimi), kapatıp açma: hepsi çalıştı,
    veriler kaldı.
  - Bir taslak (kendi reponda yorum) oluşturuldu ve **reddedildi**; GitHub'da hiçbir
    şey yayımlanmadığı doğrulandı.
  - Konsolda hata yok. Cronbird'ün kendisi yalnızca GitHub'a (MCP) bağlandı;
    pencere hiçbir ağ isteği yapmadı. Veritabanında ve loglarda token yok.
  - Bulunan ve düzeltilen hatalar: sihirbaz bir şablonun araçları kapalıyken alakasız
    araçları seçiyordu (deneme "başarılı" görünüp hiçbir şeye bakmıyordu); paketli
    uygulamanın veri klasörü `@cronbird/desktop` idi (geliştirme sürümüyle aynı);
    otomasyon sayfasında durdurma yoktu; "Sonraki çalışma" yanlış saat diliminde ve
    12 saatlik biçimdeydi; çalışırken "0 öğe bulundu" görünüyordu; Claude sürüm
    uyarısı Türkçe arayüzde İngilizceydi; `--dir` paketinde güncelleme kontrolü ham
    ENOENT hatası gösteriyordu; veritabanı dosyası herkese okunur (0644) açılıyordu;
    Asistan özeti zamanlamayı tekrar ediyordu (düzenlenince bayatlıyordu); ilk
    öneri çiplerinden biri Slack istiyordu; README'de e2e komutu yoktu.
- **Gerçek uygulamada deneme:** Asistan ve ilk açılış gerçek `claude` CLI ile uçtan uca
  denendi (TR ve EN, açık ve koyu tema). Bulunan hatalar düzeltildi.
- **CI:** macOS, Windows ve Linux üzerinde lint, tip kontrolü, test, build, e2e, gizli
  anahtar taraması ve paket testi çalışıyor.
  - Son çalışmalarda Linux ve Windows yeşil.
  - macOS işleri zaman zaman GitHub'ın makine bulamaması yüzünden iptal oluyor. Yerelde
    macOS'ta her şey geçiyor.
- **İnceleme:** 4 inceleme turu yapıldı. Bulunan hatalar düzeltildi.
- **Kurulum dosyası:** macOS .dmg yerelde derlendi ve açılıp çalıştığı doğrulandı.
  İmzasız Apple Silicon sürümünün açılır açılmaz kapanması hatası düzeltildi.

### Belgeler

- [README](README.md)
- [CHANGELOG](CHANGELOG.md)
- [Mimari](docs/architecture.md)
- [Tehdit modeli](docs/threat-model.md)
- [Karar kayıtları (ADR 0001–0014)](docs/adr/)
- [Yayına hazırlık listesi](docs/launch-checklist.md)

## Eksik kalanlar

### Kodda yapılacaklar

- [ ] **Henüz denenmeyenler:**
  - Kart içindeki gerçek OAuth girişi (Linear, Notion…). GitHub için `gh` girişi
    gerçek paketli uygulamada çalıştı. "GitHub ile giriş yap" (cihaz kodu) düğmesi
    artık görünüyor ama baştan sona denenmedi (tarayıcıda onay gerekiyor).
  - Codex ve OpenAI API ile gerçek sohbet çağrısı.
- [ ] **Küçük pürüzler:**
  - Asistan, yazma isteğinde taslağın gelen kutusuna düşeceğini söylüyor; bunun için
    düzenleyicide bir yazma aracının eylem olarak seçilmesi gerekiyor.
  - Araç adları iki türlü: Asistan kartı araç kimliğinden üretilen adı ("Get me",
    "Issue read"), sihirbaz ve uygulama sayfası sunucunun başlığını ("Get my user
    profile") gösteriyor. İkisi de İngilizce.
  - Bir öğenin sayfasında "Görüldü olarak işaretle" yalnızca "⋯" menüsünde.
  - Çalışma geçmişinde başlatan "Şimdi çalıştır" diye görünüyor (bir düğme adı gibi).
  - Düzenleyicideki tekrar seçenekleri sihirbazınkilerle aynı değil ("Her saat",
    "Haftada bir" yok; "Seçtiğim günlerde" ve "Gün içinde birkaç kez" ile yapılıyor).
  - Yapay zekâ "araçlar yoktu, bakamadım" dese de çalışma "Başarılı" görünüyor.
- [ ] **Karar bekleyen:** `claude` CLI, Cronbird'ün başlattığı çalışmalarda Anthropic'e
      ek olarak bir Google Cloud adresine (muhtemelen kendi telemetrisi) bağlanıyor.
      Cronbird'ün kuralı kendi telemetrisi için; çalışmalara
      `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` verilip verilmeyeceği senin kararın.
- [ ] **macOS'ta "girişte gizli başlat" desteği:** Bkz. launch checklist.

### Senin yapman gerekenler

Ayrıntılar: [docs/launch-checklist.md](docs/launch-checklist.md)

- [ ] **"GitHub ile giriş yap"ı dene:** OAuth App ve Client ID hazır. Uygulamalar →
      GitHub → GitHub ile giriş yap; kodu gir, onayla, araçların listelendiğini gör.
- [ ] **Daha önce paketli Cronbird kurduysan:** Kurulu uygulama artık verisini
      `~/Library/Application Support/Cronbird` klasöründe tutuyor (eskiden
      `@cronbird/desktop`). Kurulu sürümde uygulamaları yeniden bağlaman gerekir;
      `pnpm dev` eski klasörü kullanmaya devam ediyor, oradaki veri yerinde.
- [ ] **İmza sertifikaları:**
  - macOS: Apple Developer Programı ve noterleştirme.
  - Windows: Azure Trusted Signing ya da bir sertifika.

  Bunlar olmadan kullanıcılar "tanınmayan geliştirici" uyarısı görür.
- [ ] **Repoyu açmadan önce:** Git geçmişini gizli anahtarlar ve kişisel isimler/e-postalar
      için tara, temizle. Sonra repoyu herkese açık yap.
- [ ] **Repo ayarları:** branch koruması, Dependabot, gizli anahtar taraması, özel güvenlik
      bildirimi.
- [ ] **İlk sürüm (v0.1.0):** CHANGELOG'u sürüme çevir, `v0.1.0` etiketini at. Release iş
      akışı kurulum dosyalarını hazırlar.
- [ ] İsteğe bağlı: Homebrew tap, alan adı (`cronbird.app` / `cronbird.dev`), web sitesi.

## Önerilen sıradaki adımlar

1. İlk sürümü (v0.1.0) çıkar.
2. Bildirimden onaylama: macOS bildiriminde "Gönder / Bak" düğmeleri.
3. Gelen kutusunda "Bunu bana bir daha gösterme" geri bildirimi.
4. Otomasyon başına maliyet ve süre gösterimi.
5. Slack, Gmail ve Google Takvim entegrasyonları (önce resmi sunucuları kontrol edilecek).
