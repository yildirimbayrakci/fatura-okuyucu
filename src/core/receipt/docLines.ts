// Fotoğrafı çekilmiş (ya da ekran görüntüsü alınmış) e-Arşiv / e-Fatura: OCR kutularını PDF metin katmanına benzer satırlara
// dizer; böylece pdfText.ts'teki okuyucular (unvan, fatura no, tarih, toplamlar) fotoğrafta da kullanılabilir.
// Sayfa iki sütun sayılır (solda satıcı / alıcı blokları, sağda fatura bilgileri ve toplamlar): önce sol sütun yukarıdan
// aşağı, sonra sağ sütun. Satırdaki büyük boşluk ayrı parça demektir; yalnız etiketten oluşan parça ("VKN", "Fatura No:")
// sağındaki değerle birleştirilir.

import { A4_MARK, foldReceipt, groupRows, median, toBoxes, type Box, type OcrLineIn } from './layout'

/** Fotoğrafta e-Arşiv / e-Fatura var mı: belge başlığı ve fatura no / ETTN. */
export function looksLikeEInvoice(lines: { text: string }[]): boolean {
  const text = lines.map((l) => l.text).join('\n')
  return /e-?\s*Ar[şs]iv\s*Fatura|e-?\s*Fatura\b/i.test(text) && /ETTN|Fatura\s*No/i.test(text)
}

/**
 * Fotoğraftaki belge A4 e-Arşiv / e-Fatura sayfası mı ("Senaryo", "Özelleştirme No" yazar). Fiş gibi basılmış e-Arşiv
 * (BİM, Pavo) değildir: o fişler fotoğrafta yazar kasa fişleriyle birlikte ayrı ayrı okunur.
 */
export function isA4EInvoice(lines: { text: string }[]): boolean {
  return looksLikeEInvoice(lines) && lines.some((l) => A4_MARK.test(foldReceipt(l.text)))
}

const LABEL_ONLY =
  /^(?::|.{1,40}:|VKN|TCKN|V\.?\s*K\.?\s*N\.?|T\.?\s*C\.?\s*K\.?\s*N\.?|Vergi\s*Dairesi|Telefon|Tel|Faks|Fax|Web\s*Sitesi|E-?\s*Posta|Ticaret\s*Sicil\s*No|Mersis\s*No)$/i

export interface DocLinesOptions {
  /** Logo yazılarını at ("GRUNDIG", "H&M"): tek sözcük, rakamsız ve sayfadaki yazılardan belirgin büyük. Unvan ararken. */
  dropLogos?: boolean
}

export function photoDocLines(ocr: { width: number; lines: OcrLineIn[] }, opts: DocLinesOptions = {}): string[] {
  let boxes = toBoxes(ocr.lines)
  if (!boxes.length) return []
  const H = median(boxes.map((b) => b.h))
  if (opts.dropLogos) boxes = boxes.filter((b) => !(b.h > 1.35 * H && !/[\d\s]/.test(b.text)))
  const W = ocr.width || Math.max(...boxes.map((b) => b.x2))
  const left: string[] = []
  const right: string[] = []
  for (const row of groupRows(boxes)) {
    const parts: Box[][] = []
    for (const b of row) {
      const last = parts[parts.length - 1]
      if (last && b.x1 - last[last.length - 1].x2 <= 3 * H) last.push(b)
      else parts.push([b])
    }
    const merged: Box[][] = []
    for (const p of parts) {
      const prev = merged[merged.length - 1]
      if (prev && LABEL_ONLY.test(prev.map((b) => b.text).join(' ').trim())) prev.push(...p)
      else merged.push(p)
    }
    for (const p of merged) {
      const cx = (Math.min(...p.map((b) => b.x1)) + Math.max(...p.map((b) => b.x2))) / 2
      ;(cx < 0.45 * W ? left : right).push(p.map((b) => b.text).join(' '))
    }
  }
  return [...left, ...right]
}
