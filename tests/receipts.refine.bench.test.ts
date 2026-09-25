// İkinci okumanın (büyük boyut + soluk baskı iyileştirmesi) etkisini ölçer: özgün ve yapay olarak soldurulmuş
// örnek fotoğraflarda ilk okuma ile ikinci okumalı sonuç karşılaştırılır. Yavaştır; yalnız APHOS_BENCH=1 ile çalışır.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { parseReceiptsFromOcr, type ParsedReceipt } from '../src/core/receipt'
import { applyRefinement, regionsToRefine, type ReceiptOcrMode } from '../src/core/receipt/refine'
import { loadImage, PaddleOcr } from '../src/ocr/paddle'
import { ocrRegions } from '../src/ocr/refineRegions'
import { sampleDir } from './helpers/samples'
import { TRUTH, type TruthReceipt } from './receipts.truth'

const DIR = sampleDir('receipt', 'Örnek YKF foto')
const OUT = resolve(__dirname, '.output')
const MODELS = resolve(__dirname, '..', 'resources', 'ocr')
const FIELDS = ['bulundu', 'vergiNo', 'tarih', 'fisNo', 'toplam', 'kdv'] as const
type Score = Record<(typeof FIELDS)[number], number>

function match(t: TruthReceipt, found: ParsedReceipt[]): ParsedReceipt | undefined {
  return (
    found.find((f) => f.date === t.date && f.fisNo === t.fisNo) ??
    found.find((f) => f.date === t.date && f.total === t.total && (!f.taxId || t.ids.includes(f.taxId))) ??
    found.find((f) => f.fisNo === t.fisNo && f.total === t.total)
  )
}

function score(truth: TruthReceipt[], found: ParsedReceipt[], s: Score) {
  for (const t of truth) {
    const f = match(t, found)
    if (!f) continue
    s.bulundu++
    if (f.taxId && t.ids.includes(f.taxId)) s.vergiNo++
    if (f.date === t.date) s.tarih++
    if (f.fisNo === t.fisNo) s.fisNo++
    if (f.total === t.total) s.toplam++
    if (f.vatTotal !== undefined && Math.abs(f.vatTotal - t.vat) < 0.011) s.kdv++
  }
}

const empty = (): Score => Object.fromEntries(FIELDS.map((f) => [f, 0])) as Score
const fmt = (s: Score, n: number) => FIELDS.map((k) => `${k} ${s[k]}/${n}`).join('  ')

type Variant = 'özgün' | 'soluk' | 'çok soluk' | 'uzak + gölge'
const VARIANTS: Variant[] = (process.env.APHOS_BENCH_VARIANTS?.split(',') as Variant[]) ?? ['özgün', 'soluk', 'çok soluk', 'uzak + gölge']

/**
 * Bozulmalar: termal kağıdın solması (mürekkep kağıda yaklaşır, bulanıklık) ve uzaktan çekim + fotoğrafın bir
 * yanına düşen gölge (düşük çözünürlük, eşit olmayan ışık, JPEG sıkıştırma).
 */
async function degrade(file: string, v: Variant): Promise<Buffer | string> {
  const src = join(DIR, file)
  if (v === 'özgün') return src
  if (v === 'soluk') return sharp(src).rotate().linear(0.4, 255 * 0.6).blur(0.7).jpeg({ quality: 80 }).toBuffer()
  if (v === 'çok soluk') return sharp(src).rotate().linear(0.22, 255 * 0.78).blur(1).jpeg({ quality: 75 }).toBuffer()
  const meta = await sharp(src).rotate().toBuffer({ resolveWithObject: true })
  const w = Math.round(meta.info.width * 0.55)
  const h = Math.round(meta.info.height * 0.55)
  const shade = Buffer.from(
    `<svg width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0.4">` +
      `<stop offset="0" stop-color="#000" stop-opacity="0.6"/><stop offset="0.7" stop-color="#000" stop-opacity="0"/></linearGradient></defs>` +
      `<rect width="${w}" height="${h}" fill="url(#g)"/></svg>`,
  )
  return sharp(meta.data).resize(w, h).composite([{ input: shade }]).jpeg({ quality: 70 }).toBuffer()
}

describe.skipIf(!process.env.APHOS_BENCH || !existsSync(DIR))('ikinci okuma ölçümü', () => {
  it('ilk okuma / şüpheli fişleri yeniden oku / tümünü yeniden oku', async () => {
    mkdirSync(OUT, { recursive: true })
    const engine = await PaddleOcr.create(MODELS)
    const n = Object.values(TRUTH).reduce((s, t) => s + t.length, 0)
    const report: string[] = []
    for (const variant of VARIANTS) {
      const scores: Record<ReceiptOcrMode, Score> = { fast: empty(), suspicious: empty(), all: empty() }
      const time: Record<ReceiptOcrMode, number> = { fast: 0, suspicious: 0, all: 0 }
      for (const [file, truth] of Object.entries(TRUTH)) {
        const input = await degrade(file, variant)
        if (typeof input !== 'string') writeFileSync(join(OUT, `bench-${variant.replace(/\W+/g, '_')}-${file.replace(/[^a-z0-9]+/gi, '_')}.jpg`), input)
        let t = performance.now()
        const first = await engine.recognizeFile(input)
        const found = parseReceiptsFromOcr(first.lines)
        const base = performance.now() - t
        const full = (await loadImage(input, 100_000)).img
        for (const mode of ['fast', 'suspicious', 'all'] as const) {
          t = performance.now()
          const regions = regionsToRefine(found, mode)
          const variants = regions.length ? await ocrRegions(engine, full, regions) : []
          const refine = regions.map((region, i) => ({ region, variants: variants[i] }))
          const result = found.map((p) => applyRefinement(p, refine).receipt)
          time[mode] += base + (performance.now() - t)
          score(truth, result, scores[mode])
          if (mode !== 'fast') report.push(`${variant} ${file}: ${mode} ${regions.length} fiş yeniden okundu`)
        }
      }
      for (const mode of ['fast', 'suspicious', 'all'] as const) {
        const line = `${variant.padEnd(13)} ${mode.padEnd(10)} ${fmt(scores[mode], n)}  süre ${(time[mode] / 1000).toFixed(1)} sn`
        report.unshift(line)
        console.log(line)
      }
    }
    writeFileSync(join(OUT, 'refine-bench.txt'), report.join('\n') + '\n', 'utf8')
    expect(n).toBeGreaterThan(0)
  }, 1_800_000)
})
