/// <reference lib="webworker" />
// Ağır işler (PDF çizimi, karekod çözme, XML/ZIP ayrıştırma) arayüzü dondurmamak için bu Web Worker'da yapılır.

import { init } from '@embedpdf/pdfium'
import pdfiumWasmUrl from '@embedpdf/pdfium/pdfium.wasm?url'
import JSZip from 'jszip'
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import zxingWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { invoiceFromUbl } from '../../../core/build'
import { PdfDocument, type RasterImage } from '../../../core/pdfium'
import { readPdf, type PdfEngine } from '../../../core/pdfPipeline'
import { looksLikeEInvoice } from '../../../core/receipt/docLines'
import { invoicesFromPhoto, readPhotoCodes, slipRegions, type PhotoCode } from '../../../core/receipt/photo'
import { invoicesFromSmmXml, isSmmXml } from '../../../core/smm'
import { isVehicleContract } from '../../../core/vehicle'
import { decodeXml } from '../../../core/text'
import type { Invoice } from '../../../core/types'
import { parseUblXml } from '../../../core/ubl'
import type { WorkerRequest, WorkerResponse } from './protocol'

declare const self: DedicatedWorkerGlobalScope

let enginePromise: Promise<PdfEngine> | undefined

function getEngine(): Promise<PdfEngine> {
  enginePromise ??= (async () => {
    const [pdfiumBin, zxingBin] = await Promise.all([
      fetch(pdfiumWasmUrl).then((r) => r.arrayBuffer()),
      fetch(zxingWasmUrl).then((r) => r.arrayBuffer()),
    ])
    await prepareZXingModule({ overrides: { wasmBinary: zxingBin }, fireImmediately: true })
    const pdfium = await init({ wasmBinary: pdfiumBin } as never)
    pdfium.PDFiumExt_Init()
    return {
      pdfium,
      async decode(img) {
        const results = await readBarcodes(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), {
          formats: ['QRCode'],
          tryHarder: true,
          maxNumberOfSymbols: 8,
        })
        return results.filter((r) => r.isValid).map((r) => r.text)
      },
    }
  })()
  return enginePromise
}

function post(msg: WorkerResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer)
}


interface Ref {
  path: string
  fileName: string
  entry?: string
}

async function processOne(
  id: number,
  bytes: Uint8Array,
  ref: Ref,
  importedAt: string,
  depth = 0,
): Promise<{ invoices: Invoice[]; problems: string[] }> {
  const name = (ref.entry ?? ref.fileName).toLowerCase()
  const prefix = ref.entry ? `${ref.entry}: ` : ''
  if (name.endsWith('.pdf')) {
    const engine = await getEngine()
    const r = await readPdf(bytes, engine, { file: ref.path, fileName: ref.fileName, entry: ref.entry }, importedAt, {
      onPage: (page, total) => post({ type: 'progress', id, page, total, entry: ref.entry }),
    })
    return { invoices: r.invoices, problems: r.problems.map((p) => prefix + p) }
  }
  if (name.endsWith('.xml')) {
    const xml = decodeXml(bytes)
    if (isSmmXml(xml)) {
      const invoices = invoicesFromSmmXml(xml, { kind: 'xml', file: ref.path, fileName: ref.fileName, entry: ref.entry, importedAt })
      return { invoices, problems: invoices.length ? [] : [prefix + 'e-SMM XML içinde makbuz bilgisi okunamadı'] }
    }
    const list = parseUblXml(xml)
    if (!list.length) return { invoices: [], problems: [prefix + 'XML içinde UBL-TR fatura ya da e-SMM bulunamadı'] }
    return {
      invoices: list.map((u) =>
        invoiceFromUbl(u, { kind: 'xml', file: ref.path, fileName: ref.fileName, entry: ref.entry, importedAt }),
      ),
      problems: [],
    }
  }
  if (name.endsWith('.zip') && depth === 0) {
    const zip = await JSZip.loadAsync(bytes)
    const entries = Object.values(zip.files)
      .filter((f) => !f.dir && /\.(pdf|xml)$/i.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
    const invoices: Invoice[] = []
    const problems: string[] = []
    if (!entries.length) problems.push('ZIP içinde PDF veya XML yok')
    for (const e of entries) {
      try {
        const r = await processOne(id, await e.async('uint8array'), { ...ref, entry: e.name }, importedAt, depth + 1)
        invoices.push(...r.invoices)
        problems.push(...r.problems)
      } catch (err) {
        problems.push(`${e.name}: ${(err as Error).message}`)
      }
    }
    return { invoices, problems }
  }
  return { invoices: [], problems: [prefix + 'Desteklenmeyen dosya türü'] }
}

async function readCodes(img: RasterImage, opts: { denoise?: boolean } = {}): Promise<PhotoCode[]> {
  const data = new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height)
  const results = await readBarcodes(data, { formats: ['QRCode'], tryHarder: true, tryDenoise: !!opts.denoise, maxNumberOfSymbols: 12 })
  return results
    .filter((r) => r.isValid)
    .map((r) => {
      const p = r.position
      return {
        text: r.text,
        x: (p.topLeft.x + p.topRight.x + p.bottomLeft.x + p.bottomRight.x) / 4,
        y: (p.topLeft.y + p.topRight.y + p.bottomLeft.y + p.bottomRight.y) / 4,
      }
    })
}

