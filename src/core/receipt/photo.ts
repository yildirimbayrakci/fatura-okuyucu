// Bir fotoğrafın OCR sonucu + karekodlarından kayıtlar: yazar kasa fişleri, fiş gibi basılmış e-Arşiv faturalar (BİM, Pavo…),
// fotoğrafı çekilmiş A4 e-Arşiv/e-Fatura ya da araç satış sözleşmesi.

import { invoiceFromQr, invoiceFromText } from '../build'
import { partyNameForId, parsePageText } from '../pdfText'
import { cropRaster, upscaleSmooth, type RasterImage } from '../pdfium'
import { parseQrPayload } from '../qr'
import type { Invoice } from '../types'
import { isVehicleContract, parseVehicleContract, vehicleToInvoice } from '../vehicle'
import { looksLikeEInvoice, photoDocLines } from './docLines'
import { parsePhotoDocs, type OcrLineIn } from './index'
import { applyRefinement, type Rect, type RefineInput } from './refine'
import { slipToInvoice } from './slip'
import { parseReceiptQr, receiptToInvoice } from './toInvoice'

export interface PhotoCode {
  text: string
  /** Karekodun merkezi (özgün fotoğraf pikselleri). */
  x: number
  y: number
}

/** Karekod çözücü (ortama göre: worker'da / testte zxing-wasm). denoise: zxing'in gürültü giderme denemesi (yavaş). */
export type PhotoCodeReader = (img: RasterImage, opts?: { denoise?: boolean }) => Promise<PhotoCode[]>

/** Büyütme denemeleri (sırayla; ilk tutan yeter). Örnek ekran görüntüsünde 2x tutmuyor, 1.5x / 2.5x / 3x tutuyor. */
const UPSCALE_FACTORS = [1.5, 2.5, 3]
/** Büyütülen görüntünün en çok piksel sayısı (büyük fotoğrafta modüller zaten yeterince iri) */
const UPSCALE_MAX_PIXELS = 16_000_000
/**
 * e-Arşiv fişi bölgesinde karekod denemeleri. Termal baskıdaki karekod bozuk / bulanık olabiliyor: örneklerde bölge kesilince
 * gürültü gidermeyle 1x ya da 2.5x büyütmeyle çözülenler var.
 */
const SLIP_ATTEMPTS: { factor: number; denoise?: boolean }[] = [{ factor: 1, denoise: true }, { factor: 2.5 }, { factor: 2, denoise: true }]

const isInvoiceQr = (c: PhotoCode) => parseQrPayload(c.text).ok

/** Fiş bölgesi + altında karekod payı (karekod son yazı satırının altında kalabilir). */
function slipArea(r: Rect): Rect {
  const m = 0.1 * r.w
  return { x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + r.w }
}

const inRect = (c: PhotoCode, r: Rect) => c.x >= r.x && c.x <= r.x + r.w && c.y >= r.y && c.y <= r.y + r.h

/**
 * Fotoğraftaki karekodlar. e-Arşiv / e-Fatura görünen fotoğrafta fatura karekodu ilk okumada çıkmazsa görüntü kübik
 * büyütülerek yeniden denenir (düşük çözünürlüklü ekran görüntüsündeki sık karekod). slips: fiş biçimli e-Arşiv bölgeleri
 * (slipRegions); bölgesinde fatura karekodu çıkmayan fiş kesilip yeniden denenir. Konumlar özgün piksellerdedir.
 */
export async function readPhotoCodes(img: RasterImage, read: PhotoCodeReader, eInvoice: boolean, slips: Rect[] = []): Promise<PhotoCode[]> {
  const codes = await read(img)
  const add = (found: PhotoCode[]) => {
    for (const c of found) if (!codes.some((o) => o.text === c.text)) codes.push(c)
  }
  if (eInvoice && !slips.length && !codes.some(isInvoiceQr)) {
    const limit = Math.sqrt(UPSCALE_MAX_PIXELS / (img.width * img.height))
    for (const factor of UPSCALE_FACTORS) {
      if (factor > limit) break
      const found = (await read(upscaleSmooth(img, factor))).map((c) => ({ ...c, x: c.x / factor, y: c.y / factor }))
      add(found)
      if (found.some(isInvoiceQr)) break
    }
  }
  for (const s of slips) {
    const area = slipArea(s)
    if (codes.some((c) => isInvoiceQr(c) && inRect(c, area))) continue
    const crop = cropRaster(img, area)
    const x0 = Math.max(0, Math.floor(area.x))
    const y0 = Math.max(0, Math.floor(area.y))
    for (const { factor, denoise } of SLIP_ATTEMPTS) {
      if (crop.width * crop.height * factor * factor > UPSCALE_MAX_PIXELS) continue
      const found = (await read(factor === 1 ? crop : upscaleSmooth(crop, factor), { denoise })).map((c) => ({ ...c, x: x0 + c.x / factor, y: y0 + c.y / factor }))
      add(found)
      if (found.some(isInvoiceQr)) break
    }
  }
  return codes
}

