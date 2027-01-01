import { describe, expect, it } from 'vitest'
import { parseReceiptsFromOcr, type OcrLineIn } from '../src/core/receipt'
import { applyReceiptEdit, parseReceiptQr, receiptToInvoice } from '../src/core/receipt/toInvoice'

// Satırları [x, y, metin] olarak yerleştirip OCR çıktısı taklidi üretir (satır yüksekliği 30 px).
function lines(spec: [number, number, string][]): OcrLineIn[] {
  return spec.map(([x, y, text]) => {
    const w = text.length * 16
    return { text, score: 0.95, quad: [[x, y], [x + w, y], [x + w, y + 30], [x, y + 30]] }
  })
}

const LEFT: [number, number, string][] = [
  [100, 0, 'ÖRNEK OTOMOTİV YEDEK PARÇA'],
  [100, 40, 'SAN.VE TİC.LTD.ŞTİ.'],
  [100, 80, 'BAHÇEKAPI MAH. 2543.SOK.'],
  [100, 120, 'ETİMESGUT VD 9O99001980'], // O harfi: kontrol hanesiyle düzeltilmeli
  [100, 200, '13.07.2026'],
  [450, 200, 'Saat: 09:31'],
  [100, 240, 'Fiş No: 0001'],
  [100, 300, 'YEDEK PARÇA'],
  [350, 300, '%20'],
  [470, 300, '*7.500,00'],
  [100, 360, 'KDV'],
  [470, 360, '*1.250,00'],
  [100, 400, 'TOPLAM'],
  [470, 400, '*7.500,00'],
  [100, 460, 'Banka/Kredi Kartı *7.500,00'],
  [150, 520, 'Mastercard/Prepaid/OnUs'],
  [150, 560, 'TOPLAM 7.500,00 TL'], // banka slibi: ayrı fiş sayılmamalı
  [100, 640, 'Z No: 0069'],
  [400, 640, 'EKÜ No: 0001'],
  [160, 690, 'MF SD0024327007'],
]
const RIGHT: [number, number, string][] = [
  [1000, 0, 'HANZADE ETLİ EKMEK'],
  [1000, 40, 'AYVALI MAH. GAZZE CAD.'],
  [1000, 80, 'Keçiören / Ankara'],
  [1000, 120, 'YILDIRIMBEYAZIT VD'],
  [1000, 160, '4099001601'],
  [1000, 220, '10.07.2026'],
  [1300, 220, 'Saat: 17:27'],
  [1000, 260, 'Fiş No: 0017'],
  [1000, 320, 'Etli Ekmek Menü'],
  [1250, 360, '10'], // "%" okunamamış
  [1370, 360, '*1.770,00'],
  [1000, 400, 'İndirim'],
  [1370, 400, '-265,50'],
  [1000, 460, 'KDV'],
  [1370, 460, '*136,77'],
  [1000, 500, 'TOPLAM'],
  [1370, 500, '*1.504,50'],
  [1000, 560, 'Havale/EFT *1.504,50'],
]

describe('fiş okuma', () => {
  const found = parseReceiptsFromOcr(lines([...LEFT, ...RIGHT]))

  it('yan yana iki fişi ayırır, slipteki TOPLAM ayrı fiş sayılmaz', () => {
    expect(found).toHaveLength(2)
  })

  it('alanları okur ve kontrol hanesiyle VKN düzeltir', () => {
    const a = found.find((f) => f.fisNo === '1')!
    expect(a).toMatchObject({ taxId: '9099001980', date: '2026-07-13', time: '09:31', total: 7500, vatTotal: 1250, zNo: '69', ekuNo: '1', deviceSerial: 'SD0024327007' })
    expect(a.businessName).toBe('ÖRNEK OTOMOTİV YEDEK PARÇA SAN.VE TİC.LTD.ŞTİ.')
    expect(a.items).toEqual([{ name: 'YEDEK PARÇA', rate: 20, amount: 7500 }])
    expect(a.confidence).toBe(1)
  })

  it('indirimli, "%" işareti kaybolmuş fişte KDV ve toplamı doğrular', () => {
    const b = found.find((f) => f.fisNo === '17')!
    expect(b).toMatchObject({ taxId: '4099001601', total: 1504.5, vatTotal: 136.77, discount: 265.5 })
    expect(b.items[0]).toMatchObject({ name: 'Etli Ekmek Menü', rate: 10, amount: 1770 })
    expect(b.vatByRate).toEqual([{ rate: 10, gross: 1504.5, base: 1367.73, amount: 136.77 }])
    expect(b.payments[0]).toMatchObject({ type: 'Havale/EFT', amount: 1504.5 })
  })

  it('kayda çevirir, karekodla doğrular ve kullanıcı düzeltmesini uygular', () => {
    const b = found.find((f) => f.fisNo === '17')!
    const qr = parseReceiptQr('4099001601 10-07-2026 0017 MENU 1')
    expect(qr).toMatchObject({ taxId: '4099001601', date: '2026-07-10', fisNo: '17' })
    const inv = receiptToInvoice(b, { file: 'x.jpg', fileName: 'x.jpg', importedAt: '' }, qr)
    expect(inv).toMatchObject({ scenario: 'OKCFIS', type: 'FIS', taxInclusive: 1504.5, seller: { id: '4099001601' } })
    const edited = applyReceiptEdit(inv, { taxId: '4099001601', date: '2026-07-11', fisNo: '17', vatLines: [{ rate: 10, gross: 1000 }, { rate: 20, gross: 600 }] })
    expect(edited.key).toBe(inv.key)
    expect(edited.taxInclusive).toBe(1600)
    expect(edited.vat).toEqual([
      { rate: 20, base: 500, amount: 100 },
      { rate: 10, base: 909.09, amount: 90.91 },
    ])
    expect(edited.receipt?.reviewed).toBe(true)
  })
})
