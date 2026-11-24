// Bir fotoğrafta birden çok fiş + fiş gibi basılmış e-Arşiv faturalar (examples/new case): fotoğraftan kayıtlara tüm akış
// (OCR, karekod, fiş / e-Arşiv ayırma) elle okunmuş doğru değerlerle karşılaştırılır. OCR ve karekod sonuçları tests/.output
// altında önbelleğe alınır (karekod okuma değişirse QR_CACHE sürümünü artırın). APHOS_DRAW_DIR verilirse bulunan bölgeler
// fotoğrafların üstüne çizilir.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { readBarcodes } from 'zxing-wasm/reader'
import type { RasterImage } from '../src/core/pdfium'
import { looksLikeEInvoice } from '../src/core/receipt/docLines'
import { invoicesFromPhoto, readPhotoCodes, slipRegions, type PhotoCode } from '../src/core/receipt/photo'
import type { Invoice } from '../src/core/types'
import { PaddleOcr, type OcrResult } from '../src/ocr/paddle'
import { getNodeEngine } from './helpers/nodePdfEnv'
import { EXAMPLES } from './helpers/samples'
import { NEW_SLIPS, NEW_TRUTH, type NewTruthReceipt, type TruthSlip } from './receipts.newcase.truth'

const DIR = join(EXAMPLES, 'new case')
const OUT = resolve(__dirname, '.output')
const MODELS = resolve(__dirname, '..', 'resources', 'ocr')
const QR_CACHE = 'qr2'

let engine: Promise<PaddleOcr> | undefined
const cacheName = (kind: string, file: string) => join(OUT, `newcase-${kind}-${file.replace(/[^a-z0-9]+/gi, '_')}.json`)

async function ocrCached(file: string): Promise<OcrResult> {
  mkdirSync(OUT, { recursive: true })
  const cache = cacheName('ocr', file)
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8'))
  engine ??= PaddleOcr.create(MODELS)
  const ocr = await (await engine).recognizeFile(join(DIR, file))
  writeFileSync(cache, JSON.stringify(ocr), 'utf8')
  return ocr
}

/** Worker'daki çözücüyle aynı ayarlar */
async function read(img: RasterImage, opts: { denoise?: boolean } = {}): Promise<PhotoCode[]> {
  const res = await readBarcodes({ data: img.data, width: img.width, height: img.height, colorSpace: 'srgb' } as ImageData, {
    formats: ['QRCode'],
    tryHarder: true,
    tryDenoise: !!opts.denoise,
    maxNumberOfSymbols: 12,
  })
  return res
    .filter((r) => r.isValid)
    .map((r) => ({ text: r.text, x: (r.position.topLeft.x + r.position.bottomRight.x) / 2, y: (r.position.topLeft.y + r.position.bottomRight.y) / 2 }))
}

async function codesCached(file: string, ocr: OcrResult): Promise<PhotoCode[]> {
  const cache = cacheName(QR_CACHE, file)
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8'))
  const { data, info } = await sharp(join(DIR, file)).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const img = { data: new Uint8ClampedArray(data), width: info.width, height: info.height }
  const codes = await readPhotoCodes(img, read, looksLikeEInvoice(ocr.lines), slipRegions(ocr.lines))
  writeFileSync(cache, JSON.stringify(codes), 'utf8')
  return codes
}

const isReceipt = (i: Invoice) => i.scenario === 'OKCFIS'
const fisNo = (i: Invoice) => i.receipt?.fisNo
const vatOf = (i: Invoice) => Math.round(i.vat.reduce((s, v) => s + v.amount, 0) * 100) / 100

function matchReceipt(t: NewTruthReceipt, found: Invoice[]): Invoice | undefined {
  return (
    found.find((f) => t.date && f.date === t.date && fisNo(f) === t.fisNo) ??
    found.find((f) => f.payable === t.total && (f.date === t.date || t.ids.includes(f.seller.id))) ??
    found.find((f) => fisNo(f) === t.fisNo && f.payable === t.total)
  )
}

