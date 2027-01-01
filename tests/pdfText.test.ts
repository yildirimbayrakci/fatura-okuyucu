import { describe, expect, it } from 'vitest'
import { invoiceFromText } from '../src/core/build'
import { parseFileNameHint, parsePageText, partyNameForId } from '../src/core/pdfText'

// GİB e-Arşiv portalı şablonundan (karekodsuz) metin katmanı; isimler ve kimlikler kurgusaldır.
const PORTAL_PAGE = `SAYIN
ÖRNEK PEYZAJ MADEN HAFRİYAT NAKLİYAT
TİCARET LİMİTED ŞİRKETİ
SERHAT MAH. MEHMET ZAHİT KOTKU CAD. NO:41/A
YENİMAHALLE ANKARA No:
Kapı No:
/ Türkiye
Web Sitesi:
E-Posta:
Tel: Fax:
Vergi Dairesi: İVEDİK VERGİ DAİRESİ MÜD.
VKN: 0199001050
Özelleştirme No: TR1.2
Senaryo: EARSIVFATURA
Fatura Tipi: TEVKIFAT
Fatura No: GIB2026000000163
Fatura Tarihi: 25-08-2026 12:12
Tevkifat Sebebi: 624-Yük Taşımacılığı Hizmeti [KDVGUT-(I/C-2.1.3.2.11)]
#YALNIZ: OnBeşBinDokuzYüzElli.TRY
AHMET YILMAZ
HACILAR Kapı No:150/1
06830 GÖLBAŞI/ Ankara / Türkiye
Tel: 05340000000 Fax:
Vergi Dairesi: GÖLBAŞI VERGİ DAİRESİ MÜD.
TCKN: 10000000146 e-Arşiv Fatura
ETTN: 94e9fca8-f2d3-49ba-a228-50154a3c0a68
Sıra
No Mal Hizmet Miktar Birim Fiyat
İskonto/
Arttırım
Oranı
KDV
Oranı KDV Tutarı Diğer Vergiler
Mal
Hizmet
Tutarı
1
Aksaray Ankara nakliye
bedeli
27,5 ton 500 TL %0,00 0,00 TL İskonto - %20,00 2.750,00 TL
KDV TEV KİFA T
(%20,00)=550,00 TL
13.750,00
TL
Mal Hizmet Toplam Tutarı 13.750,00 TL
Toplam İskonto 0,00 TL
Hesaplanan KDV(%20) 2.750,00 TL
Hesaplanan KDV Tevkifat(%20) 550,00 TL
Vergiler Dahil Toplam Tutar 16.500,00 TL
Ödenecek Tutar 15.950,00 TL`.split('\n')

