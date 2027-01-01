# Devir notu (2027-01-01)

Projeyi başka bir bilgisayarda, Claude Code ile devralan kişi için. Burada yalnız devirle ilgili bilgiler var:

- Kod yapısı, veri modeli, çalışma kuralları, bilinen tuzaklar, açık işler: [CLAUDE.md](CLAUDE.md) (Claude Code otomatik okur)
- Kullanıcı gözüyle özellikler: [README.md](README.md)

## Şu anki durum

- Son sürüm **0.9.13**, 2026-11-28'de `aphos-releases` deposunda yayınlandı. `main` bu sürümün kaynağını içeriyor; yarım kalmış kod yok.
- 0.9.13 ile gelenler:
  - *Fatura raporu* Excel'inin *Faturalar* sayfasında artık TOPLAM satırı yok, yalnız belge satırları var (proje sahibinin isteği).
  - Gizli sürpriz video (`src/renderer/src/blerp.tsx`, `assets/okuyom.mp4`): varsayılan kapalı, kenar çubuğundaki "A" logosuna
    art arda 5 tıklama açar / kapatır. Bilerek konuldu, silinmesin.
- 2027-01-01'de, örnek belgelerin olduğu bilgisayarda: tip kontrolü temiz, 235 test geçti, 1 test atlandı (yalnız istenince çalışan
  okuma karşılaştırması).

## Kurulum

Windows x64 ve Node.js 22.12+ gerekir (Node 24 ile geliştirildi).

```powershell
npm install
node node_modules/electron/install.js
npm run typecheck
npm test
npm run dev
```

İkinci komut Electron'un kendisini indirir; `npm install` bunu yapmıyor. OCR modelleri depoda, ayrıca indirilmez.

## Depoda olmayanlar

| Ne | Neden | Yokluğunda |
| --- | --- | --- |
| `examples/` | Gerçek mükellef belgeleri (VKN, TCKN, isim) | Örnek belgeli testler atlanır, kalanlar çalışır |
| `design/` | Yerel tasarım taslakları; CLAUDE.md `design/DESIGN.md` ve `design/mockups/` dosyalarına değiniyor | Uygulama etkilenmez |
| `release/`, `out/` | Derleme çıktıları | `npm run dist` / `npx electron-vite build` üretir |
| `GH_TOKEN` | Yayın anahtarı | Yalnız `npm run release` için gerekir |
| Uygulama verisi, portal şifreleri | Kullanıcının bilgisayarında durur | Uygulama boş veritabanıyla açılır |

- Fiş, e-Arşiv fişi veya araç sözleşmesi okuma kodu `examples/` olmadan değiştirilirse gerileme fark edilmez: bir fotoğraf için
  yapılan düzeltme başka birini kolayca bozuyor. Bu işlerden önce klasörü proje sahibinden al.
- `examples/` GitHub'a yüklenmemeli. Testlerdeki VKN/TCKN'ler 2027-01-01'den beri uydurma; gerçek karşılıkları
  `examples/gercek-degerler.json` dosyasında. Örnek belgeli testler bu dosyayı ister: `examples/` olan her bilgisayara ayrıca kopyala.
- Bu tarihten önceki commit'lerde gerçek numaralar hâlâ duruyor; geçmiş temizlenmedikçe kaynak kod deposu gizli kalmalı.

## Dikkat

- **`npm run dev` kurulu Aphos'un verisine dokunmaz:** paketlenmemiş her çalıştırma (`npm run dev`, `npm start`, `npx electron .`)
  verisini proje içindeki `.dev-data/` klasöründe tutar; pencere başlığında "TEST verisi" yazar. Sıfırdan başlamak için bu klasörü sil.
- **Paketlenmiş uygulama gerçek veriyi kullanır:** `release/win-unpacked/Aphos.exe`, taşınabilir sürüm ve kurulum `%APPDATA%\Aphos` ile
  `%USERPROFILE%\Aphos` klasörlerini açar. Gerçek veri olan bilgisayarda bunlarla deneme yapma.
- **`npm run release` gerçek kullanıcıya gider:** kurulu uygulamalar yeni sürümü kendiliğinden görür. Sürüm yükseltme, paketleme ve
  yayın proje sahibinin kararıdır (CLAUDE.md, *Working agreements*).

## Sıradaki işler

Başlanmış ve bekleyen bir görev yok. Adaylar ve kimden cevap beklendiği CLAUDE.md'deki *Open items* bölümünde. Çoğu mali müşavirin
cevabına bağlı (muhasebe programı ve içe aktarma şablonu, belge türü kodları, klasör düzeni); biçimler tahmin edilmemeli.

### e-Beyan araştırması (2026-12-08, karar verilmedi)

Aphos'tan beyanname hazırlama / gönderme fikri için GİB'in yeni e-Beyan sistemi araştırıldı, kod yazılmadı.

- Entegratör belgeleri (beyanname başına OpenAPI): <https://ebeyan.gib.gov.tr/entegrator/docs/giris>
  (KDV1: <https://ebeyan.gib.gov.tr/api/kdv1/ebeyan-api-docs>)
- Başvuru kılavuzu: <https://ebeyan.gib.gov.tr/entegrator/files/e-Beyan%20Entegrasyon%20K%C4%B1lavuzu.pdf>
- KDV1 için Excel ile veri yükleme: <https://ebeyan.gib.gov.tr/beyan-doc/docs/kdv-beyannameleri/excel-ile-yukleme>
- API'nin şartları: onaylı entegrasyon başvurusu (kılavuz, e-beyanname yetkisi olan tüzel kişi mükelleflerden söz ediyor), izin listesine
  alınmış sabit gerçek IP ve ana kullanıcının *Entegrasyon Yönetimi* ekranından alınan Bearer token.
- Eski sistem (EBYN XML + BDP) ayrı: KDV beyannameleri e-Beyan'a geçti (İstanbul'da 2026/10 döneminden itibaren); BDP önceki dönemler ve
  onların düzeltmeleri için kalıyor.