function matchSlip(t: TruthSlip, found: Invoice[]): Invoice | undefined {
  return (
    found.find((f) => t.no && f.no === t.no) ??
    found.find((f) => f.payable === t.total && (f.date === t.date || f.seller.id === t.sellerId)) ??
    found.find((f) => f.seller.id === t.sellerId && (f.date === t.date || !f.date))
  )
}

async function draw(file: string, ocr: OcrResult, invoices: Invoice[], dir: string) {
  mkdirSync(dir, { recursive: true })
  const colors = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#9a6324']
  const rects = invoices
    .filter((i) => i.source.region)
    .map((inv, k) => {
      const r = inv.source.region!
      const c = colors[k % colors.length]
      const label = `${isReceipt(inv) ? 'F' : 'E'}${k + 1}`
      return `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="none" stroke="${c}" stroke-width="${Math.max(4, ocr.width / 220)}"/><text x="${r.x + 20}" y="${r.y + ocr.width / 30}" font-size="${ocr.width / 30}" fill="${c}">${label}</text>`
    })
    .join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ocr.width}" height="${ocr.height}">${rects}</svg>`
  const big = await sharp(join(DIR, file)).rotate().composite([{ input: Buffer.from(svg) }]).png().toBuffer()
  await sharp(big).resize({ width: 1000 }).jpeg({ quality: 70 }).toFile(join(dir, file.replace(/[^a-z0-9]+/gi, '_') + '.jpg'))
}

const FIELDS = ['bulundu', 'vergiNo', 'tarih', 'fisNo', 'toplam', 'kdv'] as const
const SLIP_FIELDS = ['bulundu', 'no', 'tarih', 'satici', 'toplam', 'kdv'] as const

