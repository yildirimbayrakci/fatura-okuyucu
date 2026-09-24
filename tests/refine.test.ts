import { describe, expect, it } from 'vitest'
import { parseReceiptsFromOcr, type OcrLineIn } from '../src/core/receipt'
import { invoicesFromPhoto } from '../src/core/receipt/photo'
import { applyRefinement, bestOfVariants, pickBest, regionsToRefine, selectInRegion } from '../src/core/receipt/refine'
import { applyReread } from '../src/core/receipt/toInvoice'

// Satırları [x, y, metin] olarak yerleştirip OCR çıktısı taklidi üretir (satır yüksekliği 30 px).
function lines(spec: [number, number, string][]): OcrLineIn[] {
  return spec.map(([x, y, text]) => {
    const w = text.length * 16
    return { text, score: 0.95, quad: [[x, y], [x + w, y], [x + w, y + 30], [x, y + 30]] }
  })
}

/** Tam okunmuş fiş; `blur` verilen satırlar ilk okumada bozuk okunmuş gibi değiştirilir. */
function receipt(x: number, blur: Record<number, string> = {}): [number, number, string][] {
  const rows: [number, number, string][] = [
    [x, 0, 'ÖRNEK OTOMOTİV YEDEK PARÇA'],
    [x, 40, 'SAN.VE TİC.LTD.ŞTİ.'],
    [x, 80, 'BAHÇEKAPI MAH. 2543.SOK.'],
    [x, 120, 'ETİMESGUT VD 9050306791'],
    [x, 200, '13.07.2026'],
    [x + 350, 200, 'Saat: 09:31'],
    [x, 240, 'Fiş No: 0001'],
    [x, 300, 'YEDEK PARÇA'],
    [x + 250, 300, '%20'],
    [x + 370, 300, '*7.500,00'],
    [x, 360, 'KDV'],
    [x + 370, 360, '*1.250,00'],
    [x, 400, 'TOPLAM'],
    [x + 370, 400, '*7.500,00'],
    [x, 460, 'NAKİT *7.500,00'],
    [x, 540, 'Z No: 0069'],
    [x + 300, 540, 'EKÜ No: 0001'],
  ]
  return rows.map(([rx, ry, t], i) => [rx, ry, blur[i] ?? t])
}

// İlk okumada tarih ve KDV bozuk (soluk baskı)
const BLURRED = { 4: '1B.O7.2O2', 11: '*1.2S0,0' }

describe('ikinci okuma', () => {
  const first = parseReceiptsFromOcr(lines(receipt(100, BLURRED)))[0]
  const clean = parseReceiptsFromOcr(lines(receipt(100)))[0]

  it('ilk okuma kontrollerden geçmiyor, temiz okuma geçiyor', () => {
    expect(first.confidence).toBeLessThan(1)
    expect(clean.confidence).toBe(1)
  })

  it('kipe göre yeniden okunacak bölgeler', () => {
    expect(regionsToRefine([first, clean], 'fast')).toEqual([])
    expect(regionsToRefine([first, clean], 'suspicious')).toEqual([first.region])
    expect(regionsToRefine([first, clean], 'all')).toHaveLength(2)
  })

  it('kesilen görüntüde komşu fişten taşan parçayı değil, hedef fişi seçer', () => {
    const crop = parseReceiptsFromOcr(lines([...receipt(100), ...receipt(700).slice(0, 14)]))
    expect(crop.length).toBeGreaterThanOrEqual(1)
    expect(selectInRegion(crop, first.region)?.date).toBe('2026-07-13')
    expect(selectInRegion(crop, { x: 5000, y: 5000, w: 100, h: 100 })).toBeUndefined()
  })

  it('en çok kontrolü geçen okuma seçilir; bölge ilk okumanınki kalır', () => {
    const r = pickBest(first, [clean])
    expect(r.refined).toBe(true)
    expect(r.receipt.confidence).toBe(1)
    expect(r.receipt.date).toBe('2026-07-13')
    expect(r.receipt.region).toEqual(first.region)
    // Daha kötü ek okuma, iyi ilk okumanın yerini almaz
    expect(pickBest(clean, [first]).receipt.confidence).toBe(1)
  })

  it('seçilen okumada eksik alanlar diğer okumadan tamamlanır ve kontroller yeniden hesaplanır', () => {
    const noDate = parseReceiptsFromOcr(lines(receipt(100, { 4: '' }).filter(([, , t]) => t)))[0]
    expect(noDate.date).toBeUndefined()
    const onlyDate = { ...first, date: '2026-07-13' }
    const r = pickBest(noDate, [{ ...onlyDate, confidence: 0 }])
    expect(r.receipt.date).toBe('2026-07-13')
    expect(r.receipt.checks.find((c) => c.name === 'tarih')?.ok).toBe(true)
    expect(r.receipt.confidence).toBeGreaterThan(noDate.confidence)
  })

  it('fotoğraftan kayıt: ek okuma verilirse düzelen fiş kullanılır ve not düşülür', () => {
    const ocr = { width: 2000, height: 1000, lines: lines(receipt(100, BLURRED)) }
    const ref = { file: 'x.jpg', fileName: 'x.jpg' }
    const plain = invoicesFromPhoto(ocr, [], ref, '')
    expect(plain.invoices[0].receipt?.confidence).toBeLessThan(1)
    const refine = [{ region: first.region, variants: [{ lines: lines(receipt(100)) }] }]
    const better = invoicesFromPhoto(ocr, [], ref, '', refine)
    const inv = better.invoices[0]
    expect(inv.receipt?.confidence).toBe(1)
    expect(inv.date).toBe('2026-07-13')
    expect(inv.issues.some((i) => /yeniden okundu/.test(i.msg))).toBe(true)
    // Bölgesi eşleşmeyen ek okuma yok sayılır
    expect(applyRefinement(first, [{ region: { x: 1, y: 1, w: 1, h: 1 }, variants: [{ lines: lines(receipt(100)) }] }]).refined).toBe(false)
  })

  it('elle yeniden okuma: kayıt anahtarı, mükellef, iş durumu ve not korunur, fiş yeniden kontrol bekler', () => {
    const ocr = { width: 2000, height: 1000, lines: lines(receipt(100, BLURRED)) }
    const inv = invoicesFromPhoto(ocr, [], { file: 'x.jpg', fileName: 'x.jpg' }, '').invoices[0]
    const edited = { ...inv, clientId: 'm1', note: 'not', work: { m1: { status: 'ask' as const, question: '?' } }, receipt: { ...inv.receipt!, reviewed: true } }
    const best = bestOfVariants([{ lines: lines(receipt(100)) }], inv.source.region!)!
    const next = applyReread(edited, best)
    expect(next.key).toBe(inv.key)
    expect(next).toMatchObject({ clientId: 'm1', note: 'not', date: '2026-07-13', work: edited.work })
    expect(next.receipt?.reviewed).toBeUndefined()
    expect(next.receipt?.confidence).toBe(1)
    expect(next.source.region).toEqual(inv.source.region)
  })
})
