// PDF -> sayfa taraması (karekod + metin) -> fatura listesi.
// PDFium modülü ve barkod çözücü ortama göre (Electron renderer / Node test) dışarıdan verilir.

import type { WrappedPdfiumModule } from '@embedpdf/pdfium'
import { invoiceFromQr, invoiceFromText } from './build'
import { isNotaryPage, notaryToInvoice, parseNotaryReceipt } from './notary'
import { PdfDocument, prepareForDecode, type RasterImage } from './pdfium'
import { parseFileNameHint, parsePageText } from './pdfText'
import { parseQrPayload } from './qr'
import { isSmmPage, isSmmXml, mergeSmm, parseSmmQr, parseSmmText, parseSmmXml, qrToSmm, smmToInvoice } from './smm'
import { cleanText, decodeXml } from './text'
import type { Invoice, InvoiceSource, Issue } from './types'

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
  try {
    return await scanDocument(doc, engine, opts)
  } finally {
    doc.close()
  }
}

async function scanDocument(doc: PdfDocument, engine: PdfEngine, opts: ScanOptions): Promise<PageScan[]> {
  const scans: PageScan[] = []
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
  return scans
}

/** PDF'e gömülü e-SMM XML'leri (GİB kuralı gereği e-SMM PDF'inde bulunur). */
function embeddedSmm(doc: PdfDocument, ref: FileRef, importedAt: string): Invoice[] {
  const out: Invoice[] = []
  for (const att of doc.attachments()) {
    if (!/\.xml$/i.test(att.name) && att.data[0] !== 0x3c && att.data[0] !== 0xef) continue
    const xml = decodeXml(att.data)
    if (!isSmmXml(xml)) continue
    for (const d of parseSmmXml(xml)) {
      const source: InvoiceSource = { kind: 'xml', file: ref.file, fileName: ref.fileName, entry: ref.entry, importedAt }
      const inv = smmToInvoice(d, source, [{ level: 'info', msg: "Bilgiler PDF'e gömülü e-SMM XML'inden okundu" }])
      if (inv && !out.some((x) => x.key === inv.key)) out.push(inv)
    }
  }
  return out
}

/**
 * PDF -> belgeler. Sayfalar taranır (karekod + metin); PDF'e gömülü e-SMM XML'i varsa o makbuzun bilgileri XML'den alınır
 * (sayfa numarası taramadan gelir).
 */
export async function readPdf(data: Uint8Array, engine: PdfEngine, ref: FileRef, importedAt: string, opts: ScanOptions = {}): Promise<PdfReadResult> {
  const doc = PdfDocument.open(engine.pdfium, data)
  let embedded: Invoice[]
  let scans: PageScan[]
  try {
    embedded = embeddedSmm(doc, ref, importedAt)
    scans = await scanDocument(doc, engine, opts)
  } finally {
    doc.close()
  }
  const res = invoicesFromScans(scans, ref, importedAt)
  if (!embedded.length) return res
  const invoices = [...res.invoices]
  const covered = new Set<number>()
  for (const x of embedded) {
    const i = invoices.findIndex((inv) => inv.key === x.key || (!!x.ettn && inv.ettn === x.ettn))
    if (i >= 0) {
      x.source.pages = invoices[i].source.pages
      invoices[i] = x
    } else {
      invoices.push(x)
    }
    for (const p of x.source.pages ?? []) covered.add(p)
  }
  // Tek makbuzluk PDF'te sayfa okunamadıysa da XML yeterlidir
  const allCovered = scans.length === 1
  const problems = res.problems.filter((p) => {
    const page = Number(/^Sayfa (\d+):/.exec(p)?.[1])
    return !allCovered && !covered.has(page)
  })
  return { invoices, problems }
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
    // e-SMM: karekod (GİB ya da kısa biçim) ve sayfa metni birlikte; fatura karekodu olan sayfa e-SMM sayılmaz
    const smmQrs = scan.codes.flatMap((raw) => {
      const q = parseSmmQr(raw)
      return q ? [{ raw, q }] : []
    })
    if (smmQrs.length || (isSmmPage(scan.lines) && !hasInvoiceQr(scan.codes))) {
      const text = parseSmmText(scan.lines)
      const hit = smmQrs.find(({ q }) => !text.ettn || !q.ettn || q.ettn === text.ettn) ?? smmQrs[0]
      const issues: Issue[] = []
      if (!hit) issues.push({ level: 'info', msg: 'Karekod bulunamadı; bilgiler PDF metninden okundu' })
      else if (text.payable !== undefined && hit.q.payable !== undefined && Math.abs(text.payable - hit.q.payable) > 0.05)
        issues.push({ level: 'warn', msg: 'Karekoddaki tahsilat tutarı sayfadakinden farklı' })
      const inv = smmToInvoice(mergeSmm(hit && qrToSmm(hit.q), text), { ...src(scan.page), kind: hit ? 'qr' : 'text' }, issues)
      if (inv && inv.key !== current?.key) {
        if (hit) inv.qrRaw = hit.raw.trim()
        if (!invoices.some((i) => i.key === inv.key)) invoices.push(inv)
        current = inv
      } else if (current) {
        current.source.pages = [...(current.source.pages ?? []), scan.page]
      } else {
        problems.push(`Sayfa ${scan.page}: e-SMM okunamadı (makbuz no ya da brüt ücret bulunamadı)`)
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