describe('PDF metin katmanı', () => {
  it('etiketi ve numarası ayrı satırda olan taraflar (Ödeal e-Arşiv şablonu)', () => {
    const lines = `MEHMET ÖRNEK
Altındağ / Ankara
Vergi No
12345678950
Vergi Dairesi
Örnek Vergi Dairesi Müdürlüğü
E-Posta
ornek@example.com
İnternet Sitesi
http://
e-Arşiv Fatura
Nihai Tüketici
/ İlçe/ Şehir
T.C. Kimlik No
11111111111
İnternet Sitesi
http://
VersiyonTR1.2 / UBL 2.1
SenaryoEARSIVFATURA`.split('\n')
    expect(partyNameForId(lines, '12345678950')).toBe('MEHMET ÖRNEK')
    expect(partyNameForId(lines, '11111111111')).toBe('Nihai Tüketici')
    // Tek başına bir satırdaki telefon numarası taraf sınırı sayılmaz
    const withPhone = [...lines.slice(0, 2), 'Telefon', '05321234567', ...lines.slice(2)]
    expect(partyNameForId(withPhone, '12345678950')).toBe('MEHMET ÖRNEK')
  })

  it('başlık alanlarını ve toplamları okur', () => {
    const t = parsePageText(PORTAL_PAGE)
    expect(t).toMatchObject({
      no: 'GIB2026000000163',
      ettn: '94e9fca8-f2d3-49ba-a228-50154a3c0a68',
      date: '2026-08-25',
      scenario: 'EARSIVFATURA',
      type: 'TEVKIFAT',
      sellerId: '10000000146',
      buyerId: '0199001050',
      lineTotal: 13750,
      taxInclusive: 16500,
      payable: 15950,
      withholding: 550,
      vat: [{ rate: 20, amount: 2750 }],
    })
    expect(t.itemsText).toBe('Aksaray Ankara nakliye | bedeli')
  })

  it('satıcı ve alıcı unvanlarını bulur', () => {
    expect(partyNameForId(PORTAL_PAGE, '10000000146')).toBe('AHMET YILMAZ')
    expect(partyNameForId(PORTAL_PAGE, '0199001050')).toBe('ÖRNEK PEYZAJ MADEN HAFRİYAT NAKLİYAT TİCARET LİMİTED ŞİRKETİ')
  })

  it('karekodsuz sayfadan fatura üretir', () => {
    const inv = invoiceFromText(parsePageText(PORTAL_PAGE), PORTAL_PAGE, {
      kind: 'text',
      file: 'x.pdf',
      fileName: 'x.pdf',
      importedAt: '2026-09-23T00:00:00Z',
    })!
    expect(inv.vat).toEqual([{ rate: 20, base: 13750, amount: 2750 }])
    expect(inv.issues.filter((i) => i.level === 'warn')).toEqual([])
    expect(inv.seller.name).toBe('AHMET YILMAZ')
  })

  it('satıcı bloğu üstte, SAYIN altta olan şablon', () => {
    const lines = `ÖRNEK LOJİSTİK OTOMOTİV MADEN TARIM
TİCARET LİMİTED ŞİRKETİ
TURGUT ÖZAL MAHALLESİ 1467/1 CAD. NO:42
Tel: 5330000000
Vergi Dairesi: ULUS
VKN: 1099001213
e-FATURA
SAYIN
SABRİ ÖRNEK
SABRİ ÖRNEK
34(1530) Cad F Blok No:59
TCKN : 10000000146`.split('\n')
    expect(partyNameForId(lines, '1099001213')).toBe('ÖRNEK LOJİSTİK OTOMOTİV MADEN TARIM TİCARET LİMİTED ŞİRKETİ')
    expect(partyNameForId(lines, '10000000146')).toBe('SABRİ ÖRNEK')
  })

  it('pazaryeri şablonu: uzun KDV adı, sipariş bilgileri satıcı bloğunun üstünde', () => {
    // n11 / Groupe SEB biçimi (kurgusal): "Hesaplanan GERÇEK USULDE KATMA DEĞER VERGİSİ(%20)" iki satıra bölünmüş
    const lines = `SAYIN
ALİ ÖRNEK
ŞEKER MAH 1437. Cadde 28/13 ETİMESGUT
Vergi Dairesi: Etimesgut
VKN: 1000000009
Fatura Tipi: SATIS
Fatura No: INI2026000262684
Fatura Tarihi: 12-08-2026
Sipariş No: 4241266433
Sipariş Tarihi: 10-08-2026
2600278140
TEFAL
Sistem Belge No: 2600278140
Sevk Adresi: ŞEKER MAH Şeker Mh. 1437. Cadde 28/13 ETIMESGUT ANKARA
Ödeme Bilgileri
12/08/2026 3624.00 Açık Hesap
Mersis No: 0809-9001-9470-0011
Sip. Ref. No: 263118254427
Satış Kanalı: n11
ÖRNEK EV ALETLERİ TİC. A.Ş.
Sun Plaza Dereboyu Cad. Bilim Sok. No.5 K.2 34398 MASLAK
34485 SARIYER/ İSTANBUL
Tel: 2122902323 Fax:
Vergi Dairesi: BÜYÜK MÜKELLEFLER VERGİ DAİRESİ
VKN: 8099001947
Kod Mal Hizmet Miktar Birim
9100046963
-12/08/2026 1,0 Byte 3.020 TL
Mal Hizmet Toplam Tutarı 3.020,00 TL
Hesaplanan GERÇEK USULDE KATMA
DEĞER VERGİSİ(%20) 604,00 TL
Vergiler Dahil Toplam Tutar 3.624,00 TL
Ödenecek Tutar 3.624,00 TL`.split('\n')
    const t = parsePageText(lines)
    expect(t).toMatchObject({ date: '2026-08-12', sellerId: '8099001947', buyerId: '1000000009', vat: [{ rate: 20, amount: 604 }] })
    expect(partyNameForId(lines, '8099001947')).toBe('ÖRNEK EV ALETLERİ TİC. A.Ş.')
    const inv = invoiceFromText(t, lines, { kind: 'text', file: 'x.pdf', fileName: 'x.pdf', importedAt: '2026-09-27T00:00:00Z' })!
    expect(inv.vat).toEqual([{ rate: 20, base: 3020, amount: 604 }])
    expect(inv.otherTaxes).toBeUndefined()
  })

  it('"Tarih:" etiketi, yazılı KDV matrahı, toplamlar üstte (hepsiburada şablonu)', () => {
    const lines = `Mal Hizmet Toplam Tutarı: 832,50TL
KDV Matrahı (%20): 832,50TL
Hesaplanan GERÇEK USULDE KATMA DEĞER VERGİSİ (%20) : 166,50TL
Vergiler Dahil Toplam Tutar: 999,00TL
Ödenecek Tutar: 999,00TL
Örnek Ticaret Dayanıklı Tüketim Malları Limited Şirketi
29 Ekim Cad. No:11/C-Z1 Yenibosna Merkez Mah.
34197 BAHÇELİEVLER / İstanbul
Vergi Dairesi: MARMARA KUR. VERGİ DAİRESİ
BAŞKANLIĞI
VKN: 0199001106
SAYIN
ALİ ÖRNEK
06820 ETİMESGUT/ Ankara
VKN: 1000000009
ETTN: 25C8BB25-9371-4CF7-86A4-B4A9007BD2C6
Tarih: 17-08-2026
Fatura No: ECO2026000224563
Son Ödeme Tarihi: 06-08-2026
Satıcı Ürün Kodu Mal Hizmet Miktar
Birim
1S5736-05001-
Çelik Saklama Kabı
1,0Adet 832,5TL 832,50TL %20,00 166,50TL
* Kampanyalar: TOPLAM DESİ: 1.74
* Yalnız Dokuzyüzdoksandokuz Lira`.split('\n')
    const t = parsePageText(lines)
    expect(t).toMatchObject({ no: 'ECO2026000224563', date: '2026-08-17', vat: [{ rate: 20, amount: 166.5, base: 832.5 }], payable: 999 })
    expect(t.itemsText).toContain('Çelik Saklama Kabı')
    expect(t.itemsText).not.toContain('Kampanya')
    expect(partyNameForId(lines, '0199001106')).toBe('Örnek Ticaret Dayanıklı Tüketim Malları Limited Şirketi')
    expect(partyNameForId(lines, '1000000009')).toBe('ALİ ÖRNEK')
  })

  it('"FATURA ADRESİ" alıcı başlığı; alıcı bloğu satıcı kimliğinde biter', () => {
    const lines = `ÖRNEK TEKSTİL LTD. STİ
Abdi İpekçi Caddesi No: 19/1 Kat: 5 Harbiye Mah.
VKN: 4099001597
ITO Ticaret Sicil No: 647481
Yukarıdaki adrese iade kabul edilmemektedir.
FATURA ADRESİ
Ali Örnek
1437. Cadde 28/13 Şeker Mah
TCKN:11111111111`.split('\n')
    expect(partyNameForId(lines, '4099001597')).toBe('ÖRNEK TEKSTİL LTD. STİ')
    expect(partyNameForId(lines, '11111111111')).toBe('Ali Örnek')
    expect(parsePageText(lines)).toMatchObject({ sellerId: '4099001597', buyerId: '11111111111' })
  })

  it('dosya adı ipucu', () => {
    expect(parseFileNameHint('3099001440_ENERJİSA BAŞKENT ELEKTRİK PERA_ES02026001150272.pdf')).toEqual({
      id: '3099001440',
      name: 'ENERJİSA BAŞKENT ELEKTRİK PERA',
      no: 'ES02026001150272',
    })
    expect(parseFileNameHint('fatura.pdf')).toBeUndefined()
  })
})
