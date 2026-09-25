// Bir fotoğrafın OCR sonucu + karekodlarından kayıtlar: yazar kasa fişleri, (fotoğrafı çekilmiş) e-Arşiv/e-Fatura ya da
// araç satış sözleşmesi.

import { invoiceFromQr } from '../build'
import { parseQrPayload } from '../qr'
import type { Invoice } from '../types'
import { isVehicleContract, parseVehicleContract, vehicleToInvoice } from '../vehicle'
import { parseReceiptsFromOcr, type OcrLineIn } from './index'
import { applyRefinement, type RefineInput } from './refine'
import { parseReceiptQr, receiptToInvoice } from './toInvoice'

export interface PhotoCode {
  text: string
  /** Karekodun merkezi (özgün fotoğraf pikselleri). */
  x: number
  y: number
}

export interface PhotoOcr {
  width: number
  height: number
  lines: OcrLineIn[]
}

export interface PhotoRef {
  file: string
  fileName: string
  entry?: string
}

/**
 * refine: zor okunan fişlerin büyük boyutlu / iyileştirilmiş ek okumaları (Ayarlar › Fiş okuma).
 * Verilmezse yalnız ilk okuma kullanılır.
 * stamp: araç satış sözleşmesinde belge no damgasının mavi mürekkep okuması (bkz. vehicle.ts stampRegion).
 */
export function invoicesFromPhoto(
  ocr: PhotoOcr,
  codes: PhotoCode[],
  ref: PhotoRef,
  importedAt: string,
  refine?: RefineInput[],
  stamp?: OcrLineIn[],
): { invoices: Invoice[]; problems: string[] } {
  const invoices: Invoice[] = []
  const problems: string[] = []
  const src = { file: ref.file, fileName: ref.fileName, entry: ref.entry, importedAt }

  // Araç satış sözleşmesi: fotoğrafın tamamı tek belgedir
  if (isVehicleContract(ocr.lines)) {
    const p = parseVehicleContract(ocr, stamp)
    if (p.price === undefined && !p.seller.id && !p.buyer.id) {
      return { invoices, problems: ['Araç satış sözleşmesi okunamadı (satış bedeli ve taraflar bulunamadı). Belgeyi düz, net ve tamamı görünecek şekilde çekin.'] }
    }
    return { invoices: [vehicleToInvoice(p, src)], problems }
  }

  // 1) Fotoğrafı çekilmiş e-Fatura / e-Arşiv: GİB karekodu doğrudan okunur.
  let invoiceQr = false
  for (const c of codes) {
    const r = parseQrPayload(c.text)
    if (!r.ok) continue
    invoiceQr = true
    const inv = invoiceFromQr(r.data, c.text, undefined, undefined, { ...src, kind: 'photo' })
    inv.issues.push({ level: 'info', msg: 'Fotoğraftaki e-belge karekodundan okundu' })
    if (!invoices.some((i) => i.key === inv.key)) invoices.push(inv)
  }

  // 2) Yazar kasa fişleri
  let receipts = parseReceiptsFromOcr(ocr.lines)
  // Fotoğrafta e-belge varsa, "TOPLAM İSKONTO" gibi satırlar fiş sanılmasın: yalnız ÖKC işaretli fişler kalsın.
  if (invoiceQr) receipts = receipts.filter((r) => r.fisNo || r.zNo || r.ekuNo)
  const receiptQrs = codes.map((c) => ({ c, q: parseReceiptQr(c.text) })).filter((x) => x.q)
  for (const first of receipts) {
    const { receipt: p, refined } = applyRefinement(first, refine)
    if (p.total === undefined && p.confidence < 0.4) {
      problems.push(`Bir fiş bölgesi okunamadı (${p.rows.slice(0, 2).join(' / ') || 'metin yok'})`)
      continue
    }
    const { x, y, w, h } = p.region
    const qr = receiptQrs.find(({ c }) => c.x >= x && c.x <= x + w && c.y >= y && c.y <= y + h)?.q ?? undefined
    const inv = receiptToInvoice(p, src, qr)
    if (refined) inv.issues.push({ level: 'info', msg: `Büyük boyutta yeniden okundu (ilk okuma güveni %${Math.round(first.confidence * 100)})` })
    if (!invoices.some((i) => i.key === inv.key)) invoices.push(inv)
  }

  if (!invoices.length) {
    problems.push(
      ocr.lines.length
        ? 'Fotoğrafta fiş bulunamadı (TOPLAM satırı okunamadı). Fişleri düz, net ve aydınlık çekmeyi deneyin.'
        : 'Fotoğrafta yazı bulunamadı',
    )
  }
  return { invoices, problems }
}
