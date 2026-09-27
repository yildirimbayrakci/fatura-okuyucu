// Bir fotoğrafın OCR sonucu + karekodlarından kayıtlar: yazar kasa fişleri, (fotoğrafı çekilmiş) e-Arşiv/e-Fatura ya da
// araç satış sözleşmesi.

import { invoiceFromQr, invoiceFromText } from '../build'
import { partyNameForId, parsePageText } from '../pdfText'
import { upscaleSmooth, type RasterImage } from '../pdfium'
import { parseQrPayload } from '../qr'
import type { Invoice } from '../types'
import { isVehicleContract, parseVehicleContract, vehicleToInvoice } from '../vehicle'
import { looksLikeEInvoice, photoDocLines } from './docLines'
import { parseReceiptsFromOcr, type OcrLineIn } from './index'
import { applyRefinement, type RefineInput } from './refine'
import { parseReceiptQr, receiptToInvoice } from './toInvoice'

export interface PhotoCode {
  text: string
  /** Karekodun merkezi (özgün fotoğraf pikselleri). */
  x: number
  y: number
}

/** Karekod çözücü (ortama göre: worker'da / testte zxing-wasm). */
export type PhotoCodeReader = (img: RasterImage) => Promise<PhotoCode[]>

/** Büyütme denemeleri (sırayla; ilk tutan yeter). Örnek ekran görüntüsünde 2x tutmuyor, 1.5x / 2.5x / 3x tutuyor. */
const UPSCALE_FACTORS = [1.5, 2.5, 3]
/** Büyütülen görüntünün en çok piksel sayısı (büyük fotoğrafta modüller zaten yeterince iri) */
const UPSCALE_MAX_PIXELS = 16_000_000

/**
 * Fotoğraftaki karekodlar. e-Arşiv / e-Fatura görünen fotoğrafta fatura karekodu ilk okumada çıkmazsa görüntü kübik
 * büyütülerek yeniden denenir (düşük çözünürlüklü ekran görüntüsündeki sık karekod). Konumlar özgün piksellerdedir.
 */
export async function readPhotoCodes(img: RasterImage, read: PhotoCodeReader, eInvoice: boolean): Promise<PhotoCode[]> {
  const codes = await read(img)
  const hasInvoiceQr = (list: PhotoCode[]) => list.some((c) => parseQrPayload(c.text).ok)
  if (!eInvoice || hasInvoiceQr(codes)) return codes
  const limit = Math.sqrt(UPSCALE_MAX_PIXELS / (img.width * img.height))
  for (const factor of UPSCALE_FACTORS) {
    if (factor > limit) break
    const found = (await read(upscaleSmooth(img, factor))).map((c) => ({ ...c, x: c.x / factor, y: c.y / factor }))
    for (const c of found) if (!codes.some((o) => o.text === c.text)) codes.push(c)
    if (hasInvoiceQr(found)) break
  }
  return codes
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

  // 1) Fotoğrafı çekilmiş e-Fatura / e-Arşiv: GİB karekodu doğrudan okunur; unvanlar karekodda yok, OCR metninden alınır.
  let invoiceQr = false
  let nameLines: string[] | undefined
  for (const c of codes) {
    const r = parseQrPayload(c.text)
    if (!r.ok) continue
    invoiceQr = true
    const inv = invoiceFromQr(r.data, c.text, undefined, undefined, { ...src, kind: 'photo' })
    inv.issues.push({ level: 'info', msg: 'Fotoğraftaki e-belge karekodundan okundu' })
    nameLines ??= photoDocLines(ocr, { dropLogos: true })
    for (const party of [inv.seller, inv.buyer]) if (party.id && !party.name) party.name = partyNameForId(nameLines, party.id)
    if (!invoices.some((i) => i.key === inv.key)) invoices.push(inv)
  }

  // 1b) Karekodu okunamayan e-Arşiv / e-Fatura: PDF metin okuyucusu OCR satırlarıyla denenir; fiş sanılmasın.
  const eInvoice = !invoiceQr && looksLikeEInvoice(ocr.lines)
  if (eInvoice) {
    const text = parsePageText(photoDocLines(ocr))
    const inv = invoiceFromText(text, photoDocLines(ocr, { dropLogos: true }), { ...src, kind: 'photo' })
    if (inv) {
      inv.issues = inv.issues.map((i) =>
        /^Karekod bulunamadı/.test(i.msg) ? { level: 'warn', msg: 'Karekod okunamadı; bilgiler fotoğraftaki yazılardan okundu, kontrol edin' } : i,
      )
      invoices.push(inv)
    } else {
      problems.push("Fotoğraftaki e-Arşiv / e-Fatura'nın karekodu okunamadı ve bilgileri yazılardan eksik okundu. Karekodu net ve büyük çekmeyi ya da PDF'ini yüklemeyi deneyin.")
    }
  }

  // 2) Yazar kasa fişleri
  let receipts = parseReceiptsFromOcr(ocr.lines)
  // Fotoğrafta e-belge varsa, "TOPLAM İSKONTO" gibi satırlar fiş sanılmasın: yalnız ÖKC işaretli fişler kalsın.
  if (invoiceQr || eInvoice) receipts = receipts.filter((r) => r.fisNo || r.zNo || r.ekuNo)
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

  if (!invoices.length && !eInvoice) {
    problems.push(
      ocr.lines.length
        ? 'Fotoğrafta fiş bulunamadı (TOPLAM satırı okunamadı). Fişleri düz, net ve aydınlık çekmeyi deneyin.'
        : 'Fotoğrafta yazı bulunamadı',
    )
  }
  return { invoices, problems }
}
