// Fiş ayırma ve alan çıkarma doğruluğu (örnek fotoğraflar + elle okunmuş doğru değerler).
// OCR sonucu tests/.output altında önbelleğe alınır; önbelleği silince OCR yeniden çalışır.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseReceiptsFromOcr, type ParsedReceipt } from '../src/core/receipt'
import { PaddleOcr } from '../src/ocr/paddle'
import { sampleDir } from './helpers/samples'
import { TRUTH, type TruthReceipt } from './receipts.truth'

const DIR = sampleDir('receipt', 'Örnek YKF foto')
const OUT = resolve(__dirname, '.output')
const MODELS = resolve(__dirname, '..', 'resources', 'ocr')

let engine: Promise<PaddleOcr> | undefined

async function ocrCached(file: string) {
  mkdirSync(OUT, { recursive: true })
  const cache = join(OUT, 'ocr-cache-' + file.replace(/[^a-z0-9]+/gi, '_') + '.json')
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8'))
  engine ??= PaddleOcr.create(MODELS)
  const r = await (await engine).recognizeFile(join(DIR, file))
  writeFileSync(cache, JSON.stringify(r), 'utf8')
  return r
}

function match(t: TruthReceipt, found: ParsedReceipt[]): ParsedReceipt | undefined {
  return (
    found.find((f) => f.date === t.date && f.fisNo === t.fisNo) ??
    found.find((f) => f.date === t.date && f.total === t.total && (!f.taxId || t.ids.includes(f.taxId))) ??
    found.find((f) => f.fisNo === t.fisNo && f.total === t.total)
  )
}

const FIELDS = ['bulundu', 'vergiNo', 'tarih', 'fisNo', 'toplam', 'kdv'] as const

describe.skipIf(!existsSync(DIR))('fiş okuma doğruluğu', () => {
  it('örnek fotoğraflardaki fişler', async () => {
    const score = Object.fromEntries(FIELDS.map((f) => [f, 0])) as Record<(typeof FIELDS)[number], number>
    let n = 0
    let extra = 0
    const report: string[] = []
    for (const [file, truth] of Object.entries(TRUTH)) {
      const ocr = await ocrCached(file)
      const found = parseReceiptsFromOcr(ocr.lines)
      report.push(`\n# ${file}: ${found.length} fiş bulundu (beklenen ${truth.length})`)
      const used = new Set<ParsedReceipt>()
      for (const t of truth) {
        n++
        const f = match(t, found)
        if (!f) {
          report.push(`  YOK   ${t.date} fiş ${t.fisNo} toplam ${t.total}`)
          continue
        }
        used.add(f)
        const ok = {
          bulundu: true,
          vergiNo: !!f.taxId && t.ids.includes(f.taxId),
          tarih: f.date === t.date,
          fisNo: f.fisNo === t.fisNo,
          toplam: f.total === t.total,
          kdv: f.vatTotal !== undefined && Math.abs(f.vatTotal - t.vat) < 0.011,
        }
        for (const k of FIELDS) if (ok[k]) score[k]++
        const bad = FIELDS.filter((k) => !ok[k])
        report.push(
          `  ${bad.length ? 'HATA ' : 'TAMAM'} ${t.date} fiş ${t.fisNo} | ${f.businessName ?? '-'} | vn ${f.taxId ?? '-'} tarih ${f.date ?? '-'} no ${f.fisNo ?? '-'} top ${f.total ?? '-'} kdv ${f.vatTotal ?? '-'} güven ${f.confidence.toFixed(2)}${bad.length ? '  <- ' + bad.join(',') : ''}`,
        )
      }
      for (const f of found) {
        if (used.has(f)) continue
        extra++
        report.push(`  FAZLA ${f.date ?? '-'} no ${f.fisNo ?? '-'} top ${f.total ?? '-'} | ${f.rows.slice(0, 3).join(' / ')}`)
      }
    }
    const summary = FIELDS.map((k) => `${k}: ${score[k]}/${n}`).join('  ') + `  fazla: ${extra}`
    writeFileSync(join(OUT, 'receipts-report.txt'), report.join('\n') + '\n\n' + summary + '\n', 'utf8')
    console.log(summary)
    expect(score.bulundu).toBeGreaterThanOrEqual(20)
    // Tam test takımında diğer OCR testiyle aynı anda çalışır; işlemci paylaşılınca 3 dakikayı aşabilir
  }, 600_000)
})
