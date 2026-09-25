// OCR utility sürecini başlatır ve isteklerini yönetir.

import { app, utilityProcess, type UtilityProcess } from 'electron'
import { join } from 'node:path'
import type { CropRect, OcrResult } from '../ocr/paddle'

let child: UtilityProcess | undefined
let nextId = 1
const pending = new Map<number, { resolve: (r: never) => void; reject: (e: Error) => void }>()

export function ocrModelDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'ocr') : join(app.getAppPath(), 'resources', 'ocr')
}

function getChild(): UtilityProcess {
  if (child) return child
  const c = utilityProcess.fork(join(__dirname, 'ocrWorker.js'), [], { serviceName: 'Aphos OCR', stdio: 'pipe' })
  c.on('message', (msg: { id: number; ok: boolean; result?: unknown; error?: string }) => {
    const p = pending.get(msg.id)
    if (!p) return
    pending.delete(msg.id)
    if (msg.ok && msg.result) p.resolve(msg.result as never)
    else p.reject(new Error(msg.error ?? 'OCR hatası'))
  })
  c.stderr?.on('data', (d: Buffer) => console.error('[ocr]', d.toString()))
  c.on('exit', (code) => {
    for (const [, p] of pending) p.reject(new Error(`OCR süreci kapandı (kod ${code})`))
    pending.clear()
    if (child === c) child = undefined
  })
  child = c
  return c
}

function request<T>(body: Record<string, unknown>): Promise<T> {
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (r: never) => void, reject })
    getChild().postMessage({ id, modelDir: ocrModelDir(), ...body })
  })
}

export function runOcr(path: string): Promise<OcrResult> {
  return request<OcrResult>({ kind: 'file', path })
}

/** Fiş bölgelerinin ikinci okuması: bölge başına [büyük boyut, (gerekirse) iyileştirilmiş] okumalar. */
export function runOcrRegions(path: string, regions: CropRect[], enhance = true): Promise<OcrResult[][]> {
  return request<OcrResult[][]>({ kind: 'regions', path, regions, enhance })
}

/** Bölgedeki mavi mürekkep (araç satış sözleşmesinin belge no damgası), tam çözünürlükten. */
export function runOcrStamp(path: string, region: CropRect): Promise<OcrResult> {
  return request<OcrResult>({ kind: 'stamp', path, regions: [region] })
}

export function stopOcr() {
  child?.kill()
  child = undefined
}
