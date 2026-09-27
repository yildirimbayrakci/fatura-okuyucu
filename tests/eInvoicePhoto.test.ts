// Fotoğrafı çekilmiş e-Arşiv / e-Fatura: OCR kutularından satır dizme, karekodun büyütülerek yeniden denenmesi,
// karekod okunamazsa metinden okuma. Kutular ve kimlikler kurgusaldır.

import { describe, expect, it } from 'vitest'
import type { RasterImage } from '../src/core/pdfium'
import { looksLikeEInvoice, photoDocLines } from '../src/core/receipt/docLines'
import type { OcrLineIn } from '../src/core/receipt/layout'
import { invoicesFromPhoto, readPhotoCodes, type PhotoCode } from '../src/core/receipt/photo'

/** x, y: sol üst köşe; yükseklik h (varsayılan 16), genişlik harf başına 8 piksel. */
function box(text: string, x: number, y: number, h = 16): OcrLineIn {
  const w = text.length * 8
  return { text, score: 0.95, quad: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] }
}

// Sol sütunda satıcı ve alıcı (etiket ile değer ayrı kutularda), sağ sütunda fatura bilgileri ve toplamlar
const PAGE: OcrLineIn[] = [
  box('ÖRNEK', 60, 40, 40),
  box('e-Arşiv Fatura', 540, 60),
  box('Örnek Pazarlama A.Ş.', 60, 120),
  box('KARAAGAC CAD NO 6/2 Beyoğlu / İSTANBUL', 60, 145),
  box('Vergi Dairesi', 80, 170),
  box('KASIMPAŞA', 220, 170),
  box('VKN', 80, 195),
  box('0730433545', 220, 195),
  box('SAYIN', 60, 250),
  box('Ali Örnek', 60, 275),
  box('1437. Cadde 28/13 Etimesgut', 60, 300),
  box('TCKN', 80, 325),
  box(':', 190, 325),
  box('11111111111', 220, 325),
  box('ETTN: 6329ee45-0c67-43a4-831c-013c2d2c2e12', 60, 360),
  box('Fatura No:', 850, 250),
  box('EA12026000262906', 960, 250),
  box('Fatura Tarihi:', 850, 275),
  box('27-08-2026', 960, 275),
  box('Mal Hizmet Toplam Tutarı:', 800, 500),
  box('1.000,00 TL', 1020, 500),
  box('Hesaplanan KDV(%20):', 800, 525),
  box('200,00 TL', 1020, 525),
  box('Vergiler Dahil Toplam Tutar:', 800, 550),
  box('1.200,00 TL', 1020, 550),
  box('Ödenecek Tutar:', 800, 575),
  box('1.200,00 TL', 1020, 575),
]
const OCR = { width: 1150, height: 1600, lines: PAGE }
const REF = { file: 'x.jpeg', fileName: 'x.jpeg' }
const QR =
  '{"vkntckn":"0730433545","avkntckn":"11111111111","senaryo":"EARSIVFATURA","tip":"SATIS","tarih":"2026-08-27","no":"EA12026000262906","ettn":"6329ee45-0c67-43a4-831c-013c2d2c2e12","malhizmettoplam":"1000.00","kdvmatrah(20)":"1000.00","hesaplanankdv(20)":"200.00","vergidahil":"1200.00","odenecek":"1200.00"}'

describe('fotoğraftaki e-Arşiv / e-Fatura', () => {
  it('OCR kutularını sütun sütun, etiketi değeriyle birleştirerek dizer', () => {
    expect(looksLikeEInvoice(PAGE)).toBe(true)
    expect(looksLikeEInvoice([box('TOPLAM *120,00', 0, 0), box('FİŞ NO: 0012', 0, 20)])).toBe(false)
    const lines = photoDocLines(OCR)
    expect(lines).toContain('VKN 0730433545')
    expect(lines).toContain('TCKN : 11111111111')
    expect(lines).toContain('Fatura No: EA12026000262906')
    // sol sütun önce: alıcı bloğu satıcının hemen altında, sağ sütundaki fatura no'dan önce
    expect(lines.indexOf('Ali Örnek')).toBeLessThan(lines.indexOf('Fatura No: EA12026000262906'))
    expect(lines[0]).toBe('ÖRNEK')
    expect(photoDocLines(OCR, { dropLogos: true })[0]).toBe('Örnek Pazarlama A.Ş.')
  })

  it('karekoddan okur, unvanları yazılardan alır', () => {
    const r = invoicesFromPhoto(OCR, [{ text: QR, x: 1000, y: 100 }], REF, '2026-09-27T00:00:00Z')
    expect(r.problems).toEqual([])
    expect(r.invoices).toHaveLength(1)
    const inv = r.invoices[0]
    expect(inv.source.kind).toBe('photo')
    expect(inv.seller).toEqual({ id: '0730433545', name: 'Örnek Pazarlama A.Ş.' })
    expect(inv.buyer).toEqual({ id: '11111111111', name: 'Ali Örnek' })
  })

  it('karekod okunamazsa yazılardan okur (fiş sanmaz)', () => {
    const r = invoicesFromPhoto(OCR, [], REF, '2026-09-27T00:00:00Z')
    expect(r.invoices).toHaveLength(1)
    const inv = r.invoices[0]
    expect(inv).toMatchObject({ no: 'EA12026000262906', date: '2026-08-27', payable: 1200, taxInclusive: 1200 })
    expect(inv.vat).toEqual([{ rate: 20, base: 1000, amount: 200 }])
    expect(inv.seller.id).toBe('0730433545')
    expect(inv.issues.some((i) => i.level === 'warn' && /Karekod okunamadı/.test(i.msg))).toBe(true)
  })

  it('karekod ve bilgiler okunamazsa açık bir sorun bildirir', () => {
    const r = invoicesFromPhoto({ ...OCR, lines: PAGE.filter((l) => !/Tutar|TL$/.test(l.text)) }, [], REF, '2026-09-27T00:00:00Z')
    expect(r.invoices).toEqual([])
    expect(r.problems).toHaveLength(1)
    expect(r.problems[0]).toMatch(/karekodu okunamadı/)
  })

  it('fatura karekodu çıkmazsa görüntü büyütülerek yeniden denenir (yalnız e-belgede)', async () => {
    const img: RasterImage = { data: new Uint8ClampedArray(100 * 50 * 4), width: 100, height: 50 }
    const sizes: number[] = []
    // Kurgusal çözücü: yalnız 250 piksel genişliğindeki görüntüde (2.5x) karekodu bulur
    const read = async (im: RasterImage): Promise<PhotoCode[]> => {
      sizes.push(im.width)
      return im.width === 250 ? [{ text: QR, x: 125, y: 50 }] : []
    }
    const codes = await readPhotoCodes(img, read, true)
    expect(sizes).toEqual([100, 150, 250])
    expect(codes).toEqual([{ text: QR, x: 50, y: 20 }])
    sizes.length = 0
    expect(await readPhotoCodes(img, read, false)).toEqual([])
    expect(sizes).toEqual([100])
  })
})