describe.skipIf(!existsSync(DIR))('bir fotoğrafta birden çok fiş ve e-Arşiv fişleri', () => {
  it('fişler ayrılır, e-Arşivler okunur', async () => {
    await getNodeEngine()
    const score = Object.fromEntries(FIELDS.map((f) => [f, 0])) as Record<(typeof FIELDS)[number], number>
    const slipScore = Object.fromEntries(SLIP_FIELDS.map((f) => [f, 0])) as Record<(typeof SLIP_FIELDS)[number], number>
    let n = 0
    let nSlips = 0
    let extra = 0
    const perFile: Record<string, { expected: number; found: number }> = {}
    const report: string[] = []
    for (const [file, truth] of Object.entries(NEW_TRUTH)) {
      const ocr = await ocrCached(file)
      const codes = await codesCached(file, ocr)
      const res = invoicesFromPhoto(ocr, codes, { file: join(DIR, file), fileName: file }, '2026-10-21T00:00:00Z')
      if (process.env.APHOS_DRAW_DIR) await draw(file, ocr, res.invoices, process.env.APHOS_DRAW_DIR)
      const receipts = res.invoices.filter(isReceipt)
      const others = res.invoices.filter((i) => !isReceipt(i))
      const slipTruth = NEW_SLIPS[file] ?? []
      perFile[file] = { expected: truth.length + slipTruth.length, found: res.invoices.length }
      report.push(`\n# ${file}: ${receipts.length} fiş (beklenen ${truth.length}), ${others.length} e-belge (beklenen ${slipTruth.length})`)
      const used = new Set<Invoice>()
      for (const t of truth) {
        n++
        const f = matchReceipt(t, receipts.filter((r) => !used.has(r)))
        if (!f) {
          report.push(`  YOK   ${t.date ?? '?'} fiş ${t.fisNo} toplam ${t.total}`)
          continue
        }
        used.add(f)
        const ok = {
          bulundu: true,
          vergiNo: t.ids.includes(f.seller.id),
          tarih: !t.date || f.date === t.date,
          fisNo: fisNo(f) === t.fisNo,
          toplam: f.payable === t.total,
          kdv: Math.abs(vatOf(f) - t.vat) < 0.011,
        }
        for (const k of FIELDS) if (ok[k]) score[k]++
        const bad = FIELDS.filter((k) => !ok[k])
        report.push(
          `  ${bad.length ? 'HATA ' : 'TAMAM'} ${t.date ?? '?'} fiş ${t.fisNo} | ${f.seller.name ?? '-'} | vn ${f.seller.id || '-'} tarih ${f.date || '-'} no ${fisNo(f) ?? '-'} top ${f.payable} kdv ${vatOf(f)}${bad.length ? '  <- ' + bad.join(',') : ''}`,
        )
        if (bad.length && process.env.APHOS_ROWS) report.push(...(f.receipt?.rows ?? []).map((r) => `        | ${r}`))
      }
      for (const t of slipTruth) {
        nSlips++
        const f = matchSlip(t, others.filter((r) => !used.has(r)))
        if (!f) {
          report.push(`  YOK   e-Arşiv ${t.no} ${t.date} toplam ${t.total}`)
          continue
        }
        used.add(f)
        const ok = {
          bulundu: true,
          // Fotoğrafta tam görünmeyen numara tahmin edilmemeli
          no: t.no === undefined ? !f.no : f.no === t.no,
          tarih: f.date === t.date,
          satici: f.seller.id === t.sellerId,
          toplam: f.payable === t.total,
          kdv: Math.abs(vatOf(f) - t.vat) < 0.011,
        }
        for (const k of SLIP_FIELDS) if (ok[k]) slipScore[k]++
        const bad = SLIP_FIELDS.filter((k) => !ok[k])
        report.push(
          `  ${bad.length ? 'HATA ' : 'TAMAM'} e-Arşiv ${t.no} | ${f.seller.name ?? '-'} | no ${f.no || '-'} vn ${f.seller.id || '-'} tarih ${f.date || '-'} top ${f.payable} kdv ${vatOf(f)} ${f.qrRaw ? 'karekod' : 'yazı'}${bad.length ? '  <- ' + bad.join(',') : ''}`,
        )
      }
      for (const f of res.invoices) {
        if (used.has(f)) continue
        extra++
        report.push(`  FAZLA ${f.scenario} ${f.date || '-'} no ${f.no} top ${f.payable} | ${f.seller.name ?? '-'}`)
      }
      for (const p of res.problems) report.push(`  !! ${p}`)
    }
    const summary =
      FIELDS.map((k) => `${k}: ${score[k]}/${n}`).join('  ') +
      `  fazla: ${extra}\ne-Arşiv: ` +
      SLIP_FIELDS.map((k) => `${k}: ${slipScore[k]}/${nSlips}`).join('  ')
    writeFileSync(join(OUT, 'newcase-report.txt'), report.join('\n') + '\n\n' + summary + '\n', 'utf8')
    console.log(summary)
    // Fotoğraf başına belge sayısı (fiş + e-Arşiv) doğru olmalı: kullanıcının asıl şikâyeti (6 fişte 5 bulunması, bir fişin
    // çerçevesinin yandakine taşması)
    const wrongCounts = Object.entries(perFile).filter(([, c]) => c.expected !== c.found)
    expect(wrongCounts).toEqual([])
    // Soluk Sarıoğlu fişi (18.32.28) ayrılıyor ama toplamı / tarihi yanlış okunuyor: eşleşmiyor
    expect(score.bulundu).toBeGreaterThanOrEqual(n - 1)
    // 2026-11-24 itibarıyla (aphos hatalı örnekleri eklendi): vergiNo 102, tarih 102, fisNo 104, toplam 105, kdv 103 / 107
    // (kalanlar OCR hataları)
    expect(score.vergiNo).toBeGreaterThanOrEqual(100)
    expect(score.tarih).toBeGreaterThanOrEqual(100)
    expect(score.fisNo).toBeGreaterThanOrEqual(102)
    expect(score.toplam).toBeGreaterThanOrEqual(104)
    expect(score.kdv).toBeGreaterThanOrEqual(101)
    expect(slipScore.bulundu).toBe(nSlips)
    // Buruşuk Okatan e-Arşivinde tarih ilk okumada bozuk ("29001182"): tarihsiz gelir, uyarıyla
    expect([slipScore.tarih, slipScore.toplam, slipScore.kdv]).toEqual([nSlips - 1, nSlips, nSlips])
  }, 900_000)
})