/**
 * Fotoğraftaki karekodlar (konumlarıyla). EXIF yönü tarayıcı tarafından uygulanır (OCR ile aynı koordinatlar).
 * eInvoice: e-Arşiv / e-Fatura görünüyorsa karekod çıkmadığında büyütülerek yeniden denenir; slips: fiş biçimli e-Arşiv
 * bölgeleri, karekodu çıkmazsa bölge kesilerek yeniden denenir.
 */
async function photoCodes(bytes: Uint8Array, eInvoice: boolean, slips: ReturnType<typeof slipRegions>): Promise<PhotoCode[]> {
  await getEngine()
  const bmp = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]))
  const canvas = new OffscreenCanvas(bmp.width, bmp.height)
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return readPhotoCodes({ data: img.data, width: img.width, height: img.height }, readCodes, eInvoice, slips)
}

// Görüntüleyicide açık belgeler (sayfalar kaydırıldıkça yeniden açmadan çizilir). En fazla birkaç belge açık tutulur.
const openDocs = new Map<number, PdfDocument>()
let nextDocId = 1
const MAX_OPEN_DOCS = 4

async function openViewerDoc(bytes: Uint8Array, entry?: string) {
  let data = bytes
  if (entry) {
    const zip = await JSZip.loadAsync(bytes)
    const file = zip.file(entry)
    if (!file) throw new Error(`ZIP içinde bulunamadı: ${entry}`)
    data = await file.async('uint8array')
  }
  const engine = await getEngine()
  const doc = PdfDocument.open(engine.pdfium, data)
  const pages: { width: number; height: number }[] = []
  for (let i = 0; i < doc.pageCount; i++) {
    const p = doc.page(i)
    pages.push({ width: p.width, height: p.height })
    p.close()
  }
  const docId = nextDocId++
  openDocs.set(docId, doc)
  while (openDocs.size > MAX_OPEN_DOCS) {
    const [oldId, old] = openDocs.entries().next().value!
    old.close()
    openDocs.delete(oldId)
  }
  return { docId, pages }
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data
  if (msg.type === 'openDoc') {
    try {
      post({ type: 'docOpened', id: msg.id, ...(await openViewerDoc(msg.bytes, msg.entry)) })
    } catch (err) {
      post({ type: 'docOpened', id: msg.id, error: (err as Error).message })
    }
    return
  }
  if (msg.type === 'renderDocPage') {
    const doc = openDocs.get(msg.docId)
    if (!doc) {
      post({ type: 'rendered', id: msg.id, error: 'Belge kapalı' })
      return
    }
    try {
      const page = doc.page(msg.page)
      try {
        const image = page.render(msg.width / page.width)
        post({ type: 'rendered', id: msg.id, image }, [image.data.buffer])
      } finally {
        page.close()
      }
    } catch (err) {
      post({ type: 'rendered', id: msg.id, error: (err as Error).message })
    }
    return
  }
  if (msg.type === 'closeDoc') {
    openDocs.get(msg.docId)?.close()
    openDocs.delete(msg.docId)
    post({ type: 'docClosed', id: msg.id })
    return
  }
  if (msg.type === 'process') {
    try {
      const r = await processOne(msg.id, msg.bytes, { path: msg.path, fileName: msg.fileName }, msg.importedAt)
      post({ type: 'processed', id: msg.id, ...r })
    } catch (err) {
      post({ type: 'processed', id: msg.id, invoices: [], problems: [], error: (err as Error).message || String(err) })
    }
  } else if (msg.type === 'photo') {
    try {
      let codes: PhotoCode[] = []
      // Araç satış sözleşmesinde karekod yok: büyük fotoğrafta boşuna aranmasın
      if (!isVehicleContract(msg.ocr.lines)) {
        try {
          codes = await photoCodes(msg.bytes, looksLikeEInvoice(msg.ocr.lines), slipRegions(msg.ocr.lines))
        } catch {
          // Tarayıcının çözemediği biçim (ör. HEIC): karekodsuz devam
        }
      }
      const r = invoicesFromPhoto(msg.ocr, codes, { file: msg.path, fileName: msg.fileName }, msg.importedAt, msg.refine, msg.stamp)
      post({ type: 'processed', id: msg.id, ...r })
    } catch (err) {
      post({ type: 'processed', id: msg.id, invoices: [], problems: [], error: (err as Error).message || String(err) })
    }
  } else if (msg.type === 'render') {
    try {
      const engine = await getEngine()
      const doc = PdfDocument.open(engine.pdfium, msg.bytes)
      try {
        const pageCount = doc.pageCount
        const page = doc.page(Math.min(Math.max(0, msg.page), pageCount - 1))
        try {
          const image = page.render(msg.width / page.width)
          post({ type: 'rendered', id: msg.id, image, pageCount }, [image.data.buffer])
        } finally {
          page.close()
        }
      } finally {
        doc.close()
      }
    } catch (err) {
      post({ type: 'rendered', id: msg.id, error: (err as Error).message })
    }
  }
}
