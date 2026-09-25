// Worker istemcisi: istek/yanıt eşleştirmesi ve ilerleme bildirimi.

import type { RasterImage } from '../../../core/pdfium'
import type { OcrLineIn } from '../../../core/receipt/layout'
import type { PhotoOcr } from '../../../core/receipt/photo'
import type { RefineInput } from '../../../core/receipt/refine'
import type { Invoice } from '../../../core/types'
import type { WorkerRequest, WorkerResponse } from './protocol'

type Pending = {
  resolve: (msg: WorkerResponse) => void
  onProgress?: (page: number, total: number, entry?: string) => void
}

type RequestBody = WorkerRequest extends infer T ? (T extends unknown ? Omit<T, 'id'> : never) : never

let worker: Worker | undefined
let nextId = 1
const pending = new Map<number, Pending>()

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data
      const p = pending.get(msg.id)
      if (!p) return
      if (msg.type === 'progress') {
        p.onProgress?.(msg.page, msg.total, msg.entry)
        return
      }
      pending.delete(msg.id)
      p.resolve(msg)
    }
    worker.onerror = (ev) => {
      for (const [id, p] of pending) p.resolve({ type: 'processed', id, invoices: [], problems: [], error: ev.message || 'İşlem hatası' })
      pending.clear()
      worker?.terminate()
      worker = undefined
    }
  }
  return worker
}

function request(msg: RequestBody, onProgress?: Pending['onProgress']): Promise<WorkerResponse> {
  const id = nextId++
  return new Promise((resolve) => {
    pending.set(id, { resolve, onProgress })
    const full = { ...msg, id } as WorkerRequest
    getWorker().postMessage(full, 'bytes' in full ? [full.bytes.buffer] : [])
  })
}

export interface ViewerDoc {
  docId: number
  pages: { width: number; height: number }[]
}

/** Görüntüleyici için PDF'i worker'da açık tutar (ZIP içindeki bir PDF için entry verilir). */
export async function openViewerDoc(bytes: Uint8Array, entry?: string): Promise<ViewerDoc> {
  const r = await request({ type: 'openDoc', bytes, entry })
  if (r.type !== 'docOpened' || r.error || r.docId === undefined || !r.pages) throw new Error((r.type === 'docOpened' && r.error) || 'PDF açılamadı')
  return { docId: r.docId, pages: r.pages }
}

export async function renderViewerPage(docId: number, page: number, width: number): Promise<RasterImage> {
  const r = await request({ type: 'renderDocPage', docId, page, width })
  if (r.type !== 'rendered' || !r.image) throw new Error((r.type === 'rendered' && r.error) || 'Sayfa çizilemedi')
  return r.image
}

export function closeViewerDoc(docId: number): void {
  void request({ type: 'closeDoc', docId })
}

export interface ProcessResult {
  invoices: Invoice[]
  problems: string[]
  error?: string
}

export async function processFile(
  path: string,
  fileName: string,
  bytes: Uint8Array,
  onProgress?: Pending['onProgress'],
): Promise<ProcessResult> {
  const r = await request({ type: 'process', path, fileName, bytes, importedAt: new Date().toISOString() }, onProgress)
  if (r.type !== 'processed') return { invoices: [], problems: [], error: 'Beklenmeyen yanıt' }
  return { invoices: r.invoices, problems: r.problems, error: r.error }
}

export async function processPhoto(
  path: string,
  fileName: string,
  bytes: Uint8Array,
  ocr: PhotoOcr,
  refine?: RefineInput[],
  stamp?: OcrLineIn[],
): Promise<ProcessResult> {
  const r = await request({ type: 'photo', path, fileName, bytes, importedAt: new Date().toISOString(), ocr, refine, stamp })
  if (r.type !== 'processed') return { invoices: [], problems: [], error: 'Beklenmeyen yanıt' }
  return { invoices: r.invoices, problems: r.problems, error: r.error }
}

export async function renderPage(bytes: Uint8Array, page: number, width: number): Promise<{ image?: RasterImage; pageCount?: number; error?: string }> {
  const r = await request({ type: 'render', bytes, page, width })
  if (r.type !== 'rendered') return { error: 'Beklenmeyen yanıt' }
  return r
}
