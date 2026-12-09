# Cronbird: Durum

Son güncelleme: 9 Aralık 2026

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

- **Testler:** 454 test geçiyor, 2 tanesi atlanıyor. Uçtan uca (e2e) testler yeşil;
  yeni ilk açılış için de bir e2e testi var (sahte `claude` ile).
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
- [Karar kayıtları (ADR 0001–0013)](docs/adr/)
- [Yayına hazırlık listesi](docs/launch-checklist.md)

## Eksik kalanlar

### Kodda yapılacaklar

- [ ] **Henüz denenmeyenler:**
  - Kart içindeki gerçek OAuth girişi (Linear, Notion…). GitHub için `gh` girişi
    gerçek uygulamada çalıştı; cihaz kodu girişi Client ID bekliyor.
  - Codex ve OpenAI API ile gerçek sohbet çağrısı.
- [ ] **Küçük pürüzler:**
  - Araç bağlandıktan sonra eski kartlar hâlâ "bağlı değil" diyor; yeniden sormak gerekiyor.
  - Asistan, yazma isteğinde taslağın gelen kutusuna düşeceğini söylüyor; bunun için
    düzenleyicide bir yazma aracının eylem olarak seçilmesi gerekiyor.
- [ ] **macOS'ta "girişte gizli başlat" desteği:** Bkz. launch checklist.

### Senin yapman gerekenler

Ayrıntılar: [docs/launch-checklist.md](docs/launch-checklist.md)

- [ ] **GitHub OAuth App** oluştur ve Client ID'yi
      `apps/desktop/src/main/github-oauth.ts` dosyasına ekle. O zamana kadar GitHub
      yalnızca `gh` girişiyle bağlanıyor.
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