/** Fiş biçimli e-Arşiv faturaların bölgeleri (karekodu bölgede yeniden aramak için). */
export function slipRegions(lines: OcrLineIn[]): Rect[] {
  return parsePhotoDocs(lines).slips.map((s) => s.region)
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
  const push = (inv: Invoice) => {
    if (!invoices.some((i) => i.key === inv.key)) invoices.push(inv)
  }

  // Araç satış sözleşmesi: fotoğrafın tamamı tek belgedir
  if (isVehicleContract(ocr.lines)) {
    const p = parseVehicleContract(ocr, stamp)
    if (p.price === undefined && !p.seller.id && !p.buyer.id) {
      return { invoices, problems: ['Araç satış sözleşmesi okunamadı (satış bedeli ve taraflar bulunamadı). Belgeyi düz, net ve tamamı görünecek şekilde çekin.'] }
    }
    return { invoices: [vehicleToInvoice(p, src)], problems }
  }

  const { receipts: found, slips } = parsePhotoDocs(ocr.lines)
  const used = new Set<PhotoCode>()

  // 1) Fiş gibi basılmış e-Arşiv faturalar: bölgesinde GİB karekodu çözüldüyse karekoddan (unvan yazıdan), yoksa yazılardan.
  for (const s of slips) {
    const area = slipArea(s.region)
    const code = codes.find((c) => !used.has(c) && isInvoiceQr(c) && inRect(c, area))
    const qr = code ? parseQrPayload(code.text) : undefined
    if (code) used.add(code)
    if (qr?.ok) {
      push(slipToInvoice(s, src, { data: qr.data, raw: code!.text }))
      continue
    }
    if (!s.no && s.total === undefined) {
      problems.push(`Fotoğraftaki bir e-Arşiv faturası okunamadı (${s.sellerName ?? s.rows.slice(0, 2).join(' / ')}). Karekodu net çekmeyi ya da PDF'ini yüklemeyi deneyin.`)
      continue
    }
    push(slipToInvoice(s, src))
  }

  // 2) Fotoğrafı çekilmiş A4 e-Fatura / e-Arşiv: GİB karekodu doğrudan okunur; unvanlar karekodda yok, OCR metninden alınır.
  let invoiceQr = false
  let nameLines: string[] | undefined
  for (const c of codes) {
    if (used.has(c)) continue
    const r = parseQrPayload(c.text)
    if (!r.ok) continue
    invoiceQr = true
    const inv = invoiceFromQr(r.data, c.text, undefined, undefined, { ...src, kind: 'photo' })
    inv.issues.push({ level: 'info', msg: 'Fotoğraftaki e-belge karekodundan okundu' })
    nameLines ??= photoDocLines(ocr, { dropLogos: true })
    for (const party of [inv.seller, inv.buyer]) if (party.id && !party.name) party.name = partyNameForId(nameLines, party.id)
    push(inv)
  }

  // 2b) Karekodu okunamayan A4 e-Arşiv / e-Fatura: PDF metin okuyucusu OCR satırlarıyla denenir; fiş sanılmasın.
  const eInvoice = !invoiceQr && !slips.length && looksLikeEInvoice(ocr.lines)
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

  // 3) Yazar kasa fişleri
  let receipts = found
  // A4 e-belge varsa "TOPLAM İSKONTO" gibi satırlar fiş sanılmasın: yalnız ÖKC işaretli fişler kalsın.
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
    push(inv)
  }

  if (!invoices.length && !eInvoice && !problems.length) {
    problems.push(
      ocr.lines.length
        ? 'Fotoğrafta fiş bulunamadı (TOPLAM satırı okunamadı). Fişleri düz, net ve aydınlık çekmeyi deneyin.'
        : 'Fotoğrafta yazı bulunamadı',
    )
  }
  return { invoices, problems }
}
