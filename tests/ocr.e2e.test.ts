// Örnek fiş fotoğraflarında OCR motoru (klasör yoksa atlanır).

import { existsSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PaddleOcr } from '../src/ocr/paddle'
import { sampleDir } from './helpers/samples'

const DIR = sampleDir('receipt', 'Örnek YKF foto')
const MODELS = resolve(__dirname, '..', 'resources', 'ocr')
const photos = existsSync(DIR) ? readdirSync(DIR).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort() : []

describe.skipIf(photos.length === 0)('OCR motoru (örnek fotoğraflar)', () => {
  it('fotoğraflardaki metni okur', async () => {
    const ocr = await PaddleOcr.create(MODELS)
    let i = 0
    for (const f of photos) {
      i++
      const r = await ocr.recognizeFile(join(DIR, f))
      mkdirSync(resolve(__dirname, '.output'), { recursive: true })
      writeFileSync(resolve(__dirname, '.output', `ocr_ts_${i}.json`), JSON.stringify({ file: f, ...r }), 'utf8')
      console.log(f, r.lines.length, 'satır', JSON.stringify(r.timings))
      expect(r.lines.length).toBeGreaterThan(100)
    }
    // Tam test takımında diğer OCR testiyle aynı anda çalışır; işlemci paylaşılınca 3 dakikayı aşabilir
  }, 600_000)
})
