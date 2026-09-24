// Node ortamında (testler) PDFium + zxing-wasm ile PdfEngine.
// Uygulamadaki renderer ile aynı WebAssembly modüllerini kullanır.

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { init } from '@embedpdf/pdfium'
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import type { PdfEngine } from '../../src/core/pdfPipeline'
import type { RasterImage } from '../../src/core/pdfium'

const require = createRequire(import.meta.url)

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

let enginePromise: Promise<PdfEngine> | undefined

export function getNodeEngine(): Promise<PdfEngine> {
  enginePromise ??= (async () => {
    await prepareZXingModule({
      overrides: { wasmBinary: toArrayBuffer(readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'))) },
      fireImmediately: true,
    })
    // thisProgram: Emscripten ortam değişkenlerine betik yolunu koyar; Türkçe karakterli yolda assert hatası verir.
    const pdfium = await init({
      thisProgram: 'pdfium',
      wasmBinary: toArrayBuffer(readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm'))),
    } as never)
    pdfium.PDFiumExt_Init()
    return {
      pdfium,
      async decode(image: RasterImage) {
        const results = await readBarcodes(
          { data: image.data, width: image.width, height: image.height, colorSpace: 'srgb' } as ImageData,
          { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 8 },
        )
        return results.filter((r) => r.isValid).map((r) => r.text)
      },
    }
  })()
  return enginePromise
}
