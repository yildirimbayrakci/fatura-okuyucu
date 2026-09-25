// PDF -> sayfa taraması (karekod + metin) -> fatura listesi.
// PDFium modülü ve barkod çözücü ortama göre (Electron renderer / Node test) dışarıdan verilir.

import type { WrappedPdfiumModule } from '@embedpdf/pdfium'
import { invoiceFromQr, invoiceFromText } from './build'
import { isNotaryPage, notaryToInvoice, parseNotaryReceipt } from './notary'
import { PdfDocument, prepareForDecode, type RasterImage } from './pdfium'
import { parseFileNameHint, parsePageText } from './pdfText'
import { parseQrPayload } from './qr'
import { cleanText } from './text'
import type { Invoice, InvoiceSource } from './types'

export interface PdfEngine {
  pdfium: WrappedPdfiumModule
  decode(image: RasterImage): Promise<string[]>
  /** Uzun işlerde arayüzün donmaması için sayfalar arasında çağrılır. */
  yieldToUi?(): Promise<void>
}

export interface PageScan {
  page: number
  lines: string[]
  codes: string[]
}

/** 200 dpi: örneklerdeki tüm karekodlar bu çözünürlükte okunuyor. */
const PRIMARY_SCALE = 200 / 72
const RETRY_SCALES = [300 / 72, 108 / 72]

function looksLikeInvoicePage(lines: string[]): boolean {
  return /ETTN|Fatura\s*(?:Sıra\s*)?No|Fatura\s*Tarihi/i.test(lines.join(' '))
}

function hasInvoiceQr(codes: string[]): boolean {
  return codes.some((c) => parseQrPayload(c).ok)
}

export interface ScanOptions {
  onPage?: (page: number, total: number) => void
}

export async function scanPdf(data: Uint8Array, engine: PdfEngine, opts: ScanOptions = {}): Promise<PageScan[]> {
  const doc = PdfDocument.open(engine.pdfium, data)
  const scans: PageScan[] = []
  try {
    const total = doc.pageCount
    for (let i = 0; i < total; i++) {
      opts.onPage?.(i + 1, total)
      const page = doc.page(i)
      try {
        const lines = page
          .textLines()
          .map((l) => cleanText(l).replace(/\s+/g, ' ').trim())
          .filter(Boolean)
        const hasText = lines.length >= 3
        // Metni olan ama fatura başlığı içermeyen ek sayfaları (reklam, açıklama) görüntü olarak taramaya gerek yok.
        if (i > 0 && hasText && !looksLikeInvoicePage(lines)) {
          scans.push({ page: i + 1, lines, codes: [] })
          continue
        }
        const codes = await engine.decode(page.render(PRIMARY_SCALE))
        if (!hasInvoiceQr(codes)) {
          // Gömülü karekod resmini özgün çözünürlükte, keskin büyüterek dene.
          for (const img of page.images()) {
            codes.push(...(await engine.decode(prepareForDecode(img))))
            if (hasInvoiceQr(codes)) break
          }
        }
        if (!hasInvoiceQr(codes) && (!hasText || looksLikeInvoicePage(lines))) {
          for (const scale of RETRY_SCALES) {
            codes.push(...(await engine.decode(page.render(scale))))
            if (hasInvoiceQr(codes)) break
          }
        }
        scans.push({ page: i + 1, lines, codes: [...new Set(codes)] })
      } finally {
        page.close()
        await engine.yieldToUi?.()
      }
    }
  } finally {
    doc.close()
  }
  return scans
}

export interface FileRef {
  file: string
  fileName: string
  entry?: string
}

export interface PdfReadResult {
  invoices: Invoice[]
  problems: string[]
}

/** Sayfa taramalarını faturalara dönüştürür. Bir PDF birden çok fatura içerebilir; fatura birden çok sayfaya yayılabilir. */
export function invoicesFromScans(scans: PageScan[], ref: FileRef, importedAt: string): PdfReadResult {
  const invoices: Invoice[] = []
  const problems: string[] = []
  let current: Invoice | undefined
  const src = (page: number): InvoiceSource => ({
    kind: 'qr',
    file: ref.file,
    fileName: ref.fileName,
    entry: ref.entry,
    pages: [page],
    importedAt,
  })

  for (const scan of scans) {
    // Noter makbuzu: kendi düzeni var, fatura okuyucusuna girmez
    if (isNotaryPage(scan.lines)) {
      const inv = notaryToInvoice(parseNotaryReceipt(scan.lines), src(scan.page))
      if (inv) {
        if (!invoices.some((i) => i.key === inv.key)) invoices.push(inv)
        current = inv
      } else {
        problems.push(`Sayfa ${scan.page}: noter makbuzu okunamadı (belge no ya da toplam bulunamadı)`)
      }
      continue
    }
    const text = scan.lines.length ? parsePageText(scan.lines) : undefined
    const qrs = scan.codes.map((raw) => ({ raw, res: parseQrPayload(raw) }))
    const found = qrs.filter((x) => x.res.ok)
    if (found.length) {
      for (const { raw, res } of found) {
        if (!res.ok) continue
        const inv = invoiceFromQr(res.data, raw, text, scan.lines, src(scan.page))
        if (invoices.some((i) => i.key === inv.key)) continue
        invoices.push(inv)
        current = inv
      }
      continue
    }
    const newTextInvoice =
      !!text &&
      !!(text.ettn || text.no) &&
      (!current || (!!text.ettn && text.ettn !== current.ettn) || (!!text.no && text.no !== current.no))
    if (text && newTextInvoice) {
      const inv = invoiceFromText(text, scan.lines, { ...src(scan.page), kind: 'text' })
      if (inv) {
        if (!invoices.some((i) => i.key === inv.key)) invoices.push(inv)
        current = inv
      } else {
        problems.push(`Sayfa ${scan.page}: karekod yok ve fatura bilgileri metinden eksik okundu`)
      }
      continue
    }
    if (current) {
      // Önceki faturanın devam sayfası
      current.source.pages = [...(current.source.pages ?? []), scan.page]
      if (!current.itemsText && text?.itemsText) current.itemsText = text.itemsText
      continue
    }
    if (!scan.lines.length) problems.push(`Sayfa ${scan.page}: metin katmanı yok ve karekod okunamadı (taranmış görüntü olabilir)`)
    else problems.push(`Sayfa ${scan.page}: fatura bilgisi bulunamadı`)
  }

  // Dosya adındaki "<VKN>_<UNVAN>_<NO>" ipucu ile eksik unvanı tamamla.
  const hint = parseFileNameHint(ref.fileName)
  if (hint && invoices.length === 1) {
    const inv = invoices[0]
    for (const party of [inv.seller, inv.buyer]) {
      if (party.id === hint.id && !party.name) party.name = hint.name
    }
  }
  return { invoices, problems }
}
