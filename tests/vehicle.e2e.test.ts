// Araç satış sözleşmesi fotoğrafları: OCR + damga (mavi mürekkep) okuması + alan çıkarma, elle okunmuş değerlerle.
// Doğru değerler gerçek kişi bilgisi içerdiği için örneklerin yanında durur (examples/…/dogru-degerler.json, depoya girmez).
// OCR sonuçları tests/.output altında önbelleğe alınır; önbelleği silince OCR yeniden çalışır (fotoğraf başına ~20 sn).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { invoicesFromPhoto } from '../src/core/receipt/photo'
import { foldReceipt } from '../src/core/receipt/layout'
import { isVehicleContract, stampRegion } from '../src/core/vehicle'
import { loadImage, PaddleOcr, type OcrResult } from '../src/ocr/paddle'
import { recognizeBlue } from '../src/ocr/stamp'
import { EXAMPLES } from './helpers/samples'

const DIR = join(EXAMPLES, 'Araç Satış Sözleşmeleri')
const TRUTH = join(DIR, 'dogru-degerler.json')
const OUT = resolve(__dirname, '.output')
const MODELS = resolve(__dirname, '..', 'resources', 'ocr')

interface Truth {
  date: string
  no: string
  plate: string
  price: number
  seller: [string, string]
  buyer: [string, string]
  /** Damga çok soluk: okunamaması kabul, ama yanlış numara verilmemeli */
  stampFaint?: boolean
}

let engine: Promise<PaddleOcr> | undefined
const getEngine = () => (engine ??= PaddleOcr.create(MODELS))

/** key: önbelleğin geçerli olduğu girdi (ör. damga bölgesi); boşsa dosya yalnız sonucu tutar. */
async function cached<T>(file: string, key: string, run: () => Promise<T>): Promise<T> {
  mkdirSync(OUT, { recursive: true })
  if (existsSync(file)) {
    const c = JSON.parse(readFileSync(file, 'utf8'))
    if (!key) return c
    if (c.key === key) return c.value
  }
  const value = await run()
  writeFileSync(file, JSON.stringify(key ? { key, value } : value), 'utf8')
  return value
}

describe.skipIf(!existsSync(TRUTH))('araç satış sözleşmesi okuma (örnek fotoğraflar)', () => {
  it('tarih, belge no, bedel, satıcı ve alıcı', async () => {
    const truth = JSON.parse(readFileSync(TRUTH, 'utf8')) as Record<string, Truth>
    const report: string[] = []
    const fields = ['tarih', 'belgeNo', 'plaka', 'bedel', 'satici', 'alici', 'adlar'] as const
    const score = Object.fromEntries(fields.map((f) => [f, 0])) as Record<(typeof fields)[number], number>
    let n = 0
    for (const [file, t] of Object.entries(truth)) {
      if (file.startsWith('_')) continue
      n++
      const slug = file.replace(/[^a-z0-9]+/gi, '_')
      const path = join(DIR, file)
      const ocr = await cached<OcrResult>(join(OUT, `vehicle-ocr-${slug}.json`), '', async () => (await getEngine()).recognizeFile(path))
      expect(isVehicleContract(ocr.lines), file).toBe(true)
      const region = stampRegion(ocr)
      expect(region, file).toBeDefined()
      const stamp = await cached<OcrResult>(join(OUT, `vehicle-stamp-${slug}.json`), JSON.stringify(region), async () =>
        recognizeBlue(await getEngine(), (await loadImage(path, 100_000)).img, region!),
      )
      const r = invoicesFromPhoto(ocr, [], { file: path, fileName: file }, '2026-09-25T00:00:00Z', undefined, stamp.lines)
      expect(r.invoices, file).toHaveLength(1)
      const inv = r.invoices[0]
      const sameName = (a: string | undefined, b: string) => !!a && foldReceipt(a) === foldReceipt(b)
      const ok = {
        tarih: inv.date === t.date,
        belgeNo: inv.no === t.no || (!!t.stampFaint && !inv.no),
        plaka: inv.vehicle?.plate === t.plate,
        bedel: inv.payable === t.price,
        satici: inv.seller.id === t.seller[1] && sameName(inv.seller.name, t.seller[0]),
        alici: inv.buyer.id === t.buyer[1] && sameName(inv.buyer.name, t.buyer[0]),
        // Türkçe harfleriyle tam doğru (OCR noktalı İ'yi çoğu kez I okur; yalnız bilgi için)
        adlar: inv.seller.name === t.seller[0] && inv.buyer.name === t.buyer[0],
      }
      for (const k of fields) if (ok[k]) score[k]++
      const bad = fields.filter((k) => !ok[k])
      report.push(
        `${bad.filter((b) => b !== 'adlar').length ? 'HATA ' : 'TAMAM'} ${file} | ${inv.date} no ${inv.no} ${inv.vehicle?.plate ?? '-'} ${inv.payable} | ${inv.seller.name} ${inv.seller.id} -> ${inv.buyer.name} ${inv.buyer.id} | güven ${inv.vehicle?.confidence}${bad.length ? '  <- ' + bad.join(',') : ''}`,
      )
    }
    const summary = fields.map((k) => `${k}: ${score[k]}/${n}`).join('  ')
    writeFileSync(join(OUT, 'vehicle-report.txt'), report.join('\n') + '\n\n' + summary + '\n', 'utf8')
    console.log(summary)
    for (const k of ['tarih', 'belgeNo', 'plaka', 'bedel', 'satici', 'alici'] as const) expect(score[k], `${k}\n${report.join('\n')}`).toBe(n)
  }, 600_000)
})
