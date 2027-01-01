// Görüntü olarak gelen e-Arşiv faturaları (PDF'in ekran görüntüsü, JPEG): karekod (gerekirse büyütülerek) + OCR'dan unvanlar.
// OCR sonuçları tests/.output altında önbelleğe alınır; önbelleği silince OCR yeniden çalışır (görüntü başına ~15 sn).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { readBarcodes } from 'zxing-wasm/reader'
import type { RasterImage } from '../src/core/pdfium'
import { looksLikeEInvoice } from '../src/core/receipt/docLines'
import { invoicesFromPhoto, readPhotoCodes, type PhotoCode } from '../src/core/receipt/photo'
import { PaddleOcr, type OcrResult } from '../src/ocr/paddle'
import { getNodeEngine } from './helpers/nodePdfEnv'
import { EXAMPLES, realValue } from './helpers/samples'

const DIR = join(EXAMPLES, 'e-arşiv')
const OUT = resolve(__dirname, '.output')
const MODELS = resolve(__dirname, '..', 'resources', 'ocr')
const FILES = ['Grundig.jpeg', 'HM.jpeg']

let engine: Promise<PaddleOcr> | undefined
const getOcr = () => (engine ??= PaddleOcr.create(MODELS))

async function ocrCached(file: string): Promise<OcrResult> {
  mkdirSync(OUT, { recursive: true })
  const cache = join(OUT, `einvoice-ocr-${file.replace(/[^a-z0-9]+/gi, '_')}.json`)
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8'))
  const ocr = await (await getOcr()).recognizeFile(join(DIR, file))
  writeFileSync(cache, JSON.stringify(ocr), 'utf8')
  return ocr
}

/** Worker'daki çözücüyle aynı ayarlar */
async function read(img: RasterImage): Promise<PhotoCode[]> {
  const res = await readBarcodes({ data: img.data, width: img.width, height: img.height, colorSpace: 'srgb' } as ImageData, {
    formats: ['QRCode'],
    tryHarder: true,
    maxNumberOfSymbols: 12,
  })
  return res
    .filter((r) => r.isValid)
    .map((r) => ({ text: r.text, x: (r.position.topLeft.x + r.position.bottomRight.x) / 2, y: (r.position.topLeft.y + r.position.bottomRight.y) / 2 }))
}

describe.skipIf(!FILES.every((f) => existsSync(join(DIR, f))))('görüntü olarak gelen e-Arşiv faturaları', () => {
  it('karekoddan okunur, unvanlar yazılardan', async () => {
    await getNodeEngine() // zxing-wasm'ı hazırlar
    const got = new Map<string, ReturnType<typeof invoicesFromPhoto>>()
    for (const file of FILES) {
      const path = join(DIR, file)
      const ocr = await ocrCached(file)
      expect(looksLikeEInvoice(ocr.lines), file).toBe(true)
      const { data, info } = await sharp(path).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      const codes = await readPhotoCodes({ data: new Uint8ClampedArray(data), width: info.width, height: info.height }, read, true)
      got.set(file, invoicesFromPhoto(ocr, codes, { file: path, fileName: file }, '2026-09-27T00:00:00Z'))
    }

    // Karekod sık ve düşük çözünürlüklü: ancak büyütülünce çözülüyor. Karekoddaki "vergidahil" KDV'siz yazılmış.
    const grundig = got.get('Grundig.jpeg')!
    expect(grundig.problems).toEqual([])
    expect(grundig.invoices).toHaveLength(1)
    const g = grundig.invoices[0]
    expect([g.no, g.date, g.source.kind, !!g.qrRaw]).toEqual(['EA12026000262906', '2026-08-27', 'photo', true])
    expect(g.seller.id).toBe(realValue('0199001093'))
    expect(g.seller.name).toMatch(/^Arçelik Pazarlama A\.[SŞ]\.$/)
    expect(g.vat).toEqual([{ rate: 20, base: 2124.17, amount: 424.83 }])
    expect([g.taxInclusive, g.payable]).toEqual([2549, 2549])
    expect(g.issues.filter((i) => i.level === 'warn')).toEqual([])

    // Karekodda matrah 0 yazılmış
    const hm = got.get('HM.jpeg')!
    expect(hm.problems).toEqual([])
    expect(hm.invoices).toHaveLength(1)
    const h = hm.invoices[0]
    expect([h.no, h.date, h.source.kind]).toEqual(['ON02026002484373', '2026-08-26', 'photo'])
    expect(h.seller).toEqual({ id: realValue('4099001597'), name: 'H & M HENNES & MAURITZ TEKSTİL LTD. STİ' })
    expect(h.buyer.name).toBeTruthy()
    expect(h.vat).toEqual([{ rate: 10, base: 1453.64, amount: 145.36 }])
    expect([h.taxInclusive, h.payable]).toEqual([1599, 1599])
    expect(h.issues.filter((i) => i.level === 'warn')).toEqual([])
  })
})
