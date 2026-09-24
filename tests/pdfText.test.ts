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
VKN: 0690043212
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
  it('başlık alanlarını ve toplamları okur', () => {
    const t = parsePageText(PORTAL_PAGE)
    expect(t).toMatchObject({
      no: 'GIB2026000000163',
      ettn: '94e9fca8-f2d3-49ba-a228-50154a3c0a68',
      date: '2026-08-25',
      time: '12:12',
      scenario: 'EARSIVFATURA',
      type: 'TEVKIFAT',
      sellerId: '10000000146',
      buyerId: '0690043212',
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
    expect(partyNameForId(PORTAL_PAGE, '0690043212')).toBe('ÖRNEK PEYZAJ MADEN HAFRİYAT NAKLİYAT TİCARET LİMİTED ŞİRKETİ')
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
VKN: 1270705309
e-FATURA
SAYIN
SABRİ ÖRNEK
SABRİ ÖRNEK
34(1530) Cad F Blok No:59
TCKN : 10000000146`.split('\n')
    expect(partyNameForId(lines, '1270705309')).toBe('ÖRNEK LOJİSTİK OTOMOTİV MADEN TARIM TİCARET LİMİTED ŞİRKETİ')
    expect(partyNameForId(lines, '10000000146')).toBe('SABRİ ÖRNEK')
  })

  it('dosya adı ipucu', () => {
    expect(parseFileNameHint('3350432123_ENERJİSA BAŞKENT ELEKTRİK PERA_ES02026001150272.pdf')).toEqual({
      id: '3350432123',
      name: 'ENERJİSA BAŞKENT ELEKTRİK PERA',
      no: 'ES02026001150272',
    })
    expect(parseFileNameHint('fatura.pdf')).toBeUndefined()
  })
})
