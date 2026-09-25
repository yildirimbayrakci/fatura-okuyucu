// OCR servisi: Electron "utility process" içinde çalışır (arayüz ve ana süreç donmasın).
// PaddleOCR modelleri ilk istekte yüklenir; istekler sırayla işlenir.
// file: tüm fotoğrafı okur. regions: fiş bölgelerini tam çözünürlükten büyük boyutta yeniden okur (ikinci okuma).
// stamp: bölgedeki yalnız mavi mürekkebi okur (araç satış sözleşmesinin belge no damgası).

import { loadImage, PaddleOcr, type CropRect } from '../ocr/paddle'
import { ocrRegions } from '../ocr/refineRegions'
import { recognizeBlue } from '../ocr/stamp'

interface OcrRequest {
  id: number
  kind?: 'file' | 'regions' | 'stamp'
  path: string
  modelDir: string
  regions?: CropRect[]
  enhance?: boolean
}

let engine: Promise<PaddleOcr> | undefined
let queue: Promise<unknown> = Promise.resolve()

process.parentPort.on('message', (e) => {
  const msg = e.data as OcrRequest
  queue = queue.then(async () => {
    try {
      engine ??= PaddleOcr.create(msg.modelDir)
      const ocr = await engine
      let result: unknown
      if (msg.kind === 'regions') {
        const full = (await loadImage(msg.path, 100_000)).img
        result = await ocrRegions(ocr, full, msg.regions ?? [], { enhance: msg.enhance })
      } else if (msg.kind === 'stamp') {
        const region = msg.regions?.[0]
        if (!region) throw new Error('Damga bölgesi verilmedi')
        result = await recognizeBlue(ocr, (await loadImage(msg.path, 100_000)).img, region)
      } else {
        result = await ocr.recognizeFile(msg.path)
      }
      process.parentPort.postMessage({ id: msg.id, ok: true, result })
    } catch (err) {
      engine = undefined
      const text = err instanceof Error ? err.message : String(err)
      const heic = /heif|heic|bad seek|unsupported image format/i.test(text)
      process.parentPort.postMessage({
        id: msg.id,
        ok: false,
        error: heic ? 'Bu görüntü biçimi okunamadı (HEIC olabilir). Fotoğrafı JPEG olarak gönderin.' : text,
      })
    }
  })
})
